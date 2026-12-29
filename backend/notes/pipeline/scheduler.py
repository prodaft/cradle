"""Task scheduler that runs the note processing pipeline (validate, populate, link, etc.)."""

from typing import List, Optional

from django.db import transaction
from django.utils import timezone

from core.exceptions import CradleAPIException
from entries.enums import EntryType
from entries.models import calculate_acvec
from user.models import CradleUser

from ..constants import NOTES_TASK_SCHEDULER_DEFAULT_PIPELINE
from ..enums import NoteStatus
from ..exceptions import (
    MaxLengthExceededException,
)
from ..models import Note
from ..revisions import record_revision, revision_details
from ..tasks import note_processing_failed_task, process_note_task
from .steps import BaseTask


class TaskScheduler:
    """Runs the note processing pipeline: validation, entry creation, linking, metadata, finalize."""

    def __init__(self, user: CradleUser, tasks: List[type[BaseTask]] | None = None, **kwargs):
        self.user = user
        self.kwargs = kwargs

        pipeline = tasks if tasks is not None else NOTES_TASK_SCHEDULER_DEFAULT_PIPELINE
        self.processing: List[BaseTask] = [task(user) for task in pipeline]
        self.steps_to_run: List[str] = []

    def run_pipeline(
        self,
        note: Optional[Note] = None,
        validate: bool = True,
        update_acvec: bool = True,
        allow_invalid: bool = False,
        queue_tasks: bool = True,
        merge_revision: bool = True,
    ):
        """Perform checks for creating a note and build referenced entries list.

        Maps entry classes to referenced entries, runs validation, returns entries
        with persisted IDs.

        With ``allow_invalid``, a note that fails validation is still saved, as INVALID with
        the problems in its status: nothing is processed until it is valid again, and its access
        vector only ever narrows, so an invalid edit can't expose the note to anyone who couldn't
        read it before or after. Access checks on the links that did resolve still apply.

        Access to a published note goes by the entities it links. Processing refills the links from
        the content only later (an invalid note's not at all), so each save adds the entities it
        resolved to them at once, and processing drops those the content no longer links. A note
        that links no entity yet stays with its author until it is processed. Without validation
        (remapping renamed or deleted entries) nothing is resolved, so the access vector follows
        the links.

        With ``queue_tasks=False``, the processing steps are left in ``steps_to_run`` for the caller to run
        instead of being queued on commit.

        Content changes are recorded as a note revision; ``merge_revision=False`` keeps the edit out of
        the user's current revision (see ``record_revision``).

        Returns:
            A list of all referenced entries. Their id fields are populated to
            correspond to the ids of persisted entries.

        Raises:
            NotEnoughReferencesException: When the note does not reference at
            least one entity and at least two entries.
            EntriesNotFoundException: When the note references entities that
            do not exist.
            NoAccessToEntriesException: When the user does not have read-write
            access to the referenced entities.
        """
        created = note is None
        with transaction.atomic():
            if created:
                note = Note.objects.create(author=self.user, **self.kwargs)
                content_changed = True
            else:
                content_changed = self.kwargs.get("content", note.content) != note.content

                for i in self.kwargs:
                    setattr(note, i, self.kwargs[i])

                if content_changed:
                    note.editor = self.user
                    note.updated_at = timezone.now()

            entries = []
            steps = []
            invalid = None

            for task in self.processing:
                if task.is_validator and not validate:
                    continue

                try:
                    step, entries = task.run(note, entries)
                except CradleAPIException as e:
                    if not (allow_invalid and task.is_validator and hasattr(e, "valid_entries")):
                        raise
                    invalid, entries = e, e.valid_entries
                    continue
                if step:
                    steps.append(step.__name__)

            self.steps_to_run = steps if not invalid else []
            if self.steps_to_run and queue_tasks:
                processing = process_note_task.si(note.id, self.user.id if self.user else None, self.steps_to_run)
                processing.on_error(note_processing_failed_task.si(note.id))
                transaction.on_commit(lambda p=processing: p.apply_async())

            entities = [x for x in entries if x.entry_class.type == EntryType.ENTITY]
            if update_acvec:
                acvec = calculate_acvec(entities if validate else note.entries.is_entity())
                note.access_vector = acvec | (note.access_vector or 0) if invalid else acvec

            if len(note.description) > Note.description.field.max_length:
                raise MaxLengthExceededException("description", Note.description.field.max_length)

            if len(note.title) > Note.title.field.max_length:
                raise MaxLengthExceededException("title", Note.title.field.max_length)

            if invalid:
                note.set_status(NoteStatus.INVALID, str(invalid.detail), invalid.link_issues)
            else:
                note.set_status(NoteStatus.PROCESSING)
                note.metadata = None
            note.save()
            if entities and note.entries.is_entity().exists():
                note.entries.add(*entities)
            revision, joined = record_revision(note, self.user, merge=merge_revision)

        # One event per user per revision; later saves merged into it are not logged again.
        if created:
            note.log_create(self.user, revision_details(revision))
        elif joined and content_changed:
            note.log_edit(self.user, revision_details(revision))

        return note
