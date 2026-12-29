"""Filter sets for intelio list views."""

import django_filters

from core.filters import QuerySearchFilter

from .enums import DigestStatus
from .models.base import BaseDigest


class BaseDigestFilter(django_filters.FilterSet):
    title = QuerySearchFilter(("title",), scope="Search query over the title.")
    user = django_filters.CharFilter(
        field_name="user__username", lookup_expr="icontains", help_text="Filter by the username of the digest's user"
    )
    status = django_filters.ChoiceFilter(choices=DigestStatus.choices, help_text="Filter by digest status")
    digest_type = django_filters.ChoiceFilter(
        choices=lambda: [(subclass.__name__, subclass.display_name) for subclass in BaseDigest.__subclasses__()],
        help_text="Filter by digest format (class name, as /digest-types/ lists it)",
    )
    created_at = django_filters.IsoDateTimeFilter(help_text="Filter by exact creation datetime")
    created_at_gte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="gte", help_text="Filter by creation date >= value"
    )
    created_at_lte = django_filters.IsoDateTimeFilter(
        field_name="created_at", lookup_expr="lte", help_text="Filter by creation date <= value"
    )

    class Meta:
        model = BaseDigest
        fields = [
            "title",
            "user",
            "status",
            "digest_type",
            "created_at",
            "created_at_gte",
            "created_at_lte",
        ]
