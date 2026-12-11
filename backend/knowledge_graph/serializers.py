"""Serializers for knowledge graph API responses."""

import uuid
from collections import Counter
from collections.abc import Iterable

from django.db.models import CharField, F, FloatField, Func, Lookup, Max, Min, QuerySet
from rest_framework import serializers

from entries.constants import SUBTYPE_NOTE
from entries.enums import EntryType
from entries.models import Edge, Entry, Relation
from entries.serializers import EntryListCompressedTreeSerializer, EntrySerializer
from notes.models import Note

EdgeRow = tuple[int | str, int, int, str, str]
EntryRow = tuple[int, str, float | None, float | None, str, str, str]


class _EqualsAny(Lookup):
    """``lhs = ANY(%s)`` with the values sent as one array, several times faster than a long ``IN (...)`` list."""

    prepare_rhs = False

    def as_sql(self, compiler, connection):
        lhs, lhs_params = self.process_lhs(compiler, connection)
        rhs, rhs_params = self.process_rhs(compiler, connection)
        return f"{lhs} = ANY({rhs})", (*lhs_params, *rhs_params)


class _IsoUtc(Func):
    """A timestamp as the text DRF's ``DateTimeField`` writes in UTC, formatted by Postgres instead of row by row in Python."""

    template = (
        "replace(to_char(%(expressions)s AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'), '.000000Z', 'Z')"
    )
    output_field = CharField()


class EdgeRelationSerializer(serializers.ModelSerializer):
    """Edge between two entries for graph visualization."""

    last_seen_at = serializers.DateTimeField(help_text="When the newest relation between the two entries was created")

    class Meta:
        model = Edge
        fields = ["id", "src", "dst", "created_at", "last_seen_at"]
        extra_kwargs = {
            "id": {"help_text": "Edge ID"},
            "src": {"help_text": "Source entry ID"},
            "dst": {"help_text": "Destination entry ID"},
            "created_at": {"help_text": "When the relation was first observed"},
        }


class GraphInaccessibleResponseSerializer(serializers.Serializer):
    """Serializer for graph inaccessible response."""

    inaccessible_ids = serializers.ListField(
        child=serializers.IntegerField(),
        help_text="List of inaccessible entry IDs",
    )

    class Meta:
        ref_name = "GraphInaccessibleResponse"


class SubGraphSerializer(serializers.Serializer):
    """Graph data with entries, relations, and colors keyed by subtype."""

    entries = EntryListCompressedTreeSerializer(
        fields=("name", "id", "location", "degree", "note_id"),
        help_text="Compressed tree of entries in the subgraph",
    )
    relations = EdgeRelationSerializer(many=True, help_text="Edges between entries")
    colors = serializers.DictField(help_text="Colors keyed by entry subtype")

    @classmethod
    def build(cls, edges: Iterable[EdgeRow], entries: Iterable[EntryRow]) -> dict:
        """Response data for ``edges`` (one row per pair, timestamps as text) between ``entries`` (from ``_entry_rows``).

        Drops edges with an endpoint missing from ``entries`` (such as an entry deleted since the edges view was
        refreshed) and entries left without edges, counts degree as distinct neighbours, and labels note hub entries
        with their note's title. The response is written directly rather than through the field serializers, which
        are too slow for whole-graph responses.
        """
        entries = {entry[0]: entry for entry in entries}
        edges = [edge for edge in edges if edge[1] in entries and edge[2] in entries]
        endpoints = {edge[1] for edge in edges} | {edge[2] for edge in edges}
        entries = {entry_id: entry for entry_id, entry in entries.items() if entry_id in endpoints}

        degree_map: Counter[int] = Counter()
        for pair in {frozenset((edge[1], edge[2])) for edge in edges if edge[1] != edge[2]}:
            degree_map.update(pair)

        hub_notes: dict[int, str] = {}
        for entry_id, name, _, _, _, subtype, _ in entries.values():
            if subtype == SUBTYPE_NOTE and name and len(name) >= 36:
                try:
                    hub_notes[entry_id] = str(uuid.UUID(name[:36]))
                except ValueError:
                    pass

        titles = {
            str(note.id): (note.metadata or {}).get("title") or note.title
            for note in Note.objects.filter(id__in=set(hub_notes.values())).only("id", "title", "metadata")
        }

        tree: dict[str, dict[str, list[dict]]] = {"entities": {}, "artifacts": {}}
        colors: dict[str, str] = {}
        for entry_id, name, x, y, entry_type, subtype, color in entries.values():
            note_id = hub_notes.get(entry_id)
            branch = tree["entities"] if entry_type == EntryType.ENTITY else tree["artifacts"]
            branch.setdefault(subtype, []).append(
                {
                    "name": (titles.get(note_id) or note_id) if note_id else name,
                    "id": entry_id,
                    "location": None if x is None else [x, y],
                    "degree": degree_map.get(entry_id, 0),
                    "note_id": note_id,
                }
            )
            colors[subtype] = color

        return {
            "entries": tree,
            "relations": [
                {"id": str(edge_id), "src": src, "dst": dst, "created_at": created_at, "last_seen_at": last_seen_at}
                for edge_id, src, dst, created_at, last_seen_at in edges
            ],
            "colors": colors,
        }

    @staticmethod
    def _entry_rows(ids: Iterable[int]) -> list[EntryRow]:
        """``(id, name, location x, location y, type, subtype, color)`` for the entries ``ids``, read without models."""
        ids = list(ids)
        if not ids:
            return []
        return list(
            Entry.objects.filter(_EqualsAny(F("id"), ids)).values_list(
                "id",
                "name",
                Func(F("location"), function="ST_X", output_field=FloatField()),
                Func(F("location"), function="ST_Y", output_field=FloatField()),
                "entry_class__type",
                "entry_class_id",
                "entry_class__color",
            )
        )

    @classmethod
    def from_relations(cls, relations: QuerySet[Relation]) -> dict:
        """Response data for ``relations`` (already access-filtered), merged into one edge per pair in the database.

        Entries are looked up by the ids in the merged pairs. Selecting them with a subquery on ``relations`` instead
        makes Postgres rescan the relations for every entry once they outgrow its hash memory (about 170k relations
        with the default ``work_mem``).
        """
        rows = list(
            relations.values_list("e1_id", "e2_id").annotate(
                first_seen=_IsoUtc(Min("created_at")), newest=_IsoUtc(Max("created_at"))
            )
        )
        if not rows:
            return {"entries": {}, "relations": [], "colors": {}}

        edges = [((src << 32) | dst, src, dst, first_seen, newest) for src, dst, first_seen, newest in rows]
        return cls.build(edges, cls._entry_rows({edge[1] for edge in edges} | {edge[2] for edge in edges}))

    @classmethod
    def from_edges(cls, edges: Iterable[Edge]) -> dict:
        """Response data for rows of the ``edges`` view (one per pair)."""
        to_text = serializers.DateTimeField().to_representation
        rows = [(edge.id, edge.src, edge.dst, to_text(edge.created_at), to_text(edge.last_seen_at)) for edge in edges]
        return cls.build(rows, cls._entry_rows({row[1] for row in rows} | {row[2] for row in rows}))


class EntryWithDepthSerializer(EntrySerializer):
    """Entry with graph traversal depth. Output is flattened (type, subtype, color at top level)."""

    depth = serializers.IntegerField(read_only=True, help_text="Hops from source in graph traversal")

    class Meta:
        model = Entry
        fields = ["id", "name", "entry_class", "depth"]
