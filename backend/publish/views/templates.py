"""Report templates: list them for publishing, and manage custom ones (admins)."""

from uuid import UUID

from django.db import transaction
from django.http import HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.exceptions import CoreErrorCodes
from core.openapi import get_common_error_responses, get_error_responses, pagination_parameters
from core.pagination import TotalPagesPagination
from core.query_lang import matches_text, parse_search
from user.permissions import HasAdminRole

from ..exceptions import (
    PublishErrorCodes,
    ReportTemplateAssetNotFoundException,
    ReportTemplateNotFoundException,
    ReportTemplateReadOnlyException,
)
from ..models import ReportTemplate, ReportTemplateAsset, ReportTemplateAssetKind
from ..report_templates import (
    FONT_FAMILY_RE,
    STYLESHEET_STARTER,
    Asset,
    Branding,
    TemplateSource,
    canonical_template_id,
    clear_default_template,
    content_type,
    custom_branding,
    default_template_id,
    get_branding,
    get_custom_template,
    list_templates,
    set_default_template,
    template_exists,
)
from ..serializers import (
    ReportTemplateAssetSerializer,
    ReportTemplateAssetUploadSerializer,
    ReportTemplateCreateSerializer,
    ReportTemplateDetailSerializer,
    ReportTemplateSummarySerializer,
    ReportTemplateWriteSerializer,
)
from ..strategies.pdf import PDFPublish

_COPIED_FIELDS = ("description", "organization", "tagline", "contact", "disclaimer", "font_family")


def _branding_or_404(template_id: str) -> Branding:
    branding = get_branding(template_id, fallback=False)
    if branding is None:
        raise ReportTemplateNotFoundException(detail="That report template could not be found.")
    return branding


def _custom_or_error(template_id: str) -> ReportTemplate:
    """The custom template with this ID; built-in and system ones cannot be changed."""
    template = get_custom_template(template_id)
    if template is not None:
        return template
    if template_exists(template_id):
        raise ReportTemplateReadOnlyException(
            detail="Built-in and system templates cannot be changed. Duplicate it to make an editable copy."
        )
    raise ReportTemplateNotFoundException(detail="That report template could not be found.")


def _branding_files(branding: Branding, stylesheet_files: list[Asset] | None = None) -> list[tuple[str, Asset]]:
    """Every file of a template with its asset kind; ``stylesheet_files`` replaces the stylesheet's own."""
    files = [(kind, asset) for kind, asset in branding.images.items()]
    files += [(ReportTemplateAssetKind.FONT, font) for font in branding.fonts]
    if stylesheet_files is None:
        stylesheet_files = list(branding.stylesheet_files.values())
    files += [(ReportTemplateAssetKind.STYLESHEET_FILE, asset) for asset in stylesheet_files]
    return files


def _asset_data(asset_id, filename: str, kind: str, size: int) -> dict:
    """Response body of an asset; ``asset_id`` is None for files of built-in and system templates."""
    return {
        "id": asset_id,
        "filename": filename,
        "size": size,
        "kind": kind,
        "content_type": content_type(filename),
    }


def _detail_data(branding: Branding, template: ReportTemplate | None = None) -> dict:
    """Response body for a template; ``template`` is the database row of a custom one, whose files are listed from it."""
    if template is not None:
        assets = [_asset_data(a.id, a.filename, a.kind, a.size) for a in template.assets.defer("data")]
    else:
        assets = [_asset_data(None, a.filename, kind, len(a.data)) for kind, a in _branding_files(branding)]
    return {
        "id": branding.id,
        "name": branding.name,
        "description": branding.description,
        "source": branding.source,
        "organization": branding.organization,
        "tagline": branding.tagline,
        "contact": branding.contact,
        "disclaimer": branding.disclaimer,
        "font_family": branding.font_family,
        "stylesheet": branding.stylesheet_css,
        "assets": assets,
        "created_at": template.created_at if template is not None else None,
        "updated_at": template.updated_at if template is not None else None,
        "is_default": branding.id == default_template_id(),
        "editable": branding.source == TemplateSource.CUSTOM,
    }


def _summary_data(template_id: str, name: str, description: str, source: str, *, is_default: bool) -> dict:
    """Response body of a template in the list."""
    return {
        "id": template_id,
        "name": name,
        "description": description,
        "source": source,
        "is_default": is_default,
        "editable": source == TemplateSource.CUSTOM,
    }


class _AdminWritesMixin:
    """Reads for any signed-in user, writes for admins."""

    def get_permissions(self):
        if self.request.method in ("GET", "HEAD", "OPTIONS"):
            return [IsAuthenticated()]
        return [IsAuthenticated(), HasAdminRole()]


@extend_schema_view(
    get=extend_schema(
        operation_id="reports_templates_list",
        summary="List report templates",
        description=(
            "Returns a page of report templates: the built-in one, read-only system packs installed on the "
            "server, then templates managed in the app."
        ),
        parameters=[
            *pagination_parameters(),
            OpenApiParameter(
                name="search",
                type=str,
                location=OpenApiParameter.QUERY,
                description=(
                    'Search by name or description. Supports AND/OR/NOT (or -term), "quoted phrases", =exact '
                    "and * wildcards."
                ),
                required=False,
            ),
        ],
        responses={
            200: TotalPagesPagination().get_paginated_response_serializer(ReportTemplateSummarySerializer),
            **get_error_responses(
                CoreErrorCodes.INVALID_PAGE_SIZE, CoreErrorCodes.PAGE_SIZE_TOO_LARGE, include_validation_error=True
            ),
            **get_common_error_responses(),
        },
    ),
    post=extend_schema(
        summary="Create report template",
        description=(
            "Creates a custom report template (admin only). With copy_from, the new template starts from "
            "that template's values and assets, then the given values are applied. Without a stylesheet "
            "(given or copied), it starts with every CSS variable it can override listed, commented out."
        ),
        request=ReportTemplateCreateSerializer,
        responses={
            201: ReportTemplateDetailSerializer,
            **get_error_responses(include_validation_error=True),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplateListAPIView(_AdminWritesMixin, APIView):
    """List report templates or create a custom one."""

    def get(self, request: Request) -> Response:
        node = parse_search(request.query_params.get("search"))
        templates = [
            info for info in list_templates() if node is None or matches_text(node, [info.name, info.description])
        ]
        paginator = TotalPagesPagination()
        page = paginator.paginate_queryset(templates, request, view=self)
        default = default_template_id()
        data = [
            _summary_data(info.id, info.name, info.description, info.source, is_default=info.id == default)
            for info in page
        ]
        return paginator.get_paginated_response(data)

    def post(self, request: Request) -> Response:
        serializer = ReportTemplateCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = dict(serializer.validated_data)
        copy_from = data.pop("copy_from", "")
        source = get_branding(copy_from, fallback=False) if copy_from else None

        values: dict = {}
        files: list[tuple[str, Asset]] = []
        if source is not None:
            values = {key: getattr(source, key) for key in _COPIED_FIELDS}
            for key, value in values.items():
                if max_length := ReportTemplate._meta.get_field(key).max_length:
                    values[key] = value[:max_length]
            if not FONT_FAMILY_RE.fullmatch(values["font_family"] or "x"):
                values["font_family"] = ""
            values["stylesheet"], stylesheet_files = source.copyable_stylesheet()
            files = _branding_files(source, stylesheet_files)
        values["stylesheet"] = values.get("stylesheet") or STYLESHEET_STARTER
        values.update(data)

        with transaction.atomic():
            template = ReportTemplate.objects.create(created_by=request.user, **values)
            ReportTemplateAsset.objects.bulk_create(
                ReportTemplateAsset(
                    template=template, kind=kind, filename=asset.filename, data=asset.data, size=len(asset.data)
                )
                for kind, asset in files
            )

        return Response(
            _detail_data(custom_branding(template, with_files=False), template), status=status.HTTP_201_CREATED
        )


@extend_schema_view(
    get=extend_schema(
        summary="Get report template",
        description="Returns a report template with all its values and assets (admin only).",
        responses={
            200: ReportTemplateDetailSerializer,
            **get_error_responses(PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND),
            **get_common_error_responses(),
        },
    ),
    patch=extend_schema(
        summary="Update report template",
        description="Changes a custom report template (admin only). Omitted fields stay unchanged.",
        request=ReportTemplateWriteSerializer(partial=True),
        responses={
            200: ReportTemplateDetailSerializer,
            **get_error_responses(
                PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND,
                PublishErrorCodes.REPORT_TEMPLATE_READ_ONLY,
                include_validation_error=True,
            ),
            **get_common_error_responses(),
        },
    ),
    delete=extend_schema(
        summary="Delete report template",
        description=(
            "Deletes a custom report template (admin only). Reports made with it keep their files; "
            "regenerating one uses the default template."
        ),
        responses={
            204: OpenApiResponse(description="Template deleted."),
            **get_error_responses(
                PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND, PublishErrorCodes.REPORT_TEMPLATE_READ_ONLY
            ),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplateDetailAPIView(APIView):
    """Get, change or delete a report template."""

    permission_classes = [IsAuthenticated, HasAdminRole]

    def get(self, request: Request, template_id: str) -> Response:
        template = get_custom_template(template_id)
        branding = (
            custom_branding(template, with_files=False) if template is not None else _branding_or_404(template_id)
        )
        return Response(_detail_data(branding, template), status=status.HTTP_200_OK)

    def patch(self, request: Request, template_id: str) -> Response:
        template = _custom_or_error(template_id)
        serializer = ReportTemplateWriteSerializer(template, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for key, value in serializer.validated_data.items():
            setattr(template, key, value)
        template.save()
        return Response(_detail_data(custom_branding(template, with_files=False), template), status=status.HTTP_200_OK)

    def delete(self, request: Request, template_id: str) -> Response:
        template = _custom_or_error(template_id)
        with transaction.atomic():
            clear_default_template(str(template.id))
            template.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@extend_schema_view(
    post=extend_schema(
        summary="Make report template the default",
        description="Reports that do not name a template use this one (admin only).",
        request=None,
        responses={
            200: ReportTemplateSummarySerializer,
            **get_error_responses(PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplateDefaultAPIView(APIView):
    """Make a report template the default one."""

    permission_classes = [IsAuthenticated, HasAdminRole]

    def post(self, request: Request, template_id: str) -> Response:
        canonical_id = canonical_template_id(template_id)
        info = next((info for info in list_templates() if info.id == canonical_id), None)
        if info is None:
            raise ReportTemplateNotFoundException(detail="That report template could not be found.")
        set_default_template(info.id)
        data = _summary_data(info.id, info.name, info.description, info.source, is_default=True)
        return Response(data, status=status.HTTP_200_OK)


@extend_schema_view(
    get=extend_schema(
        summary="Preview report template",
        description=("Renders a sample PDF report with the template (admin only), with real pages as reports print."),
        responses={
            (200, "application/pdf"): OpenApiResponse(response=OpenApiTypes.BINARY, description="Sample report."),
            **get_error_responses(PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplatePreviewAPIView(APIView):
    """Render a sample report with a template."""

    permission_classes = [IsAuthenticated, HasAdminRole]

    def get(self, request: Request, template_id: str) -> HttpResponse:
        pdf = PDFPublish(anonymize=False).preview_pdf(_branding_or_404(template_id))
        response = HttpResponse(pdf, content_type="application/pdf")
        response["Content-Disposition"] = 'inline; filename="preview.pdf"'
        return response


@extend_schema_view(
    post=extend_schema(
        summary="Upload report template asset",
        description=(
            "Adds an image or font to a custom report template (admin only). A logo, cover image or "
            "watermark replaces the current one; a font or stylesheet file replaces one with the same file name."
        ),
        request={"multipart/form-data": ReportTemplateAssetUploadSerializer},
        responses={
            201: ReportTemplateAssetSerializer,
            **get_error_responses(
                PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND,
                PublishErrorCodes.REPORT_TEMPLATE_READ_ONLY,
                include_validation_error=True,
            ),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplateAssetListAPIView(APIView):
    """Upload an asset to a custom report template."""

    permission_classes = [IsAuthenticated, HasAdminRole]
    parser_classes = [MultiPartParser]

    def post(self, request: Request, template_id: str) -> Response:
        template = _custom_or_error(template_id)
        serializer = ReportTemplateAssetUploadSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        kind = serializer.validated_data["kind"]
        filename = serializer.validated_data["filename"]
        data = serializer.validated_data["file"].read()

        with transaction.atomic():
            replaced = template.assets.filter(kind=kind)
            if kind in (ReportTemplateAssetKind.FONT, ReportTemplateAssetKind.STYLESHEET_FILE):
                replaced = replaced.filter(filename=filename)
            replaced.delete()
            asset = ReportTemplateAsset.objects.create(
                template=template, kind=kind, filename=filename, data=data, size=len(data)
            )
            template.save(update_fields=["updated_at"])

        return Response(_asset_data(asset.id, asset.filename, asset.kind, asset.size), status=status.HTTP_201_CREATED)


@extend_schema_view(
    delete=extend_schema(
        summary="Delete report template asset",
        description="Removes an image or font from a custom report template (admin only).",
        responses={
            204: OpenApiResponse(description="Asset deleted."),
            **get_error_responses(
                PublishErrorCodes.REPORT_TEMPLATE_NOT_FOUND,
                PublishErrorCodes.REPORT_TEMPLATE_READ_ONLY,
                PublishErrorCodes.REPORT_TEMPLATE_ASSET_NOT_FOUND,
            ),
            **get_common_error_responses(),
        },
    ),
)
class ReportTemplateAssetDetailAPIView(APIView):
    """Remove an asset from a custom report template."""

    permission_classes = [IsAuthenticated, HasAdminRole]

    def delete(self, request: Request, template_id: str, asset_id: UUID) -> Response:
        template = _custom_or_error(template_id)
        deleted, _ = template.assets.filter(id=asset_id).delete()
        if not deleted:
            raise ReportTemplateAssetNotFoundException(detail="That asset could not be found.")
        template.save(update_fields=["updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)
