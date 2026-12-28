"""Access-specific exceptions and error codes."""

from rest_framework import status

from core.exceptions import CradleAPIException, ErrorCode


class AccessErrorCodes(ErrorCode):
    """Error codes for access operations."""

    ACCESS_CHANGE_NOT_ALLOWED = (
        status.HTTP_403_FORBIDDEN,
        "Access Change Not Allowed",
        "access-change-not-allowed",
    )
    ACCESS_ALREADY_GRANTED = (
        status.HTTP_409_CONFLICT,
        "Access Already Granted",
        "access-already-granted",
    )


class AccessChangeNotAllowedException(CradleAPIException):
    """Raised when the requester lacks permission to change another user's access."""

    error_code = AccessErrorCodes.ACCESS_CHANGE_NOT_ALLOWED


class AccessAlreadyGrantedException(CradleAPIException):
    """Raised when granting a user access they already have, or denying their request for it."""

    error_code = AccessErrorCodes.ACCESS_ALREADY_GRANTED


__all__ = ["AccessErrorCodes", "AccessAlreadyGrantedException", "AccessChangeNotAllowedException"]
