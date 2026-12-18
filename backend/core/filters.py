"""Shared django-filter filters."""

from collections.abc import Sequence

import django_filters

from .openapi import SEARCH_SYNTAX_HINT
from .query_lang import apply_search


class QuerySearchFilter(django_filters.CharFilter):
    """A ``core.query_lang`` search over *fields*; a syntax error is a 400 keyed on the param.

    *scope* says what is searched (e.g. ``"Search users by username or email."``) and becomes the
    help text, followed by the shared syntax hint.
    """

    def __init__(self, fields: Sequence[str], *, scope: str, **kwargs):
        kwargs.setdefault("help_text", f"{scope} {SEARCH_SYNTAX_HINT}")
        super().__init__(**kwargs)
        self.search_fields = tuple(fields)

    def filter(self, qs, value):
        return apply_search(qs, value, self.search_fields, param=self.field_name)
