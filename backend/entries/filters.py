"""Filters for entry class list API."""

import django_filters

from core.filters import QuerySearchFilter

from .enums import EntryType
from .models import EntryClass


class EntryClassFilter(django_filters.FilterSet):
    search = QuerySearchFilter(("subtype", "description"), scope="Search subtype and description.")
    type = django_filters.ChoiceFilter(choices=EntryType.choices, help_text="Entity or artifact classes.")
    created_at_gte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="gte", help_text="Classes created on or after this datetime."
    )
    created_at_lte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="lte", help_text="Classes created on or before this datetime."
    )

    class Meta:
        model = EntryClass
        fields = []
