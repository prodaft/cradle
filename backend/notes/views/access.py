"""View for requesting access to the sources/cases of a restricted note."""

from typing import cast
from uuid import UUID

from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework.request import Request
from rest_framework.response import Response

from access.enums import AccessType
from access.views.request_access import AccessRequestView
from core.openapi import get_error_responses
from user.models import CradleUser

from ..exceptions import NoteNotFoundException, NotesErrorCodes
from ..models import Note


@extend_schema_view(
    post=extend_schema(
        summary="Request access to a note",
        description=(
            "Requests access to the sources/cases of a published note the user cannot read. For each of those "
            "entities, the same users as for an entity access request are notified; the requester is not told which "
            "entities they are. Only available when restricted note search is enabled. If the user can already read the "
            "note or nobody can grant access (a note without entities is readable only by its author), nothing is sent "
            "and the response is 200 with a detail saying why. Asking again while earlier requests are unread sends "
            "nothing new but answers like the first request."
        ),
        request=None,
        responses={
            200: {"description": "Nothing was sent; the detail says why"},
            201: {"description": "Access request sent"},
            **get_error_responses(NotesErrorCodes.NOTE_NOT_FOUND),
        },
    )
)
class RequestNoteAccess(AccessRequestView):
    """Request access to the entities of a restricted note; notifies users who can grant it."""

    def post(self, request: Request, note_id: UUID) -> Response:
        """Request access to a restricted note's entities. See schema."""
        user = cast(CradleUser, request.user)
        note = Note.objects.non_fleeting().filter(id=note_id).first()
        if note is None or not (user.is_admin or user.can_see_restricted_notes):
            raise NoteNotFoundException(detail="That note could not be found.")

        has_access_detail = "You can already read this note."
        if note.has_read_access(user):
            return self.nothing_sent(has_access_detail)

        entities = note.entries.is_entity()
        if not entities.exists():
            return self.nothing_sent("Only the author can read this note.")

        label = note.title or str(note.id)
        return self.send_request(
            user,
            entities,
            {AccessType.READ, AccessType.READ_WRITE},
            lambda entity: f'User {user.username} has requested access for entity {entity.name} to read note "{label}"',
            has_access_detail,
        )
