"""Filters for user list API."""

import django_filters

from core.filters import QuerySearchFilter

from .models import CradleUser, UserRoles


class UserFilter(django_filters.FilterSet):
    search = QuerySearchFilter(("username", "email", "role"), scope="Search username, email or role.")
    role = django_filters.ChoiceFilter(
        choices=UserRoles.choices,
        help_text="Filter by role (admin, manager, author).",
    )
    status = django_filters.ChoiceFilter(
        choices=[("active", "Active"), ("inactive", "Inactive")],
        method="filter_status",
        help_text="active: users who can sign in; inactive: deactivated users.",
    )
    date_joined_gte = django_filters.IsoDateTimeFilter(
        field_name="date_joined", lookup_expr="gte", help_text="Users who joined on or after this datetime."
    )
    date_joined_lte = django_filters.IsoDateTimeFilter(
        field_name="date_joined", lookup_expr="lte", help_text="Users who joined on or before this datetime."
    )

    def filter_status(self, queryset, name, value):
        return queryset.filter(is_active=value == "active")

    class Meta:
        model = CradleUser
        fields = []
