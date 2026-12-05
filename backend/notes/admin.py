"""Django admin for the Note model."""

from django.contrib import admin

from .models import Note
from .revisions import record_revision, revision_details


@admin.register(Note)
class NoteAdmin(admin.ModelAdmin):
    """Admin for Note model: list, filter, search, and save hooks."""

    list_display = (
        "id",
        "content",
        "author",
        "editor",
        "created_at",
        "updated_at",
    )
    list_filter = ("author", "editor", "created_at")
    search_fields = ("content", "author__username", "editor__username")
    readonly_fields = ("id", "created_at", "updated_at")

    def save_model(self, request, obj, form, change):
        """Set author on create, editor on update, and record the content as a revision and history event."""
        if not obj.pk:
            obj.author = request.user
        else:
            obj.editor = request.user
        super().save_model(request, obj, form, change)
        revision, joined = record_revision(obj, request.user)
        if not change:
            obj.log_create(request.user, revision_details(revision))
        elif joined:
            obj.log_edit(request.user, revision_details(revision))

    def delete_model(self, request, obj):
        """Record the deletion, propagated to the entries the note links, before deleting."""
        obj.log_delete(request.user)
        super().delete_model(request, obj)

    def delete_queryset(self, request, queryset):
        """Record each deletion of a bulk delete, as ``delete_model`` does."""
        for note in queryset:
            note.log_delete(request.user)
        super().delete_queryset(request, queryset)
