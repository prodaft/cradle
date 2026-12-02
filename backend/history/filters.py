"""Filters for history list API."""

from django.db.models import F, Q
from django.db.models.functions import Coalesce
from django_filters import rest_framework as filters

from core.query_lang import And, Node, Not, Or, parse_search, to_q

from .enums import EventType
from .models import HistoryEvent

# A copy on a linked object is shown as its source event, so searches match the source's fields.
HISTORY_SEARCH_FIELDS = ("shown_object_id", "shown_content_type", "shown_type")
HISTORY_DETAILS_MIN_TERM_LENGTH = 4


def _shortest_term(node: Node) -> int:
    """Length of the shortest literal (``*`` excluded) among the query's terms."""
    if isinstance(node, (And, Or)):
        return min(_shortest_term(node.left), _shortest_term(node.right))
    if isinstance(node, Not):
        return _shortest_term(node.operand)
    return len(node.text.replace("*", "").strip())


class HistoryEventFilter(filters.FilterSet):
    """Filter history events by type, user, date range, and content object."""

    type = filters.ChoiceFilter(
        choices=EventType.choices,
        method="filter_type",
        help_text=(
            "Event type (create, edit, delete, fetch, login, publish, unpublish). A copy on a linked object "
            "matches by its source event's type."
        ),
    )
    user = filters.CharFilter(
        field_name="user__username",
        help_text="Filter by username.",
    )
    created_at_gte = filters.IsoDateTimeFilter(
        field_name="created_at",
        lookup_expr="gte",
        help_text="Events on or after this datetime.",
    )
    created_at_lte = filters.IsoDateTimeFilter(
        field_name="created_at",
        lookup_expr="lte",
        help_text="Events on or before this datetime.",
    )
    content_type = filters.CharFilter(
        field_name="content_type__model",
        lookup_expr="iexact",
        help_text="Content type model name (e.g. note, entry).",
    )
    object_id = filters.CharFilter(
        field_name="object_id",
        help_text="ID of the content object.",
    )
    source = filters.ChoiceFilter(
        choices=[("own", "The object's own events"), ("linked", "Events of objects linked to it")],
        method="filter_source",
        help_text="own: events recorded on the object itself; linked: events propagated from linked objects.",
    )
    search = filters.CharFilter(
        method="filter_search",
        help_text=(
            "Search object id, content type, event type and details; a copy on a linked object is searched "
            'by its source event\'s. Supports AND/OR/NOT, -term, "phrases", =exact and * wildcards '
            "(case-insensitive). ``details`` is "
            f"only searched when every term has at least {HISTORY_DETAILS_MIN_TERM_LENGTH} characters, "
            "to limit scan cost."
        ),
    )

    def filter_type(self, queryset, name, value):
        return queryset.filter(Q(src_event__isnull=True, type=value) | Q(src_event__type=value))

    def filter_source(self, queryset, name, value):
        return queryset.filter(src_event__isnull=value == "own")

    def filter_search(self, queryset, name, value):
        node = parse_search(value)
        if node is None:
            return queryset
        fields = HISTORY_SEARCH_FIELDS
        if _shortest_term(node) >= HISTORY_DETAILS_MIN_TERM_LENGTH:
            fields = (*HISTORY_SEARCH_FIELDS, "details")
        shown = queryset.annotate(
            shown_object_id=Coalesce(F("src_event__object_id"), F("object_id")),
            shown_content_type=Coalesce(F("src_event__content_type__model"), F("content_type__model")),
            shown_type=Coalesce(F("src_event__type"), F("type")),
        )
        return shown.filter(to_q(node, fields))

    class Meta:
        model = HistoryEvent
        fields = []
