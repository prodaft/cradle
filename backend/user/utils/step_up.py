"""Step-up authentication for sensitive account actions."""

from typing import Any

from rest_framework.request import Request

from ..authentication import APIKeyAuthentication
from ..exceptions import ActionNotAllowedException, CurrentPasswordIncorrectException, PasswordRequiredException
from ..models import CradleUser
from ..serializers import StepUpSerializer


def require_step_up(
    request: Request,
    user: CradleUser,
    password: str | None,
) -> None:
    """Validate the user's password for a self-service sensitive action.

    Refused outright for requests authenticated by an API key: a script cannot answer a password prompt, and a
    leaked key must not be enough to delete the account or replace the key. (Only a real API-key authentication
    counts; a cookie session that also sends an ``Api-Key`` header still has to give its password.) Skipped for
    accounts without a password.
    """
    if isinstance(request.successful_authenticator, APIKeyAuthentication):
        raise ActionNotAllowedException(detail="API keys cannot do this. Sign in and confirm with your password.")
    if not user.has_usable_password():
        return
    if not password:
        raise PasswordRequiredException(detail="Your password is required to confirm this action.")
    if not user.check_password(password):
        raise CurrentPasswordIncorrectException(detail="The current password is incorrect.")


def validate_step_up(
    request: Request,
    user: CradleUser,
    data: Any,
    *,
    is_self: bool = True,
) -> None:
    """Parse step-up credentials from the request body and validate when required."""
    if not is_self:
        return
    serializer = StepUpSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    require_step_up(request, user, serializer.validated_data.get("password") or None)
