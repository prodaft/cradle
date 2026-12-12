"""Exceptions and error codes for the notes app."""

from typing import Iterable, Literal, Protocol, TypedDict

from rest_framework import status
from rest_framework.exceptions import ErrorDetail

from core.exceptions import CradleAPIException, ErrorCode
from entries.models import Entry
from management.settings import system_settings


class _LinkLike(Protocol):
    """Protocol for link-like objects with key and value (e.g. from markdown parser)."""

    key: str
    value: str


class NoteLinkIssue(TypedDict):
    """One problem link in a note, so clients can point at it.

    ``value`` is None when the entry class itself is the problem, so every link of that class is.
    """

    code: Literal["not_allowed", "unknown_class", "missing_entry", "invalid_value"]
    key: str
    value: str | None


def with_link_issues(
    errors: list[CradleAPIException], issues: list[NoteLinkIssue], valid_entries: list[Entry]
) -> CradleAPIException:
    """Report a note's validation errors as one: the first error, with every message.

    It also carries every problem link (``link_issues``) and the entries that did resolve
    (``valid_entries``), so a caller that tolerates invalid notes can still save one
    (see ``TaskScheduler.run_pipeline``).
    """
    exc = errors[0]
    if len(errors) > 1:
        messages = dict.fromkeys(str(e.detail) for e in errors)
        exc.detail = ErrorDetail(" ".join(messages), code=getattr(exc.detail, "code", None))
    exc.link_issues = issues
    exc.valid_entries = valid_entries
    return exc


class NotesErrorCodes(ErrorCode):
    """Error codes for notes operations."""

    NOTE_IS_EMPTY = (
        status.HTTP_400_BAD_REQUEST,
        "Note Is Empty",
        "note-is-empty",
    )
    MAX_LENGTH_EXCEEDED = (
        status.HTTP_400_BAD_REQUEST,
        "Max Length Exceeded",
        "max-length-exceeded",
    )
    NOT_ENOUGH_REFERENCES = (
        status.HTTP_400_BAD_REQUEST,
        "Not Enough References",
        "not-enough-references",
    )
    INVALID_DATE_FORMAT = (
        status.HTTP_400_BAD_REQUEST,
        "Invalid Date Format",
        "invalid-date-format",
    )
    NOTE_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Note Not Found",
        "note-not-found",
    )
    ENTRY_CLASSES_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Entry Classes Not Found",
        "entry-classes-not-found",
    )
    ENTRIES_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Entries Not Found",
        "entries-not-found",
    )
    NO_ACCESS_TO_ENTRIES = (
        status.HTTP_403_FORBIDDEN,
        "No Access to Entries",
        "no-access-to-entries",
    )
    INVALID_REFERENCE_COUNT = (
        status.HTTP_400_BAD_REQUEST,
        "Invalid Reference Count",
        "invalid-reference-count",
    )
    CANNOT_EDIT_NOTE = (
        status.HTTP_403_FORBIDDEN,
        "Cannot Edit Note",
        "cannot-edit-note",
    )
    NOTE_AUTHOR_ONLY = (
        status.HTTP_403_FORBIDDEN,
        "Note Author Only",
        "note-author-only",
    )
    NOTE_EDIT_CONFLICT = (
        status.HTTP_409_CONFLICT,
        "Note Edit Conflict",
        "note-edit-conflict",
    )
    NOTE_IS_PROCESSING = (
        status.HTTP_409_CONFLICT,
        "Note Is Processing",
        "note-is-processing",
    )
    NOTE_NOT_FLEETING = (
        status.HTTP_409_CONFLICT,
        "Note Not Fleeting",
        "note-not-fleeting",
    )
    NOTE_NOT_PUBLISHED = (
        status.HTTP_409_CONFLICT,
        "Note Not Published",
        "note-not-published",
    )
    SHARE_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Share Not Found",
        "share-not-found",
    )
    SHARE_LINK_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Share Link Not Found",
        "share-link-not-found",
    )
    SHARING_DISABLED = (
        status.HTTP_403_FORBIDDEN,
        "Sharing Disabled",
        "sharing-disabled",
    )
    REVISION_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Revision Not Found",
        "revision-not-found",
    )
    SNIPPET_NOT_FOUND = (
        status.HTTP_404_NOT_FOUND,
        "Snippet Not Found",
        "snippet-not-found",
    )
    SYSTEM_SNIPPET_READ_ONLY = (
        status.HTTP_403_FORBIDDEN,
        "System Snippet Read Only",
        "system-snippet-read-only",
    )


class NoteIsEmptyException(CradleAPIException):
    """Exception raised when a note is empty."""

    error_code = NotesErrorCodes.NOTE_IS_EMPTY

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "Add some content before publishing the note."
        super().__init__(detail=detail, error_code=error_code)


class MaxLengthExceededException(CradleAPIException):
    """Exception raised when a field exceeds maximum length."""

    error_code = NotesErrorCodes.MAX_LENGTH_EXCEEDED

    def __init__(self, field: str, max_length: int, *args, **kwargs) -> None:
        detail = f"The note {field} cannot be longer than {max_length} characters."
        super().__init__(detail=detail, *args, **kwargs)


class NotEnoughReferencesException(CradleAPIException):
    """Exception raised when a note doesn't have enough entity/entry references."""

    error_code = NotesErrorCodes.NOT_ENOUGH_REFERENCES

    def __init__(self, *args, **kwargs) -> None:
        min_entities = system_settings.notes.min_entities
        min_entries = system_settings.notes.min_entries
        entity_word = "entity" if min_entities == 1 else "entities"
        entry_word = "entry" if min_entries == 1 else "entries"
        detail = f"A note must reference at least {min_entities} {entity_word} and {min_entries} {entry_word}."
        super().__init__(detail=detail, *args, **kwargs)


class InvalidDateFormatException(CradleAPIException):
    """Exception raised when date format is invalid."""

    error_code = NotesErrorCodes.INVALID_DATE_FORMAT

    def __init__(self, _invalid_value: str, *args, where: str = "", **kwargs) -> None:
        detail = "a date as DD-MM-YYYY, or a date and time as HH:mm DD-MM-YYYY."
        detail = f"{where}: enter {detail}" if where else f"Enter {detail}"
        super().__init__(detail=detail, *args, **kwargs)


class NoteNotFoundException(CradleAPIException):
    """Exception raised when a note does not exist or user lacks access."""

    error_code = NotesErrorCodes.NOTE_NOT_FOUND


class RevisionNotFoundException(CradleAPIException):
    """Exception raised when a note revision does not exist or the user may not see it."""

    error_code = NotesErrorCodes.REVISION_NOT_FOUND

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "That revision could not be found."
        super().__init__(detail=detail, error_code=error_code)


class EntryClassesNotFoundException(CradleAPIException):
    """Exception raised when referenced entry classes don't exist."""

    error_code = NotesErrorCodes.ENTRY_CLASSES_NOT_FOUND

    def __init__(self, subtypes: Iterable[str], *args, **kwargs) -> None:
        assert len(subtypes) > 0
        labels = [(str(s).replace("_", " ").strip() or str(s)) for s in subtypes]
        detail = "The following entry classes could not be found: " + ", ".join(labels) + "."
        super().__init__(detail=detail, *args, **kwargs)


class EntriesNotFoundException(CradleAPIException):
    """Exception raised when linked entities don't exist (artifacts are created as needed)."""

    error_code = NotesErrorCodes.ENTRIES_NOT_FOUND

    def __init__(self, links: Iterable[_LinkLike], *args, **kwargs) -> None:
        assert len(links) > 0
        names = ", ".join(f"[[{link.key}:{link.value}]]" for link in links)
        subject = "This linked entity does not exist" if len(links) == 1 else "These linked entities do not exist"
        super().__init__(detail=f"{subject}: {names}.", *args, **kwargs)


class NoAccessToEntriesException(CradleAPIException):
    """Exception raised when the user lacks read-write access to linked entities.

    The entities are named only when the user can read all of them, so the error does not reveal names they
    cannot see.
    """

    error_code = NotesErrorCodes.NO_ACCESS_TO_ENTRIES

    def __init__(self, entries: Iterable[Entry], *args, readable: bool = False, **kwargs) -> None:
        assert len(entries) > 0
        if readable:
            names = ", ".join(f"[[{entry.entry_class.subtype}:{entry.name}]]" for entry in entries)
            subject = "this entity" if len(entries) == 1 else "these entities"
            detail = f"You need read-write access to link {subject}: {names}."
        else:
            detail = "You do not have read-write access to some of the linked entities."
        super().__init__(detail=detail, *args, **kwargs)


class InvalidReferenceCountException(CradleAPIException):
    """Exception raised when references_at_least parameter is invalid."""

    error_code = NotesErrorCodes.INVALID_REFERENCE_COUNT

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "Enter a whole number from 1 through the number of entries you listed."
        super().__init__(detail=detail, error_code=error_code)


class CannotEditNoteException(CradleAPIException):
    """Exception raised when user cannot edit a note."""

    error_code = NotesErrorCodes.CANNOT_EDIT_NOTE


class NoteAuthorOnlyException(CradleAPIException):
    """Exception raised when someone other than the author tries an action only the author may take."""

    error_code = NotesErrorCodes.NOTE_AUTHOR_ONLY


class NoteEditConflictException(CradleAPIException):
    """Exception raised when a note was changed since the client loaded it."""

    error_code = NotesErrorCodes.NOTE_EDIT_CONFLICT


class NoteIsProcessingException(CradleAPIException):
    """Exception raised when an action must wait for the note's processing pipeline to finish."""

    error_code = NotesErrorCodes.NOTE_IS_PROCESSING

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "This note is still being processed. Try again once processing finishes."
        super().__init__(detail=detail, error_code=error_code)


class NoteNotFleetingException(CradleAPIException):
    """Exception raised when an action needs a fleeting note but the note is published."""

    error_code = NotesErrorCodes.NOTE_NOT_FLEETING

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "Only draft notes can be shared. Published notes follow the access of their entities."
        super().__init__(detail=detail, error_code=error_code)


class NoteNotPublishedException(CradleAPIException):
    """Exception raised when an action needs a published note but the note is fleeting."""

    error_code = NotesErrorCodes.NOTE_NOT_PUBLISHED


class ShareNotFoundException(CradleAPIException):
    """Exception raised when a fleeting note is not shared with the given user."""

    error_code = NotesErrorCodes.SHARE_NOT_FOUND


class ShareLinkNotFoundException(CradleAPIException):
    """Exception raised when a note share link does not exist, was revoked, or its note was published."""

    error_code = NotesErrorCodes.SHARE_LINK_NOT_FOUND

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "This share link is invalid or no longer active."
        super().__init__(detail=detail, error_code=error_code)


class SharingDisabledException(CradleAPIException):
    """Exception raised when note sharing is turned off in the system settings."""

    error_code = NotesErrorCodes.SHARING_DISABLED

    def __init__(self, detail=None, error_code=None):
        if detail is None:
            detail = "Note sharing is turned off by an administrator."
        super().__init__(detail=detail, error_code=error_code)


class SnippetNotFoundException(CradleAPIException):
    """Exception raised when a snippet is not found."""

    error_code = NotesErrorCodes.SNIPPET_NOT_FOUND


class SystemSnippetReadOnlyException(CradleAPIException):
    """Exception raised when a non-admin tries to create, change or delete a system snippet."""

    error_code = NotesErrorCodes.SYSTEM_SNIPPET_READ_ONLY
