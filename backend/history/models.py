"""History models for tracking user actions on content objects."""

import uuid
from typing import Optional, Union

from django.contrib.contenttypes.fields import GenericForeignKey
from django.contrib.contenttypes.models import ContentType
from django.db import models
from django.db.models.fields.reverse_related import ManyToOneRel, OneToOneRel

from .enums import EventType
from .managers import HistoryEventQuerySet


class HistoryEvent(models.Model):
    """Records user actions (create, edit, delete, fetch) on arbitrary content objects.

    Uses ContentType for generic relations so any model can be logged. Events can
    propagate to linked LoggableModelMixin instances.
    """

    id: models.UUIDField = models.UUIDField(
        primary_key=True,
        default=uuid.uuid4,
        editable=False,
        help_text="Unique identifier for the history event.",
    )
    type: models.CharField = models.CharField(
        choices=EventType.choices,
        null=False,
        help_text="Kind of event (create, edit, delete, fetch, login, publish, unpublish, share).",
    )
    details: Optional[str] = models.CharField(
        blank=True,
        null=True,
        help_text="Optional JSON-serialized extra context for the event.",
    )
    src_event: Optional[models.ForeignKey] = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="propagated_events",
        help_text="Event that triggered this one, for propagated events.",
    )
    content_type: models.ForeignKey = models.ForeignKey(
        ContentType,
        on_delete=models.CASCADE,
        help_text="Type of the content object this event refers to.",
    )
    object_id: models.CharField = models.CharField(
        help_text="Primary key of the content object.",
    )
    content_object: Union[models.Model, None] = GenericForeignKey("content_type", "object_id")
    user: models.ForeignKey = models.ForeignKey(
        "user.CradleUser",
        on_delete=models.CASCADE,
        related_name="history_events",
        help_text="User who performed the action.",
    )
    created_at: models.DateTimeField = models.DateTimeField(
        auto_now_add=True,
        help_text="When the event was recorded.",
    )

    objects = HistoryEventQuerySet.as_manager()

    class Meta:
        ordering = ["-created_at"]
        # Per-object history (a note's, an entity's) filters on both columns.
        indexes = [models.Index(fields=["content_type", "object_id"])]
        verbose_name = "history event"
        verbose_name_plural = "history events"

    def __str__(self) -> str:
        return f'<"{self.type}" object [{self.content_type}]({self.object_id}) by {self.user} on {self.created_at}>'

    def propagate(self, obj) -> "HistoryEvent":
        """Create a propagated event for a related object, linked via src_event."""
        return HistoryEvent.objects.create(
            user=self.user,
            content_object=obj,
            type=EventType.EDIT,
            src_event=self,
            details=self.details,
        )


class LoggableModelMixin:
    """Mixin for models that record history events and propagate them to related objects.

    Provides log_create, log_edit, log_delete, log_fetch. Edit/create/delete events
    propagate to linked LoggableModelMixin instances; fetch events do not.
    """

    def _linked_loggables(self):
        """Yield related model instances that use LoggableModelMixin."""
        for field in self._meta.get_fields():
            if isinstance(field, (models.ForeignKey, models.OneToOneField)):
                related_instance = getattr(self, field.name, None)
                if isinstance(related_instance, LoggableModelMixin):
                    yield related_instance

            elif isinstance(field, models.ManyToManyField):
                related_manager = getattr(self, field.name)
                if issubclass(field.related_model, LoggableModelMixin):
                    for related_instance in related_manager.all():
                        yield related_instance

            elif isinstance(field, (ManyToOneRel, OneToOneRel)):
                if issubclass(field.related_model, LoggableModelMixin):
                    related_manager = getattr(self, field.get_accessor_name())
                    for related_instance in related_manager.all():
                        yield related_instance

    def _propagate_log(self, log: HistoryEvent) -> None:
        """Propagate a log to all linked loggable instances."""
        for i in self._linked_loggables():
            i.propagate_from(log)

    def propagate_from(self, log: HistoryEvent) -> None:
        """Create and save a propagated log for this instance from the given log."""
        log.propagate(self)

    def _save_log(self, log: HistoryEvent) -> HistoryEvent:
        """Save the log and propagate it to linked instances."""
        log.save()
        self._propagate_log(log)
        return log

    def log_create(self, user, details=None) -> HistoryEvent:
        """Record a create event for this instance and propagate to linked objects."""
        return self._save_log(HistoryEvent(user=user, content_object=self, type=EventType.CREATE, details=details))

    def log_delete(self, user, details=None) -> HistoryEvent:
        """Record a delete event for this instance and propagate to linked objects."""
        return self._save_log(HistoryEvent(user=user, content_object=self, type=EventType.DELETE, details=details))

    def log_edit(self, user, details=None) -> HistoryEvent:
        """Record an edit event for this instance and propagate to linked objects."""
        return self._save_log(HistoryEvent(user=user, content_object=self, type=EventType.EDIT, details=details))

    def log_fetch(self, user, details=None) -> HistoryEvent:
        """Record a fetch event for this instance. Fetch events are not propagated."""
        return HistoryEvent.objects.create(user=user, content_object=self, type=EventType.FETCH, details=details)

    def __repr__(self):
        return f"<{self.__class__.__name__}:{self.pk}>"
