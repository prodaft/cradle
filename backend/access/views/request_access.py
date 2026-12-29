"""Views for requesting access to entities, and the base classes of every access request view."""

from collections.abc import Callable
from typing import cast

from django.db.models import QuerySet
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.openapi import get_error_responses
from core.throttling import AccessRequestRateThrottle
from entries.exceptions import EntityNotFoundException, EntriesErrorCodes
from entries.models import Entry
from notifications.models import AccessRequestNotification
from user.models import CradleUser

from ..enums import AccessRequestOutcome, AccessType
from ..serializers import RequestAccessSerializer, RequestEntitiesAccessSerializer


class AccessRequestView(APIView):
    """Base of the access request views: 201 when the request was sent, otherwise 200 saying why nothing was sent.

    A repeat of a request that is still unread answers like the first one, so it reveals nothing about earlier
    requests, such as a restricted note's hidden entities.
    """

    throttle_classes = [AccessRequestRateThrottle]

    def send_request(
        self,
        user: CradleUser,
        entities: QuerySet[Entry],
        access_types: set[AccessType],
        message: Callable[[Entry], str],
        has_access_detail: str,
    ) -> Response:
        """Ask for ``access_types`` to ``entities`` (see ``AccessRequestNotification.request_access``).

        Args:
            has_access_detail: The detail when the user already has that access.
        """
        outcome = AccessRequestNotification.request_access(user, entities, access_types, message)
        if outcome in (AccessRequestOutcome.SENT, AccessRequestOutcome.ALREADY_REQUESTED):
            return Response({"detail": "Access request sent."}, status=status.HTTP_201_CREATED)
        if outcome is AccessRequestOutcome.NO_GRANTERS:
            return self.nothing_sent("Nobody can grant this access yet.")
        return self.nothing_sent(has_access_detail)

    @staticmethod
    def nothing_sent(detail: str) -> Response:
        """200 with ``detail`` saying why no request was sent."""
        return Response({"detail": detail}, status=status.HTTP_200_OK)


class EntityAccessRequestView(AccessRequestView):
    """Base of the views that ask for read-write access to entities."""

    def request_read_write(self, user: CradleUser, entities: QuerySet[Entry], target: str) -> Response:
        """Ask for read-write access to ``entities``, called ``target`` in the detail when the user already has it."""
        return self.send_request(
            user,
            entities,
            {AccessType.READ_WRITE},
            lambda entity: f"User {user.username} has requested access for entity {entity.name}",
            f"You already have read-write access to {target}.",
        )


@extend_schema_view(
    post=extend_schema(
        summary="Request access to entity",
        description="Allows a user to request access for an entity. The leads of the entity's owning team are notified (admins if it has none); for an entity without an owning team, all admins and managers are. If the user already has read-write access or nobody can grant access, nothing is sent and the response is 200 with a detail saying why. Asking again while the earlier request is unread sends nothing new but answers like the first request.",  # noqa: E501
        parameters=[
            OpenApiParameter(
                name="subtype",
                type=str,
                location=OpenApiParameter.QUERY,
                description="Optional subtype/entry class ID to filter entity by",
                required=False,
            ),
        ],
        responses={
            200: {"description": "Nothing was sent; the detail says why"},
            201: {"description": "Access request sent"},
            **get_error_responses(
                EntriesErrorCodes.ENTITY_NOT_FOUND,
                include_validation_error=True,
            ),
        },
    )
)
class RequestAccess(EntityAccessRequestView):
    """Request access to an entity; notifies the users who decide on it (see ``access_request_recipients``)."""

    serializer_class = RequestAccessSerializer

    def post(self, request: Request, entity_id: int) -> Response:
        """Request access to an entity. See schema."""
        serializer = self.serializer_class(
            data={"entity_id": entity_id, "subtype": request.query_params.get("subtype")}
        )
        serializer.is_valid(raise_exception=True)

        user: CradleUser = cast(CradleUser, request.user)
        subtype = serializer.validated_data.get("subtype")

        try:
            if subtype:
                entity = Entry.entities.get(id=entity_id, entry_class_id=subtype)
            else:
                entity = Entry.entities.get(id=entity_id)
        except Entry.DoesNotExist:
            raise EntityNotFoundException(detail="That entity could not be found.")

        return self.request_read_write(user, Entry.entities.filter(id=entity.id), "this entity")


@extend_schema_view(
    post=extend_schema(
        operation_id="entities_access_requests_bulk_create",
        summary="Request access to several entities",
        description=(
            "Requests access to several entities at once, notifying the same users as a single request. Each of them "
            "gets one email listing the entities; entities the user already has read-write access to, or whose "
            "request the recipient has not read yet, are skipped. When the user already has access to all of them or "
            "nobody can grant it, the response is 200 with a detail saying why."
        ),
        request=RequestEntitiesAccessSerializer,
        responses={
            200: {"description": "Nothing was sent; the detail says why"},
            201: {"description": "Access request sent"},
            **get_error_responses(EntriesErrorCodes.ENTITY_NOT_FOUND, include_validation_error=True),
        },
    )
)
class RequestEntitiesAccess(EntityAccessRequestView):
    """Request access to several entities in one go."""

    serializer_class = RequestEntitiesAccessSerializer

    def post(self, request: Request) -> Response:
        serializer = self.serializer_class(data=request.data)
        serializer.is_valid(raise_exception=True)
        entity_ids = set(serializer.validated_data["entity_ids"])

        entities = Entry.entities.filter(id__in=entity_ids)
        if entities.count() != len(entity_ids):
            raise EntityNotFoundException(detail="Some of those entities could not be found.")

        target = "this entity" if len(entity_ids) == 1 else "these entities"
        return self.request_read_write(cast(CradleUser, request.user), entities, target)
