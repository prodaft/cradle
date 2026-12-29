"""History app configuration."""

from django.apps import AppConfig


class HistoryConfig(AppConfig):
    """App config for history tracking (user actions on content objects)."""

    name = "history"
