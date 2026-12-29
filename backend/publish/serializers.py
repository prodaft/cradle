"""Serializers for published reports and publish strategy responses."""

import uuid

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from file_transfer.s3_utils import presign_get
from file_transfer.storage import ReportStorage

from .constants import PUBLISH_REPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS, REPORT_TEMPLATE_ASSET_MAX_BYTES
from .models import (
    DownloadStrategies,
    PublishedReport,
    ReportStatus,
    ReportTemplate,
    ReportTemplateAssetKind,
    TrafficLightProtocol,
)
from .report_templates import (
    FONT_FAMILY_RE,
    FONT_FORMATS,
    IMAGE_EXTENSIONS,
    TemplateSource,
    canonical_template_id,
    parse_font_filename,
    stylesheet_error,
    template_exists,
)
from .strategies.html import download_title


class ReportDetailSerializer(serializers.ModelSerializer):
    """Serializer for full report details including presigned download URL and note IDs."""

    note_ids = serializers.SerializerMethodField(help_text="IDs of notes included in the report.")
    report_url = serializers.SerializerMethodField(help_text="Presigned URL to download the report file.")
    strategy_label = serializers.SerializerMethodField(help_text="Human-readable strategy name.")

    class Meta:
        model = PublishedReport
        fields = [
            "id",
            "title",
            "strategy",
            "strategy_label",
            "tlp",
            "template",
            "anonymized",
            "note_ids",
            "status",
            "error_message",
            "report_url",
            "extra_data",
            "created_at",
        ]

    @extend_schema_field(serializers.ListField(child=serializers.UUIDField()))
    def get_note_ids(self, obj: PublishedReport) -> list[uuid.UUID]:
        """Return UUIDs of notes included in the report."""
        return list(obj.notes.values_list("id", flat=True))

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_report_url(self, obj: PublishedReport) -> str | None:
        """Return presigned S3 URL, or None if not ready."""
        if obj.status != ReportStatus.DONE:
            return None

        download_url = self.context.get("download_url", False)
        response_disposition = (
            f'attachment; filename="{download_title(obj.title, obj.anonymized)}.{(obj.strategy or "").lower()}"'
            if download_url
            else None
        )

        if obj.file:
            response_content_type = getattr(obj.publisher, "content_type", None)
            return presign_get(
                ReportStorage.bucket_name,
                obj.file.name,
                expires_in=PUBLISH_REPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS,
                response_content_type=response_content_type,
                response_content_disposition=response_disposition,
            )

        return None

    @extend_schema_field(serializers.CharField())
    def get_strategy_label(self, obj: PublishedReport) -> str:
        """Return human-readable strategy label from model choices."""
        return obj.get_strategy_display()


class ReportListSerializer(ReportDetailSerializer):
    """Serializer for report list items (summary view, no report_url or note_ids)."""

    class Meta(ReportDetailSerializer.Meta):
        fields = [
            "id",
            "title",
            "strategy",
            "strategy_label",
            "tlp",
            "template",
            "anonymized",
            "status",
            "error_message",
            "extra_data",
            "created_at",
        ]


class PublishReportSerializer(serializers.Serializer):
    """Input serializer for creating a new published report."""

    note_ids = serializers.ListField(
        child=serializers.UUIDField(),
        allow_empty=False,
        max_length=100,
        help_text="UUIDs of notes to include in the report.",
    )
    title = serializers.CharField(max_length=512, help_text="Title for the published report.")
    strategy = serializers.ChoiceField(
        choices=DownloadStrategies.choices,
        help_text="Export format to use.",
    )
    anonymized = serializers.BooleanField(
        default=False,
        help_text="Whether the report content should be anonymized.",
    )
    tlp = serializers.ChoiceField(
        choices=TrafficLightProtocol.choices,
        default=TrafficLightProtocol.CLEAR,
        help_text="TLP sharing label printed on the report.",
    )
    template = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=64,
        help_text="HTML and PDF: ID of the report template; omitted or empty uses the default template.",
    )
    include_toc = serializers.BooleanField(
        default=True,
        help_text="HTML and PDF: add a table of contents after the cover page.",
    )
    include_entries = serializers.BooleanField(
        default=True,
        help_text="HTML and PDF: add an appendix listing every entry in the report.",
    )

    def validate_template(self, value: str) -> str:
        """Reject templates that do not exist; store the ID as templates are listed."""
        if not value:
            return value
        if (template_id := canonical_template_id(value)) is None:
            raise serializers.ValidationError("That report template does not exist.")
        return template_id


class PublishStrategySerializer(serializers.Serializer):
    """Serializer for a single publish strategy item."""

    label = serializers.CharField(help_text="Human-readable label for the strategy.")
    strategy = serializers.CharField(help_text="Strategy identifier (e.g. 'html').")

    class Meta:
        ref_name = "PublishStrategy"


class PublishStrategiesResponseSerializer(serializers.Serializer):
    """Serializer for the publish strategies endpoint response."""

    download = PublishStrategySerializer(many=True, help_text="Available download strategies.")

    class Meta:
        ref_name = "PublishStrategiesResponse"


class ReportTemplateSummarySerializer(serializers.Serializer):
    """A report template as offered when publishing."""

    id = serializers.CharField(help_text="Template ID: 'cradle', a system pack name, or a UUID.")
    name = serializers.CharField(help_text="Name shown when choosing a template.")
    description = serializers.CharField(allow_blank=True, help_text="What the template is for.")
    source = serializers.ChoiceField(
        choices=TemplateSource.choices,
        help_text="builtin: the default template; system: a read-only pack on the server; custom: managed in the app.",
    )
    is_default = serializers.BooleanField(help_text="Whether reports use this template unless they name another.")
    editable = serializers.BooleanField(help_text="Whether the template can be changed in the app (custom only).")

    class Meta:
        ref_name = "ReportTemplateSummary"


class ReportTemplateAssetSerializer(serializers.Serializer):
    """An image or font of a report template."""

    id = serializers.UUIDField(
        allow_null=True,
        help_text="Asset ID; null for assets of built-in and system templates, which are files on the server.",
    )
    filename = serializers.CharField(help_text="File name; fonts are named <Family>-<Style>.<ext>.")
    size = serializers.IntegerField(help_text="File size in bytes.")
    kind = serializers.ChoiceField(choices=ReportTemplateAssetKind.choices, help_text="What the asset is used for.")
    content_type = serializers.CharField(help_text="Media type guessed from the file name.")

    class Meta:
        ref_name = "ReportTemplateAsset"


class ReportTemplateDetailSerializer(serializers.Serializer):
    """A report template with all its branding values."""

    id = serializers.CharField(help_text="Template ID: 'cradle', a system pack name, or a UUID.")
    name = serializers.CharField(help_text="Name shown when choosing a template.")
    description = serializers.CharField(allow_blank=True, help_text="What the template is for.")
    source = serializers.ChoiceField(choices=TemplateSource.choices, help_text="Where the template is defined.")
    organization = serializers.CharField(allow_blank=True, help_text="Name on the cover and in the footer.")
    tagline = serializers.CharField(allow_blank=True, help_text="Line under the organization name on the cover.")
    contact = serializers.CharField(allow_blank=True, help_text="Contact line at the bottom of the cover.")
    disclaimer = serializers.CharField(
        allow_blank=True, help_text="Text printed at the bottom of every page except the cover."
    )
    font_family = serializers.CharField(allow_blank=True, help_text="Font family used; empty uses the first one.")
    stylesheet = serializers.CharField(
        allow_blank=True, help_text="CSS added after the default report styles; overrides their CSS variables."
    )
    assets = ReportTemplateAssetSerializer(many=True, help_text="Images and fonts.")
    created_at = serializers.DateTimeField(allow_null=True, help_text="When the template was created (custom only).")
    updated_at = serializers.DateTimeField(allow_null=True, help_text="When it was last changed (custom only).")
    is_default = serializers.BooleanField(help_text="Whether reports use this template unless they name another.")
    editable = serializers.BooleanField(help_text="Whether the template can be changed in the app (custom only).")

    class Meta:
        ref_name = "ReportTemplateDetail"


class ReportTemplateWriteSerializer(serializers.Serializer):
    """Branding values of a custom report template; omitted fields stay unchanged."""

    name = serializers.CharField(max_length=255, help_text="Name shown when choosing a template.")
    description = serializers.CharField(required=False, allow_blank=True, help_text="What the template is for.")
    organization = serializers.CharField(
        required=False, allow_blank=True, max_length=255, help_text="Name on the cover and in the footer."
    )
    tagline = serializers.CharField(
        required=False, allow_blank=True, max_length=512, help_text="Line under the organization name on the cover."
    )
    contact = serializers.CharField(
        required=False, allow_blank=True, max_length=512, help_text="Contact line at the bottom of the cover."
    )
    disclaimer = serializers.CharField(
        required=False, allow_blank=True, help_text="Text printed at the bottom of every page except the cover."
    )
    font_family = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=128,
        help_text="Which uploaded font family to use; empty uses the first one.",
    )
    stylesheet = serializers.CharField(
        required=False,
        allow_blank=True,
        help_text="CSS added after the default report styles; overrides their CSS variables.",
    )

    class Meta:
        ref_name = "ReportTemplateWrite"

    def validate_name(self, value: str) -> str:
        """Names are unique among custom templates."""
        value = value.strip()
        taken = ReportTemplate.objects.filter(name__iexact=value)
        if self.instance is not None:
            taken = taken.exclude(pk=self.instance.pk)
        if taken.exists():
            raise serializers.ValidationError("A report template with this name already exists.")
        return value

    def validate_font_family(self, value: str) -> str:
        """Font families are written into CSS, so only plain names pass."""
        value = value.strip()
        if value and not FONT_FAMILY_RE.fullmatch(value):
            raise serializers.ValidationError("Use only letters, digits, spaces, '-' and '_'.")
        return value

    def validate_stylesheet(self, value: str) -> str:
        """The stylesheet is embedded in a <style> element."""
        if message := stylesheet_error(value):
            raise serializers.ValidationError(message)
        return value


class ReportTemplateCreateSerializer(ReportTemplateWriteSerializer):
    """A new custom report template, optionally copied from another one."""

    copy_from = serializers.CharField(
        required=False,
        allow_blank=True,
        max_length=64,
        help_text="ID of a template (of any source) whose values and assets the new one starts from.",
    )

    class Meta:
        ref_name = "ReportTemplateCreate"

    def validate_copy_from(self, value: str) -> str:
        """Only existing templates can be copied."""
        if value and not template_exists(value):
            raise serializers.ValidationError("That report template does not exist.")
        return value


class ReportTemplateAssetUploadSerializer(serializers.Serializer):
    """An image or font to add to a custom report template."""

    kind = serializers.ChoiceField(
        choices=ReportTemplateAssetKind.choices,
        help_text=(
            "logo, cover_image and watermark replace the current one; a font or stylesheet file (image, used "
            'by the stylesheet as url("<file name>")) replaces one with the same file name.'
        ),
    )
    file = serializers.FileField(
        help_text="Image (png, jpg, gif, webp, svg) or font (otf, ttf, woff, woff2); a stylesheet file may be either."
    )

    class Meta:
        ref_name = "ReportTemplateAssetUpload"

    def validate(self, attrs: dict) -> dict:
        """Check the file type for the kind, the font naming convention and the size limit."""
        upload = attrs["file"]
        name = upload.name.rsplit("/", 1)[-1]
        suffix = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
        if len(name) > 255:
            raise serializers.ValidationError({"file": ["File names can be at most 255 characters."]})
        if upload.size > REPORT_TEMPLATE_ASSET_MAX_BYTES:
            limit = REPORT_TEMPLATE_ASSET_MAX_BYTES // (1024 * 1024)
            raise serializers.ValidationError({"file": [f"Files can be at most {limit} MB."]})
        if attrs["kind"] == ReportTemplateAssetKind.FONT:
            if parse_font_filename(name) is None:
                raise serializers.ValidationError(
                    {
                        "file": [
                            "Name fonts <Family>-<Style>.otf (or .ttf, .woff, .woff2), "
                            "for example Brand-Bold.otf or Brand-SemiBoldItalic.woff2."
                        ]
                    }
                )
        elif attrs["kind"] == ReportTemplateAssetKind.STYLESHEET_FILE:
            if suffix not in IMAGE_EXTENSIONS and suffix not in FONT_FORMATS:
                raise serializers.ValidationError({"file": ["Upload an image (png, jpg, gif, webp, svg) or a font."]})
        elif suffix not in IMAGE_EXTENSIONS:
            raise serializers.ValidationError({"file": ["Upload a png, jpg, gif, webp or svg image."]})
        attrs["filename"] = name
        return attrs
