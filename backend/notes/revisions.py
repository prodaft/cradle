"""Note version history: recording content snapshots, deciding who may see them, and diffing them.

The model follows git: each ``NoteRevision`` is a full snapshot with a parent pointer, and diffs are
computed when read, in unified diff format. Saves close together are merged into the latest revision,
like squashing commits, so live-editing autosave yields one revision per editing session.
"""

import json
from datetime import timedelta

import pygit2
from django.db import transaction
from django.db.models import CharField, Exists, OuterRef, Prefetch, Q, QuerySet, Value
from django.db.models.functions import Cast, Concat
from django.utils import timezone
from pygit2.enums import DiffOption

from user.models import CradleUser

from .models import Note, NoteRevision

REVISION_IDLE_GAP = timedelta(minutes=10)
REVISION_CO_EDIT_GAP = timedelta(minutes=2)
REVISION_MAX_SPAN = timedelta(hours=1)

FLEETING_OPEN_DETAILS = "fleeting"
"""History event details of opening a note while it is fleeting; also the text the history shows for it."""


def _blob(text: str) -> bytes:
    """``text`` as diff input, newline-terminated so a missing final newline doesn't count as a change."""
    return (text + "\n" if text and not text.endswith("\n") else text).encode()


def _patch(old: bytes | None, new: bytes) -> pygit2.Patch:
    """Git's line diff of two blobs (None: no previous version), with git's 3 lines of context.

    Uses libgit2's xdiff, as ``git diff`` does: unlike difflib it doesn't report whole tables as changed when
    a note repeats lines, and it needs no time limit. Text is forced, as git would skip content with a NUL
    byte as binary. The patch points into ``old`` and ``new`` without owning them, so callers must keep both
    alive while they use it.
    """
    return pygit2.Patch.create_from(old, new, flag=DiffOption.FORCE_TEXT)


def line_stats(old: str, new: str) -> tuple[int, int]:
    """Number of lines added and removed going from ``old`` to ``new``."""
    old_blob, new_blob = _blob(old), _blob(new)
    _, added, removed = _patch(old_blob, new_blob).line_stats
    return added, removed


def unified_diff(old: str | None, new: str) -> str:
    """Git-style unified diff from ``old`` (None: no previous version) to ``new``; empty if they match."""
    old_blob, new_blob = None if old is None else _blob(old), _blob(new)
    patch = _patch(old_blob, new_blob)
    if not patch.hunks:
        return ""

    out = ["--- /dev/null" if old is None else "--- a/note.md", "+++ b/note.md"]
    for hunk in patch.hunks:
        # Git follows the ranges with the nearest line starting with a letter, as a "function" name:
        # meaningless in a note.
        out.append(hunk.header.partition(" @@")[0] + " @@")
        out.extend(line.origin + line.content.removesuffix("\n") for line in hunk.lines)
    return "\n".join(out)


def record_revision(note: Note, user: CradleUser | None, merge: bool = True) -> tuple[NoteRevision | None, bool]:
    """Snapshot the note's current content as a revision saved by ``user`` (None for system edits).

    Merges into the latest revision, adding ``user`` to its authors, when it was saved in the same
    draft/published state, began within ``REVISION_MAX_SPAN``, was last saved within ``REVISION_IDLE_GAP``
    if ``user`` is an author or ``REVISION_CO_EDIT_GAP`` if not, and is not a system revision. Pass
    ``merge=False`` to always start a new revision (e.g. a restore).

    Returns ``(revision, joined)``: ``joined`` is whether this is ``user``'s first save in the revision,
    i.e. it was created or ``user`` became one of its authors. The revision is None if nothing changed.
    """
    content_hash = note.content_hash
    now = timezone.now()
    with transaction.atomic():
        head = NoteRevision.objects.select_for_update().filter(note=note).order_by("-created_at").first()
        if head and head.content_hash == content_hash and head.fleeting == note.fleeting:
            return None, False

        if merge and head is not None and user is not None and head.fleeting == note.fleeting:
            authors = set(head.authors.values_list("id", flat=True))
            idle = now - head.updated_at
            if (
                authors
                and now - head.created_at <= REVISION_MAX_SPAN
                and idle <= (REVISION_IDLE_GAP if user.id in authors else REVISION_CO_EDIT_GAP)
            ):
                parent_content = head.parent.content if head.parent else ""
                head.content = note.content
                head.content_hash = content_hash
                head.access_vector = head.access_vector | note.access_vector
                head.updated_at = now
                head.lines_added, head.lines_removed = line_stats(parent_content, note.content)
                head.save()
                if user.id in authors:
                    return head, False
                head.authors.add(user)
                return head, True

        added, removed = line_stats(head.content if head else "", note.content)
        revision = NoteRevision.objects.create(
            content=note.content,
            content_hash=content_hash,
            fleeting=note.fleeting,
            access_vector=note.access_vector,
            note=note,
            parent=head,
            created_at=now,
            updated_at=now,
            lines_added=added,
            lines_removed=removed,
        )
        if user is not None:
            revision.authors.add(user)
        return revision, True


def revision_details(revision: NoteRevision | None) -> str | None:
    """History event details pointing at a revision, so the event's changes can be shown as its diff."""
    return json.dumps({"revision": str(revision.id)}) if revision else None


def revision_id_from_details(details: str | None) -> str | None:
    """The revision id a history event's details point at (see ``revision_details``), if any."""
    if not details or not details.startswith("{"):
        return None
    try:
        revision = json.loads(details).get("revision")
    except ValueError, AttributeError:
        return None
    return revision if isinstance(revision, str) else None


def _seen_by(user: CradleUser) -> Q:
    """Revisions ``user`` (not an admin) may see on a note they can read, apart from a draft note's drafts."""
    authored = NoteRevision.authors.through.objects.filter(noterevision_id=OuterRef("pk"), cradleuser_id=user.id)
    return Q(Exists(authored)) | Q(user.covers_access_vector(), fleeting=False)


def visible_revisions(note: Note, user: CradleUser) -> QuerySet[NoteRevision]:
    """Revisions of ``note`` that ``user``, who can read the note, may see, newest first.

    An old revision may link entities the note no longer does, so reading the note is not enough:
    published revisions need the user to cover the access vector the note had then, and draft revisions
    are private to the people the draft is shared with. Users always see the revisions they wrote.
    """
    revisions = (
        NoteRevision.objects.filter(note=note)
        .prefetch_related(Prefetch("authors", queryset=CradleUser.objects.order_by("username")))
        .order_by("-created_at")
    )
    if user.is_admin:
        return revisions
    visible = _seen_by(user)
    if note.fleeting:
        visible |= Q(fleeting=True)
    return revisions.filter(visible)


def readable_revisions(user: CradleUser) -> QuerySet[NoteRevision]:
    """Revisions ``user`` may see, across every note they can read (``visible_revisions`` for all of them)."""
    revisions = NoteRevision.objects.filter(note__in=Note.objects.accessible(user).values("id"))
    if user.is_admin:
        return revisions
    return revisions.filter(_seen_by(user) | Q(note__fleeting=True, fleeting=True))


def revision_details_of(revisions: QuerySet[NoteRevision]) -> QuerySet:
    """The history event details (``revision_details``) pointing at each of ``revisions``, computed in the database."""
    return (
        revisions.prefetch_related(None)
        .annotate(
            event_details=Concat(
                Value('{"revision": "'), Cast("id", output_field=CharField()), Value('"}'), output_field=CharField()
            )
        )
        .values("event_details")
    )
