"""Tests for the mapping collection (list/create) and detail (get/update/delete) endpoints."""

import uuid

from django.db import models
from django.test import SimpleTestCase, TestCase
from django.test.utils import isolate_apps
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from entries.enums import EntryType
from entries.models import EntryClass
from intelio.models.base import ClassMapping
from intelio.models.mappings.catalyst import CatalystMapping
from user.models import CradleUser, UserRoles


class MappingSchemaViewTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = CradleUser.objects.create_user(
            username="manager",
            email="manager@test.com",
            password="testpass",
            role=UserRoles.MANAGER,
        )
        self.client.force_authenticate(user=self.user)
        self.url = reverse("mapping_schema", kwargs={"class_name": "catalystmapping"})
        self.entry_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        self.payload = {"internal_class": "ip", "type": "ip", "field": "value", "link_type": "related"}

    def detail_url(self, mapping_id):
        return reverse("mapping_detail", kwargs={"class_name": "catalystmapping", "mapping_id": mapping_id})

    def create_mapping(self):
        return CatalystMapping.objects.create(
            internal_class=self.entry_class, type="ip", field="value", link_type="related"
        )

    def test_post_creates_mapping(self):
        response = self.client.post(self.url, self.payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertTrue(response["Location"].endswith(self.detail_url(response.json()["id"])))
        self.assertEqual(CatalystMapping.objects.count(), 1)

    def test_post_ignores_id_and_creates(self):
        response = self.client.post(self.url, {**self.payload, "id": str(uuid.uuid4())}, format="json")

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(CatalystMapping.objects.count(), 1)

    def test_post_requires_internal_class(self):
        payload = {k: v for k, v in self.payload.items() if k != "internal_class"}
        response = self.client.post(self.url, payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(CatalystMapping.objects.exists())

    def test_post_missing_required_field_returns_400(self):
        payload = {k: v for k, v in self.payload.items() if k != "type"}
        response = self.client.post(self.url, payload, format="json")

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("type", str(response.json()))
        self.assertFalse(CatalystMapping.objects.exists())

    def test_patch_updates_mapping(self):
        mapping = self.create_mapping()
        response = self.client.patch(self.detail_url(mapping.id), {"field": "address"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["field"], "address")
        mapping.refresh_from_db()
        self.assertEqual(mapping.field, "address")

    def test_get_returns_mapping(self):
        mapping = self.create_mapping()
        response = self.client.get(self.detail_url(mapping.id))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["id"], str(mapping.id))

    def test_patch_unknown_id_returns_404(self):
        response = self.client.patch(self.detail_url(uuid.uuid4()), {"field": "address"}, format="json")

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertFalse(CatalystMapping.objects.exists())

    def test_delete_removes_mapping(self):
        mapping = self.create_mapping()
        response = self.client.delete(self.detail_url(mapping.id))

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(CatalystMapping.objects.exists())

    def test_delete_unknown_id_returns_404(self):
        response = self.client.delete(self.detail_url(uuid.uuid4()))

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)


@isolate_apps("intelio")
class MappingTypesListTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(
            user=CradleUser.objects.create_user(
                username="manager", email="manager@test.com", password="testpass", role=UserRoles.MANAGER
            )
        )
        self.url = reverse("classmapping_subclasses")

    def test_lists_each_type_with_its_mapping_count(self):
        CatalystMapping.objects.create(
            internal_class=EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip"),
            type="ip",
            field="value",
            link_type="related",
        )

        response = self.client.get(self.url, {"page_size": 50})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        by_class = {item["class_name"]: item for item in response.json()["results"]}
        self.assertEqual(
            by_class["CatalystMapping"], {"class_name": "CatalystMapping", "name": "Catalyst", "mapping_count": 1}
        )
        self.assertEqual(by_class["DNSMapping"]["mapping_count"], 0)

    def test_pages_through_types_in_name_order(self):
        names = sorted((c.display_name for c in ClassMapping.__subclasses__()), key=str.casefold)

        first = self.client.get(self.url, {"page_size": 3}).json()
        second = self.client.get(self.url, {"page_size": 3, "page": 2}).json()

        self.assertEqual(first["count"], len(names))
        self.assertEqual(first["total_pages"], -(-len(names) // 3))
        self.assertEqual([item["name"] for item in first["results"]], names[:3])
        self.assertEqual([item["name"] for item in second["results"]], names[3:6])

    def test_search_narrows_the_count(self):
        response = self.client.get(self.url, {"search": "opencti"})

        self.assertEqual(response.status_code, status.HTTP_200_OK, response.content)
        self.assertEqual([item["class_name"] for item in response.json()["results"]], ["OpenCTIMapping"])
        self.assertEqual(response.json()["count"], 1)


class MappingDisplayNameTestCase(SimpleTestCase):
    def test_concrete_mapping_requires_display_name(self):
        with self.assertRaisesMessage(TypeError, "must define a class attribute 'display_name'"):

            class UnnamedMapping(ClassMapping):
                external_type = models.CharField(max_length=10)
