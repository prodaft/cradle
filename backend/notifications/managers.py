"""Notification queryset: unread filter shared by the list, the unread count and the serializers."""

from django.db import models
from django.db.models import Q

UNREAD = Q(is_unread=True) | Q(is_marked_unread=True)


class NotificationQuerySet(models.QuerySet):
    def unread(self):
        """Return notifications that show as unread (never read, or manually marked unread)."""
        return self.filter(UNREAD)


class NotificationManager(models.Manager.from_queryset(NotificationQuerySet)):
    def get_queryset(self):
        """All notifications on the base class; only its own type on a type's proxy class."""
        queryset = super().get_queryset()
        if self.model._meta.proxy:
            queryset = queryset.filter(type=self.model.notification_type)
        return queryset
