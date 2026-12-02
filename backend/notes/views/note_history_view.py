"""Views for a note's history: its revisions (list, read, diff, restore) and recording that it was opened."""

from datetime import timedelta
from typing import cast
from uuid import UUID

from django.contrib.contenttypes.models import ContentType
from django.db import transaction
from django.utils import timezone
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes
from core.openapi import get_common_error_responses, get_error_responses, pagination_parameters
from core.pagination import TotalPagesPagination
from history.enums import EventType
from history.models import HistoryEvent
from user.authentication import CookieJWTAuthentication
from user.models import CradleUser

from ..exceptions import CannotEditNoteException, NotesErrorCodes, RevisionNotFoundException
from ..filters import NoteRevisionFilter
from ..lookup import get_readable_note
from ..models import Note, NoteRevision
from ..revisions import unified_diff, visible_revisions
from ..serializers import (
    NoteEditSerializer,
    NoteRetrieveSerializer,
    NoteRevisionDetailSerializer,
    NoteRevisionDiffSerializer,
    NoteRevisionSerializer,
)

REVISION_ERRORS = (NotesErrorCodes.NOTE_NOT_FOUND, NotesErrorCodes.REVISION_NOT_FOUND)

OPEN_LOG_INTERVAL = timedelta(minutes=30)


def get_visible_revision(note: Note, user: CradleUser, revision_id: UUID | str) -> NoteRevision:
    """Return the revision of ``note`` with this id if ``user`` may see it, raising otherwise."""
    revision = visible_revisions(note, user).filter(id=revision_id).first()
    if revision is None:
        raise RevisionNotFoundException()
    return revision


@extend_schema_view(
    get=extend_schema(
        summary="List note revisions",
        description=(
            "Returns the versions of a note, newest first, optionally filtered by author, draft state, save date "
            "or content. Saves close together are merged into one revision, which lists everyone whose saves it "
            "holds. Revisions that linked entities the user cannot access, and other users' draft revisions of a "
            "published note, are left out."
        ),
        parameters=pagination_parameters(),
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(NoteRevisionSerializer),
            **get_error_responses(
                NotesErrorCodes.NOTE_NOT_FOUND,
                CoreErrorCodes.INVALID_PAGE_SIZE,
                CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
            ),
            **get_common_error_responses(),
        },
    )
)
class NoteRevisionList(ListAPIView):
    """List the revisions of a note the user can read."""

    serializer_class = NoteRevisionSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = NoteRevisionFilter
    pagination_class = TotalPagesPagination

    authentication_classes = [CookieJWTAuthentication]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return NoteRevision.objects.none()

        user = cast(CradleUser, self.request.user)
        self.note = get_readable_note(user, self.kwargs["note_id"])
        return visible_revisions(self.note, user)


@extend_schema_view(
    get=extend_schema(
        summary="Get a note revision",
        description="Returns one version of a note with its full content.",
        responses={
            200: NoteRevisionDetailSerializer,
            **get_error_responses(*REVISION_ERRORS),
            **get_common_error_responses(),
        },
    )
)
class NoteRevisionDetail(APIView):
    """Retrieve one revision of a note."""

    authentication_classes = [CookieJWTAuthentication]

    def get(self, request: Request, note_id: UUID, revision_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        revision = get_visible_revision(get_readable_note(user, note_id), user, revision_id)
        return Response(NoteRevisionDetailSerializer(revision).data, status=status.HTTP_200_OK)


@extend_schema_view(
    get=extend_schema(
        summary="Diff a note revision",
        description=(
            "Returns a unified diff (git format) leading to the revision. Without ``base``, it starts from the "
            "previous revision the user can see, or from an empty note if there is none."
        ),
        parameters=[
            OpenApiParameter(
                name="base",
                type=OpenApiTypes.UUID,
                location=OpenApiParameter.QUERY,
                required=False,
                description="Revision to diff from instead of the previous one",
            ),
        ],
        responses={
            200: NoteRevisionDiffSerializer,
            **get_error_responses(*REVISION_ERRORS, include_validation_error=True),
            **get_common_error_responses(),
        },
    )
)
class NoteRevisionDiff(APIView):
    """Diff one revision of a note against another, or against the one before it."""

    authentication_classes = [CookieJWTAuthentication]

    def get(self, request: Request, note_id: UUID, revision_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        note = get_readable_note(user, note_id)
        revision = get_visible_revision(note, user, revision_id)

        base_id = request.query_params.get("base")
        if base_id:
            try:
                base = get_visible_revision(note, user, UUID(base_id))
            except ValueError:
                raise ValidationError({"base": "Must be a revision id."})
        else:
            # The parent, unless the user may not see it.
            base = visible_revisions(note, user).filter(created_at__lt=revision.created_at).first()

        data = {
            "base": base.id if base else None,
            "diff": unified_diff(base.content if base else None, revision.content),
        }
        return Response(NoteRevisionDiffSerializer(data).data, status=status.HTTP_200_OK)


@extend_schema_view(
    post=extend_schema(
        summary="Restore a note revision",
        description=(
            "Replaces the note's content with the revision's, as a regular edit by the user that starts a new "
            "revision. Requires note write permission. Published notes are reprocessed as on any edit."
        ),
        request=None,
        responses={
            200: NoteRetrieveSerializer,
            **get_error_responses(*REVISION_ERRORS, NotesErrorCodes.CANNOT_EDIT_NOTE, include_validation_error=True),
            **get_common_error_responses(),
        },
    )
)
class NoteRevisionRestore(APIView):
    """Restore a note to one of its revisions."""

    authentication_classes = [CookieJWTAuthentication]

    def post(self, request: Request, note_id: UUID, revision_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        note = get_readable_note(user, note_id)
        if not note.has_write_access(user):
            raise CannotEditNoteException(detail="You do not have permission to edit this note.")
        revision = get_visible_revision(note, user, revision_id)

        with transaction.atomic():
            current = Note.objects.select_for_update().get(id=note.id)
            serializer = NoteEditSerializer(
                current, data={"content": revision.content}, context={"request": request, "restore": True}
            )
            serializer.is_valid(raise_exception=True)
            note = serializer.save()
        return Response(NoteRetrieveSerializer(note, context={"request": request}).data, status=status.HTTP_200_OK)


@extend_schema_view(
    post=extend_schema(
        summary="Record that a note was opened",
        description=(
            "Called when the user opens a published note; shown in the note's history to everyone who can read it. "
            "An open within 30 minutes of the user's last recorded one, and opening a draft, record nothing."
        ),
        request=None,
        responses={
            204: None,
            **get_error_responses(NotesErrorCodes.NOTE_NOT_FOUND),
            **get_common_error_responses(),
        },
    )
)
class NoteOpen(APIView):
    """Record that the user opened a note."""

    authentication_classes = [CookieJWTAuthentication]

    def post(self, request: Request, note_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        note = get_readable_note(user, note_id)
        recent = HistoryEvent.objects.filter(
            content_type=ContentType.objects.get_for_model(Note),
            object_id=str(note.id),
            user=user,
            type=EventType.FETCH,
            created_at__gte=timezone.now() - OPEN_LOG_INTERVAL,
        )
        if not note.fleeting and not recent.exists():
            note.log_fetch(user)
        return Response(status=status.HTTP_204_NO_CONTENT)
