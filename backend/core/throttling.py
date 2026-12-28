from rest_framework.throttling import AnonRateThrottle, UserRateThrottle


class AuthRateThrottle(AnonRateThrottle):
    """Strict rate limit for authentication endpoints.

    Use on login, signup, password reset, OAuth, and similar endpoints.
    Rate limits are configured via REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']['auth'].
    """

    scope = "auth"


class AccessRequestRateThrottle(UserRateThrottle):
    """One limit shared by every access request endpoint, so one user cannot flood the people who grant access."""

    scope = "access_request"
