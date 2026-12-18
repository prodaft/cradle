"""Serializers for knowledge graph API responses."""

import uuid
from collections import Counter
from collections.abc import Iterable

from django.db.models import F, QuerySet
from rest_framework import serializers

from entries.constants import SUBTYPE_NOTE
from entries.enums import EntryType
from entries.models import Edge, Entry, Relation
from entries.serializers import EntrySerializer
from notes.models import Note

from .utils import EqualsAny

EntryRow = tuple[int, str, str, str, str]


class GraphNodeSerializer(serializers.Serializer):
    """An entry in a graph."""

    id = serializers.IntegerField(help_text="Entry ID")
    name = serializers.CharField(help_text="Entry name, or the note's title for a note's hub entry")
    type = serializers.ChoiceField(choices=EntryType.choices, help_text="Entity or artifact")
    subtype = serializers.CharField(help_text="Subtype of the entry class")
    note_id = serializers.UUIDField(
        allow_null=True, help_text="The note a hub entry stands for; null for other entries"
    )
    degree = serializers.IntegerField(help_text="How many other entries it is linked to in this graph")


class GraphEdgeSerializer(serializers.Serializer):
    """A link between two entries in a graph, one per pair however many relations they share."""

    src = serializers.IntegerField(help_text="Source entry ID")
    dst = serializers.IntegerField(help_text="Destination entry ID")


class GraphInaccessibleResponseSerializer(serializers.Serializer):
    """Serializer for graph inaccessible response."""

    inaccessible_ids = serializers.ListField(
        child=serializers.IntegerField(),
        help_text="List of inaccessible entry IDs",
    )

    class Meta:
        ref_name = "GraphInaccessibleResponse"


class SubGraphSerializer(serializers.Serializer):
    """A graph: its entries, the links between them, and the colors of their entry classes."""

    nodes = GraphNodeSerializer(many=True, help_text="Entries with at least one link in the graph")
    edges = GraphEdgeSerializer(many=True, help_text="Links between the entries")
    colors = serializers.DictField(child=serializers.CharField(), help_text="Colors keyed by entry subtype")

    @classmethod
    def build(cls, pairs: Iterable[tuple[int, int]]) -> dict:
        """Response data for the links ``pairs`` (source and destination entry id, one per pair).

        Drops links with a missing endpoint (such as an entry deleted since the edges view was refreshed), counts
        degree as distinct neighbours, and labels note hub entries with their note's title. The response is written
        directly rather than through the field serializers, which are too slow for whole-graph responses.
        """
        pairs = list(pairs)
        entries = {entry[0]: entry for entry in cls._entry_rows({entry_id for pair in pairs for entry_id in pair})}
        pairs = [(src, dst) for src, dst in pairs if src in entries and dst in entries]
        endpoints = {entry_id for pair in pairs for entry_id in pair}
        entries = {entry_id: entry for entry_id, entry in entries.items() if entry_id in endpoints}

        degree_map: Counter[int] = Counter()
        for pair in {frozenset(pair) for pair in pairs if pair[0] != pair[1]}:
            degree_map.update(pair)

        hub_notes: dict[int, str] = {}
        for entry_id, name, _, subtype, _ in entries.values():
            if subtype == SUBTYPE_NOTE and name and len(name) >= 36:
                try:
                    hub_notes[entry_id] = str(uuid.UUID(name[:36]))
                except ValueError:
                    pass

        titles = {
            str(note.id): (note.metadata or {}).get("title") or note.title
            for note in Note.objects.filter(id__in=set(hub_notes.values())).only("id", "title", "metadata")
        }

        nodes: list[dict] = []
        colors: dict[str, str] = {}
        for entry_id, name, entry_type, subtype, color in entries.values():
            note_id = hub_notes.get(entry_id)
            nodes.append(
                {
                    "id": entry_id,
                    "name": (titles.get(note_id) or note_id) if note_id else name,
                    "type": entry_type,
                    "subtype": subtype,
                    "note_id": note_id,
                    "degree": degree_map.get(entry_id, 0),
                }
            )
            colors[subtype] = color

        return {"nodes": nodes, "edges": [{"src": src, "dst": dst} for src, dst in pairs], "colors": colors}

    @staticmethod
    def _entry_rows(ids: set[int]) -> list[EntryRow]:
        """``(id, name, type, subtype, color)`` for the entries ``ids``, read without models."""
        ids = list(ids)
        if not ids:
            return []
        return list(
            Entry.objects.filter(EqualsAny(F("id"), ids)).values_list(
                "id", "name", "entry_class__type", "entry_class_id", "entry_class__color"
            )
        )

    @classmethod
    def from_relations(cls, relations: QuerySet[Relation]) -> dict:
        """Response data for ``relations`` (already access-filtered), merged into one link per pair in the database.

        Entries are looked up by the ids in the merged pairs. Selecting them with a subquery on ``relations`` instead
        makes Postgres rescan the relations for every entry once they outgrow its hash memory (about 170k relations
        with the default ``work_mem``).
        """
        return cls.build(relations.order_by().values_list("e1_id", "e2_id").distinct())

    @classmethod
    def from_edges(cls, edges: Iterable[Edge]) -> dict:
        """Response data for rows of the ``edges`` view (one per pair)."""
        return cls.build((edge.src, edge.dst) for edge in edges)


class EntryWithDepthSerializer(EntrySerializer):
    """Entry with graph traversal depth. Output is flattened (type, subtype, color at top level)."""

    depth = serializers.IntegerField(read_only=True, help_text="Hops from source in graph traversal")

    class Meta:
        model = Entry
        fields = ["id", "name", "entry_class", "depth"]
