"""Signed tokens for emailed links (password reset, email confirmation). Nothing is stored.

A link token is ``<base64 user id>.<Django token>``. Django's generator signs the user's id, password hash,
last_login and email with SECRET_KEY, so a token stops working as soon as any of them changes: a password reset
link is spent once the password is set. Each flow sets its own lifetime (``max_age``) instead of Django's global
PASSWORD_RESET_TIMEOUT, and tells an expired token apart from an invalid one.
"""

import uuid
from datetime import timedelta
from enum import Enum

from django.contrib.auth.tokens import PasswordResetTokenGenerator
from django.db.models import QuerySet
from django.utils.crypto import constant_time_compare
from django.utils.encoding import force_bytes
from django.utils.http import base36_to_int, urlsafe_base64_decode, urlsafe_base64_encode


class LinkTokenStatus(Enum):
    VALID = "valid"
    EXPIRED = "expired"
    INVALID = "invalid"


class LinkTokenGenerator(PasswordResetTokenGenerator):
    """Makes and checks the token of one kind of emailed link."""

    max_age: timedelta

    def make_link_token(self, user) -> str:
        return f"{urlsafe_base64_encode(force_bytes(user.pk))}.{self.make_token(user)}"

    def get_user(self, link_token: str, queryset: QuerySet):
        """The user a link token names, from ``queryset``; None if it names none. Does not check the signature."""
        encoded_id, _, _ = link_token.partition(".")
        try:
            user_id = uuid.UUID(urlsafe_base64_decode(encoded_id).decode())
        except ValueError:
            return None
        return queryset.filter(pk=user_id).first()

    def check_link_token(self, user, link_token: str) -> LinkTokenStatus:
        """Whether ``link_token`` is a valid, expired or invalid token of this kind for ``user``."""
        # The user id in front needs no check of its own: the signature covers it.
        token = link_token.partition(".")[2]
        try:
            timestamp = base36_to_int(token.partition("-")[0])
        except ValueError:
            return LinkTokenStatus.INVALID

        secrets = [self.secret, *self.secret_fallbacks]
        if not any(
            constant_time_compare(self._make_token_with_timestamp(user, timestamp, secret), token) for secret in secrets
        ):
            return LinkTokenStatus.INVALID
        if self._num_seconds(self._now()) - timestamp > self.max_age.total_seconds():
            return LinkTokenStatus.EXPIRED
        return LinkTokenStatus.VALID


class PasswordResetLinkTokens(LinkTokenGenerator):
    key_salt = "user.password_reset"
    max_age = timedelta(hours=1)


class EmailConfirmationLinkTokens(LinkTokenGenerator):
    key_salt = "user.email_confirmation"
    max_age = timedelta(hours=24)

    def _make_hash_value(self, user, timestamp) -> str:
        # Confirming the email spends the link.
        return f"{super()._make_hash_value(user, timestamp)}{user.email_confirmed}"


password_reset_tokens = PasswordResetLinkTokens()
email_confirmation_tokens = EmailConfirmationLinkTokens()
