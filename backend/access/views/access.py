"""Views for listing user and entity access privileges (admin only)."""

from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated

from core.exceptions import CoreErrorCodes
from core.openapi import PAGINATION_ERRORS, get_error_responses, pagination_parameters, search_parameter
from core.pagination import TotalPagesPagination
from core.validators import validate_choice_param
from entries.exceptions import EntriesErrorCodes
from entries.models import Entry
from teams.permissions import CanViewEntityAccess
from user.exceptions import UserErrorCodes, UserNotFoundException
from user.models import CradleUser
from user.permissions import HasAdminRole

from ..entity_access_rows import build_entity_access_user_rows
from ..enums import AccessType
from ..models import Access
from ..serializers import AccessEntitySerializer, AccessUserSerializer


def access_parameter() -> OpenApiParameter:
    """The ``access`` query parameter shared by both access lists."""
    return OpenApiParameter(
        name="access",
        type=str,
        location=OpenApiParameter.QUERY,
        description="Only rows whose effective access (strongest of direct, teams and public) is this",
        required=False,
        enum=list(AccessType.values),
    )


def validate_access(value: str | None) -> str | None:
    """Parse the ``access`` query parameter (None when absent)."""
    return validate_choice_param(value, list(AccessType.values), param_name="access")


@extend_schema_view(
    get=extend_schema(
        summary="Get user access privileges",
        description="Returns a list of all entities with their access types for a specific user. Only available to admin users.",  # noqa: E501
        parameters=[
            *pagination_parameters(),
            access_parameter(),
            search_parameter("Search entities by name or description, or by numeric id."),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(AccessEntitySerializer),
            **get_error_responses(
                UserErrorCodes.USER_NOT_FOUND,
                *PAGINATION_ERRORS,
                CoreErrorCodes.INVALID_REQUEST,
                include_validation_error=True,
            ),
        },
    )
)
class UserAccessList(ListAPIView):
    """List entities and their access types for a given user (admin only)."""

    permission_classes = [IsAuthenticated, HasAdminRole]
    serializer_class = AccessEntitySerializer
    pagination_class = TotalPagesPagination

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Entry.entities.none()
        user_id = self.kwargs["user_id"]
        try:
            self._access_user = CradleUser.objects.get(id=user_id)
        except CradleUser.DoesNotExist:
            raise UserNotFoundException(detail="That user could not be found.")
        access = validate_access(self.request.query_params.get("access"))
        accesses = Access.objects.get_accesses(self._access_user.id, self.request.query_params.get("search"))
        if not access:
            return accesses
        if self._access_user.is_admin:
            return accesses if access == AccessType.READ_WRITE else accesses.none()
        return accesses.filter(effective_access_type=access)

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context["is_admin"] = getattr(self, "_access_user", None) and self._access_user.is_admin
        return context


@extend_schema_view(
    get=extend_schema(
        summary="Get entity access privileges",
        description="Returns a list of all users with their access types for a specific entity. Available to managers and the leads of the entity's owning team.",  # noqa: E501
        parameters=[
            access_parameter(),
            search_parameter("Search users by username, or by user ID."),
            *pagination_parameters(),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(AccessUserSerializer),
            **get_error_responses(
                EntriesErrorCodes.ENTITY_NOT_FOUND,
                *PAGINATION_ERRORS,
                CoreErrorCodes.INVALID_REQUEST,
                include_validation_error=True,
            ),
        },
    )
)
class EntityAccessList(ListAPIView):
    """List users and their access types for a given entity (managers and owning-team leads)."""

    permission_classes = [IsAuthenticated, CanViewEntityAccess]
    pagination_class = TotalPagesPagination
    serializer_class = AccessUserSerializer

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return []
        access = validate_access(self.request.query_params.get("access"))
        rows = build_entity_access_user_rows(self.kwargs["entity_id"], self.request.query_params.get("search"))
        if access:
            rows = [row for row in rows if row["effective_access_type"] == access]
        return rows
