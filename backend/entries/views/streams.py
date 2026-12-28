"""NDJSON stream list endpoints (single HTTP connection, chunked body)."""

from django.db.models import Count
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema, extend_schema_view
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes
from core.ndjson import NDJSON_MEDIA_TYPE, ndjson_streaming_response
from core.openapi import get_error_responses, search_parameter
from core.validators import validate_bool_param
from user.permissions import EntityListPermission, EntryClassListPermission

from ..enums import EntryType
from ..exceptions import AdminOnlyViewCountException, EntriesErrorCodes
from ..filters import EntryClassFilter
from ..models import Entry, EntryClass
from ..serializers import EntryClassSerializer, EntryClassSerializerCount, EntryResponseSerializer


@extend_schema_view(
    get=extend_schema(
        operation_id="entities_stream_list",
        summary="Stream entities (NDJSON)",
        description=(
            "Returns all entities the caller may list as newline-delimited JSON (one object per line). "
            "Same permission rules as the paginated list; uses a single chunked HTTP response."
        ),
        responses={
            (200, NDJSON_MEDIA_TYPE): OpenApiResponse(
                response=EntryResponseSerializer,
                description="``application/x-ndjson`` body: one entity per line (schema is a single line).",
            ),
        },
    ),
)
class EntityListStreamView(APIView):
    """Stream entities as NDJSON."""

    permission_classes = [IsAuthenticated, EntityListPermission]

    def get(self, request: Request):
        if getattr(self, "swagger_fake_view", False):
            return ndjson_streaming_response(iter(()))

        qs = (
            Entry.entities.readable_entities(request.user)
            .select_related("entry_class")
            .prefetch_related("entry_class__children")
        )

        serializer = EntryResponseSerializer()

        def rows():
            for instance in qs.iterator(chunk_size=200):
                yield serializer.to_representation(instance)

        return ndjson_streaming_response(rows())


@extend_schema_view(
    get=extend_schema(
        operation_id="entry_classes_stream_list",
        summary="Stream entry classes (NDJSON)",
        description=(
            "Returns all entry classes as NDJSON (one object per line). "
            "Supports the same ``search``, ``type`` and ``show_count`` query parameters as the paginated list."
        ),
        parameters=[
            OpenApiParameter(
                name="type",
                type=str,
                location=OpenApiParameter.QUERY,
                description="Only entity or only artifact classes.",
                enum=list(EntryType.values),
            ),
            OpenApiParameter(
                name="show_count",
                type=bool,
                location=OpenApiParameter.QUERY,
                description="Annotate entry counts (admin only, same as paginated list).",
            ),
            search_parameter("Search subtype and description."),
        ],
        responses={
            (200, NDJSON_MEDIA_TYPE): OpenApiResponse(
                response=EntryClassSerializerCount,
                description=(
                    "``application/x-ndjson`` body: one entry class per line (schema is a single line). "
                    "``count`` is only present when ``show_count`` is true."
                ),
            ),
            **get_error_responses(
                EntriesErrorCodes.ADMIN_ONLY_VIEW_COUNT,
                CoreErrorCodes.INVALID_REQUEST,
                include_validation_error=True,
            ),
        },
    ),
)
class EntryClassListStreamView(APIView):
    """Stream entry classes as NDJSON."""

    permission_classes = [IsAuthenticated, EntryClassListPermission]

    def get(self, request: Request):
        if getattr(self, "swagger_fake_view", False):
            return ndjson_streaming_response(iter(()))

        qs = EntryClass.objects.prefetch_related("children", "teams")
        if validate_bool_param(request.query_params.get("show_count"), "show_count"):
            if not request.user.is_admin:
                raise AdminOnlyViewCountException(detail="Only administrators can view entry counts.")
            qs = qs.annotate(entry_count=Count("entries"))

        filterset = EntryClassFilter(request.GET, queryset=qs)
        if not filterset.is_valid():
            raise DRFValidationError(filterset.errors)
        qs = filterset.qs

        if validate_bool_param(request.query_params.get("show_count"), "show_count"):
            serializer = EntryClassSerializerCount(context={"request": request})
        else:
            serializer = EntryClassSerializer(context={"request": request})

        def rows():
            for instance in qs.iterator(chunk_size=200):
                yield serializer.to_representation(instance)

        return ndjson_streaming_response(rows())
