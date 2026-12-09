"""OAuth views: starting a flow, connecting, signing in (with its 2FA step), and disconnecting."""

import base64
import hashlib
import secrets
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import requests
from django.conf import settings
from django.core import signing
from django.middleware.csrf import get_token
from django.utils import timezone
from django.utils.crypto import constant_time_compare
from drf_spectacular.utils import extend_schema, extend_schema_view
from rest_framework import status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from core.openapi import get_error_responses
from core.throttling import AuthRateThrottle

from ..exceptions import (
    AccountNotActivatedException,
    AccountNotLinkedException,
    EmailNotConfirmedException,
    ExternalAccountInUseException,
    InvalidTwoFactorCodeException,
    OAuthSignInFailedException,
    TwoFactorRequiredException,
    UserErrorCodes,
)
from ..models import CradleUser, ExternalIdentity
from ..serializers import (
    OAuthConnectResponseSerializer,
    OAuthConnectSerializer,
    OAuthLogin2FASerializer,
    OAuthStartResponseSerializer,
    OAuthStartSerializer,
    TokenObtainSerializer,
    TokenPairRetrieveSerializer,
)
from ..utils.tokens import cookie_kwargs, delete_cookie, record_session, set_token_cookies, token_expires_at

_FLOW_COOKIE = "oauth_flow"
_FLOW_SALT = "user.oauth.flow"
_FLOW_MAX_AGE = 600
_TWO_FACTOR_SALT = "user.oauth.2fa"
_TWO_FACTOR_MAX_AGE = 300


def _fetch_identity(provider: str, code: str, redirect_uri: str, code_verifier: str) -> tuple[str, str | None, dict]:
    """Exchange the OAuth code and return ``(subject, issuer, userinfo)`` of the external account.

    The issuer comes from the userinfo ``iss`` claim, falling back to the provider's configured issuer.
    """
    config = settings.OAUTH_PROVIDERS.get(provider)
    if not isinstance(config, dict):
        raise OAuthSignInFailedException(detail="This sign-in method is not available.")

    token_url = config.get("token_url")
    userinfo_url = config.get("userinfo_url")
    if not token_url or not userinfo_url:
        raise OAuthSignInFailedException(detail="This sign-in method is not set up correctly.")

    sanitized_redirect_uri = urlunsplit(urlsplit(redirect_uri)._replace(fragment=""))

    token_payload = {
        "grant_type": "authorization_code",
        "code": code,
        "redirect_uri": sanitized_redirect_uri,
        "code_verifier": code_verifier,
    }

    client_id = config.get("client_id")
    client_secret = config.get("client_secret")
    if client_id:
        token_payload["client_id"] = client_id
    if client_secret:
        token_payload["client_secret"] = client_secret

    try:
        token_response = requests.post(token_url, data=token_payload, timeout=10)
    except requests.RequestException as exc:
        raise OAuthSignInFailedException(detail="Could not reach the sign-in service.") from exc

    if not token_response.ok:
        raise OAuthSignInFailedException(detail="Sign-in could not be completed. Please try again.")

    token_data = token_response.json()
    access_token = token_data.get("access_token")
    if not access_token:
        raise OAuthSignInFailedException(detail="The sign-in service did not respond as expected.")

    try:
        userinfo_response = requests.get(
            userinfo_url,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10,
        )
    except requests.RequestException as exc:
        raise OAuthSignInFailedException(detail="Could not load your profile from the sign-in service.") from exc

    if not userinfo_response.ok:
        raise OAuthSignInFailedException(detail="Could not load your profile from the sign-in service.")

    userinfo = userinfo_response.json()
    subject = userinfo.get("sub")
    if not subject:
        raise OAuthSignInFailedException(detail="Your profile from the sign-in service is incomplete.")
    return subject, userinfo.get("iss") or config.get("issuer"), userinfo


def _set_flow_cookie(response: Response, payload: dict, salt: str, max_age: int) -> None:
    response.set_cookie(_FLOW_COOKIE, signing.dumps(payload, salt=salt), max_age=max_age, **cookie_kwargs())


def _read_flow_cookie(request: Request, salt: str, max_age: int) -> dict | None:
    try:
        return signing.loads(request.COOKIES.get(_FLOW_COOKIE, ""), salt=salt, max_age=max_age)
    except signing.BadSignature:
        return None


def _code_verifier(request: Request, action: str, provider: str, state: str, user_id: str | None = None) -> str:
    """Return the PKCE code verifier of the flow this browser started, if the callback belongs to that flow.

    A callback opened any other way, such as a link carrying someone else's code, matches no flow and is refused.
    """
    flow = _read_flow_cookie(request, _FLOW_SALT, _FLOW_MAX_AGE)
    if (
        flow is None
        or (flow.get("action"), flow.get("provider"), flow.get("user_id")) != (action, provider, user_id)
        or not constant_time_compare(flow.get("state", ""), state)
    ):
        raise OAuthSignInFailedException(detail="This sign-in has expired or was started elsewhere. Please try again.")
    return flow["verifier"]


def _check_can_sign_in(user: CradleUser) -> None:
    if not user.email_confirmed:
        raise EmailNotConfirmedException(detail="Your email is not confirmed.")
    if not user.is_active:
        raise AccountNotActivatedException(detail="Your account is not activated.")


def _sign_in(request: Request, identity: ExternalIdentity) -> Response:
    """Start a session for the identity's user: set the auth cookies and end the OAuth flow."""
    user = identity.user
    identity.last_login_at = timezone.now()
    identity.save(update_fields=["last_login_at"])

    refresh: RefreshToken = TokenObtainSerializer.get_token(user)
    access_token = refresh.access_token

    response_data = {
        "role": user.role,
        "access_expires_at": token_expires_at(access_token),
        "refresh_expires_at": token_expires_at(refresh),
        "user_id": str(user.id),
    }

    record_session(request, user, refresh)

    response = Response(response_data)

    set_token_cookies(response, access_token, refresh)
    delete_cookie(response, _FLOW_COOKIE)
    get_token(request)

    return response


def _start_flow(request: Request, action: str, user_id: str | None = None) -> Response:
    """Answer with the provider's sign-in URL, and keep the flow's state and PKCE verifier in the flow cookie."""
    serializer = OAuthStartSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    data = serializer.validated_data
    provider = data["provider"]

    config = settings.OAUTH_PROVIDERS.get(provider)
    authorization_url = config.get("authorization_url") if isinstance(config, dict) else None
    if not authorization_url:
        raise OAuthSignInFailedException(detail="This sign-in method is not available.")

    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    ours = {
        "redirect_uri": data["redirect_uri"],
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    url = urlsplit(authorization_url)
    query = [(key, value) for key, value in parse_qsl(url.query, keep_blank_values=True) if key not in ours]
    query += ours.items()

    response = Response({"authorization_url": urlunsplit(url._replace(query=urlencode(query)))})
    flow = {"action": action, "provider": provider, "user_id": user_id, "state": state, "verifier": verifier}
    _set_flow_cookie(response, flow, _FLOW_SALT, _FLOW_MAX_AGE)
    return response


_START_RESPONSES = {
    200: OAuthStartResponseSerializer,
    **get_error_responses(UserErrorCodes.OAUTH_SIGN_IN_FAILED, include_validation_error=True),
}


@extend_schema_view(
    post=extend_schema(
        summary="Start OAuth sign-in",
        description=(
            "Start signing in with an OAuth provider. Returns the provider's sign-in URL with a state and a PKCE "
            "challenge, and keeps both in a short-lived cookie that POST /auth/oauth/login/ must match."
        ),
        request=OAuthStartSerializer,
        auth=[],
        responses=_START_RESPONSES,
        tags=["auth"],
    ),
)
class OAuthLoginStartView(APIView):
    authentication_classes = []
    permission_classes = []

    def post(self, request: Request) -> Response:
        return _start_flow(request, "login")


@extend_schema_view(
    post=extend_schema(
        summary="Start linking an OAuth provider",
        description=(
            "Start linking an OAuth provider to the current user. Returns the provider's sign-in URL with a state and "
            "a PKCE challenge, and keeps both in a short-lived cookie that POST /users/me/oauth/ must match."
        ),
        request=OAuthStartSerializer,
        responses=_START_RESPONSES,
    ),
)
class OAuthConnectStartView(APIView):
    def post(self, request: Request) -> Response:
        return _start_flow(request, "connect", str(request.user.id))


@extend_schema_view(
    post=extend_schema(
        summary="Connect OAuth provider",
        description="Link an external OAuth account to the current user, or refresh an existing link.",
        request=OAuthConnectSerializer,
        responses={
            200: OAuthConnectResponseSerializer,
            **get_error_responses(
                UserErrorCodes.EXTERNAL_ACCOUNT_IN_USE,
                UserErrorCodes.OAUTH_SIGN_IN_FAILED,
                include_validation_error=True,
            ),
        },
    ),
)
class OAuthConnectView(APIView):
    def post(self, request: Request) -> Response:
        serializer = OAuthConnectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        provider = data["provider"]
        verifier = _code_verifier(request, "connect", provider, data["state"], str(request.user.id))
        subject, issuer, userinfo = _fetch_identity(provider, data["code"], data["redirect_uri"], verifier)
        email = userinfo.get("email")
        email_verified = bool(userinfo.get("email_verified"))
        display_name = userinfo.get("name") or userinfo.get("preferred_username")

        existing = ExternalIdentity.objects.filter(provider=provider, subject=subject, issuer=issuer).first()

        if existing and existing.user_id != request.user.id:
            raise ExternalAccountInUseException(detail="This external account is already linked to another user.")

        if not existing:
            existing = ExternalIdentity(
                user=request.user,
                provider=provider,
                subject=subject,
                issuer=issuer,
            )

        existing.email = email
        existing.email_verified = email_verified
        existing.display_name = display_name
        existing.raw_claims = userinfo
        existing.last_login_at = timezone.now()
        existing.save()

        response = Response(
            {
                "provider": provider,
                "connected": True,
                "connected_at": timezone.now().isoformat(),
            }
        )
        delete_cookie(response, _FLOW_COOKIE)
        return response


@extend_schema_view(
    post=extend_schema(
        summary="Login with OAuth provider",
        description=(
            "Exchange an OAuth authorization code for a session; sets the auth cookies. If the user has 2FA, it "
            "answers TWO_FACTOR_REQUIRED instead, and the sign-in is finished at /auth/oauth/login/2fa/."
        ),
        request=OAuthConnectSerializer,
        auth=[],
        responses={
            200: TokenPairRetrieveSerializer,
            **get_error_responses(
                UserErrorCodes.EMAIL_NOT_CONFIRMED,
                UserErrorCodes.ACCOUNT_NOT_ACTIVATED,
                UserErrorCodes.OAUTH_SIGN_IN_FAILED,
                UserErrorCodes.ACCOUNT_NOT_LINKED,
                UserErrorCodes.TWO_FACTOR_REQUIRED,
                include_validation_error=True,
            ),
        },
        tags=["auth"],
    ),
)
class OAuthLoginView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = [AuthRateThrottle]

    def post(self, request: Request) -> Response:
        serializer = OAuthConnectSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data

        provider = data["provider"]
        verifier = _code_verifier(request, "login", provider, data["state"])
        subject, issuer, _ = _fetch_identity(provider, data["code"], data["redirect_uri"], verifier)

        identity = (
            ExternalIdentity.objects.select_related("user")
            .filter(provider=provider, subject=subject, issuer=issuer)
            .first()
        )

        if not identity:
            raise AccountNotLinkedException(detail="This external account is not linked to any user.")

        _check_can_sign_in(identity.user)

        if identity.user.two_factor_enabled:
            response = self.handle_exception(
                TwoFactorRequiredException(detail="A two-factor authentication code is required.")
            )
            _set_flow_cookie(response, {"identity_id": str(identity.id)}, _TWO_FACTOR_SALT, _TWO_FACTOR_MAX_AGE)
            return response

        return _sign_in(request, identity)


@extend_schema_view(
    post=extend_schema(
        summary="Finish OAuth sign-in with 2FA",
        description=(
            "Finish an OAuth sign-in that answered TWO_FACTOR_REQUIRED by giving the user's one-time code; sets the "
            "auth cookies."
        ),
        request=OAuthLogin2FASerializer,
        auth=[],
        responses={
            200: TokenPairRetrieveSerializer,
            **get_error_responses(
                UserErrorCodes.EMAIL_NOT_CONFIRMED,
                UserErrorCodes.ACCOUNT_NOT_ACTIVATED,
                UserErrorCodes.INVALID_TWO_FACTOR_CODE,
                UserErrorCodes.OAUTH_SIGN_IN_FAILED,
                include_validation_error=True,
            ),
        },
        tags=["auth"],
    ),
)
class OAuthLogin2FAView(APIView):
    authentication_classes = []
    permission_classes = []
    throttle_classes = [AuthRateThrottle]

    def post(self, request: Request) -> Response:
        serializer = OAuthLogin2FASerializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        pending = _read_flow_cookie(request, _TWO_FACTOR_SALT, _TWO_FACTOR_MAX_AGE)
        identity = (
            ExternalIdentity.objects.select_related("user").filter(id=pending.get("identity_id")).first()
            if pending
            else None
        )
        if identity is None:
            raise OAuthSignInFailedException(detail="This sign-in has expired. Please try again.")

        _check_can_sign_in(identity.user)

        if not identity.user.verify_otp(serializer.validated_data["otp"]):
            raise InvalidTwoFactorCodeException(detail="The two-factor authentication code is invalid.")

        return _sign_in(request, identity)


@extend_schema_view(
    delete=extend_schema(
        summary="Disconnect OAuth provider",
        description="Remove the link between the current user and an external OAuth account.",
        responses={
            204: None,
        },
    ),
)
class OAuthDisconnectView(APIView):
    def delete(self, request: Request, provider: str) -> Response:
        ExternalIdentity.objects.filter(user=request.user, provider=provider).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
