"""Event type choices for HistoryEvent."""

from django.db import models
from django.utils.translation import gettext_lazy as _


class EventType(models.TextChoices):
    """Types of user actions that can be recorded in history."""

    CREATE = "create", _("Create")
    DELETE = "delete", _("Delete")
    EDIT = "edit", _("Edit")
    FETCH = "fetch", _("Fetch")
    LOGIN = "login", _("Login")
    PUBLISH = "publish", _("Publish")
    UNPUBLISH = "unpublish", _("Unpublish")
    SHARE = "share", _("Share")
