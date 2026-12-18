"""The OAuth providers users can sign in with or link, from settings.OAUTH_PROVIDERS."""

from django.conf import settings


def oauth_methods() -> list[dict]:
    """Return the id and label of each configured provider.

    A provider without an ``authorization_url`` is left out: no sign-in can start with it.
    """
    return [
        {"id": provider, "label": config.get("label") or provider}
        for provider, config in settings.OAUTH_PROVIDERS.items()
        if config.get("authorization_url")
    ]
