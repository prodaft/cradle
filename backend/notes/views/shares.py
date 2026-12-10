"""Views for sharing a fleeting note through secret links, and managing who joined."""

from typing import cast
from uuid import UUID

from django.db import transaction
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from access.enums import AccessType
from core.openapi import get_error_responses
from management.settings import system_settings
from notifications.models import NoteSharedNotification
from user.exceptions import UserErrorCodes, UserNotFoundException
from user.models import CradleUser

from ..exceptions import (
    CannotEditNoteException,
    NoteNotFleetingException,
    NoteNotFoundException,
    NotesErrorCodes,
    ShareLinkNotFoundException,
    SharingDisabledException,
)
from ..models import Note, NoteShare
from ..serializers import (
    NoteShareJoinSerializer,
    NoteShareLinkSerializer,
    NoteShareSerializer,
    NoteShareUpdateSerializer,
)

SHARE_ERRORS = (
    NotesErrorCodes.SHARING_DISABLED,
    NotesErrorCodes.NOTE_NOT_FOUND,
    NotesErrorCodes.NOTE_NOT_FLEETING,
    NotesErrorCodes.CANNOT_EDIT_NOTE,
)


def require_sharing() -> None:
    """Raise if note sharing is turned off in the system settings."""
    if not system_settings.notes.allow_sharing:
        raise SharingDisabledException()


def get_shareable_note(user: CradleUser, note_id: UUID, lock: bool = False) -> Note:
    """Return the fleeting note ``user`` wrote; raise if sharing is off or it is missing, published or someone else's."""
    require_sharing()
    notes = Note.objects.select_for_update() if lock else Note.objects
    note = notes.filter(id=note_id).first()
    if note is None or not note.has_read_access(user):
        raise NoteNotFoundException(detail="That note could not be found.")
    if not note.fleeting:
        raise NoteNotFleetingException()
    if note.author_id != user.id:
        raise CannotEditNoteException(detail="Only the author can share this note.")
    return note


@extend_schema_view(
    get=extend_schema(
        summary="List users a fleeting note is shared with",
        description="Returns the users the note is shared with and their access. Only available to the note's author.",
        responses={
            200: NoteShareSerializer(many=True),
            **get_error_responses(*SHARE_ERRORS),
        },
    )
)
class NoteShareList(APIView):
    """List the shares of a fleeting note."""

    def get(self, request: Request, note_id: UUID) -> Response:
        note = get_shareable_note(cast(CradleUser, request.user), note_id)
        shares = note.shares.select_related("user").order_by("user__username")
        return Response(NoteShareSerializer(shares, many=True).data, status=status.HTTP_200_OK)


@extend_schema_view(
    get=extend_schema(
        summary="List the share links of a fleeting note",
        description="Returns the note's active share links. Only available to the note's author.",
        responses={
            200: NoteShareLinkSerializer(many=True),
            **get_error_responses(*SHARE_ERRORS),
        },
    ),
    post=extend_schema(
        summary="Create a share link for a fleeting note",
        description=(
            "Creates a secret link that gives whoever opens it read or read-write access to the note. Sharing works "
            "through links so authors never browse the user list. Only available to the note's author."
        ),
        request=NoteShareLinkSerializer,
        responses={
            201: NoteShareLinkSerializer,
            **get_error_responses(*SHARE_ERRORS, include_validation_error=True),
        },
    ),
)
class NoteShareLinkList(APIView):
    """List or create the share links of a fleeting note."""

    serializer_class = NoteShareLinkSerializer

    def get(self, request: Request, note_id: UUID) -> Response:
        note = get_shareable_note(cast(CradleUser, request.user), note_id)
        links = note.share_links.order_by("created_at")
        return Response(NoteShareLinkSerializer(links, many=True).data, status=status.HTTP_200_OK)

    def post(self, request: Request, note_id: UUID) -> Response:
        serializer = NoteShareLinkSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            # The lock keeps a concurrent publish from leaving a link on a published note.
            user = cast(CradleUser, request.user)
            note = get_shareable_note(user, note_id, lock=True)
            link = serializer.save(note=note)
            note.log_share(user, f"created a {link.access_type} share link")
        return Response(NoteShareLinkSerializer(link).data, status=status.HTTP_201_CREATED)


@extend_schema_view(
    delete=extend_schema(
        summary="Revoke a share link of a fleeting note",
        description=(
            "Deletes the link so it can no longer be used. Users who already joined through it keep their access; "
            "remove them from the note's shares to revoke it. Only available to the note's author."
        ),
        responses={
            204: None,
            **get_error_responses(*SHARE_ERRORS, NotesErrorCodes.SHARE_LINK_NOT_FOUND),
        },
    )
)
class NoteShareLinkDetail(APIView):
    """Revoke a share link of a fleeting note."""

    def delete(self, request: Request, note_id: UUID, link_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        with transaction.atomic():
            note = get_shareable_note(user, note_id, lock=True)
            link = note.share_links.filter(id=link_id).first()
            if link is None:
                raise ShareLinkNotFoundException()
            link.delete()
            note.log_share(user, f"revoked a {link.access_type} share link")
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    post=extend_schema(
        summary="Join a fleeting note through a share link",
        description=(
            "Gives the caller the access the link grants. Access is only ever raised: joining through a read link "
            "keeps an existing read-write share. The author is notified. An unknown, revoked or published note's "
            "link all return the same not-found error."
        ),
        request=NoteShareJoinSerializer,
        responses={
            200: NoteShareUpdateSerializer,
            **get_error_responses(
                NotesErrorCodes.SHARING_DISABLED, NotesErrorCodes.SHARE_LINK_NOT_FOUND, include_validation_error=True
            ),
        },
    )
)
class NoteShareJoin(APIView):
    """Redeem a share link of a fleeting note."""

    serializer_class = NoteShareJoinSerializer

    def post(self, request: Request, note_id: UUID) -> Response:
        require_sharing()
        user = cast(CradleUser, request.user)
        serializer = NoteShareJoinSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        with transaction.atomic():
            note = Note.objects.select_for_update().filter(id=note_id, fleeting=True).first()
            link = note and note.share_links.filter(token=serializer.validated_data["token"]).first()
            if note is None or link is None:
                raise ShareLinkNotFoundException()
            if note.author_id == user.id:
                return Response({"access_type": AccessType.READ_WRITE}, status=status.HTTP_200_OK)

            share = NoteShare.objects.filter(note=note, user=user).first()
            if share is not None and (
                share.access_type == AccessType.READ_WRITE or share.access_type == link.access_type
            ):
                return Response({"access_type": share.access_type}, status=status.HTTP_200_OK)

            NoteShare.objects.update_or_create(note=note, user=user, defaults={"access_type": link.access_type})
            note.log_share(user, f"joined through a {link.access_type} share link")
            title = note.title or "Untitled"
            label = str(AccessType(link.access_type).label)
            NoteSharedNotification.objects.create(
                user=note.author,
                note=note,
                message=f'{user.username} joined your note "{title}" through a share link ({label}).',
            )

        return Response({"access_type": link.access_type}, status=status.HTTP_200_OK)


@extend_schema_view(
    put=extend_schema(
        summary="Change or remove a user's share of a fleeting note",
        description=(
            "Changes the access of a user the note is already shared with (they joined through a share link), or "
            "stops sharing it with them with `none`. Read-write lets them edit the note and upload files to it; "
            "deleting, publishing and sharing stay with the author. Publishing the note removes its shares. Only "
            "available to the note's author."
        ),
        request=NoteShareUpdateSerializer,
        responses={
            200: NoteShareUpdateSerializer,
            **get_error_responses(*SHARE_ERRORS, UserErrorCodes.USER_NOT_FOUND, include_validation_error=True),
        },
    )
)
class NoteShareDetail(APIView):
    """Change or remove an existing share of a fleeting note."""

    serializer_class = NoteShareUpdateSerializer

    def put(self, request: Request, note_id: UUID, user_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        serializer = NoteShareUpdateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        access_type = serializer.validated_data["access_type"]

        with transaction.atomic():
            note = get_shareable_note(user, note_id, lock=True)
            share = note.shares.select_related("user").filter(user_id=user_id).first()
            if share is None:
                raise UserNotFoundException(detail="This note is not shared with that user.")

            if access_type == AccessType.NONE:
                share.delete()
                note.log_share(user, f"stopped sharing with {share.user.username}")
            elif share.access_type != access_type:
                share.access_type = access_type
                share.save(update_fields=["access_type"])
                note.log_share(user, f"changed {share.user.username}'s access to {access_type}")
                title = note.title or "Untitled"
                label = str(AccessType(access_type).label)
                NoteSharedNotification.objects.create(
                    user=share.user,
                    note=note,
                    message=f'{user.username} changed your access to the note "{title}" ({label}).',
                )

        return Response({"access_type": access_type}, status=status.HTTP_200_OK)
