from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient, APIRequestFactory

from core.exceptions import PermissionDeniedException
from entries.enums import EntryType, RelationReason
from entries.models import Entry, EntryClass, Relation
from intelio.models.base import EnricherSettings, EnrichmentRequest
from intelio.serializers import EnrichmentRequestDetailSerializer, EnrichmentRequestSerializer
from user.models import CradleUser, UserRoles


class EnrichmentRequestSerializerTest(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.user = CradleUser.objects.create_user(
            username="admin", password="password", email="a@x.y", role=UserRoles.ADMIN
        )
        request = APIRequestFactory().post("/")
        request.user = self.user
        self.context = {"request": request}
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        entity_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        self.entity = Entry.objects.create(name="c1", entry_class=entity_class)
        EnricherSettings.objects.create(enricher_type="X", enabled=True)
        self.data = {
            "title": "t",
            "enricher_names": ["X"],
            "artifact": {"entry_class": "ip", "name": "1.1.1.1"},
            "entity_ids": [self.entity.id],
        }

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def test_entity_ids_scope_the_request(self):
        serializer = EnrichmentRequestSerializer(data=self.data, context=self.context)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        with patch("intelio.models.base.EnrichmentRequest.start_enrichment"):
            enrichment_request = serializer.save()

        data = EnrichmentRequestSerializer(enrichment_request, context=self.context).data
        self.assertEqual([e["id"] for e in data["entities"]], [self.entity.id])
        self.assertNotIn("entity_ids", data)

    def test_entity_ids_require_write_access(self):
        with patch("intelio.serializers.Access.objects.has_access_to_entities", return_value=False):
            serializer = EnrichmentRequestSerializer(data=self.data, context=self.context)
            with self.assertRaises(PermissionDeniedException):
                serializer.is_valid(raise_exception=True)


class EnricherResultsTest(TestCase):
    """A request's results: each enricher's warnings and errors, and the relations from all of them."""

    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.user = user = CradleUser.objects.create_user(
            username="admin", password="pw", email="a@x.y", role=UserRoles.ADMIN
        )
        ip = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="file")
        case = Entry.objects.create(
            name="c1", entry_class=EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        )
        self.artifact = Entry.objects.create(name="1.1.1.1", entry_class=ip)
        Entry.objects.create(name="2.2.2.2", entry_class=ip)
        for enricher_type in ("A", "B"):
            EnricherSettings.objects.create(enricher_type=enricher_type).for_eclasses.add(ip)

        self.request = EnrichmentRequest.objects.create(
            title="t",
            user=user,
            artifact={"entry_class": "ip", "name": "1.1.1.1"},
            warnings={"A": ["slow"]},
            errors={"B": ["failed"]},
        )
        self.request.enrichers_settings.set(EnricherSettings.objects.all())
        Relation.objects.bulk_create(
            [
                Relation(
                    content_object=self.request,
                    e1=self.artifact,
                    e2=case,
                    reason=RelationReason.ENRICHMENT,
                    reason_context=enricher_type,
                )
                for enricher_type in ("A", "A", "B")
            ]
        )

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def relations(self, *enrichers):
        client = APIClient()
        client.force_authenticate(user=self.user)
        url = reverse("enrichment_relations", kwargs={"enrichment_id": self.request.id})
        return client.get(url, {"enricher": list(enrichers)} if enrichers else {})

    def test_returns_each_enrichers_warnings_and_errors(self):
        enrichers = {
            e["enricher_type"]: (e["warnings"], e["errors"])
            for e in EnrichmentRequestDetailSerializer(self.request).data["enrichers"]
        }
        self.assertEqual(enrichers, {"A": (["slow"], []), "B": ([], ["failed"])})

    def test_relations_from_all_enrichers_by_default(self):
        response = self.relations()
        self.assertEqual(response.status_code, 200)
        self.assertEqual(sorted(r["enricher"] for r in response.data["results"]), ["A", "A", "B"])

    def test_relations_filtered_by_enrichers(self):
        self.assertEqual([r["enricher"] for r in self.relations("B").data["results"]], ["B"])
        self.assertEqual(self.relations("A", "B").data["count"], 3)

    def test_relations_for_an_enricher_not_on_the_request_are_rejected(self):
        self.assertEqual(self.relations("C").status_code, 404)
