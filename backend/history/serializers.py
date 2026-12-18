"""Serializers for history API responses."""

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers
from rest_framework.fields import SerializerMethodField

from core.pagination import TotalPagesPagination
from notes.revisions import revision_id_from_details
from user.serializers import EssentialUserRetrieveSerializer

from .models import HistoryEvent


class HistoryChangesSerializer(serializers.Serializer):
    """Size of the note revision an event points at."""

    added = serializers.IntegerField(help_text="Lines added")
    removed = serializers.IntegerField(help_text="Lines removed")


class HistoryEventSerializer(serializers.ModelSerializer):
    """Serializer for HistoryEvent list/detail API responses."""

    src_event = SerializerMethodField()

    content_type = SerializerMethodField()
    object_id = serializers.CharField(read_only=True, help_text="Primary key of the content object")

    user = EssentialUserRetrieveSerializer()
    created_at = serializers.DateTimeField(read_only=True, help_text="When the event was recorded")

    object_repr = SerializerMethodField()
    object_label = SerializerMethodField()
    revision = SerializerMethodField()
    changes = SerializerMethodField()

    class Meta:
        model = HistoryEvent
        fields = [
            "id",
            "type",
            "details",
            "src_event",
            "content_type",
            "object_id",
            "user",
            "created_at",
            "object_repr",
            "object_label",
            "revision",
            "changes",
        ]
        extra_kwargs = {
            "type": {"help_text": "Event type (create, edit, delete, fetch, login, publish, unpublish, share)"},
            "details": {
                "help_text": 'Optional extra context. Note create/edit events store {"revision": "<id>"} (older ones '
                "a diff-match-patch patch); other events store free text or a JSON string"
            },
        }

    @extend_schema_field(serializers.DictField(allow_null=True))
    def get_src_event(self, obj: HistoryEvent):
        """Return nested serializer data for the source event, or None."""
        return HistoryEventSerializer(obj.src_event, context=self.context).data if obj.src_event else None

    @extend_schema_field(serializers.CharField())
    def get_content_type(self, obj: HistoryEvent) -> str:
        """Return the content type model name."""
        return obj.content_type.model

    @extend_schema_field(serializers.CharField())
    def get_object_repr(self, obj: HistoryEvent) -> str:
        """Return string representation of the content object, or 'DELETED' if gone."""
        if obj.content_object is None:
            return "DELETED"

        return obj.content_object.__repr__()

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_object_label(self, obj: HistoryEvent) -> str | None:
        """Return what the content object is called (a note's title, a team's name), or None if it is gone."""
        target = obj.content_object
        for attribute in ("title", "name", "username", "subtype"):
            if label := getattr(target, attribute, None):
                return label
        return None

    @extend_schema_field(serializers.CharField(allow_null=True))
    def get_revision(self, obj: HistoryEvent) -> str | None:
        """Return the id of the note revision the event made, if any.

        That is the revision its details point at, or for a note's last edit from before revisions, the note's
        first revision (the view's ``first_revisions``).
        """
        return revision_id_from_details(obj.details) or self.context.get("first_revisions", {}).get(str(obj.id))

    @extend_schema_field(HistoryChangesSerializer(allow_null=True))
    def get_changes(self, obj: HistoryEvent):
        """Return the line counts of the revision the details point at, from the view's ``revision_changes``."""
        return self.context.get("revision_changes", {}).get(revision_id_from_details(obj.details))


HISTORY_PAGE_RESPONSE = TotalPagesPagination().get_paginated_response_serializer(HistoryEventSerializer)
