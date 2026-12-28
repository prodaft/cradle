"""User serializers for CRUD, auth, OAuth, 2FA, sessions, and config."""

import uuid
from typing import Any, Dict, List, cast
from urllib.parse import urlsplit

from django.conf import settings
from django.contrib.auth import password_validation
from django.contrib.auth.backends import AllowAllUsersModelBackend
from django.contrib.auth.models import update_last_login
from django.core.exceptions import ValidationError as DjangoValidationError
from drf_spectacular.utils import extend_schema_serializer
from rest_framework import serializers
from rest_framework.exceptions import AuthenticationFailed
from rest_framework_simplejwt.authentication import AuthUser
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.tokens import Token

from .exceptions import (
    ActionNotAllowedException,
    EmailConfirmationFailedException,
    InvalidPasswordException,
    UserAlreadyExistsException,
    UsernameUnavailableException,
)
from .models import CradleUser, UserSession
from .utils.link_tokens import LinkTokenStatus, email_confirmation_tokens
from .utils.oauth import oauth_methods
from .utils.validators import password_validator

USERNAME_HELP = "Unique username, used to sign in"
EMAIL_HELP = "Used for notifications and password resets"
IS_ACTIVE_HELP = "Whether the user can sign in"


class UserCreateSerializer(serializers.ModelSerializer):
    """Serializer for user creation (signup). Validates username, email, password."""

    email = serializers.EmailField(
        required=True, max_length=CradleUser._meta.get_field("email").max_length, help_text=EMAIL_HELP
    )

    class Meta:
        model = CradleUser
        fields = [
            "username",
            "email",
            "password",
            "vim_mode",
            "date_format",
        ]
        extra_kwargs: Dict[str, Dict[str, List]] = {
            "username": {"validators": [], "help_text": USERNAME_HELP},
            "password": {"help_text": "User password (min 12 chars, upper, lower, digit, special)"},
        }

    allows_identity_change = False

    def validate_username(self, value: str) -> str:
        """Check the characters of a new username; keep a user's current one (a self-rename is refused in ``validate``).

        ``extra_kwargs`` drop the field's validators for the 409 on a taken username; this restores the character check.
        """
        if self.instance is None or (self.allows_identity_change and value != self.instance.username):
            CradleUser.username_validator(value)
        return value

    def validate(self, data: Any, nocheck_pw: bool = False) -> Any:
        """Refuse identity changes (403), check duplicate username/email (409), validate password (400).

        The refusal comes first, so a self-edit cannot learn which usernames or emails are taken.

        Args:
            data: Dictionary containing the attributes of the User entry.

        Returns:
            The validated data.

        Raises:
            ActionNotAllowedException: If a self-edit changes the username or email (403).
            UsernameUnavailableException: If username already exists (409).
            UserAlreadyExistsException: If email already exists (409).
            InvalidPasswordException: If password fails validation (400).
        """
        if self.instance is not None and not self.allows_identity_change:
            if data.get("username", self.instance.username) != self.instance.username:
                raise ActionNotAllowedException(detail="You cannot change your username.")
            if data.get("email", self.instance.email) != self.instance.email:
                raise ActionNotAllowedException(detail="You cannot change your email.")

        others = CradleUser.objects.all() if self.instance is None else CradleUser.objects.exclude(pk=self.instance.pk)
        if "username" in data and others.filter(username=data["username"]).exists():
            raise UsernameUnavailableException(detail="That username is already taken.")
        if "email" in data and others.filter(email=data["email"]).exists():
            raise UserAlreadyExistsException(detail="A user with this email already exists.")

        if "password" in data and not nocheck_pw:
            try:
                password_validation.validate_password(data["password"], password_validators=password_validator())
            except DjangoValidationError as e:
                raise InvalidPasswordException(list(e.messages))

        return super().validate(data)

    def create(self, validated_data: Any):
        """Creates a new Users entry based on the validated data.

        Args:
            validated_data: Dictionary containing the attributes of the User entry.

        Returns:
            The created User entry.
        """
        return CradleUser.objects.create_user(
            **validated_data,
        )

    def update(self, instance: CradleUser, validated_data: dict[str, Any]):
        """``validate`` refuses username and email changes; ``UserDetail.patch`` refuses password changes."""
        instance.vim_mode = validated_data.get("vim_mode", instance.vim_mode)
        instance.date_format = validated_data.get("date_format", instance.date_format)
        instance.save()

        return instance


class UserCreateSerializerAdmin(UserCreateSerializer):
    """Admin serializer for user creation/update. Skips password validation, allows role/status fields."""

    allows_identity_change = True

    class Meta:
        model = CradleUser
        fields = [
            "username",
            "email",
            "password",
            "vim_mode",
            "date_format",
            "role",
            "email_confirmed",
            "is_active",
        ]
        extra_kwargs: Dict[str, Dict[str, List]] = {
            "username": {"validators": [], "help_text": USERNAME_HELP},
            "password": {"help_text": "User password (admin can skip validation)"},
            "is_active": {"help_text": IS_ACTIVE_HELP},
        }

    def validate(self, data: Any) -> Any:
        return super().validate(data, nocheck_pw=True)

    def update(self, instance: CradleUser, validated_data: dict[str, Any]):
        """Update user fields. Passwords are set through ``AdminSetPasswordView``, never here."""
        for field, value in validated_data.items():
            setattr(instance, field, value)

        instance.save()

        return instance


class UserUpdateSerializer(UserCreateSerializerAdmin):
    """Schema for PATCH user; all fields optional. Passwords are not accepted here."""

    email = serializers.EmailField(
        required=False, max_length=CradleUser._meta.get_field("email").max_length, help_text=EMAIL_HELP
    )
    username = serializers.CharField(
        required=False, max_length=CradleUser._meta.get_field("username").max_length, help_text=USERNAME_HELP
    )

    class Meta(UserCreateSerializerAdmin.Meta):
        fields = [f for f in UserCreateSerializerAdmin.Meta.fields if f != "password"]


@extend_schema_serializer(component_name="ChangePassword")
class ChangePasswordSerializer(serializers.Serializer):
    """Serializer for change password request and validation."""

    old_password = serializers.CharField(required=True, help_text="Current password of the user")
    new_password = serializers.CharField(required=True, help_text="New password to set")

    def validate(self, data):
        """Validate new_password against password policy."""
        try:
            password_validation.validate_password(data["new_password"], password_validators=password_validator())
        except DjangoValidationError as e:
            raise InvalidPasswordException(list(e.messages))
        return data


class UserRetrieveSerializer(serializers.ModelSerializer):
    """Serializer for user detail response. Includes role, 2FA status, OAuth connections."""

    oauth_connections = serializers.SerializerMethodField()
    has_password = serializers.SerializerMethodField()
    two_factor_enabled = serializers.BooleanField(
        read_only=True, help_text="Whether the user has a confirmed 2FA device"
    )

    class Meta:
        model = CradleUser
        fields = [
            "id",
            "username",
            "email",
            "email_confirmed",
            "role",
            "is_active",
            "has_password",
            "two_factor_enabled",
            "oauth_connections",
            "vim_mode",
            "date_format",
            "date_joined",
            "last_active_at",
        ]
        read_only_fields = ["date_joined", "last_active_at"]
        extra_kwargs = {
            "username": {"help_text": USERNAME_HELP},
            "email": {"help_text": EMAIL_HELP},
            "is_active": {"help_text": IS_ACTIVE_HELP},
            "date_joined": {"help_text": "When the account was created"},
        }

    def get_has_password(self, obj) -> bool:
        """Return True if the user has a local password (vs OAuth-only)."""
        return obj.has_usable_password()

    def get_oauth_connections(self, obj) -> dict:
        """Return dict of provider -> connected for each configured OAuth provider."""
        available = [method["id"] for method in oauth_methods()]

        connected = {identity.provider for identity in obj.external_identities.all()}

        connections: dict[str, bool] = {}
        for provider in available:
            connections[provider] = provider in connected
        for provider in connected:
            connections.setdefault(provider, True)

        return connections


class EssentialUserRetrieveSerializer(serializers.ModelSerializer):
    """Minimal user serializer (id, username) for nested references."""

    class Meta:
        model = CradleUser
        fields = ["id", "username"]


class OAuthConnectResponseSerializer(serializers.Serializer):
    """Result of linking an OAuth provider to the current user."""

    provider = serializers.CharField(help_text="OAuth provider ID that was linked")
    connected = serializers.BooleanField(help_text="Always true on success")
    connected_at = serializers.DateTimeField(help_text="When the link was made")


class OAuthStartSerializer(serializers.Serializer):
    """Provider and redirect_uri of an OAuth flow; the redirect_uri is checked against the whitelist."""

    provider = serializers.CharField(help_text="OAuth provider ID (e.g. google, github)")
    redirect_uri = serializers.URLField(help_text="Redirect URI used in the OAuth flow")

    def validate_redirect_uri(self, value: str) -> str:
        whitelist = settings.OAUTH_REDIRECT_URI_WHITELIST
        if not whitelist:
            return value
        parsed = urlsplit(value)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin.rstrip("/") not in [o.rstrip("/") for o in whitelist]:
            raise serializers.ValidationError("That redirect address is not allowed.")
        return value


class OAuthStartResponseSerializer(serializers.Serializer):
    """Where to send the browser to sign in with the provider."""

    authorization_url = serializers.CharField(help_text="Provider sign-in URL, with state and PKCE challenge")


class OAuthConnectSerializer(OAuthStartSerializer):
    """Serializer for the OAuth connect/login callback."""

    code = serializers.CharField(help_text="Authorization code from OAuth callback")
    state = serializers.CharField(help_text="State from OAuth callback; must match the flow this browser started")


class OAuthMethodSerializer(serializers.Serializer):
    """An OAuth provider users can sign in with or connect."""

    id = serializers.CharField(help_text="OAuth provider ID (e.g. google, github)")
    label = serializers.CharField(help_text="Provider name to show")


class UserConfigSerializer(serializers.Serializer):
    """Public config: OAuth methods and signup availability."""

    oauth_methods = OAuthMethodSerializer(many=True, help_text="List of configured OAuth providers")
    signup = serializers.BooleanField(help_text="Whether user registration is enabled")


class TokenPairRetrieveSerializer(serializers.Serializer):
    """Response schema for token obtain and refresh endpoints; the tokens themselves are set as HttpOnly cookies."""

    user_id = serializers.UUIDField(required=False, help_text="Signed-in user ID (sign-in only)")
    role = serializers.CharField(required=True, help_text="User role")
    access_expires_at = serializers.DateTimeField(required=True, help_text="Access token expiry")
    refresh_expires_at = serializers.DateTimeField(required=True, help_text="Refresh token expiry")


class TokenObtainSerializer(TokenObtainPairSerializer):
    """JWT obtain serializer with 2FA support and role in token claims."""

    otp = serializers.CharField(
        required=False,
        allow_blank=True,
        help_text="6-digit TOTP code from authenticator app (required if 2FA is enabled)",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, str]:
        """Check the credentials, then say why a correct password cannot sign in yet.

        Inactive users are let through the backend so the password is checked once, as for everyone else; the
        account state is only revealed to someone who knows the password.
        """
        self.user = AllowAllUsersModelBackend().authenticate(
            self.context.get("request"),
            username=attrs[self.username_field],
            password=attrs["password"],
        )
        if self.user is None:
            raise AuthenticationFailed(self.error_messages["no_active_account"], "no_active_account")
        self.user.check_can_sign_in()

        refresh = self.get_token(self.user)
        if jwt_settings.UPDATE_LAST_LOGIN:
            update_last_login(None, self.user)
        return {"refresh": str(refresh), "access": str(refresh.access_token)}

    @classmethod
    def get_token(cls, user: AuthUser) -> Token:
        """Retrieves a JWT token for a given CradleUser instance.

        Args:
            user: Instance of the CradleUser object.

        Returns:
            A JWT token to be used for validating further requests.
        """
        token = super().get_token(user)

        token["role"] = cast(CradleUser, user).role
        token["sid"] = str(uuid.uuid4())

        return token


class EmailConfirmSerializer(serializers.Serializer):
    """Serializer for email confirmation. Validates token and fetches user."""

    token = serializers.CharField(required=True, help_text="Email confirmation token from the link")

    def validate(self, data):
        """Set ``user`` and ``expired``; an unknown, forged or spent link is rejected."""
        token = data["token"]
        user = email_confirmation_tokens.get_user(token, CradleUser.objects.all())
        status = email_confirmation_tokens.check_link_token(user, token) if user else LinkTokenStatus.INVALID
        if status is LinkTokenStatus.INVALID:
            raise EmailConfirmationFailedException(detail="This confirmation link is invalid or has expired.")

        self.user = user
        self.expired = status is LinkTokenStatus.EXPIRED
        return data


class Enable2FASerializer(serializers.Serializer):
    """Response serializer for 2FA enable. Contains TOTP config URL for QR code."""

    config_url = serializers.CharField(required=True, help_text="TOTP provisioning URL for authenticator apps")


class OTPSerializer(serializers.Serializer):
    """Shared OTP field for 2FA verify/disable requests."""

    otp = serializers.CharField(required=True, help_text="6-digit TOTP code from authenticator app")


@extend_schema_serializer(component_name="Verify2FA")
class Verify2FASerializer(OTPSerializer):
    """Serializer for 2FA OTP verification during setup."""


@extend_schema_serializer(component_name="OAuthLogin2FA")
class OAuthLogin2FASerializer(OTPSerializer):
    """Serializer for the 2FA step of an OAuth sign-in."""


@extend_schema_serializer(component_name="StepUp")
class StepUpSerializer(serializers.Serializer):
    """Serializer for step-up password confirmation on sensitive actions."""

    password = serializers.CharField(
        required=False,
        allow_blank=True,
        help_text="Current password (required for password-based accounts)",
    )


@extend_schema_serializer(component_name="AdminSetPassword")
class AdminSetPasswordSerializer(StepUpSerializer):
    """Serializer for an admin setting another user's password, with step-up for the admin."""

    new_password = serializers.CharField(required=True, help_text="New password for the user")

    def validate_new_password(self, value: str) -> str:
        try:
            password_validation.validate_password(value, password_validators=password_validator())
        except DjangoValidationError as e:
            raise InvalidPasswordException(list(e.messages))
        return value


@extend_schema_serializer(component_name="Disable2FA")
class Disable2FASerializer(StepUpSerializer, OTPSerializer):
    """Serializer for disabling 2FA with step-up password confirmation."""


@extend_schema_serializer(component_name="PasswordReset")
class PasswordResetRequestSerializer(serializers.Serializer):
    """Serializer for password reset requests (email-based only)."""

    email = serializers.EmailField(required=True, help_text="Email address to send the password reset link to")


class PasswordResetConfirmSerializer(serializers.Serializer):
    """Serializer for password reset confirmation."""

    token = serializers.CharField(required=True, help_text="Password reset token from the email link")
    password = serializers.CharField(required=True, help_text="New password to set")

    def validate_password(self, value):
        """Validate the password using Django's password validators."""
        try:
            password_validation.validate_password(value, password_validators=password_validator())
        except DjangoValidationError as e:
            raise InvalidPasswordException(list(e.messages))
        return value


class APIKeyResponseSerializer(serializers.Serializer):
    """Serializer for API key generation response."""

    api_key = serializers.CharField(help_text="Generated API key")

    class Meta:
        ref_name = "APIKeyResponse"


class UserSimulateResponseSerializer(serializers.Serializer):
    """Response of simulating a user: the session now belongs to that user."""

    user_id = serializers.UUIDField(help_text="Simulated user ID")
    role = serializers.CharField(help_text="Simulated user's role")
    access_expires_at = serializers.DateTimeField(help_text="Access token expiry")
    refresh_expires_at = serializers.DateTimeField(help_text="Refresh token expiry")

    class Meta:
        ref_name = "UserSimulateResponse"


class ChangePasswordResponseSerializer(serializers.Serializer):
    """Serializer for change password response."""

    detail = serializers.CharField(help_text="Success message", default="Password changed successfully.")

    class Meta:
        ref_name = "ChangePasswordResponse"


class DefaultNoteTemplateSerializer(serializers.Serializer):
    """Serializer for default note template."""

    template = serializers.CharField(
        required=True,
        allow_blank=True,
        help_text="Default template text for new notes",
    )

    class Meta:
        ref_name = "DefaultNoteTemplate"


class DefaultNoteTemplateResponseSerializer(serializers.Serializer):
    """Serializer for default note template response."""

    template = serializers.CharField(help_text="Current default template for new notes", allow_null=True)

    class Meta:
        ref_name = "DefaultNoteTemplateResponse"


class UserSessionSerializer(serializers.ModelSerializer):
    """Serializer for user session information."""

    last_activity_at = serializers.DateTimeField(read_only=True, help_text="Last activity timestamp")
    is_current = serializers.SerializerMethodField(help_text="Whether this is the session making the request")

    class Meta:
        model = UserSession
        fields = [
            "id",
            "device_info",
            "ip_address",
            "created_at",
            "last_activity_at",
            "expires_at",
            "is_current",
        ]
        read_only_fields = fields

    def get_is_current(self, obj: UserSession) -> bool:
        current_jti = self.context.get("current_jti")
        return current_jti is not None and obj.refresh_token_jti == current_jti
