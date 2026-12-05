"""Query API views for entry list and advanced query."""

from django.db.models import Q
from django_filters.rest_framework import DjangoFilterBackend
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes
from core.openapi import get_error_responses, pagination_parameters
from core.pagination import TotalPagesPagination
from core.validators import validate_bool_param, validate_str_list_param
from entries.models import Entry
from entries.serializers import EntryResponseSerializer
from user.authentication import API_KEY_AUTHENTICATION_CLASSES

from .exceptions import InvalidSearchSyntaxException, QueryErrorCodes
from .filters import EntryFilter
from .utils import parse_query


def _get_accessible_entries(user):
    """Base queryset of entries accessible to the user, with access control applied."""
    return (
        Entry.objects.readable(user)
        .non_virtual()
        .select_related("entry_class")
        .prefetch_related("entry_class__children")
    )


@extend_schema(
    summary="Query Entries",
    description="Allow a user to query entries they have access to by providing filters.",
    parameters=pagination_parameters(),
    responses={
        200: TotalPagesPagination().get_paginated_response_serializer(
            EntryResponseSerializer, name="EntryQueryPaginatedResponse"
        ),
        **get_error_responses(
            CoreErrorCodes.INVALID_PAGE_SIZE,
            CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
        ),
    },
)
class EntryListQuery(ListAPIView):
    """List entries with filters (type, subtype, name, search, referenced_in)."""

    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    serializer_class = EntryResponseSerializer
    filter_backends = [DjangoFilterBackend]
    filterset_class = EntryFilter
    pagination_class = TotalPagesPagination
    ordering = ["-created_at"]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Entry.objects.none()
        return _get_accessible_entries(self.request.user)


class AdvancedQueryView(APIView):
    """Advanced query: entry class and name separated by a colon, with wildcards."""

    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    pagination_class = TotalPagesPagination

    queryset = Entry.objects.none()

    @extend_schema(
        summary="Advanced Query Entries",
        description="Query entries you can access. Use an entry class, a colon, then a name; "
        "asterisks are wildcards. Repeat the query parameter to OR several filters together.",
        parameters=[
            OpenApiParameter(
                name="query",
                description="Filter: entry class, colon, then name (examples: *:note, author:Smith, mytype:*).",
                required=False,
                many=True,
                type=str,
            ),
            OpenApiParameter(
                name="wildcard",
                description="Run the query as if there is a * at the end of it.",
                required=False,
                default=False,
                type=bool,
            ),
            *pagination_parameters(),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(
                EntryResponseSerializer, name="AdvancedQueryPaginatedResponse"
            ),
            **get_error_responses(
                CoreErrorCodes.INVALID_PAGE_SIZE,
                CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
                CoreErrorCodes.INVALID_REQUEST,
                QueryErrorCodes.INVALID_SEARCH_SYNTAX,
            ),
        },
        request=None,
    )
    def get(self, request: Request) -> Response:
        if getattr(self, "swagger_fake_view", False):
            return Response(
                {"page": 1, "count": 0, "total_pages": 1, "results": []},
                status=status.HTTP_200_OK,
            )

        raw_queries = request.query_params.getlist("query", [])
        queries = validate_str_list_param(raw_queries, param_name="query", max_length=50)

        if validate_bool_param(request.query_params.get("wildcard"), "wildcard"):
            queries = [f"{query}*" for query in queries]

        query_filter = Q()
        for query_str in queries:
            if not query_str.strip():
                continue
            try:
                query_filter |= parse_query(query_str.strip())
            except ValueError as e:
                raise InvalidSearchSyntaxException(
                    detail="Use a colon between the entry class and name (for example, *:note or author:Smith)."
                ) from e

        accessible_entries = _get_accessible_entries(request.user)

        filtered_entries = accessible_entries.filter(query_filter)

        filtered_entries = filtered_entries.order_by("-created_at")
        paginator = self.pagination_class()
        page = paginator.paginate_queryset(filtered_entries, request)

        serializer = EntryResponseSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)
