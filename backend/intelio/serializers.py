"""Serializers for intelio API: digests, enrichment, and mappings."""

from collections.abc import Mapping

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from rest_framework.fields import SerializerMethodField

from access.enums import AccessType
from access.models import Access
from core.exceptions import PermissionDeniedException
from core.utils import fields_to_form
from entries.constants import INTERNAL_SUBTYPES
from entries.enums import EntryType
from entries.models import Entry, EntryClass, Relation
from entries.serializers import (
    EntryClassSerializerNoTeams,
    EntrySerializer,
    EntrySerializerMinimal,
)
from notes.exceptions import NoteNotFoundException
from notes.models import Note
from user.serializers import EssentialUserRetrieveSerializer

from .enums import EnrichmentStatus
from .models import BaseEnricher, EnricherSettings
from .models.base import BaseDigest, EnrichmentRequest


class DigestSubclassSerializer(serializers.Serializer):
    """Serializer for digest subclass information."""

    class_name = serializers.CharField(source="class", help_text="The class name of the digest")
    name = serializers.CharField(help_text="The display name of the digest")
    infer_entities = serializers.BooleanField(help_text="Whether this digest type can infer entities")

    class Meta:
        ref_name = "DigestSubclass"


class EnrichmentSubclassSerializer(serializers.Serializer):
    """Serializer for enrichment subclass information."""

    class_name = serializers.CharField(source="class", help_text="The class name of the enricher")
    name = serializers.CharField(help_text="The display name of the enricher")
    enabled = serializers.BooleanField(help_text="Whether the enricher is enabled")
    for_eclass_subtypes = serializers.ListField(
        child=serializers.CharField(), help_text="Subtypes of the entry classes this enricher applies to"
    )

    class Meta:
        ref_name = "EnrichmentSubclass"


class MappingSubclassSerializer(serializers.Serializer):
    """Serializer for mapping subclass information."""

    class_name = serializers.CharField(source="class", help_text="The class name of the mapping")
    name = serializers.CharField(help_text="The display name of the mapping")
    mapping_count = serializers.IntegerField(help_text="How many mappings of this type are saved")

    class Meta:
        ref_name = "MappingSubclass"


class ClassMappingSerializer(serializers.ModelSerializer):
    name = serializers.SerializerMethodField()

    class Meta:
        model = None
        fields = "__all__"

    def get_name(self, obj):
        return getattr(obj, "name", None)

    @classmethod
    def get_serializer(cls, subclass):
        """Factory method to create a serializer for any subclass."""

        class DynamicSerializer(cls):
            internal_class = serializers.SlugRelatedField(
                slug_field="subtype",
                queryset=EntryClass.objects.all(),
                required=False,
            )

            class Meta:
                model = subclass
                fields = [field.name for field in subclass._meta.fields]
                read_only_fields = ["id"]

        return DynamicSerializer


class EnrichmentSettingsSerializer(serializers.ModelSerializer):
    """Serializer for enricher configuration (settings, enabled, entry classes it applies to)."""

    display_name = serializers.SerializerMethodField()
    for_eclass_subtypes = serializers.PrimaryKeyRelatedField(
        source="for_eclasses",
        queryset=EntryClass.objects.all(),
        many=True,
        write_only=True,
        required=False,
        help_text="Subtypes of the entry classes this enricher applies to",
    )
    for_eclasses = EntryClassSerializerNoTeams(
        many=True, read_only=True, help_text="Entry classes this enricher applies to"
    )
    enricher_type = serializers.CharField(
        read_only=True, help_text="Stable identifier for this enrichment implementation"
    )
    form_fields = SerializerMethodField()

    class Meta:
        model = EnricherSettings
        fields = [
            "id",
            "enricher_type",
            "display_name",
            "enabled",
            "for_eclass_subtypes",
            "for_eclasses",
            "settings",
            "form_fields",
        ]

    @extend_schema_field(serializers.CharField())
    def get_display_name(self, obj):
        return BaseEnricher.display_label_for_type(obj.enricher_type)

    @extend_schema_field(serializers.DictField())
    def get_form_fields(self, obj):
        config = BaseEnricher.get_subclass(obj.enricher_type)
        return fields_to_form(config.settings_fields) if config else {}

    def validate(self, attrs):
        """Refuse to leave an enricher enabled while one of its required settings is empty."""
        enricher = self.instance
        if attrs.get("enabled", enricher.enabled):
            settings = attrs.get("settings", enricher.settings)
            values = settings if isinstance(settings, dict) else {}
            missing = [
                name
                for name, field in self.get_form_fields(enricher).items()
                if field["required"] and values.get(name) in (None, "")
            ]
            if missing:
                raise serializers.ValidationError(
                    {
                        "enabled": f"{self.get_display_name(enricher)} needs these settings before it can be "
                        f"enabled: {', '.join(missing)}."
                    }
                )
        return attrs


def _select_digest_model(serializer, data):
    """Point ``serializer.Meta.model`` at the digest subclass named by ``data["digest_type"]``.

    The override is set on the instance; assigning to the class-level Meta would leak across requests.
    """
    if not isinstance(data, Mapping) or "digest_type" not in data:
        return data
    model = BaseDigest.get_subclass(data.get("digest_type"))
    if model is None:
        raise serializers.ValidationError({"digest_type": "That digest format is not supported."})
    serializer.Meta = type("Meta", (type(serializer).Meta,), {"model": model})
    return data


class BaseDigestSerializer(serializers.ModelSerializer):
    """Serializer for digest list/detail. Includes entity and user details."""

    id = serializers.UUIDField(read_only=True)
    display_name = serializers.SerializerMethodField()
    entities = EntrySerializer(many=True, read_only=True, help_text="Entities associated with this digest")
    created_by = EssentialUserRetrieveSerializer(
        source="user",
        read_only=True,
        allow_null=True,
        help_text="Who uploaded the digest; null once that user is deleted.",
    )

    class Meta:
        model = BaseDigest
        fields = [
            "id",
            "title",
            "digest_type",
            "display_name",
            "status",
            "errors",
            "warnings",
            "summary",
            "entities",
            "created_by",
            "created_at",
        ]
        read_only_fields = ["id", "summary", "created_at", "display_name"]

    def to_internal_value(self, data):
        return super().to_internal_value(_select_digest_model(self, data))

    @extend_schema_field(serializers.CharField())
    def get_display_name(self, obj):
        return getattr(obj.__class__, "display_name", obj.__class__.__name__)


class BaseDigestCreateSerializer(serializers.ModelSerializer):
    """Serializer for creating digests with file upload."""

    file = serializers.FileField(write_only=True, help_text="The file to be processed by the digest")

    entity_ids = serializers.ListField(
        source="entities",
        child=serializers.PrimaryKeyRelatedField(queryset=Entry.objects.none()),
        required=False,
        help_text="Optional entity IDs to associate with this digest",
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request and request.user:
            self.fields["entity_ids"].child.queryset = Entry.objects.accessible(request.user)

    class Meta:
        model = BaseDigest
        fields = ["title", "digest_type", "entity_ids", "file"]

    def to_internal_value(self, data):
        return super().to_internal_value(_select_digest_model(self, data))


class DigestNoteSerializer(serializers.ModelSerializer):
    """Serializer for notes imported by a digest."""

    created_by = EssentialUserRetrieveSerializer(
        source="author",
        read_only=True,
        allow_null=True,
        help_text="Who owns the note; null once that user is deleted.",
    )

    class Meta:
        model = Note
        fields = [
            "id",
            "title",
            "description",
            "created_by",
            "created_at",
        ]
        read_only_fields = fields
        ref_name = "DigestNote"


class DigestUploadFinalizeCreateSerializer(serializers.ModelSerializer):
    """Serializer for finalizing digest upload (creates digest metadata only).

    The digest file is uploaded directly to storage via presigned URL and must exist
    at the pending upload's object key before finalization.
    """

    entity_ids = serializers.ListField(
        source="entities",
        child=serializers.PrimaryKeyRelatedField(queryset=Entry.objects.none()),
        required=False,
        help_text="Optional entity IDs to associate with this digest",
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request and request.user:
            self.fields["entity_ids"].child.queryset = Entry.objects.accessible(request.user)

    class Meta:
        model = BaseDigest
        fields = ["title", "digest_type", "entity_ids"]

    def to_internal_value(self, data):
        return super().to_internal_value(_select_digest_model(self, data))


class EnrichmentRequestEnricherMinimal(serializers.Serializer):
    """Serializer for minimal enrichment request enricher information."""

    enricher_type = serializers.CharField(
        read_only=True, help_text="Stable identifier for this enrichment implementation"
    )
    display_name = serializers.CharField(read_only=True, help_text="Display name for this enrichment")
    enabled = serializers.BooleanField(read_only=True, help_text="Whether this enrichment is enabled")
    status = serializers.CharField(read_only=True, help_text="Status for this enrichment on the request")

    @classmethod
    def for_settings(cls, request: EnrichmentRequest, enricher_settings: EnricherSettings) -> dict:
        """Return this enricher's data on the request (pass the request's prefetched settings)."""
        enricher_type = enricher_settings.enricher_type
        return cls(
            {
                "enricher_type": enricher_type,
                "display_name": BaseEnricher.display_label_for_type(enricher_type),
                "enabled": enricher_settings.enabled,
                "status": request.enricher_status.get(enricher_type, EnrichmentStatus.WAITING),
            }
        ).data


class EnrichmentRequestEnricherSerializer(EnrichmentRequestEnricherMinimal):
    """Serializer for one enricher on a request, with its errors and warnings."""

    errors = serializers.ListField(read_only=True, help_text="Errors from this enrichment")
    warnings = serializers.ListField(read_only=True, help_text="Warnings from this enrichment")

    @classmethod
    def for_settings(cls, request: EnrichmentRequest, enricher_settings: EnricherSettings) -> dict:
        """Return this enricher's data on the request, with its errors and warnings."""
        enricher_type = enricher_settings.enricher_type
        return cls(
            {
                **EnrichmentRequestEnricherMinimal.for_settings(request, enricher_settings),
                "errors": list((request.errors or {}).get(enricher_type, [])),
                "warnings": list((request.warnings or {}).get(enricher_type, [])),
            }
        ).data


class EnrichmentRequestListSerializer(serializers.ModelSerializer):
    """Serializer for enrichment request list items (summary view)."""

    created_by = EssentialUserRetrieveSerializer(
        source="user",
        read_only=True,
        allow_null=True,
        help_text="Who created the request; null once that user is deleted.",
    )
    enrichers = serializers.SerializerMethodField(read_only=True)
    ignored_count = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = EnrichmentRequest
        fields = [
            "id",
            "title",
            "status",
            "enrichers",
            "artifact",
            "ignored_count",
            "created_by",
            "created_at",
            "completed_at",
        ]
        read_only_fields = fields

    @extend_schema_field(EnrichmentRequestEnricherMinimal(many=True))
    def get_enrichers(self, obj: EnrichmentRequest):
        """Return detailed information about each enricher."""
        return [EnrichmentRequestEnricherMinimal.for_settings(obj, e) for e in obj.enrichers_settings.all()]

    @extend_schema_field(serializers.IntegerField())
    def get_ignored_count(self, obj: EnrichmentRequest):
        """Return the number of ignored artifacts."""
        return len(obj.ignored)


class EnrichmentRequestDetailSerializer(serializers.ModelSerializer):
    """Serializer for full enrichment request detail including ignored items."""

    created_by = EssentialUserRetrieveSerializer(
        source="user",
        read_only=True,
        allow_null=True,
        help_text="Who created the request; null once that user is deleted.",
    )
    enrichers = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = EnrichmentRequest
        fields = [
            "id",
            "title",
            "status",
            "enrichers",
            "artifact",
            "ignored",
            "created_by",
            "created_at",
            "completed_at",
        ]
        read_only_fields = fields

    @extend_schema_field(EnrichmentRequestEnricherSerializer(many=True))
    def get_enrichers(self, obj: EnrichmentRequest):
        """Return each enricher with its status, errors and warnings."""
        return [EnrichmentRequestEnricherSerializer.for_settings(obj, e) for e in obj.enrichers_settings.all()]


class EnrichmentRequestSerializer(serializers.ModelSerializer):
    """Serializer for enrichment requests."""

    enricher_names = serializers.ListField(
        child=serializers.CharField(),
        write_only=True,
        help_text="The names of the enrichers to use for this request",
    )

    enrichment_setting_ids = serializers.SerializerMethodField(
        read_only=True, help_text="The enrichment settings used for this request"
    )

    entity_ids = serializers.PrimaryKeyRelatedField(
        source="entities",
        queryset=Entry.objects.none(),
        many=True,
        write_only=True,
        required=False,
        allow_empty=True,
        help_text="Optional entity IDs for access control",
    )

    created_by = EssentialUserRetrieveSerializer(source="user", read_only=True, help_text="Who created the request")
    entities = EntrySerializer(many=True, read_only=True, help_text="Entities that scope who can see the request")

    enricher_classes = serializers.SerializerMethodField(read_only=True)
    enricher_names_display = serializers.SerializerMethodField(read_only=True)
    artifact = serializers.JSONField(
        required=False,
        help_text='Single artifact {"entry_class": subtype, "name": value}',
    )
    note_ids = serializers.ListSerializer(
        source="notes",
        write_only=True,
        child=serializers.PrimaryKeyRelatedField(queryset=Note.objects.none()),
        required=False,
        default=list,
        help_text="Note IDs; entries from selected notes must yield exactly one enrichable artifact combined with `artifact`",
    )
    errors = serializers.SerializerMethodField(
        read_only=True,
        help_text="Error messages grouped by enrichment name (not internal identifiers)",
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        request = self.context.get("request")
        if request and request.user:
            user = request.user
            self.fields["entity_ids"].child_relation.queryset = Entry.entities.readable_entities(user)
            self.fields["note_ids"].child.queryset = Note.objects.get_accessible_notes(user)

    class Meta:
        model = EnrichmentRequest
        fields = [
            "id",
            "title",
            "status",
            "note_ids",
            "entity_ids",
            "entities",
            "enricher_names",
            "enrichment_setting_ids",
            "enricher_classes",
            "enricher_names_display",
            "artifact",
            "errors",
            "created_by",
            "created_at",
            "completed_at",
        ]
        read_only_fields = [
            "id",
            "created_at",
            "completed_at",
            "status",
            "errors",
            "enrichment_setting_ids",
            "enricher_classes",
            "enricher_names_display",
        ]

    @extend_schema_field(serializers.ListField(child=serializers.UUIDField()))
    def get_enrichment_setting_ids(self, obj):
        """Return a list of enrichment_settings IDs."""
        return list(obj.enrichers_settings.values_list("id", flat=True))

    @extend_schema_field(serializers.ListField(child=serializers.CharField()))
    def get_enricher_classes(self, obj):
        """Return the class names of all enrichers."""
        return list(obj.enrichers_settings.values_list("enricher_type", flat=True))

    @extend_schema_field(serializers.DictField(child=serializers.ListField(child=serializers.CharField())))
    def get_errors(self, obj: EnrichmentRequest):
        """Expose errors with display labels instead of Python class names as keys."""
        return BaseEnricher.enricher_messages_for_ui(obj.errors)

    @extend_schema_field(serializers.ListField(child=serializers.CharField()))
    def get_enricher_names_display(self, obj):
        """Return the display names of all enrichers (never raw Python class names)."""
        return [BaseEnricher.display_label_for_type(s.enricher_type) for s in obj.enrichers_settings.all()]

    def validate_enricher_names(self, values):
        """Validate multiple enricher names."""
        validated = set()
        validated_names = set()

        for value in values:
            if value in validated_names:
                raise serializers.ValidationError("That enrichment is already selected.")

            try:
                enricher = EnricherSettings.objects.get(enricher_type=value, enabled=True)
            except EnricherSettings.DoesNotExist:
                raise serializers.ValidationError("That enrichment is not available.")

            validated.add(enricher)
            validated_names.add(value)

        if not validated:
            raise serializers.ValidationError("Select at least one enrichment.")

        return list(validated)

    def validate_entity_ids(self, values):
        """Validate multiple entity IDs."""
        user = self.context["request"].user
        values = set(values or [])
        if not values:
            return []

        if not Access.objects.has_access_to_entities(user, values, {AccessType.READ_WRITE}):
            raise PermissionDeniedException(detail="You do not have access to one or more of the selected entities.")

        return list(values)

    def validate_note_ids(self, values):
        """Validate multiple note IDs."""
        user = self.context["request"].user

        for note in values:
            if not note.has_read_access(user):
                raise NoteNotFoundException(detail="Some of the selected notes could not be found.")

        return list(values)

    def validate(self, data):
        """Validate the request."""
        data = super().validate(data)

        if not data.get("artifact") and not data.get("notes"):
            raise serializers.ValidationError(
                "Give one artifact, or choose notes that together contain exactly one artifact that can be enriched."
            )

        combined: list[dict] = []
        raw_artifact = data.get("artifact")
        if raw_artifact is not None:
            if isinstance(raw_artifact, list):
                raise serializers.ValidationError(
                    {"artifact": 'Use a single object with "entry_class" and "name", not a list.'}
                )
            if not isinstance(raw_artifact, dict):
                raise serializers.ValidationError({"artifact": "Artifact must be a JSON object."})
            combined.append(raw_artifact)

        entities = set(data.get("entities") or [])

        for note in data.get("notes") or []:
            for e in note.entries.all():
                if e.entry_class.type == EntryType.ENTITY:
                    entities.add(e.id)
                elif e.entry_class.subtype not in INTERNAL_SUBTYPES:
                    combined.append(
                        {
                            "entry_class": e.entry_class.subtype,
                            "name": e.name,
                        }
                    )

        data["entities"] = list(entities)

        if len(combined) != 1:
            raise serializers.ValidationError(
                "An enrichment request needs exactly one artifact. Give one artifact, or choose notes that "
                "together contain exactly one artifact that can be enriched."
            )

        data["artifact"] = combined[0]
        data["enrichers_settings"] = data.pop("enricher_names", [])
        data.pop("notes", None)

        return data

    def create(self, validated_data):
        validated_data["user"] = self.context["request"].user

        instance = super().create(validated_data)
        instance.start_enrichment()  # queues its task only after this transaction commits

        return instance


class EnrichmentRelationSerializer(serializers.ModelSerializer):
    """Serializer for relations created by enrichment requests.

    This is a separate serializer to avoid naming conflicts with the main RelationSerializer
    when generating OpenAPI schema pagination wrappers.
    """

    src = EntrySerializerMinimal(source="e1", read_only=True, help_text="Source entry")
    dst = EntrySerializerMinimal(source="e2", read_only=True, help_text="Destination entry")
    enricher = serializers.CharField(
        source="reason_context", read_only=True, help_text="Type of the enricher that created this relation"
    )

    class Meta:
        model = Relation
        fields = [
            "id",
            "src",
            "dst",
            "enricher",
            "reason",
            "details",
            "created_at",
        ]
        read_only_fields = ["created_at", "id"]
        ref_name = "EnrichmentRelation"


class DigestRelationSerializer(EnrichmentRelationSerializer):
    """Serializer for relations created by a digest; same fields, its own schema name."""

    class Meta(EnrichmentRelationSerializer.Meta):
        fields = [f for f in EnrichmentRelationSerializer.Meta.fields if f != "enricher"]
        ref_name = "DigestRelation"
