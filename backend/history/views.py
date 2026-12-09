"""History API views."""

from typing import cast
from uuid import UUID

from django.contrib.contenttypes.models import ContentType
from django.contrib.contenttypes.prefetch import GenericPrefetch
from django.db.models import CharField, Exists, OuterRef, Q, QuerySet
from django.db.models.functions import Cast
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework.exceptions import PermissionDenied
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated

from core.exceptions import CoreErrorCodes
from core.openapi import get_error_responses, pagination_parameters
from core.pagination import TotalPagesPagination
from entries.exceptions import EntriesErrorCodes, EntryNotFoundException
from entries.lookup import get_readable_entry
from entries.models import Entry
from notes.exceptions import NoteNotFoundException, NotesErrorCodes
from notes.lookup import get_readable_note
from notes.models import Note, NoteRevision
from notes.revisions import (
    FLEETING_OPEN_DETAILS,
    readable_revisions,
    revision_details_of,
    revision_id_from_details,
    visible_revisions,
)
from user.models import CradleUser

from .enums import EventType
from .filters import HistoryEventFilter
from .models import HistoryEvent
from .serializers import HISTORY_PAGE_RESPONSE, HistoryEventSerializer


@extend_schema_view(
    get=extend_schema(
        summary="List history",
        description=(
            "Returns a paginated and filtered list of history events. Admins see everything. Other users see one "
            "entry's or note's history (``content_type`` entry or note with its ``object_id``) when they can read "
            "it, or their own actions (``user`` set to their username), and only events about notes and entries "
            "they can read: a note's creation or edit only when they may see the version it made, an open of a "
            "note while it was a draft and a change to whom a draft is shared with only while the note is still a "
            "draft or to whoever did it, and a copy only when its source passes too. "
            "Omits rows that are the ``src_event`` of another row (propagation source only); "
            "the propagated copy is listed instead. With ``object_id``, every event of that object is listed; "
            "with ``user`` (and no object), the user's original events are listed instead of their copies."
        ),
        parameters=pagination_parameters(),
        responses={
            200: HISTORY_PAGE_RESPONSE,
            **get_error_responses(
                CoreErrorCodes.INVALID_PAGE_SIZE,
                CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
                EntriesErrorCodes.ENTRY_NOT_FOUND,
                NotesErrorCodes.NOTE_NOT_FOUND,
            ),
        },
    ),
)
class HistoryListView(ListAPIView):
    """List history events with filtering and pagination; non-admins only for what they can read."""

    serializer_class = HistoryEventSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = HistoryEventFilter
    pagination_class = TotalPagesPagination

    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        entries = Entry._base_manager.select_related("entry_class")
        notes = Note.objects.only("id", "title")
        qs = HistoryEvent.objects.select_related(
            "user", "content_type", "src_event", "src_event__user", "src_event__content_type"
        ).prefetch_related(
            GenericPrefetch("content_object", [entries, notes]),
            GenericPrefetch("src_event__content_object", [entries, notes]),
        )
        if getattr(self, "swagger_fake_view", False):
            return qs
        user = cast(CradleUser, self.request.user)
        note = None if user.is_admin else check_scope(user, self.request.query_params)
        if self.request.query_params.get("object_id"):
            # One object's history shows everything recorded on it; its own events are not duplicates there.
            listed = qs
        elif self.request.query_params.get("user"):
            # A user's history is what they did: the original events, not the copies on linked objects.
            listed = qs.filter(src_event__isnull=True)
        else:
            has_propagated_copy = HistoryEvent.objects.filter(src_event_id=OuterRef("pk"))
            listed = qs.filter(~Exists(has_propagated_copy))
        return listed if user.is_admin else readable_events(user, listed, note)

    def list(self, request, *args, **kwargs):
        page = self.paginate_queryset(self.filter_queryset(self.get_queryset()))
        # Line counts of the note revisions the page's events (or their sources) point at, in one query.
        revision_ids = {
            revision_id_from_details(event.details)
            for listed in page
            for event in (listed, listed.src_event)
            if event is not None
        } - {None}
        changes = {
            str(revision_id): {"added": added, "removed": removed}
            for revision_id, added, removed in NoteRevision.objects.filter(id__in=revision_ids).values_list(
                "id", "lines_added", "lines_removed"
            )
        }
        context = {
            **self.get_serializer_context(),
            "revision_changes": changes,
            "first_revisions": first_revisions(
                event for listed in page for event in (listed, listed.src_event) if event
            ),
        }
        return self.get_paginated_response(HistoryEventSerializer(page, many=True, context=context).data)


def first_revisions(events) -> dict[str, str]:
    """Map the note edits among ``events`` that made a note's first revision without pointing at it.

    Notes that existed before revisions were given a first revision holding their content then (notes migration
    0035), while their create and edit events kept diff-match-patch patches. The last such event of a note made
    that content, so it maps to the first revision and can mark or restore it; older ones have no revision.
    Returns event id → revision id.
    """
    note_type = ContentType.objects.get_for_model(Note)
    patched = [
        event
        for event in events
        if event.content_type_id == note_type.id
        and event.type in (EventType.CREATE, EventType.EDIT)
        and (event.details or "").startswith("@@ -")
    ]
    if not patched:
        return {}
    note_ids = {event.object_id for event in patched}
    last_patched = set(
        HistoryEvent.objects.filter(
            content_type=note_type,
            object_id__in=note_ids,
            type__in=[EventType.CREATE, EventType.EDIT],
            details__startswith="@@ -",
        )
        .order_by("object_id", "-created_at")
        .distinct("object_id")
        .values_list("id", flat=True)
    )
    first = {
        str(note_id): str(revision_id)
        for note_id, revision_id in NoteRevision.objects.filter(note_id__in=note_ids)
        .order_by("note_id", "created_at")
        .distinct("note_id")
        .values_list("note_id", "id")
    }
    return {
        str(event.id): first[event.object_id]
        for event in patched
        if event.id in last_patched and event.object_id in first
    }


def check_scope(user: CradleUser, params) -> Note | None:
    """Allow a non-admin only one entry's or note's history, when they can read it, or their own actions.

    Returns the note whose history is asked for, if it is one.
    """
    object_id = params.get("object_id")
    if not object_id:
        if params.get("user") != user.username:
            raise PermissionDenied("Only admins can list history beyond one entry or note, or their own actions.")
        return None
    content_type = (params.get("content_type") or "").lower()
    if content_type == "entry":
        try:
            get_readable_entry(user, int(object_id))
        except ValueError:
            raise EntryNotFoundException(detail="That entry could not be found.") from None
        return None
    if content_type == "note":
        try:
            return get_readable_note(user, UUID(object_id))
        except ValueError:
            raise NoteNotFoundException(detail="That note could not be found.") from None
    raise PermissionDenied("Only admins can see the history of this kind of object.")


def readable_events(
    user: CradleUser, events: QuerySet[HistoryEvent], note: Note | None = None
) -> QuerySet[HistoryEvent]:
    """The ``events`` a non-admin may see.

    Each must be about a note or entry they can read, or about themselves. A note's creation or edit must point
    at a version they may see, since an old version can link entities the note no longer does; older events
    that hold a patch instead are left out for the same reason. Like a draft's versions, an open of a note
    while it was a draft, and a change to whom a draft is shared with, show only while the note is still a
    draft, or to whoever did it. A copy on a linked object needs its source event to pass too. ``note``,
    already checked as readable, counts as readable even while its access vector lags behind (see
    ``get_readable_note``).
    """
    note_type, entry_type, user_type = (ContentType.objects.get_for_model(model) for model in (Note, Entry, CradleUser))
    notes = Note.objects.accessible(user).annotate(key=Cast("pk", output_field=CharField())).values("key")
    fleeting_notes = notes.filter(fleeting=True)
    entries = Entry.objects.readable(user).annotate(key=Cast("pk", output_field=CharField())).values("key")
    revisions = [revision_details_of(readable_revisions(user))]
    if note is not None:
        revisions.append(revision_details_of(visible_revisions(note, user)))

    def readable(prefix: str) -> Q:
        def where(**lookups) -> Q:
            return Q(**{prefix + name: value for name, value in lookups.items()})

        about = (
            where(content_type=note_type, object_id__in=notes)
            | where(content_type=entry_type, object_id__in=entries)
            | where(content_type=user_type, object_id=str(user.pk))
        )
        if note is not None:
            about |= where(content_type=note_type, object_id=str(note.id))
        seen_version = Q()
        for details in revisions:
            seen_version |= where(details__in=details)
        unseen_version = where(content_type=note_type, type__in=[EventType.CREATE, EventType.EDIT]) & ~seen_version
        return about & ~unseen_version

    fleeting_activity = Q(type=EventType.FETCH, details=FLEETING_OPEN_DETAILS) | Q(type=EventType.SHARE)
    unseen_fleeting_activity = (
        Q(content_type=note_type) & fleeting_activity & ~Q(user=user) & ~Q(object_id__in=fleeting_notes)
    )
    return events.filter(
        readable("") & ~unseen_fleeting_activity & (Q(src_event__isnull=True) | readable("src_event__"))
    )
