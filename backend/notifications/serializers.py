"""Serializers for notification API responses."""

from typing import Any

from rest_framework import serializers

from access.enums import AccessType
from user.serializers import EssentialUserRetrieveSerializer

from .models import (
    AccessGrantedNotification,
    AccessRequestNotification,
    DigestCompleteNotification,
    DigestErrorNotification,
    EnrichmentCompleteNotification,
    EnrichmentErrorNotification,
    MessageNotification,
    NewUserNotification,
    NoteSharedNotification,
    ReportProcessingErrorNotification,
    ReportRenderNotification,
    TeamMembershipNotification,
)


class MessageNotificationSerializer(serializers.ModelSerializer):
    """Base notification serializer with common fields; subclasses set their own Meta."""

    type = serializers.SerializerMethodField(help_text="Discriminator for polymorphic type.")
    is_unread = serializers.SerializerMethodField(
        help_text="Whether the notification is unread: not yet seen, or marked unread by the user."
    )
    created_at = serializers.DateTimeField(read_only=True, help_text="When the notification was created.")

    class Meta:
        model = MessageNotification
        fields = ["id", "type", "message", "is_unread", "created_at"]

    def get_type(self, obj: Any) -> str:
        """Return the notification type discriminator."""
        return self.Meta.model.notification_type

    def get_is_unread(self, obj: MessageNotification) -> bool:
        return obj.shows_as_unread


class AccessGrantedNotificationSerializer(MessageNotificationSerializer):
    """Serializer for access granted notifications."""

    entity_id = serializers.IntegerField(help_text="ID of the entity access was granted for.")

    class Meta:
        model = AccessGrantedNotification
        fields = ["id", "type", "message", "is_unread", "entity_id", "created_at"]


class NewUserNotificationSerializer(MessageNotificationSerializer):
    """Serializer for new user registration notifications."""

    new_user = EssentialUserRetrieveSerializer(help_text="The newly registered user.")

    class Meta:
        model = NewUserNotification
        fields = ["id", "type", "message", "is_unread", "new_user", "created_at"]


class AccessRequestNotificationSerializer(MessageNotificationSerializer):
    """Serializer for access request notifications."""

    requested_access = serializers.ChoiceField(
        choices=AccessType.choices,
        allow_null=True,
        help_text="Lowest access that satisfies the request; null on requests made before it was recorded.",
    )
    entity_id = serializers.IntegerField(help_text="ID of the entity access was requested for.")
    requesting_user_id = serializers.UUIDField(help_text="ID of the user who requested access.")
    denied_by = EssentialUserRetrieveSerializer(
        allow_null=True, help_text="User who denied the request; null while it is open or if they were deleted."
    )
    denied_at = serializers.DateTimeField(
        allow_null=True, help_text="When the request was denied; null while it is open."
    )
    requester_access = serializers.SerializerMethodField(
        help_text="The access the requesting user has to the entity now, from any source."
    )

    class Meta:
        model = AccessRequestNotification
        fields = [
            "id",
            "type",
            "message",
            "requested_access",
            "is_unread",
            "entity_id",
            "requesting_user_id",
            "denied_by",
            "created_at",
            "denied_at",
            "requester_access",
        ]

    def get_requester_access(self, obj: AccessRequestNotification) -> AccessType:
        """Filled by the list view for the whole page at once."""
        return self.context["requester_access"][(obj.requesting_user_id, obj.entity_id)]


class TeamMembershipNotificationSerializer(MessageNotificationSerializer):
    """Serializer for team membership notifications."""

    team_id = serializers.UUIDField(help_text="ID of the team the user was added to.")

    class Meta:
        model = TeamMembershipNotification
        fields = ["id", "type", "message", "is_unread", "team_id", "created_at"]


class NoteSharedNotificationSerializer(MessageNotificationSerializer):
    """Serializer for note shared notifications."""

    note_id = serializers.UUIDField(help_text="ID of the note shared with the user.")

    class Meta:
        model = NoteSharedNotification
        fields = ["id", "type", "message", "is_unread", "note_id", "created_at"]


class ReportRenderNotificationSerializer(MessageNotificationSerializer):
    """Serializer for report ready notifications."""

    report_id = serializers.UUIDField(source="published_report_id", help_text="ID of the published report.")

    class Meta:
        model = ReportRenderNotification
        fields = ["id", "type", "message", "is_unread", "report_id", "created_at"]


class ReportProcessingErrorNotificationSerializer(MessageNotificationSerializer):
    """Serializer for report processing error notifications."""

    report_id = serializers.UUIDField(source="published_report_id", help_text="ID of the report that failed.")

    class Meta:
        model = ReportProcessingErrorNotification
        fields = ["id", "type", "message", "is_unread", "report_id", "error_message", "created_at"]


class EnrichmentCompleteNotificationSerializer(MessageNotificationSerializer):
    """Serializer for enrichment complete notifications."""

    enrichment_request_id = serializers.UUIDField(help_text="ID of the completed enrichment request.")

    class Meta:
        model = EnrichmentCompleteNotification
        fields = ["id", "type", "message", "is_unread", "enrichment_request_id", "created_at"]


class EnrichmentErrorNotificationSerializer(MessageNotificationSerializer):
    """Serializer for enrichment error notifications."""

    enrichment_request_id = serializers.UUIDField(help_text="ID of the failed enrichment request.")

    class Meta:
        model = EnrichmentErrorNotification
        fields = ["id", "type", "message", "is_unread", "enrichment_request_id", "error_message", "created_at"]


class DigestCompleteNotificationSerializer(MessageNotificationSerializer):
    """Serializer for digest complete notifications."""

    digest_id = serializers.UUIDField(read_only=True, help_text="ID of the digest that finished.")

    class Meta:
        model = DigestCompleteNotification
        fields = ["id", "type", "message", "is_unread", "digest_id", "created_at"]


class DigestErrorNotificationSerializer(MessageNotificationSerializer):
    """Serializer for digest error notifications."""

    digest_id = serializers.UUIDField(read_only=True, help_text="ID of the digest that failed.")

    class Meta:
        model = DigestErrorNotification
        fields = ["id", "type", "message", "is_unread", "digest_id", "created_at"]


NOTIFICATION_SERIALIZER_MAP: dict[type, type[serializers.ModelSerializer]] = {
    MessageNotification: MessageNotificationSerializer,
    AccessGrantedNotification: AccessGrantedNotificationSerializer,
    NewUserNotification: NewUserNotificationSerializer,
    AccessRequestNotification: AccessRequestNotificationSerializer,
    TeamMembershipNotification: TeamMembershipNotificationSerializer,
    NoteSharedNotification: NoteSharedNotificationSerializer,
    ReportRenderNotification: ReportRenderNotificationSerializer,
    ReportProcessingErrorNotification: ReportProcessingErrorNotificationSerializer,
    EnrichmentCompleteNotification: EnrichmentCompleteNotificationSerializer,
    EnrichmentErrorNotification: EnrichmentErrorNotificationSerializer,
    DigestCompleteNotification: DigestCompleteNotificationSerializer,
    DigestErrorNotification: DigestErrorNotificationSerializer,
}


class NotificationSerializer(serializers.ModelSerializer):
    """Polymorphic serializer that dispatches to notification-specific serializers."""

    class Meta:
        fields = []

    def to_representation(self, instance: Any) -> dict[str, Any]:
        """Dispatch to the appropriate serializer based on notification subclass."""
        model_class = instance.__class__

        serializer_class = NOTIFICATION_SERIALIZER_MAP.get(model_class, MessageNotificationSerializer)

        data = serializer_class(instance, context=self.context).data
        return data


class GrantAccessSerializer(serializers.Serializer):
    """Body of a grant on an access request notification."""

    access_type = serializers.ChoiceField(
        choices=[AccessType.READ, AccessType.READ_WRITE], help_text="Access to give the requesting user."
    )


class UpdateNotificationSerializer(serializers.ModelSerializer):
    """Serializer for updating notification read/unread status."""

    is_unread = serializers.BooleanField(
        required=True, help_text="true marks the notification unread; false marks it read (seen and not marked)."
    )

    class Meta:
        model = MessageNotification
        fields = ["is_unread"]

    def update(self, instance: MessageNotification, validated_data: dict[str, Any]) -> MessageNotification:
        instance.is_marked_unread = validated_data["is_unread"]
        if not instance.is_marked_unread:
            instance.is_unread = False
        instance.save(update_fields=["is_marked_unread", "is_unread"])
        return instance


class UnreadNotificationsSerializer(serializers.Serializer):
    """Serializer for unread notification count response."""

    count = serializers.IntegerField(help_text="Number of unread notifications.")
