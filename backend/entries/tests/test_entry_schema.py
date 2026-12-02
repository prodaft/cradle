from datetime import timedelta

from django.utils import timezone
from drf_spectacular.generators import SchemaGenerator

from knowledge_graph.serializers import EntryWithDepthSerializer

from ..models import Entry, EntryClass
from ..serializers import (
    EntitySerializer,
    EntryClassSerializerCount,
    EntryResponseSerializer,
    EntrySerializer,
    EntrySerializerMinimal,
)
from .utils import EntriesTestCase


class FlattenedEntrySchemaTest(EntriesTestCase):
    """The response schemas of entries with a flattened entry class list exactly the keys the API sends, in order."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.schemas = SchemaGenerator().get_schema(public=True)["components"]["schemas"]

    def test_schema_properties_match_output(self):
        artifact = Entry.objects.create(name="alice", entry_class=self.entryclass_username)
        artifact.depth = 1
        entity = Entry.objects.create(name="Case 1", entry_class=self.entryclass1)

        cases = {
            "EntrySerializerMinimal": EntrySerializerMinimal(artifact),
            "EntryResponse": EntryResponseSerializer(artifact),
            "Entry": EntrySerializer(artifact),
            "EntryWithDepth": EntryWithDepthSerializer(artifact),
            "Entity": EntitySerializer(entity),
        }
        for component, serializer in cases.items():
            with self.subTest(component):
                self.assertEqual(list(self.schemas[component]["properties"]), list(serializer.data))

    def test_created_at_is_the_entrys_own(self):
        """An entry's created_at is its own, not its flattened entry class's."""
        EntryClass.objects.filter(pk=self.entryclass1.pk).update(created_at=timezone.now() - timedelta(days=30))
        entity = Entry.objects.create(name="Case 1", entry_class=self.entryclass1)
        entity = Entry.objects.select_related("entry_class").get(pk=entity.pk)
        expected = EntitySerializer().fields["created_at"].to_representation(entity.created_at)

        for serializer in (EntryResponseSerializer(entity), EntrySerializer(entity), EntitySerializer(entity)):
            with self.subTest(type(serializer).__name__):
                self.assertEqual(serializer.data["created_at"], expected)

    def test_entry_class_list_schema_includes_created_at(self):
        entry_class = EntryClass.objects.get(pk=self.entryclass1.pk)
        entry_class.entry_count = 0
        data = EntryClassSerializerCount(entry_class).data

        self.assertIn("created_at", data)
        self.assertEqual(list(self.schemas["EntryClassSerializerCount"]["properties"]), list(data))
