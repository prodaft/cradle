"""Notification models for user-facing alerts (access, reports, enrichments)."""

import logging
import operator
import uuid
from collections.abc import Callable, Iterable
from functools import reduce

from django.db import models, transaction
from django.db.models import Q, QuerySet
from django.utils import timezone
from django_lifecycle import AFTER_CREATE, BEFORE_CREATE, LifecycleModel, hook

from access.enums import ACCESS_RANK, AccessRequestOutcome, AccessType
from access.exceptions import AccessAlreadyGrantedException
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


REQUIRED_LINKS: dict[str, tuple[str, ...]] = {
    "message_notification": (),
    "access_granted_notification": ("entity",),
    "access_request_notification": ("requesting_user", "entity"),
    "team_membership_notification": ("team",),
    "note_shared_notification": ("note",),
    "new_user_notification": ("new_user",),
    "report_render_notification": ("published_report",),
    "report_processing_error_notification": ("published_report",),
    "enrichment_complete_notification": ("enrichment_request",),
    "enrichment_error_notification": ("enrichment_request",),
    "digest_complete_notification": ("digest",),
    "digest_error_notification": ("digest",),
}


class MessageNotification(LifecycleModel):
    """A notification. Each type is a proxy class of this one, picked by ``type`` when a row is loaded.

    Dispatches email on creation via get_mail.
    """

    notification_type = "message_notification"

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    type: models.CharField = models.CharField(
        max_length=64,
        default=notification_type,
        editable=False,
        help_text="Type of notification: the notification_type of its class.",
    )
    message: models.CharField = models.CharField(help_text="Human-readable notification text.")
    error_message: models.TextField = models.TextField(
        blank=True, null=True, help_text="Error details, for notifications of a failure."
    )
    requested_access: models.CharField = models.CharField(
        max_length=20,
        choices=AccessType.choices,
        null=True,
        blank=True,
        help_text="Lowest access that satisfies an access request; null on requests made before it was recorded.",
    )
    user: models.ForeignKey = models.ForeignKey(
        CradleUser, on_delete=models.CASCADE, help_text="Recipient of the notification."
    )
    entity: models.ForeignKey = models.ForeignKey(
        Entry,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Entity access was granted or requested for.",
    )
    requesting_user: models.ForeignKey = models.ForeignKey(
        CradleUser,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="User who requested access.",
    )
    team: models.ForeignKey = models.ForeignKey(
        "teams.Team",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Team the recipient was added to.",
    )
    note: models.ForeignKey = models.ForeignKey(
        "notes.Note",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Fleeting note shared with the recipient.",
    )
    new_user: models.ForeignKey = models.ForeignKey(
        CradleUser,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Newly registered user.",
    )
    published_report: models.ForeignKey = models.ForeignKey(
        "publish.PublishedReport",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Report that finished rendering or failed to process.",
    )
    enrichment_request: models.ForeignKey = models.ForeignKey(
        "intelio.EnrichmentRequest",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Enrichment request that completed or failed.",
    )
    digest: models.ForeignKey = models.ForeignKey(
        "intelio.BaseDigest",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="+",
        help_text="Digest that finished or failed.",
    )
    denied_by: models.ForeignKey = models.ForeignKey(
        CradleUser,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="+",
        help_text="User who denied the access request.",
    )
    is_unread: models.BooleanField = models.BooleanField(
        default=True, help_text="Whether the notification has been read."
    )
    is_marked_unread: models.BooleanField = models.BooleanField(
        default=False, help_text="User manually marked as unread."
    )

    created_at: models.DateTimeField = models.DateTimeField(
        auto_now_add=True, help_text="When the notification was created."
    )
    denied_at: models.DateTimeField = models.DateTimeField(
        null=True, blank=True, help_text="When the access request was denied; null while it is open."
    )

    objects = NotificationManager()

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=reduce(
                    operator.or_,
                    (
                        Q(type=notification_type, **{f"{link}__isnull": False for link in links})
                        for notification_type, links in REQUIRED_LINKS.items()
                    ),
                ),
                name="notification_type_has_its_links",
            )
        ]

    @classmethod
    def from_db(cls, db, field_names, values):
        """Load a row as the class of its ``type``."""
        if cls is MessageNotification and "type" in field_names:
            cls = NOTIFICATION_CLASSES.get(values[field_names.index("type")], cls)
        return super(MessageNotification, cls).from_db(db, field_names, values)

    @hook(BEFORE_CREATE)
    def set_type(self):
        self.type = self.notification_type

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

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return AccessGrantedMail for the entity access grant."""
        return AccessGrantedMail(self.user, self.entity)

    @classmethod
    def notify_change(cls, user: CradleUser, entity: Entry, before: AccessType) -> None:
        after = Access.objects.effective_access_type(user, entity)
        if after == before:
            return
        if after == AccessType.NONE:
            MessageNotification.objects.create(user=user, message=f'Your access to "{entity.name}" was removed.')
        elif ACCESS_RANK[after] > ACCESS_RANK[before]:
            cls.objects.create(
                user=user, entity=entity, message=f'Your access to "{entity.name}" was changed to {after.label}.'
            )
        else:
            MessageNotification.objects.create(
                user=user, message=f'Your access to "{entity.name}" was lowered to {after.label}.'
            )


class AccessRequestNotification(MessageNotification):
    """Notification when another user requests access to an entity."""

    notification_type = "access_request_notification"

    class Meta:
        proxy = True

    @classmethod
    def request_access(
        cls,
        requesting_user: CradleUser,
        entities: QuerySet[Entry],
        access_types: set[AccessType],
        message: Callable[[Entry], str],
    ) -> AccessRequestOutcome:
        """Ask for ``access_types`` to whichever of ``entities`` the user lacks it for (see ``notify_granters``)."""
        missing = list(
            Access.objects.inaccessible_entries(requesting_user, entities, access_types).select_related(
                "entry_class", "team"
            )
        )
        if not missing:
            return AccessRequestOutcome.HAS_ACCESS
        requested_access = min(access_types, key=ACCESS_RANK.__getitem__)
        return cls.notify_granters(requesting_user, missing, message, requested_access)

    @property
    def satisfying_access(self) -> AccessType:
        return AccessType(self.requested_access or AccessType.READ_WRITE)

    def deny(self, denied_by: CradleUser) -> None:
        """Deny every open request ``requesting_user`` made for ``entity``, for all recipients, and tell the requester.

        The message names the entity only if the requester can read it: a restricted note's request does not tell them
        which entities it is for.
        """
        with transaction.atomic():
            open_requests = (
                type(self)
                .objects.select_for_update()
                .filter(requesting_user_id=self.requesting_user_id, entity_id=self.entity_id, denied_at__isnull=True)
            )
            open_ids = list(open_requests.values_list("pk", flat=True))
            if self.pk not in open_ids:
                return
            requester_access = Access.objects.effective_access_type(self.requesting_user, self.entity)
            if ACCESS_RANK[requester_access] >= ACCESS_RANK[self.satisfying_access]:
                raise AccessAlreadyGrantedException(
                    detail=f"That user already has {requester_access.label.lower()} to this entity."
                )
            type(self).objects.filter(pk__in=open_ids).update(denied_by=denied_by, denied_at=timezone.now())
            if requester_access == AccessType.NONE:
                message = "Your request for access to an entity was denied."
            else:
                message = f'Your request for access to "{self.entity.name}" was denied.'
            MessageNotification.objects.create(user=self.requesting_user, message=message)

    def grant(self, access_type: AccessType) -> None:
        with transaction.atomic():
            before = Access.objects.effective_access_type(self.requesting_user, self.entity)
            if ACCESS_RANK[before] >= ACCESS_RANK[access_type]:
                raise AccessAlreadyGrantedException(
                    detail=f"That user already has {before.label.lower()} to this entity."
                )
            Access.objects.update_or_create(
                user=self.requesting_user, entity=self.entity, defaults={"access_type": access_type}
            )
            AccessGrantedNotification.notify_change(self.requesting_user, self.entity, before)

    @classmethod
    def notify_granters(
        cls,
        requesting_user: CradleUser,
        entities: Iterable[Entry],
        message: Callable[[Entry], str],
        requested_access: AccessType,
    ) -> AccessRequestOutcome:
        """Notify everyone who decides access to ``entities`` that ``requesting_user`` asked for it.

        Each recipient (see ``teams.rules.access_request_recipients``) gets one notification per entity, saved on its
        own so its broadcast hook runs, and one email listing them all. An entity whose open request the recipient has
        not read yet is skipped when that request asked for ``requested_access`` or more, so asking again does not
        notify twice.
        """
        covering = [t for t, rank in ACCESS_RANK.items() if rank >= ACCESS_RANK[requested_access]]
        unread_skipped = False
        requested: dict[CradleUser, list[Entry]] = {}
        with transaction.atomic():
            for entity in entities:
                unread_by = set(
                    cls.objects.filter(
                        Q(requested_access__isnull=True) | Q(requested_access__in=covering),
                        requesting_user=requesting_user,
                        entity=entity,
                        is_unread=True,
                        denied_at__isnull=True,
                    ).values_list("user_id", flat=True)
                )
                for recipient in access_request_recipients(entity):
                    if recipient.id in unread_by:
                        unread_skipped = True
                        continue
                    cls.objects.create(
                        user=recipient,
                        requesting_user=requesting_user,
                        entity=entity,
                        message=message(entity),
                        requested_access=requested_access,
                    )
                    requested.setdefault(recipient, []).append(entity)
            for recipient, recipient_entities in requested.items():
                transaction.on_commit(AccessRequestMail(recipient, requesting_user, recipient_entities).dispatch_safely)
        if requested:
            return AccessRequestOutcome.SENT
        return AccessRequestOutcome.ALREADY_REQUESTED if unread_skipped else AccessRequestOutcome.NO_GRANTERS


class TeamMembershipNotification(MessageNotification):
    """Notification when the recipient is added to a team or their team role changes."""

    notification_type = "team_membership_notification"

    class Meta:
        proxy = True


class NoteSharedNotification(MessageNotification):
    """Notification when the recipient's access to a fleeting note changes, or someone joins their note via a link."""

    notification_type = "note_shared_notification"

    class Meta:
        proxy = True


class NewUserNotification(MessageNotification):
    """Notification when a new user registers."""

    notification_type = "new_user_notification"

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return NewUserNotificationMail for the new user."""
        return NewUserNotificationMail(self.user, self.new_user)


class ReportRenderNotification(MessageNotification):
    """Notification when a published report is ready for download."""

    notification_type = "report_render_notification"

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return ReportReadyMail for the published report."""
        return ReportReadyMail(self.user, self.published_report)


class ReportProcessingErrorNotification(MessageNotification):
    """Notification when report processing fails."""

    notification_type = "report_processing_error_notification"

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return ReportErrorMail for the processing failure."""
        return ReportErrorMail(self.user, self.published_report, self.error_message)


class EnrichmentCompleteNotification(MessageNotification):
    """Notification when an enrichment request completes successfully."""

    notification_type = "enrichment_complete_notification"

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return EnrichmentReadyMail for the completed enrichment."""
        return EnrichmentReadyMail(self.user, self.enrichment_request)


class EnrichmentErrorNotification(MessageNotification):
    """Notification when an enrichment request fails."""

    notification_type = "enrichment_error_notification"

    class Meta:
        proxy = True

    @property
    def get_mail(self):
        """Return EnrichmentErrorMail for the failed enrichment."""
        return EnrichmentErrorMail(self.user, self.enrichment_request, self.error_message)


class DigestCompleteNotification(MessageNotification):
    """Notification when a digest import finishes, possibly with warnings."""

    notification_type = "digest_complete_notification"

    class Meta:
        proxy = True


class DigestErrorNotification(MessageNotification):
    """Notification when a digest import fails."""

    notification_type = "digest_error_notification"

    class Meta:
        proxy = True


NOTIFICATION_CLASSES: dict[str, type[MessageNotification]] = {
    cls.notification_type: cls for cls in (MessageNotification, *MessageNotification.__subclasses__())
}
