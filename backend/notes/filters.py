"""Filters for the note list, file list and note history (revision list) views."""

import django_filters

from core.filters import QuerySearchFilter

from .enums import NoteListStatus
from .models import Note, NoteRevision


class NoteFilter(django_filters.FilterSet):
    """Filter notes by content, created_at, updated_at, author, and editor."""

    content = django_filters.CharFilter(lookup_expr="icontains", help_text="Filter by content (case-insensitive).")
    created_at = django_filters.IsoDateTimeFilter(field_name="created_at", help_text="Filter by exact creation time.")
    created_at_gte = django_filters.IsoDateTimeFilter(
        field_name="created_at",
        lookup_expr="gte",
        help_text="Filter by creation time greater than or equal.",
    )
    created_at_lte = django_filters.IsoDateTimeFilter(
        field_name="created_at",
        lookup_expr="lte",
        help_text="Filter by creation time less than or equal.",
    )
    updated_at_gte = django_filters.IsoDateTimeFilter(
        field_name="updated_at",
        lookup_expr="gte",
        help_text="Filter by last edit time greater than or equal.",
    )
    updated_at_lte = django_filters.IsoDateTimeFilter(
        field_name="updated_at",
        lookup_expr="lte",
        help_text="Filter by last edit time less than or equal.",
    )
    author = django_filters.CharFilter(
        field_name="author__username",
        lookup_expr="icontains",
        help_text="Filter by author username (case-insensitive).",
    )
    editor = django_filters.CharFilter(
        field_name="editor__username",
        lookup_expr="icontains",
        help_text="Filter by last editor username (case-insensitive).",
    )

    class Meta:
        model = Note
        fields = [
            "content",
            "created_at",
            "created_at_gte",
            "created_at_lte",
            "updated_at_gte",
            "updated_at_lte",
            "author",
            "editor",
        ]


class NoteRevisionFilter(django_filters.FilterSet):
    """Filter a note's versions by author, draft state, save date and content."""

    author = django_filters.CharFilter(
        field_name="authors__username", help_text="Username of one of the version's authors (exact)."
    )
    status = django_filters.ChoiceFilter(
        choices=[(s.value, s.label) for s in (NoteListStatus.FLEETING, NoteListStatus.PUBLISHED)],
        method="filter_status",
        help_text="Fleeting (draft) or published versions.",
    )
    updated_at_gte = django_filters.IsoDateTimeFilter(
        field_name="updated_at", lookup_expr="gte", help_text="Versions last saved on or after this datetime."
    )
    updated_at_lte = django_filters.IsoDateTimeFilter(
        field_name="updated_at", lookup_expr="lte", help_text="Versions last saved on or before this datetime."
    )
    search = QuerySearchFilter(("content",), scope="Search the versions' content.")

    def filter_status(self, queryset, name, value):
        return queryset.filter(fleeting=value == NoteListStatus.FLEETING)

    class Meta:
        model = NoteRevision
        fields = []
