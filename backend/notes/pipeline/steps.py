"""Steps of the note processing pipeline.

``BaseTask`` is the step interface. ``AccessControlTask`` checks access in-process; the other steps each queue one
Celery task from ``notes.tasks``. ``ValidateNoteTask`` lives in ``validate_note.py``; the pipelines are listed in
``notes/constants.py``.
"""

from abc import ABC, abstractmethod
from typing import Iterable, Tuple

from celery.canvas import Signature

from access.enums import AccessType
from access.models import Access
from entries.models import Entry
from user.models import CradleUser

from ..exceptions import NoAccessToEntriesException
from ..models import Note
from ..tasks import (
    connect_aliases,
    entry_class_creation_task,
    entry_population_task,
    link_files_task,
    note_finalize_task,
    note_metadata_process_task,
    smart_linker_task,
)


class BaseTask(ABC):
    """Abstract base for pipeline tasks. Each task runs on a note and may chain Celery tasks."""

    is_validator: bool = False

    def __init__(self, user: CradleUser) -> None:
        self.user = user

    @abstractmethod
    def run(self, note: Note, entries: Iterable[Entry]) -> tuple[Signature | None, Iterable[Entry]]:
        """Execute this step in the chain of responsibility.

        Implementations may raise to abort the pipeline.

        Args:
            note: The note being processed through the pipeline.
            entries: Entries accumulated from prior steps; implementations often pass
                these through unchanged.

        Returns:
            A Celery ``Signature`` to enqueue next work (or ``None`` if there is no
            async follow-up), and the ``entries`` iterable for downstream steps.
        """
        ...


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
            NoAccessToEntriesException: If any entity is inaccessible.
        """
        inaccessible = Access.objects.inaccessible_entries(
            self.user,
            Entry.objects.filter(pk__in=[e.id for e in entries]),
            {AccessType.READ_WRITE},
        )
        inaccessible_list = list(inaccessible)
        if inaccessible_list:
            raise NoAccessToEntriesException(inaccessible_list)
        return None, entries


class EntryClassCreationTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Create the entry classes that are missing for a note.

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return (
            entry_class_creation_task.si(note.id, self.user.id if self.user else None),
            entries,
        )


class EntryPopulationTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Create the entries that are missing for a note.

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return (
            entry_population_task.si(note.id, user_id=self.user.id if self.user else None),
            entries,
        )


class SmartLinkerTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Schedule NOTE graph relations (note hub->entities, artifact<->entity clique).

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return smart_linker_task.si(note.id, user_id=self.user.id if self.user else None), entries


class LinkFilesTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Link file references in a note to entries (hashes, entities).

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return link_files_task.si(note.id), entries


class MetadataProcessTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Process the metadata frontmatter of a note and set relevant fields.

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return note_metadata_process_task.si(note.id), entries


class AliasConnectionTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Create alias entries and relations from note reference tree.

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return connect_aliases.si(note.id, self.user.id if self.user else None), entries


class FinalizeNoteTask(BaseTask):
    def run(self, note: Note, entries: Iterable[Entry]) -> Tuple[Signature, Iterable[Entry]]:
        """Mark note as healthy when processing complete.

        Args:
            note: The note object being processed.
            entries: Entries from previous tasks (passed through).

        Returns:
            Tuple of (Celery task signature, entries).
        """
        return note_finalize_task.si(note.id), entries
