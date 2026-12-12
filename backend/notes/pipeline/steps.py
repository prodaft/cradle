"""Steps of the note processing pipeline.

``BaseTask`` is the step interface. ``AccessControlTask`` checks access in-process; the others each name a function
from ``notes.tasks`` in ``step``, which ``process_note_task`` runs after the save. ``ValidateNoteTask`` lives in
``validate_note.py``; the pipelines are listed in ``notes/constants.py``.
"""

from typing import Callable, Iterable, Tuple

from access.enums import AccessType
from access.models import Access
from entries.models import Entry
from user.models import CradleUser

from ..exceptions import NoAccessToEntriesException
from ..models import Note
from ..tasks import (
    apply_note_metadata,
    connect_note_aliases,
    create_entry_classes,
    finalize_note,
    link_note_entities,
    link_note_files,
    populate_entries,
)

# A function from ``notes.tasks.NOTE_PROCESSING_STEPS``, called with the note id and the user.
ProcessingStep = Callable[..., object]


class BaseTask:
    """Base for pipeline tasks. Each task runs on a note and may add a processing step.

    A task that only adds its ``step`` keeps this ``run``; the others override it.
    """

    is_validator: bool = False
    step: ProcessingStep | None = None

    def __init__(self, user: CradleUser) -> None:
        self.user = user

    def run(self, note: Note, entries: Iterable[Entry]) -> tuple[ProcessingStep | None, Iterable[Entry]]:
        """Execute this step in the chain of responsibility.

        Implementations may raise to abort the pipeline.

        Args:
            note: The note being processed through the pipeline.
            entries: Entries accumulated from prior steps; implementations often pass
                these through unchanged.

        Returns:
            The processing step to run after the save (or ``None``), and the ``entries``
            iterable for downstream steps.
        """
        return self.step, entries


class AccessControlTask(BaseTask):
    is_validator = True

    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[None, Iterable[Entry]]:
        """Check if the user has READ_WRITE access to all entity entries being referenced.

        Args:
            note: The note being processed.
            entries: The entries referenced by the note.

        Returns:
            Tuple of (None, entries).

        Raises:
            NoAccessToEntriesException: If the user lacks read-write access to any entity.
        """
        inaccessible = Access.objects.inaccessible_entries(
            self.user,
            Entry.objects.filter(pk__in=[e.id for e in entries]),
            {AccessType.READ_WRITE},
        )
        inaccessible_list = list(inaccessible.select_related("entry_class").order_by("entry_class__subtype", "name"))
        if inaccessible_list:
            unreadable = Access.objects.inaccessible_entries(
                self.user, inaccessible, {AccessType.READ, AccessType.READ_WRITE}
            )
            raise NoAccessToEntriesException(inaccessible_list, readable=not unreadable.exists())
        return None, entries


class EntryClassCreationTask(BaseTask):
    """Create the entry classes that are missing for a note."""

    step = staticmethod(create_entry_classes)


class EntryPopulationTask(BaseTask):
    """Create the entries that are missing for a note."""

    step = staticmethod(populate_entries)


class SmartLinkerTask(BaseTask):
    """Create NOTE graph relations (note hub->entities, artifact<->entity clique)."""

    step = staticmethod(link_note_entities)


class LinkFilesTask(BaseTask):
    """Link file references in a note to entries (hashes, entities)."""

    step = staticmethod(link_note_files)


class MetadataProcessTask(BaseTask):
    """Process the metadata frontmatter of a note and set relevant fields."""

    step = staticmethod(apply_note_metadata)


class AliasConnectionTask(BaseTask):
    """Create alias entries and relations from note reference tree."""

    step = staticmethod(connect_note_aliases)


class FinalizeNoteTask(BaseTask):
    """Mark note as healthy when processing complete."""

    step = staticmethod(finalize_note)
