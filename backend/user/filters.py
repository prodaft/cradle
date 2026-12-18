"""Filters for user list API."""

import django_filters

from core.filters import QuerySearchFilter

from .models import CradleUser, UserRoles


class UserFilter(django_filters.FilterSet):
    """Filter users by role and a free-text search over username, email and role."""

    search = QuerySearchFilter(("username", "email", "role"), scope="Search username, email or role.")
    role = django_filters.ChoiceFilter(
        choices=UserRoles.choices,
        help_text="Filter by role (admin, manager, author).",
    )

    class Meta:
        model = CradleUser
        fields = []
