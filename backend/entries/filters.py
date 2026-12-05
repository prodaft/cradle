"""Filters for entry class list API."""

import django_filters

from core.filters import QuerySearchFilter

from .models import EntryClass


class EntryClassFilter(django_filters.FilterSet):
    """Filter entry classes by subtype or description."""

    search = QuerySearchFilter(("subtype", "description"), scope="Search subtype and description.")

    class Meta:
        model = EntryClass
        fields = []
