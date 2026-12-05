"""Notes app constants."""

from .pipeline.access_control import AccessControlTask
from .pipeline.base import BaseTask
from .pipeline.connect_aliases import AliasConnectionTask
from .pipeline.entry_class_creation import EntryClassCreationTask
from .pipeline.entry_population import EntryPopulationTask
from .pipeline.finalize_note import FinalizeNoteTask
from .pipeline.link_files import LinkFilesTask
from .pipeline.metadata_process import MetadataProcessTask
from .pipeline.smart_linker import SmartLinkerTask
from .pipeline.validate_note import ValidateNoteTask

NOTES_TASK_SCHEDULER_DEFAULT_PIPELINE: list[type[BaseTask]] = [
    ValidateNoteTask,
    AccessControlTask,
    EntryClassCreationTask,
    EntryPopulationTask,
    SmartLinkerTask,
    LinkFilesTask,
    MetadataProcessTask,
    AliasConnectionTask,
    FinalizeNoteTask,
]

NOTES_RELINK_PIPELINE: list[type[BaseTask]] = [
    EntryClassCreationTask,
    EntryPopulationTask,
    SmartLinkerTask,
    LinkFilesTask,
    MetadataProcessTask,
    AliasConnectionTask,
    FinalizeNoteTask,
]
