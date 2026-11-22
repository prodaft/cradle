"""Event log API views."""

from django.contrib.contenttypes.prefetch import GenericPrefetch
from django.db.models import Exists, OuterRef
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework.generics import ListAPIView
from rest_framework.permissions import IsAuthenticated

from core.exceptions import CoreErrorCodes
from core.openapi import get_common_error_responses, get_error_responses
from core.pagination import TotalPagesPagination
from entries.models import Entry
from user.authentication import CookieJWTAuthentication
from user.permissions import HasAdminRole

from .filters import EventLogFilter
from .models import EventLog
from .serializers import EVENT_LOG_PAGE_RESPONSE, EventLogSerializer


@extend_schema_view(
    get=extend_schema(
        summary="List event logs",
        description=(
            "Returns a paginated and filtered list of event logs. Only available to admin users. "
            "Omits log rows that are the ``src_log`` of another row (propagation source only); "
            "the propagated copy is listed instead."
        ),
        responses={
            200: EVENT_LOG_PAGE_RESPONSE,
            **get_error_responses(
                CoreErrorCodes.INVALID_PAGE_SIZE,
                CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
            ),
            **get_common_error_responses(),
        },
    ),
)
class EventLogListView(ListAPIView):
    """List event logs with filtering and pagination. Admin only."""

    serializer_class = EventLogSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = EventLogFilter
    pagination_class = TotalPagesPagination

    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsAuthenticated, HasAdminRole]

    def get_queryset(self):
        entries = Entry._base_manager.select_related("entry_class")
        qs = EventLog.objects.select_related(
            "user", "content_type", "src_log", "src_log__user", "src_log__content_type"
        ).prefetch_related(
            GenericPrefetch("content_object", [entries]),
            GenericPrefetch("src_log__content_object", [entries]),
        )
        if getattr(self, "swagger_fake_view", False):
            return qs
        has_propagated_copy = EventLog.objects.filter(src_log_id=OuterRef("pk"))
        return qs.filter(~Exists(has_propagated_copy))
