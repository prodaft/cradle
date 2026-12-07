"""Notes app constants."""

from .pipeline.steps import (
    AccessControlTask,
    AliasConnectionTask,
    BaseTask,
    EntryClassCreationTask,
    EntryPopulationTask,
    FinalizeNoteTask,
    LinkFilesTask,
    MetadataProcessTask,
    SmartLinkerTask,
)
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
