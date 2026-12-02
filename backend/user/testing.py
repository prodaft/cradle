"""Test helpers: tokens issued the way login and emailed links issue them."""

from datetime import timedelta
from unittest import mock

from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from .models import CradleUser, UserSession
from .serializers import TokenObtainSerializer
from .utils.link_tokens import LinkTokenGenerator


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
    with mock.patch.object(type(tokens), "_now", return_value=issued):
        return tokens.make_link_token(user)
