"""Digest API views: list, create, upload, detail, and the relations and notes a digest created."""

import uuid

from django.urls import reverse
from django_filters.rest_framework import DjangoFilterBackend
from django_lifecycle.mixins import transaction
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.generics import GenericAPIView
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes
from core.openapi import PAGINATION_ERRORS, get_error_responses, pagination_parameters, search_parameter
from core.pagination import TotalPagesPagination
from core.query_lang import apply_search
from core.utils import apply_ordering
from file_transfer.serializers import FileUploadInitiateSerializer, FileUploadResponseSerializer
from file_transfer.uploads import (
    PresignedUploadFlow,
    UploadConfig,
    parse_initiate_request,
    sanitize_upload_filename,
)
from file_transfer.uploads.exceptions import (
    AlreadyUploadingException,
    FileNotUploadedException,
    UploadErrorCodes,
    UploadExpiredException,
    UploadNotFoundException,
)
from notes.models import Note
from user.authentication import API_KEY_AUTHENTICATION_CLASSES

from ..constants import INTELIO_RELATION_SEARCH_FIELDS
from ..enums import DigestStatus
from ..exceptions import (
    DigestNotFoundException,
    DigestUploadExpiredException,
    DigestUploadIncompleteException,
    DigestUploadNotFoundException,
    IntelIOErrorCodes,
)
from ..filters import BaseDigestFilter
from ..models.base import BaseDigest
from ..models.uploads import PendingDigestUpload
from ..serializers import (
    BaseDigestCreateSerializer,
    BaseDigestSerializer,
    DigestNoteSerializer,
    DigestRelationSerializer,
    DigestSubclassSerializer,
    DigestUploadFinalizeCreateSerializer,
)

NOTE_SEARCH_FIELDS = ("title", "description")

_LIST_ERROR_RESPONSES = {
    **get_error_responses(
        IntelIOErrorCodes.DIGEST_NOT_FOUND,
        *PAGINATION_ERRORS,
        include_validation_error=True,
    ),
}


def _get_digest_or_404(request: Request, pk: uuid.UUID) -> BaseDigest:
    """Get digest by pk, raising DigestNotFoundException if not found or not permitted."""
    try:
        return BaseDigest.objects.accessible_by(request.user).get(id=pk)
    except BaseDigest.DoesNotExist:
        raise DigestNotFoundException(detail="That digest could not be found.")


def _digest_object_key_generator(upload_id: uuid.UUID, file_name: str, user) -> str:
    """Generate object key for digest uploads: {user_id}/{upload_id}."""
    return f"{user.id}/{upload_id}"


class DigestUploadCallbacks:
    """Callbacks for digest upload lifecycle."""

    def on_finalize_success(self, pending_upload, **validated_data) -> dict:
        """Create BaseDigest after successful upload.

        Args:
            pending_upload: The pending upload record.
            **validated_data: Validated data from DigestUploadFinalizeCreateSerializer.

        Returns:
            dict with digest object to serialize.
        """
        digest_data = validated_data.copy()
        entities = digest_data.pop("entities", [])

        digest_model = digest_data.pop("_digest_model", BaseDigest)

        digest = digest_model(
            id=pending_upload.id,
            user=pending_upload.user,
            **digest_data,
        )

        digest.file.name = pending_upload.object_key
        with transaction.atomic():
            digest.save()
            if entities:
                digest.entities.set(entities)

        digest.start_processing()

        return {"digest": digest}


digest_upload_flow = PresignedUploadFlow(
    config=UploadConfig(
        object_key_generator=_digest_object_key_generator,
        allow_concurrent_per_user=True,
    ),
    pending_model=PendingDigestUpload,
    callbacks=DigestUploadCallbacks(),
)


@extend_schema(
    summary="Initiate digest file upload",
    description="Generates a presigned URL for uploading a digest file. Checks user's upload quota before generating URL. Returns upload_id, presigned_url, object_key, and expires_at. The upload must be finalized within the expiration time.",
    request=FileUploadInitiateSerializer,
    responses={
        201: FileUploadResponseSerializer,
        **get_error_responses(
            UploadErrorCodes.INVALID_FILE_NAME,
            UploadErrorCodes.ALREADY_UPLOADING,
            UploadErrorCodes.INVALID_FILE_SIZE,
            UploadErrorCodes.QUOTA_EXCEEDED,
        ),
    },
    methods=["POST"],
)
class DigestUploadAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    def post(self, request: Request) -> Response:
        file_name, file_size = parse_initiate_request(request.data)

        pending = PendingDigestUpload.objects.open().filter(user=request.user)
        if not request.user.is_admin and pending.exists():
            raise AlreadyUploadingException()

        response_data = digest_upload_flow.initiate(request.user, sanitize_upload_filename(file_name), file_size)
        return Response(FileUploadResponseSerializer(response_data).data, status=status.HTTP_201_CREATED)


@extend_schema(
    summary="Cancel digest file upload",
    description="Drops a digest upload that was started but not finalized, with anything already stored for it.",
    responses={
        204: None,
        **get_error_responses(IntelIOErrorCodes.DIGEST_UPLOAD_NOT_FOUND),
    },
    methods=["DELETE"],
)
class DigestUploadCancelAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    def delete(self, request: Request, upload_id: uuid.UUID) -> Response:
        try:
            digest_upload_flow.cancel(upload_id, request.user)
        except UploadNotFoundException as exc:
            raise DigestUploadNotFoundException(detail=exc.detail) from exc
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema(
    summary="Finalize digest file upload",
    description="Verifies the digest file was uploaded to storage and creates the digest record, then triggers processing.",
    request=DigestUploadFinalizeCreateSerializer,
    responses={
        201: BaseDigestSerializer,
        **get_error_responses(
            IntelIOErrorCodes.DIGEST_UPLOAD_NOT_FOUND,
            IntelIOErrorCodes.DIGEST_UPLOAD_EXPIRED,
            IntelIOErrorCodes.DIGEST_UPLOAD_INCOMPLETE,
            include_validation_error=True,
        ),
    },
    methods=["POST"],
)
class DigestUploadFinalizeAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    def post(self, request: Request, upload_id: uuid.UUID) -> Response:
        serializer = DigestUploadFinalizeCreateSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)

        validated_data = serializer.validated_data.copy()
        validated_data["_digest_model"] = serializer.Meta.model

        try:
            response_data = digest_upload_flow.finalize(upload_id, request.user, **validated_data)
        except UploadNotFoundException as exc:
            raise DigestUploadNotFoundException(detail=exc.detail) from exc
        except UploadExpiredException as exc:
            raise DigestUploadExpiredException(detail=exc.detail) from exc
        except FileNotUploadedException as exc:
            raise DigestUploadIncompleteException(detail=exc.detail) from exc

        digest = response_data["digest"]
        location = request.build_absolute_uri(reverse("digest_detail", kwargs={"digest_id": digest.id}))
        return Response(
            BaseDigestSerializer(digest).data,
            status=status.HTTP_201_CREATED,
            headers={"Location": location},
        )


@extend_schema(
    summary="Get digest subclasses",
    description="Returns a list of all subclasses of BaseDigest with their names.",
    responses={
        200: DigestSubclassSerializer(many=True),
    },
)
class DigestSubclassesAPIView(APIView):
    """DRF API view that returns all BaseDigest subclasses with their names."""

    authentication_classes = API_KEY_AUTHENTICATION_CLASSES

    def get(self, request: Request, *args, **kwargs) -> Response:
        subclasses = BaseDigest.__subclasses__()

        subclass_data = [
            {
                "class": subclass.__name__,
                "name": subclass.display_name,
                "infer_entities": getattr(subclass, "infer_entities", False),
            }
            for subclass in subclasses
        ]

        serializer = DigestSubclassSerializer(subclass_data, many=True)
        return Response(serializer.data, status=status.HTTP_200_OK)


@extend_schema_view(
    get=extend_schema(
        operation_id="digests_list",
        summary="List digests",
        description="Create and retrieve digests for the current user.",
        parameters=[
            search_parameter("Search query over the title.", name="title"),
            OpenApiParameter(
                name="user",
                description="Filter by username (case-insensitive partial match)",
                required=False,
                type=str,
            ),
            OpenApiParameter(
                name="status",
                description="Filter by status",
                required=False,
                type=str,
                enum=list(map(lambda x: x[0], DigestStatus.choices)),
            ),
            OpenApiParameter(
                name="digest_type",
                description="Filter by digest format: a class_name from /digest-types/",
                required=False,
                type=str,
            ),
            OpenApiParameter(
                name="created_at_gte",
                description="Filter by creation date greater than or equal to (ISO datetime format)",
                required=False,
                type=OpenApiTypes.DATETIME,
            ),
            OpenApiParameter(
                name="created_at_lte",
                description="Filter by creation date less than or equal to (ISO datetime format)",
                required=False,
                type=OpenApiTypes.DATETIME,
            ),
            *pagination_parameters(),
            OpenApiParameter(
                name="order_by",
                type=str,
                location=OpenApiParameter.QUERY,
                description="Order digests by field(s). Prefix with '-' for descending order. Multiple fields can be separated by commas. Valid fields: created_at, title, user, status, digest_type. Default: -created_at",  # noqa: E501
                required=False,
                default="-created_at",
            ),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(BaseDigestSerializer),
            **get_error_responses(
                *PAGINATION_ERRORS,
                CoreErrorCodes.INVALID_REQUEST,
                include_validation_error=True,
            ),
        },
    ),
    post=extend_schema(
        summary="Create digest",
        description="Create a new digest for the current user with file upload.",
        request=BaseDigestCreateSerializer,
        responses={
            201: BaseDigestSerializer,
            **get_error_responses(
                include_validation_error=True,
            ),
        },
    ),
)
class DigestAPIView(GenericAPIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES
    parser_classes = [MultiPartParser]
    serializer_class = BaseDigestSerializer
    queryset = BaseDigest.objects.all()
    filter_backends = [DjangoFilterBackend]
    filterset_class = BaseDigestFilter
    pagination_class = TotalPagesPagination

    def get(self, request: Request) -> Response:
        """Fetch all digests for the current user with optional filtering."""
        queryset = BaseDigest.objects.accessible_by(request.user)

        filterset = self.filterset_class(request.GET, queryset=queryset)
        if filterset.is_valid():
            queryset = filterset.qs
        else:
            raise DRFValidationError(filterset.errors)

        valid_order_fields = {
            "created_at": "created_at",
            "title": "title",
            "user": "user__username",
            "status": "status",
            "digest_type": "digest_type",
        }
        queryset = apply_ordering(queryset, request.query_params.get("order_by"), valid_order_fields)

        paginator = self.pagination_class()
        page = paginator.paginate_queryset(queryset, request)

        serializer = self.get_serializer(page, many=True)
        return paginator.get_paginated_response(serializer.data)

    def post(self, request: Request) -> Response:
        """Create a new digest for the current user."""
        create_serializer = BaseDigestCreateSerializer(data=request.data, context={"request": request})
        create_serializer.is_valid(raise_exception=True)

        with transaction.atomic():
            digest = create_serializer.save(user=request.user)

        digest.start_processing()
        location = request.build_absolute_uri(reverse("digest_detail", kwargs={"digest_id": digest.id}))
        return Response(
            self.get_serializer(digest).data,
            status=status.HTTP_201_CREATED,
            headers={"Location": location},
        )


@extend_schema_view(
    get=extend_schema(
        summary="Retrieve digest",
        description="Retrieve a specific digest by ID. Admins can access any digest; users can only access their own.",
        responses={
            200: BaseDigestSerializer,
            **get_error_responses(IntelIOErrorCodes.DIGEST_NOT_FOUND),
        },
    ),
    delete=extend_schema(
        summary="Delete digest",
        description="Delete a specific digest by ID.",
        responses={
            204: {"description": "Digest deleted successfully"},
            **get_error_responses(IntelIOErrorCodes.DIGEST_NOT_FOUND),
        },
    ),
)
class DigestDetailAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES
    serializer_class = BaseDigestSerializer

    def get(self, request: Request, digest_id: uuid.UUID) -> Response:
        digest = _get_digest_or_404(request, digest_id)
        return Response(
            BaseDigestSerializer(digest).data,
            status=status.HTTP_200_OK,
        )

    def delete(self, request: Request, digest_id: uuid.UUID) -> Response:
        """Delete a specific digest by ID."""
        from entries.tasks import refresh_edges_materialized_view

        digest = _get_digest_or_404(request, digest_id)
        with transaction.atomic():
            digest.delete()

        refresh_edges_materialized_view.apply_async()
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    get=extend_schema(
        operation_id="digests_relations_list",
        summary="List digest relations",
        description="Relations created by a digest that the current user can access, newest first.",
        parameters=[
            search_parameter("Search either endpoint's name or subtype, or the JSON `details`."),
            *pagination_parameters(max_page_size=100),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(DigestRelationSerializer),
            **_LIST_ERROR_RESPONSES,
        },
    ),
)
class DigestRelationsAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES
    pagination_class = TotalPagesPagination

    def get(self, request: Request, digest_id: uuid.UUID) -> Response:
        digest = _get_digest_or_404(request, digest_id)
        relations = digest.relations.accessible(request.user)

        relations = apply_search(relations, request.query_params.get("search"), INTELIO_RELATION_SEARCH_FIELDS)

        relations = relations.select_related("e1__entry_class", "e2__entry_class").order_by("-created_at", "id")

        paginator = self.pagination_class(max_page_size=100)
        page = paginator.paginate_queryset(relations, request)
        return paginator.get_paginated_response(DigestRelationSerializer(page, many=True).data)


@extend_schema_view(
    get=extend_schema(
        operation_id="digests_notes_list",
        summary="List digest notes",
        description="Notes imported by a digest that the current user can access, newest first.",
        parameters=[
            search_parameter("Search the note title or description."),
            *pagination_parameters(max_page_size=100),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(DigestNoteSerializer),
            **_LIST_ERROR_RESPONSES,
        },
    ),
)
class DigestNotesAPIView(APIView):
    authentication_classes = API_KEY_AUTHENTICATION_CLASSES
    pagination_class = TotalPagesPagination

    def get(self, request: Request, digest_id: uuid.UUID) -> Response:
        digest = _get_digest_or_404(request, digest_id)
        notes = Note.objects.accessible(request.user).filter(digest=digest)

        notes = apply_search(notes, request.query_params.get("search"), NOTE_SEARCH_FIELDS)

        notes = notes.select_related("author").order_by("-created_at", "id")

        paginator = self.pagination_class(max_page_size=100)
        page = paginator.paginate_queryset(notes, request)
        return paginator.get_paginated_response(DigestNoteSerializer(page, many=True).data)
