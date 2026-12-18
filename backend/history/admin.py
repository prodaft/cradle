"""Django admin configuration for history events."""

from django.contrib import admin

from .models import HistoryEvent


class HistoryEventAdmin(admin.ModelAdmin):
    """Read-only admin for HistoryEvent. Events are immutable and cannot be added manually."""

    list_display = (
        "id",
        "type",
        "src_event",
        "content_type",
        "object_id",
        "user",
        "created_at",
    )
    list_filter = ("type", "user", "created_at")
    search_fields = ("type", "content_type__model", "object_id", "user__username")
    readonly_fields = (
        "id",
        "type",
        "details",
        "src_event",
        "content_type",
        "object_id",
        "content_object",
        "user",
        "created_at",
    )
    ordering = ["-created_at"]

    fieldsets = (
        (None, {"fields": ("id", "type", "details")}),
        ("Source Event", {"fields": ("src_event",)}),
        ("Content Object", {"fields": ("content_type", "object_id", "content_object")}),
        ("Audit", {"fields": ("user", "created_at")}),
    )

    def has_add_permission(self, request, obj=None):
        """Disallow adding history events manually; they are created by the application."""
        return False

    def has_change_permission(self, request, obj=None):
        """Disallow editing; history events are immutable."""
        return False


admin.site.register(HistoryEvent, HistoryEventAdmin)
