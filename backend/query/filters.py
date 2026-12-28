"""Entry filters for query endpoints."""

import django_filters
from django.db.models import Q
from drf_spectacular.utils import extend_schema_field

from core.filters import QuerySearchFilter
from entries.enums import EntryType
from entries.models import Entry
from notes.models import Note


@extend_schema_field({"type": "array", "items": {"type": "string"}})
class RepeatableCharFilter(django_filters.CharFilter):
    """Char filter documented as a repeatable query parameter (?key=a&key=b); the method reads every value."""


class EntryFilter(django_filters.FilterSet):
    type = extend_schema_field({"type": "string", "enum": list(EntryType.values)})(
        django_filters.CharFilter(
            field_name="entry_class__type",
            lookup_expr="exact",
            help_text="Filter by entry class type (exact match)",
        )
    )
    subtype = RepeatableCharFilter(
        method="filter_subtype",
        help_text="Filter by entry class subtype (repeat for multiple: ?subtype=a&subtype=b)",
    )
    name = RepeatableCharFilter(
        method="filter_name",
        help_text="Filter by entry name, case-insensitive contains (repeat for multiple: ?name=a&name=b)",
    )
    name_exact = RepeatableCharFilter(
        method="filter_name_exact",
        help_text="Filter by exact entry name (repeat for multiple: ?name_exact=a&name_exact=b)",
    )
    referenced_in = django_filters.UUIDFilter(
        method="filter_referenced_in",
        help_text="Filter by UUID of notes that reference this entry",
    )
    search = QuerySearchFilter(
        ("name", "entry_class__subtype", "description"), scope="Search across name, subtype, and description."
    )
    is_public = django_filters.BooleanFilter(help_text="Public (true) or private (false) entries.")
    created_at_gte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="gte", help_text="Entries created on or after this datetime."
    )
    created_at_lte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="lte", help_text="Entries created on or before this datetime."
    )

    class Meta:
        model = Entry
        fields = [
            "type",
            "subtype",
            "name",
            "name_exact",
            "referenced_in",
            "search",
            "is_public",
            "created_at_gte",
            "created_at_lte",
        ]

    _MAX_LIST_PARAM_LENGTH = 100

    def _getlist(self, param_name: str, value):
        """Get list from repeated query params or single value; capped at _MAX_LIST_PARAM_LENGTH."""
        req = getattr(self, "request", None)
        if req is not None:
            vals = req.query_params.getlist(param_name)
            if vals:
                return [v for v in vals if v][: self._MAX_LIST_PARAM_LENGTH]
        if value:
            if isinstance(value, list):
                return [v for v in value if v][: self._MAX_LIST_PARAM_LENGTH]
            return [value]
        return []

    def filter_name(self, queryset, name, value):
        """Filter by name (icontains, OR across multiple values)."""
        values = self._getlist("name", value)
        if not values:
            return queryset
        q = Q()
        for v in values:
            q |= Q(name__icontains=v)
        return queryset.filter(q)

    def filter_name_exact(self, queryset, name, value):
        """Filter by exact name (in list)."""
        values = self._getlist("name_exact", value)
        if not values:
            return queryset
        return queryset.filter(name__in=values)

    def filter_subtype(self, queryset, name, value):
        """Filter by entry class subtype (in list)."""
        values = self._getlist("subtype", value)
        if not values:
            return queryset
        return queryset.filter(entry_class__subtype__in=values)

    def filter_referenced_in(self, queryset, name, value):
        """Filter by note ID; only notes the user has access to."""
        if not value:
            return queryset
        req = getattr(self, "request", None)
        if req is None or not getattr(req, "user", None):
            return queryset.none()
        accessible_note_ids = Note.objects.get_accessible_notes(req.user).filter(id=value).values_list("id", flat=True)
        return queryset.filter(notes__id__in=accessible_note_ids)
