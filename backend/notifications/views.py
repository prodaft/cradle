"""Notification API views: list, detail, and unread count."""

from typing import cast
from uuid import UUID

from django.db import transaction
from django.db.models import Case, When
from drf_spectacular.utils import (
    OpenApiParameter,
    PolymorphicProxySerializer,
    extend_schema,
    extend_schema_view,
    inline_serializer,
)
from rest_framework import serializers, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from access.enums import AccessType
from access.exceptions import AccessChangeNotAllowedException, AccessErrorCodes
from access.models import Access
from core.exceptions import CoreErrorCodes
from core.openapi import PAGINATION_ERRORS, get_error_responses, pagination_parameters
from core.pagination import TotalPagesPagination
from core.validators import validate_bool_param
from teams.rules import can_set_user_access
from user.models import CradleUser

from .exceptions import NotificationErrorCodes
from .lookup import get_own_access_request, get_own_notification
from .managers import UNREAD
from .models import AccessRequestNotification, MessageNotification
from .serializers import (
    AccessGrantedNotificationSerializer,
    AccessRequestNotificationSerializer,
    DigestCompleteNotificationSerializer,
    DigestErrorNotificationSerializer,
    EnrichmentCompleteNotificationSerializer,
    EnrichmentErrorNotificationSerializer,
    GrantAccessSerializer,
    MessageNotificationSerializer,
    NewUserNotificationSerializer,
    NoteSharedNotificationSerializer,
    NotificationSerializer,
    ReportProcessingErrorNotificationSerializer,
    ReportRenderNotificationSerializer,
    TeamMembershipNotificationSerializer,
    UnreadNotificationsSerializer,
    UpdateNotificationSerializer,
)


@extend_schema_view(
    get=extend_schema(
        operation_id="notifications_list",
        summary="Fetch Notifications",
        description=(
            "Retrieve paginated notifications for the authenticated user, sorted with unread "
            "notifications first, then by newest to oldest. When ``unread_only`` is true, only unread "
            "rows are returned. Reading the list does not change read state; use "
            "``POST /notifications/mark-read/``."
        ),  # noqa: E501
        parameters=[
            *pagination_parameters(),
            OpenApiParameter(
                name="unread_only",
                type=bool,
                location=OpenApiParameter.QUERY,
                description="If true, return only unread notifications (``is_unread`` or ``is_marked_unread``).",
                required=False,
            ),
        ],
        responses={
            200: inline_serializer(
                name="PaginatedNotificationResponse",
                fields={
                    "page": serializers.IntegerField(help_text="Current page number"),
                    "count": serializers.IntegerField(help_text="Total number of items"),
                    "total_pages": serializers.IntegerField(help_text="Total number of pages"),
                    "results": PolymorphicProxySerializer(
                        component_name="Notification",
                        serializers=[
                            MessageNotificationSerializer,
                            AccessGrantedNotificationSerializer,
                            NewUserNotificationSerializer,
                            AccessRequestNotificationSerializer,
                            TeamMembershipNotificationSerializer,
                            NoteSharedNotificationSerializer,
                            ReportRenderNotificationSerializer,
                            ReportProcessingErrorNotificationSerializer,
                            EnrichmentCompleteNotificationSerializer,
                            EnrichmentErrorNotificationSerializer,
                            DigestCompleteNotificationSerializer,
                            DigestErrorNotificationSerializer,
                        ],
                        resource_type_field_name="type",
                        many=True,
                    ),
                },
            ),
            **get_error_responses(
                *PAGINATION_ERRORS,
                CoreErrorCodes.INVALID_REQUEST,
            ),
        },
    ),
)
class NotificationList(APIView):
    """List paginated notifications for the authenticated user."""

    pagination_class = TotalPagesPagination

    def get(self, request: Request) -> Response:
        """Return paginated notifications, unread first."""
        user = cast(CradleUser, request.user)
        unread_only = validate_bool_param(request.query_params.get("unread_only"), "unread_only")

        qs = MessageNotification.objects.filter(user=user)
        if unread_only:
            qs = qs.unread()

        notifications = (
            qs.select_related("new_user", "requesting_user", "entity", "denied_by")
            .annotate(
                is_unread_status=Case(
                    When(UNREAD, then=True),
                    default=False,
                )
            )
            .order_by("-is_unread_status", "-created_at")
        )

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(notifications, request)
        access_requests = [n for n in page if isinstance(n, AccessRequestNotification)]
        requester_access = Access.objects.effective_access_types((n.requesting_user, n.entity) for n in access_requests)
        serializer = NotificationSerializer(page, many=True, context={"requester_access": requester_access})
        return paginator.get_paginated_response(serializer.data)


class NotificationDetail(APIView):
    """Update a single notification (e.g. mark as unread)."""

    @extend_schema(
        summary="Update Notification",
        description="Update a notification's read/unread status by providing its ID.",  # noqa: E501
        request=UpdateNotificationSerializer,
        responses={
            204: {"description": "Notification updated successfully"},
            **get_error_responses(
                NotificationErrorCodes.NOTIFICATION_NOT_FOUND,
                include_validation_error=True,
            ),
        },
    )
    def patch(self, request: Request, notification_id: UUID) -> Response:
        """Update notification read/unread status."""
        notification = get_own_notification(cast(CradleUser, request.user), notification_id)
        serializer = UpdateNotificationSerializer(notification, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            serializer.save()
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    post=extend_schema(
        summary="Grant access request",
        description=(
            "Gives the requesting user of this access request notification direct access to its entity. It only "
            "raises access: when the user already has that access or more, nothing changes and the response is 409. "
            "The same rules apply as for setting a user's access to the entity."
        ),
        request=GrantAccessSerializer,
        responses={
            204: {"description": "Access granted"},
            **get_error_responses(
                NotificationErrorCodes.NOTIFICATION_NOT_FOUND,
                AccessErrorCodes.ACCESS_CHANGE_NOT_ALLOWED,
                AccessErrorCodes.ACCESS_ALREADY_GRANTED,
                include_validation_error=True,
            ),
        },
    )
)
class NotificationGrantAccess(APIView):
    def post(self, request: Request, notification_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        notification = get_own_access_request(user, notification_id)
        serializer = GrantAccessSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        access_type = serializer.validated_data["access_type"]
        if not can_set_user_access(user, notification.requesting_user, notification.entity, access_type):
            raise AccessChangeNotAllowedException(
                detail="You do not have permission to change this user's access for this entity."
            )
        notification.grant(access_type)
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    post=extend_schema(
        summary="Deny access request",
        description=(
            "Denies the access request this notification is about, for everyone it was sent to, and tells the "
            "requesting user. Anyone who may grant the requester read access to the entity may deny it. Denying a "
            "request that is already denied changes nothing; a requester who has the access they asked for by now "
            "cannot be denied. The requester may ask again later."
        ),
        request=None,
        responses={
            204: {"description": "Access request denied"},
            **get_error_responses(
                NotificationErrorCodes.NOTIFICATION_NOT_FOUND,
                AccessErrorCodes.ACCESS_CHANGE_NOT_ALLOWED,
                AccessErrorCodes.ACCESS_ALREADY_GRANTED,
            ),
        },
    )
)
class NotificationDenyAccess(APIView):
    def post(self, request: Request, notification_id: UUID) -> Response:
        user = cast(CradleUser, request.user)
        notification = get_own_access_request(user, notification_id)
        if not can_set_user_access(user, notification.requesting_user, notification.entity, AccessType.READ):
            raise AccessChangeNotAllowedException(detail="You do not have permission to deny this access request.")
        notification.deny(user)
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    post=extend_schema(
        summary="Mark notifications as read",
        description=(
            "Marks all of the authenticated user's unread notifications (``is_unread``) as read. "
            "Notifications the user explicitly marked unread (``is_marked_unread``) are left unchanged."
        ),
        request=None,
        responses={
            204: {"description": "Notifications marked as read"},
        },
    )
)
class NotificationMarkRead(APIView):
    """Mark the user's unread notifications as read."""

    def post(self, request: Request) -> Response:
        MessageNotification.objects.filter(user=cast(CradleUser, request.user), is_unread=True).update(is_unread=False)
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    get=extend_schema(
        summary="Unread Notifications Count",
        description="Retrieve the number of unread notifications for the authenticated user.",
        responses={
            200: UnreadNotificationsSerializer,
        },
    )
)
class NotificationUnread(APIView):
    """Return the count of unread notifications."""

    def get(self, request: Request) -> Response:
        """Return the number of unread notifications for the user."""
        count = MessageNotification.objects.filter(user=cast(CradleUser, request.user)).unread().count()
        return Response(UnreadNotificationsSerializer({"count": count}).data)
