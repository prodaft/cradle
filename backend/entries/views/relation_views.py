"""Views for relations: list by entry IDs."""

from django.db.models import Q
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes, InvalidRequestException
from core.openapi import get_common_error_responses, get_error_responses
from core.pagination import TotalPagesPagination
from core.validators import validate_int_list_param
from user.authentication import CookieJWTAuthentication

from ..enums import RelationReason
from ..exceptions import (
    EntriesErrorCodes,
    InvalidRelatedEntriesException,
    RelatedEntriesRequiredException,
)
from ..models import Relation
from ..serializers import RelationSerializer


class RelationListView(APIView):
    """List relations between specified entries (requires 'relates' query param)."""

    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsAuthenticated]
    pagination_class = TotalPagesPagination

    @extend_schema(
        summary="List relations between entries",
        description="Returns a paginated list of relations between specified entries. "
        "Requires 'relates' query parameter with entry IDs.",
        operation_id="relations_list",
        parameters=[
            OpenApiParameter(
                name="relates",
                location=OpenApiParameter.QUERY,
                description="List of entry IDs to find relations between",
                required=True,
                type={"type": "array", "items": {"type": "integer"}},
            ),
            OpenApiParameter(
                name="page",
                location=OpenApiParameter.QUERY,
                description="Page number for pagination",
                required=False,
                type=int,
            ),
            OpenApiParameter(
                name="page_size",
                location=OpenApiParameter.QUERY,
                description="Number of relations to return per page",
                required=False,
                type=int,
            ),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(RelationSerializer),
            **get_error_responses(
                EntriesErrorCodes.RELATED_ENTRIES_REQUIRED,
                EntriesErrorCodes.INVALID_RELATED_ENTRIES,
                CoreErrorCodes.INVALID_PAGE_SIZE,
                CoreErrorCodes.PAGE_SIZE_TOO_LARGE,
            ),
            **get_common_error_responses(),
        },
    )
    def get(self, request: Request) -> Response:
        """Return paginated relations where both e1 and e2 are in relates."""
        raw_ids = request.query_params.getlist("relates")
        if not raw_ids:
            raise RelatedEntriesRequiredException(detail="Select at least one related entry.")

        try:
            entry_ids = validate_int_list_param(raw_ids, param_name="relates", max_length=100)
        except InvalidRequestException as e:
            detail = (
                e.detail[0]
                if isinstance(e.detail, list) and e.detail
                else (str(e.detail) if e.detail else "Invalid relates parameter.")
            )
            raise InvalidRelatedEntriesException(detail=detail)

        relations = (
            Relation.objects.accessible(request.user)
            .filter(~Q(reason=RelationReason.NOTE) & Q(e1__in=entry_ids) & Q(e2__in=entry_ids))
            .select_related("e1__entry_class", "e2__entry_class")
        )

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(relations, request)
        serializer = RelationSerializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)
