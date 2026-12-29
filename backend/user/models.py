"""User models: CradleUser, ExternalIdentity, UserSession, BlacklistedToken."""

import secrets
import uuid
from datetime import datetime, timedelta

from django.apps import apps
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models, transaction
from django.db.models import ExpressionWrapper, F, Q, Value
from django.db.models.lookups import Exact
from django.utils import timezone
from django_otp.plugins.otp_totp.models import TOTPDevice

from access.enums import AccessType
from core.fields import BitStringField
from history.models import LoggableModelMixin
from mail.models import ConfirmationMail, ResetPasswordMail
from management.settings import system_settings

from .constants import USER_ACCESS_VECTOR_LENGTH
from .exceptions import AccountNotActivatedException, EmailNotConfirmedException
from .managers import CradleUserManager, UserSessionQuerySet, hash_api_key
from .utils.link_tokens import email_confirmation_tokens, password_reset_tokens

_ACCESS_VECTOR_FIELD = BitStringField(max_length=USER_ACCESS_VECTOR_LENGTH, null=False, default=1, varying=False)


class UserRoles(models.TextChoices):
    """User role levels for access control."""

    ADMIN = "admin"  # Superuser
    MANAGER = "manager"  # Manages entities, entry classes and access to entities
    USER = "author"  # Writer of notes


class DateFormat(models.TextChoices):
    DAY_FIRST = "day_first", "Day first"
    MONTH_FIRST = "month_first", "Month first"
    MONTH_NAME = "month_name", "Month name"
    ISO = "iso", "ISO 8601"


class CradleUser(AbstractUser, LoggableModelMixin):
    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email: models.EmailField = models.EmailField(
        unique=True, help_text="User email address (used for notifications and password resets)"
    )
    # Users are known by username; Django's personal name fields are not used.
    first_name = None
    last_name = None

    email_confirmed: models.BooleanField = models.BooleanField(
        default=False, help_text="Whether the email address has been verified"
    )
    role: models.CharField = models.CharField(
        max_length=32, choices=UserRoles.choices, default=UserRoles.USER, help_text="User role for access control"
    )

    is_active: models.BooleanField = models.BooleanField(default=False, help_text="Whether the user can log in")

    api_key: models.CharField = models.CharField(
        max_length=64,
        blank=True,
        null=True,
        unique=True,
        help_text="SHA-256 hex digest of the API key; the key itself is shown once and never stored",
    )

    default_note_template: models.TextField = models.TextField(
        blank=True, null=True, help_text="Default template for new notes"
    )
    vim_mode: models.BooleanField = models.BooleanField(
        default=False, help_text="Whether to enable Vim keybindings in the editor"
    )
    date_format: models.CharField = models.CharField(
        max_length=16,
        choices=DateFormat.choices,
        default=DateFormat.DAY_FIRST,
        help_text="How dates and times are shown",
    )

    last_active_at: models.DateTimeField = models.DateTimeField(
        null=True,
        blank=True,
        help_text="When the user last signed in, renewed a session or used their API key",
    )

    USERNAME_FIELD = "username"
    REQUIRED_FIELDS = ["password", "email"]
    EMAIL_FIELD = "email"

    objects: CradleUserManager = CradleUserManager()  # type: ignore

    def __str__(self) -> str:
        """Return the username."""
        return self.username

    def get_full_name(self) -> str:
        """Empty, as there are no name fields; Django's admin then shows just the username."""
        return ""

    def __eq__(self, value: object) -> bool:
        """Compare users by primary key; return False for non-CradleUser."""
        if not isinstance(value, CradleUser):
            return False

        return value.pk == self.pk

    def send_email_confirmation(self) -> bool:
        """Queue an email with a new confirmation link. No-op if already confirmed.

        Returns False if the email could not be queued; the failure is logged.
        """
        if self.email_confirmed:
            return True

        return ConfirmationMail(self, email_confirmation_tokens.make_link_token(self)).dispatch_safely()

    def send_password_reset(self) -> bool:
        """Queue an email with a new password reset link.

        Returns False if the email could not be queued; the failure is logged.
        """
        return ResetPasswordMail(self, password_reset_tokens.make_link_token(self)).dispatch_safely()

    def __hash__(self) -> int:
        """Hash by primary key for use in sets/dicts."""
        return hash(self.pk)

    def propagate_from(self, log) -> None:
        """No-op: User has no linked loggables to propagate to."""
        return

    def _propagate_log(self, log) -> None:
        """No-op: User has no linked loggables to propagate to."""
        return

    @property
    def is_admin(self) -> bool:
        """True if user has the Cradle admin role (unrelated to Django's ``is_staff``/``is_superuser``)."""
        return self.role == UserRoles.ADMIN

    @property
    def is_manager(self) -> bool:
        """True if user manages entities and entry classes, and grants access to entities."""
        return self.role == UserRoles.MANAGER or self.is_admin

    @property
    def two_factor_enabled(self) -> bool:
        """True if the user has a confirmed TOTP device.

        List views may prefetch the confirmed devices into ``confirmed_totp_devices`` to avoid a query per user.
        """
        prefetched = getattr(self, "confirmed_totp_devices", None)
        if prefetched is not None:
            return bool(prefetched)
        return TOTPDevice.objects.filter(user=self, confirmed=True).exists()

    @property
    def can_see_restricted_notes(self) -> bool:
        """Whether this user may learn that published notes they cannot read exist.

        Off unless enabled in the search settings; admins can read every note, so it never applies to them.
        """
        return not self.is_admin and system_settings.search.reveal_restricted_matches

    def check_can_sign_in(self) -> None:
        """Refuse this user if their email is not confirmed or their account is not active.

        Call it only once their credentials have passed, so the account state is not revealed to anyone else.
        """
        if not self.email_confirmed:
            raise EmailNotConfirmedException(detail="Your email is not confirmed.")
        if not self.is_active:
            raise AccountNotActivatedException(detail="Your account is not activated.")

    def generate_api_key(self) -> str:
        """Issue a new API key, replacing any previous one, and return it.

        Only its digest is stored, so the returned raw key cannot be recovered later.
        """
        key = secrets.token_hex(24)
        self.api_key = hash_api_key(key)
        self.save(update_fields=["api_key"])
        return key

    def change_password(self, raw_password: str, *, keep_jti: str | None = None) -> None:
        """Set a new password and end every session except ``keep_jti``'s.

        The new password hash also spends any pending reset link, as its token is signed over the old one.
        """
        with transaction.atomic():
            self.set_password(raw_password)
            self.save(update_fields=["password"])
            self.revoke_sessions(keep_jti=keep_jti)

    def mark_active(self, min_interval: timedelta = timedelta(0)) -> None:
        """Set ``last_active_at`` to now, unless it was already set within ``min_interval``.

        Written with a queryset update, so it sends no save signals.
        """
        now = timezone.now()
        if self.last_active_at and now - self.last_active_at < min_interval:
            return
        CradleUser.objects.filter(pk=self.pk).update(last_active_at=now)
        self.last_active_at = now

    def revoke_sessions(self, keep_jti: str | None = None) -> None:
        """End every login session except the one whose refresh token is ``keep_jti``.

        Blacklists the refresh tokens and deletes the session rows; deleting a row also stops its access tokens
        and closes its WebSockets (see ``user.signals``).
        """
        sessions = UserSession.objects.filter(user=self)
        if keep_jti:
            sessions = sessions.exclude(refresh_token_jti=keep_jti)
        sessions.revoke()

    def can_view(self, other: "CradleUser") -> bool:
        """Whether this user may view ``other``'s account data (themselves, or any user if admin)."""
        return self.pk == other.pk or self.is_admin

    def can_manage(self, other: "CradleUser") -> bool:
        """Whether this user may change ``other``'s account (themselves, or a non-admin if admin)."""
        return self.pk == other.pk or (self.is_admin and not other.is_admin)

    def _compute_access_bitmask(self) -> int:
        """Compute the access bitmask from the user's direct and team entity accesses."""
        Access = apps.get_model("access", "Access")
        Entry = apps.get_model("entries", "Entry")
        granted = Access.objects.granted_entity_ids(self.pk, {AccessType.READ, AccessType.READ_WRITE})
        acvec = 1
        for offset in Entry.objects.filter(id__in=granted).values_list("acvec_offset", flat=True):
            acvec |= 1 << offset
        return acvec

    @property
    def access_vector(self) -> str:
        """Bitstring of entity access permissions (all 1s for admin)."""
        if self.is_admin:
            return "1" * USER_ACCESS_VECTOR_LENGTH
        return _ACCESS_VECTOR_FIELD.get_prep_value(self._compute_access_bitmask())

    def covers_access_vector(self) -> Q | Exact:
        """Query condition: the row's ``access_vector`` has no bit outside the user's (no condition for admins).

        Usable in ``filter()`` and inside ``Q``.
        """
        if self.is_admin:
            return Q()
        vector = Value(self.access_vector, output_field=_ACCESS_VECTOR_FIELD)
        return Exact(ExpressionWrapper(F("access_vector").bitor(vector), output_field=_ACCESS_VECTOR_FIELD), vector)

    def enable_2fa(self) -> str | None:
        """Start 2FA setup and return the config URL of the pending TOTP device.

        Reuses the newest pending device and drops older ones. Returns None if 2FA is already enabled.
        """
        with transaction.atomic():
            devices = list(TOTPDevice.objects.select_for_update().filter(user=self).order_by("-id"))
            if any(device.confirmed for device in devices):
                return None
            if not devices:
                device = TOTPDevice.objects.create(
                    user=self,
                    name=f"Default device for {self.username}",
                    confirmed=False,
                )
                return device.config_url
            TOTPDevice.objects.filter(pk__in=[device.pk for device in devices[1:]]).delete()
            return devices[0].config_url

    def verify_otp(self, otp: str) -> bool:
        """Verify a 2FA one-time password against the user's TOTP devices."""
        with transaction.atomic():
            unconfirmed_devices = TOTPDevice.objects.select_for_update().filter(user=self, confirmed=False)

            for device in unconfirmed_devices:
                if device.verify_token(otp):
                    device.confirmed = True
                    device.save()

                    unconfirmed_devices.exclude(id=device.id).delete()
                    return True

            for device in TOTPDevice.objects.filter(user=self, confirmed=True):
                if device.verify_token(otp):
                    return True

        return False

    def disable_2fa(self) -> None:
        """Disable 2FA by removing all TOTP devices for the user."""
        TOTPDevice.objects.filter(user=self).delete()


class ExternalIdentity(models.Model):
    """Links a Cradle user to an external OAuth/OIDC identity."""

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user: models.ForeignKey = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="external_identities",
        help_text="Cradle user this identity is linked to",
    )
    provider: models.CharField = models.CharField(
        max_length=64, help_text="OAuth/OIDC provider name (e.g. google, github)"
    )
    subject: models.CharField = models.CharField(max_length=255, help_text="Provider's unique identifier for this user")
    issuer: models.CharField = models.CharField(
        max_length=255, blank=True, null=True, help_text="OIDC issuer URL when applicable"
    )
    email: models.EmailField = models.EmailField(blank=True, null=True, help_text="Email from the identity provider")
    email_verified: models.BooleanField = models.BooleanField(
        default=False, help_text="Whether the provider verified this email"
    )
    display_name: models.CharField = models.CharField(
        max_length=255, blank=True, null=True, help_text="Display name from the provider"
    )
    raw_claims: models.JSONField = models.JSONField(
        blank=True, null=True, help_text="Raw OAuth/OIDC claims from the provider"
    )
    last_login_at: models.DateTimeField = models.DateTimeField(
        blank=True, null=True, help_text="Last login via this identity"
    )
    created_at: models.DateTimeField = models.DateTimeField(auto_now_add=True, help_text="When the identity was linked")
    updated_at: models.DateTimeField = models.DateTimeField(auto_now=True, help_text="Last update timestamp")

    class Meta:
        indexes = [
            models.Index(fields=["user"]),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "subject", "issuer"],
                name="unique_external_identity",
            ),
        ]

    def __str__(self):
        issuer_part = f"@{self.issuer}" if self.issuer else ""
        return f"{self.provider}:{self.subject}{issuer_part}"

    @classmethod
    def max_length(cls, field_name: str) -> int:
        """The longest value the ``field_name`` column stores."""
        return cls._meta.get_field(field_name).max_length


class UserSession(models.Model):
    """Track active user sessions based on refresh tokens."""

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user: models.ForeignKey = models.ForeignKey(
        CradleUser, on_delete=models.CASCADE, related_name="sessions", help_text="User this session belongs to"
    )
    refresh_token_jti: models.CharField = models.CharField(
        max_length=255,
        unique=True,
        help_text="JWT ID of the refresh token",
    )
    device_info: models.CharField = models.CharField(
        max_length=255, blank=True, null=True, help_text="Device/browser information"
    )
    ip_address: models.CharField = models.CharField(
        max_length=45, blank=True, null=True, help_text="IP address of the session"
    )
    created_at: models.DateTimeField = models.DateTimeField(auto_now_add=True, help_text="When the session was created")
    last_activity_at: models.DateTimeField = models.DateTimeField(auto_now=True, help_text="Last activity timestamp")
    expires_at: models.DateTimeField = models.DateTimeField(help_text="When the refresh token expires")

    objects = UserSessionQuerySet.as_manager()

    class Meta:
        ordering = ["-last_activity_at"]
        indexes = [
            models.Index(fields=["user", "-last_activity_at"]),
        ]

    def __str__(self) -> str:
        """Return session description with user and device."""
        return f"Session for {self.user.username} - {self.device_info or 'Unknown device'}"

    @classmethod
    def is_active(cls, session_id: str | None, user: CradleUser) -> bool:
        """Whether the login session exists for ``user`` and has not expired.

        Revoking a session deletes its row, so this stops its access tokens before they expire.
        """
        return bool(session_id) and cls.objects.active().filter(id=session_id, user=user).exists()


class BlacklistedToken(models.Model):
    """Track blacklisted refresh tokens to prevent their use after revocation."""

    jti: models.CharField = models.CharField(
        max_length=255,
        unique=True,
        help_text="JWT ID of the blacklisted token",
    )
    blacklisted_at: models.DateTimeField = models.DateTimeField(
        auto_now_add=True, help_text="When the token was blacklisted"
    )
    expires_at: models.DateTimeField = models.DateTimeField(help_text="When the token expires (for cleanup purposes)")

    class Meta:
        ordering = ["-blacklisted_at"]

    def __str__(self) -> str:
        """Return blacklisted token identifier."""
        return f"Blacklisted token {self.jti}"

    @classmethod
    def is_blacklisted(cls, jti: str) -> bool:
        """Check if a token JTI is blacklisted."""
        return cls.objects.filter(jti=jti).exists()

    @classmethod
    def blacklist_token(cls, jti: str, expires_at: datetime) -> bool:
        """Add a token JTI to the blacklist (idempotent via get_or_create).

        Returns:
            True if this call blacklisted the token, False if it already was.
        """
        _, created = cls.objects.get_or_create(
            jti=jti,
            defaults={"expires_at": expires_at},
        )
        return created
