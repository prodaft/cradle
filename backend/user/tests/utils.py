"""Shared user test helpers: a base test case, and tokens issued the way login and emailed links issue them."""

from datetime import timedelta
from unittest.mock import patch

from django.test import TestCase
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from ..models import CradleUser, UserSession
from ..serializers import TokenObtainSerializer
from ..utils.link_tokens import LinkTokenGenerator


class UserTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()

    def tearDown(self):
        self.patcher.stop()


def login_tokens(user: CradleUser) -> tuple[RefreshToken, AccessToken]:
    """Return a refresh/access pair bound to a new login session (cookie auth rejects tokens without one)."""
    refresh = TokenObtainSerializer.get_token(user)
    UserSession.objects.record(user, refresh)
    return refresh, refresh.access_token


def session_access_token(user: CradleUser) -> AccessToken:
    """Return an access token bound to a new login session."""
    return login_tokens(user)[1]


def expired_link_token(tokens: LinkTokenGenerator, user: CradleUser) -> str:
    """A link token of ``tokens`` for ``user`` that expired a minute ago."""
    issued = tokens._now() - tokens.max_age - timedelta(minutes=1)
    with patch.object(type(tokens), "_now", return_value=issued):
        return tokens.make_link_token(user)
