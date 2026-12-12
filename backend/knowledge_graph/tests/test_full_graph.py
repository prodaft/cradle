from datetime import UTC, datetime

from django.contrib.gis.geos import Point
from django.urls import reverse

from entries.constants import SUBTYPE_NOTE
from entries.enums import EntryType
from entries.models import Entry, EntryClass, Relation
from notes.models import Note

from .utils import GraphTestCase


class KnowledgeGraphViewTest(GraphTestCase):
    def setUp(self):
        super().setUp()
        self.note_class, _ = EntryClass.objects.get_or_create(
            subtype=SUBTYPE_NOTE, defaults={"type": EntryType.ARTIFACT}
        )
        self.hub_entity = self.entity("c1")

    def add_note_relation(self, title):
        note = Note.objects.create(content="x", title=title, author=self.admin, fleeting=False)
        hub = Entry.objects.create(name=str(note.id), entry_class=self.note_class)
        self.link(self.hub_entity, hub, content_object=note)
        return note

    def get(self):
        return self.get_json(reverse("knowledge_graph"))

    def test_empty_graph_is_bare_subgraph(self):
        data, _ = self.get()
        self.assertEqual(data, {"entries": {}, "relations": [], "colors": {}})

    def test_returns_bare_subgraph_with_note_titles(self):
        note = self.add_note_relation("My note")

        data, _ = self.get()

        self.assertEqual(set(data), {"entries", "relations", "colors"})
        self.assertEqual(len(data["relations"]), 1)
        self.assertIn("My note", str(data["entries"]))
        self.assertIn(str(note.id), str(data["entries"]))

    def test_writes_pair_timestamps_and_locations(self):
        a, b = self.entity("a"), self.entity("b")
        Entry.objects.filter(id=a.id).update(location=Point(1.5, -2.0, srid=0))
        self.link(a, b)
        self.link(a, b)
        first, newest = Relation.objects.values_list("id", flat=True)
        whole_second = datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)
        Relation.objects.filter(id=first).update(created_at=whole_second)
        Relation.objects.filter(id=newest).update(created_at=whole_second.replace(microsecond=120))

        data, _ = self.get()

        self.assertEqual(
            [(r["created_at"], r["last_seen_at"]) for r in data["relations"]],
            [("2026-01-02T03:04:05Z", "2026-01-02T03:04:05.000120Z")],
        )
        locations = {e["name"]: e["location"] for group in data["entries"]["entities"].values() for e in group}
        self.assertEqual(locations["a"], [1.5, -2.0])
        self.assertIsNone(locations["b"])

    def test_query_count_does_not_grow_with_relations(self):
        self.add_note_relation("n1")
        _, few = self.get()
        for i in range(5):
            self.add_note_relation(f"n{i + 2}")
        _, many = self.get()
        self.assertEqual(few, many)
