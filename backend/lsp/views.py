"""LSP API views: type definitions and completion trie."""

from typing import cast

from django.db.models import Q
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_view, inline_serializer
from rest_framework import serializers, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import BadRequestException, CoreErrorCodes
from core.openapi import get_error_responses
from entries.constants import INTERNAL_SUBTYPES
from entries.enums import EntryType
from entries.models import EntryClass
from user.models import CradleUser

from .serializers import LspEntryClassSerializer
from .utils import get_lsp_pack


@extend_schema_view(
    get=extend_schema(
        summary="Get LSP Entry Classes",
        description="Returns entry class definitions for the editor, grouped by subtype, excluding internal classes (alias, note, file, digest, enrichment). Response is a map of subtype -> entry class definition.",
        responses={
            200: inline_serializer(
                name="LspEntryClassesResponse",
                fields={
                    "entry_classes": serializers.DictField(
                        child=LspEntryClassSerializer(),
                        help_text="Map of subtype to entry class definition.",
                    )
                },
            ),
        },
    )
)
class LspEntryClasses(APIView):
    """Returns entry class definitions (subtype -> definition) for the editor."""

    def get(self, request: Request) -> Response:
        """Return entry classes grouped by subtype, excluding internal classes."""
        queryset = EntryClass.objects.filter(~Q(subtype__in=INTERNAL_SUBTYPES))
        serializer = LspEntryClassSerializer(queryset, many=True)
        grouped_data = {item["subtype"]: item for item in serializer.data}
        return Response({"entry_classes": grouped_data}, status=status.HTTP_200_OK)


@extend_schema_view(
    get=extend_schema(
        summary="Get LSP Completion Trie",
        description="Returns LSP completion trie data for entity classes and classes with options (excluding internal and regex-only classes). Used for autocomplete suggestions in the LSP interface.",
        parameters=[
            OpenApiParameter(
                name="prefix",
                description="prefix text to filter completions (must be at least 3 characters if provided)",
                required=False,
                type=str,
            ),
            OpenApiParameter(
                name="subtype",
                description="Entry class subtype to filter by",
                required=False,
                type=str,
            ),
        ],
        responses={
            200: {
                "description": "Successful retrieval of completion trie data",
            },
            **get_error_responses(CoreErrorCodes.BAD_REQUEST),
        },
    )
)
class CompletionTrie(APIView):
    """Returns serialized completion tries for LSP autocomplete (entity classes and option-based classes)."""

    def get(self, request: Request) -> Response:
        """Return completion trie(s) for the given prefix and optional entry class filter."""
        user: CradleUser = cast(CradleUser, request.user)

        prefix = request.query_params.get("prefix")
        subtype = request.query_params.get("subtype")

        if prefix:
            if len(prefix) < 3:
                raise BadRequestException(detail="Enter at least 3 characters to search.")

        if subtype:
            try:
                entry_class = EntryClass.objects.get(subtype=subtype)
            except EntryClass.DoesNotExist:
                raise BadRequestException(detail="That entry class could not be found.")
            if subtype in INTERNAL_SUBTYPES:
                raise BadRequestException(detail="That entry class could not be found.")
            if entry_class.format is not None:
                raise BadRequestException(detail="That entry class could not be found.")
            return Response(
                get_lsp_pack(user, [entry_class], prefix or ""),
                status=status.HTTP_200_OK,
            )

        classes = EntryClass.objects.filter(
            ~Q(subtype__in=INTERNAL_SUBTYPES),
            Q(type=EntryType.ENTITY) | ~Q(options=""),
        )
        return Response(
            get_lsp_pack(user, classes, prefix or ""),
            status=status.HTTP_200_OK,
        )
