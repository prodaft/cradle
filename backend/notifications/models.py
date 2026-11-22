"""Notification models for user-facing alerts (access, reports, enrichments)."""

import logging
import uuid
from collections.abc import Callable, Iterable

from django.db import models, transaction
from django.db.models import QuerySet
from django_lifecycle import AFTER_CREATE, LifecycleModel, hook

from access.enums import AccessType
from access.models import Access
from entries.models import Entry
from mail.models import (
    AccessGrantedMail,
    AccessRequestMail,
    EnrichmentErrorMail,
    EnrichmentReadyMail,
    NewUserNotificationMail,
    ReportErrorMail,
    ReportReadyMail,
)
from teams.rules import access_request_recipients
from user.models import CradleUser

from .managers import NotificationManager
from .realtime import broadcast_notification

logger = logging.getLogger(__name__)


class MessageNotification(LifecycleModel):
    """Base notification model. Dispatches email on creation via get_mail."""

    notification_type = "message_notification"

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user: models.ForeignKey = models.ForeignKey(
        CradleUser, on_delete=models.CASCADE, help_text="Recipient of the notification."
    )
    message: models.CharField = models.CharField(help_text="Human-readable notification text.")
    is_unread: models.BooleanField = models.BooleanField(
        default=True, help_text="Whether the notification has been read."
    )
    is_marked_unread: models.BooleanField = models.BooleanField(
        default=False, help_text="User manually marked as unread."
    )

    created_at: models.DateTimeField = models.DateTimeField(
        auto_now_add=True, help_text="When the notification was created."
    )

    objects = NotificationManager()

    @property
    def shows_as_unread(self) -> bool:
        """Whether the notification shows as unread (never read, or manually marked unread)."""
        return self.is_unread or self.is_marked_unread

    @property
    def get_mail(self):
        """Return the mail instance to send, or None if no email."""
        return None

    @hook(AFTER_CREATE, on_commit=True)
    def broadcast_created(self, *args, **kwargs):
        """Signal open clients to refetch once the row is committed."""
        broadcast_notification(self.user_id, self.message, self.notification_type, str(self.id))

    @hook(AFTER_CREATE, on_commit=True)
    def send_mail(self, *args, **kwargs):
        """Queue the notification email once the row is committed.

        Failures are logged; the notification is already saved, so a broker error must not fail the request.
        """
        try:
            mail = self.get_mail
            if mail:
                mail.dispatch()
        except Exception:
            logger.exception("Failed to queue the email for notification %s", self.id)


class AccessGrantedNotification(MessageNotification):
    """Notification when access to an entity is granted."""

    notification_type = "access_granted_notification"

    entity: models.ForeignKey = models.ForeignKey(
        Entry, on_delete=models.CASCADE, help_text="Entity access was granted for."
    )

    @property
    def get_mail(self):
        """Return AccessGrantedMail for the entity access grant."""
        return AccessGrantedMail(self.user, self.entity)


class AccessRequestNotification(MessageNotification):
    """Notification when another user requests access to an entity."""

    notification_type = "request_access_notification"

    requesting_user: models.ForeignKey = models.ForeignKey(
        CradleUser, on_delete=models.CASCADE, help_text="User who requested access."
    )
    entity: models.ForeignKey = models.ForeignKey(
        Entry, on_delete=models.CASCADE, help_text="Entity access was requested for."
    )

    @classmethod
    def request_access(
        cls,
        requesting_user: CradleUser,
        entities: QuerySet[Entry],
        access_types: set[AccessType],
        message: Callable[[Entry], str],
    ) -> None:
        """Ask for ``access_types`` to whichever of ``entities`` the user lacks it for (see ``notify_granters``)."""
        missing = Access.objects.inaccessible_entries(requesting_user, entities, access_types)
        cls.notify_granters(requesting_user, missing.select_related("entry_class", "team"), message)

    @classmethod
    def notify_granters(
        cls, requesting_user: CradleUser, entities: Iterable[Entry], message: Callable[[Entry], str]
    ) -> None:
        """Notify everyone who decides access to ``entities`` that ``requesting_user`` asked for it.

        Each recipient (see ``teams.rules.access_request_recipients``) gets one notification per entity, saved on its
        own so its broadcast hook runs, and one email listing them all. An entity whose request the recipient has not
        read yet is skipped, so asking again does not notify twice.
        """
        requested: dict[CradleUser, list[Entry]] = {}
        with transaction.atomic():
            for entity in entities:
                unread = cls.objects.filter(requesting_user=requesting_user, entity=entity, is_unread=True)
                for recipient in access_request_recipients(entity).exclude(id__in=unread.values("user_id")):
                    cls.objects.create(
                        user=recipient, requesting_user=requesting_user, entity=entity, message=message(entity)
                    )
                    requested.setdefault(recipient, []).append(entity)
            for recipient, recipient_entities in requested.items():
                transaction.on_commit(AccessRequestMail(recipient, requesting_user, recipient_entities).dispatch_safely)


class TeamMembershipNotification(MessageNotification):
    """Notification when the recipient is added to a team or their team role changes."""

    notification_type = "team_membership_notification"

    team: models.ForeignKey = models.ForeignKey(
        "teams.Team", on_delete=models.CASCADE, help_text="Team the recipient was added to."
    )


class NoteSharedNotification(MessageNotification):
    """Notification when the recipient's access to a fleeting note changes, or someone joins their note via a link."""

    notification_type = "note_shared_notification"

    note: models.ForeignKey = models.ForeignKey(
        "notes.Note", on_delete=models.CASCADE, help_text="Fleeting note shared with the recipient."
    )


class NewUserNotification(MessageNotification):
    """Notification when a new user registers."""

    notification_type = "new_user_notification"

    new_user: models.ForeignKey = models.ForeignKey(
        CradleUser, on_delete=models.CASCADE, help_text="Newly registered user."
    )

    @property
    def get_mail(self):
        """Return NewUserNotificationMail for the new user."""
        return NewUserNotificationMail(self.user, self.new_user)


class ReportRenderNotification(MessageNotification):
    """Notification when a published report is ready for download."""

    notification_type = "report_render_notification"

    published_report: models.ForeignKey = models.ForeignKey(
        "publish.PublishedReport",
        on_delete=models.CASCADE,
        related_name="render_notifications",
        help_text="Report that finished rendering.",
    )

    @property
    def get_mail(self):
        """Return ReportReadyMail for the published report."""
        return ReportReadyMail(self.user, self.published_report)


class ReportProcessingErrorNotification(MessageNotification):
    """Notification when report processing fails."""

    notification_type = "report_processing_error_notification"

    published_report: models.ForeignKey = models.ForeignKey(
        "publish.PublishedReport",
        on_delete=models.CASCADE,
        related_name="processing_error_notifications",
        help_text="Report that failed to process.",
    )
    error_message: models.TextField = models.TextField(
        blank=True, null=True, help_text="Error details from the processing failure."
    )

    @property
    def get_mail(self):
        """Return ReportErrorMail for the processing failure."""
        return ReportErrorMail(self.user, self.published_report, self.error_message)


class EnrichmentCompleteNotification(MessageNotification):
    """Notification when an enrichment request completes successfully."""

    notification_type = "enrichment_complete_notification"

    enrichment_request: models.ForeignKey = models.ForeignKey(
        "intelio.EnrichmentRequest",
        on_delete=models.CASCADE,
        related_name="complete_notifications",
        help_text="Enrichment request that completed.",
    )

    @property
    def get_mail(self):
        """Return EnrichmentReadyMail for the completed enrichment."""
        return EnrichmentReadyMail(self.user, self.enrichment_request)


class EnrichmentErrorNotification(MessageNotification):
    """Notification when an enrichment request fails."""

    notification_type = "enrichment_error_notification"

    enrichment_request: models.ForeignKey = models.ForeignKey(
        "intelio.EnrichmentRequest",
        on_delete=models.CASCADE,
        related_name="error_notifications",
        help_text="Enrichment request that failed.",
    )
    error_message: models.TextField = models.TextField(
        blank=True, null=True, help_text="Error details from the enrichment failure."
    )

    @property
    def get_mail(self):
        """Return EnrichmentErrorMail for the failed enrichment."""
        return EnrichmentErrorMail(self.user, self.enrichment_request, self.error_message)


class DigestCompleteNotification(MessageNotification):
    """Notification when a digest import finishes, possibly with warnings."""

    notification_type = "digest_complete_notification"

    digest: models.ForeignKey = models.ForeignKey(
        "intelio.BaseDigest",
        on_delete=models.CASCADE,
        related_name="complete_notifications",
        help_text="Digest that finished.",
    )


class DigestErrorNotification(MessageNotification):
    """Notification when a digest import fails."""

    notification_type = "digest_error_notification"

    digest: models.ForeignKey = models.ForeignKey(
        "intelio.BaseDigest",
        on_delete=models.CASCADE,
        related_name="error_notifications",
        help_text="Digest that failed.",
    )
