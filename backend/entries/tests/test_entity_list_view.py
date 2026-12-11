"""Tests for entity list view (list and create)."""

import json

from django.urls import reverse
from rest_framework.test import APIClient

from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import EntryType
from ..models import Entry, EntryClass
from .utils import EntriesTestCase


class EntityListTestCase(EntriesTestCase):
    """Shared setup for entity list view tests."""

    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.admin_user = CradleUser.objects.create_user(
            username="admin",
            password="password",
            role=UserRoles.ADMIN,
            is_staff=True,
            email="alabala@gmail.com",
        )
        self.normal_user = CradleUser.objects.create_user(
            username="user",
            password="password",
            is_staff=False,
            email="b@c.d",
        )
        self.token_admin = str(session_access_token(self.admin_user))
        self.token_normal = str(session_access_token(self.normal_user))
        self.headers_admin = {"HTTP_COOKIE": f"access_token={self.token_admin}"}
        self.headers_normal = {"HTTP_COOKIE": f"access_token={self.token_normal}"}


class GetEntityListTest(EntityListTestCase):
    def test_get_entities_authenticated_not_admin(self):
        response = self.client.get(reverse("entity_list"), **self.headers_normal)

        self.assertEqual(response.status_code, 403)

    def test_page_out_of_range_is_invalid_page(self):
        for page in ("999", "0", "x"):
            with self.subTest(page=page):
                response = self.client.get(reverse("entity_list"), {"page": page}, **self.headers_admin)
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.json()["code"], "INVALID_PAGE")
                self.assertEqual(response.json()["detail"], f'Page "{page}" does not exist.')

    def test_get_entities_not_authenticated(self):
        response = self.client.get(reverse("entity_list"))

        self.assertEqual(response.status_code, 401)

    def test_get_entities_stream_matches_paginated_list(self):
        response_list = self.client.get(
            reverse("entity_list"),
            {"page": "1", "page_size": "200"},
            **self.headers_admin,
        )
        response_stream = self.client.get(reverse("entity_list_stream"), **self.headers_admin)
        self.assertEqual(response_stream.status_code, 200)
        self.assertEqual(response_stream.headers["Content-Type"], "application/x-ndjson")
        text = b"".join(response_stream.streaming_content).decode()
        rows = [json.loads(line) for line in text.splitlines() if line.strip()]
        self.assertEqual(rows, response_list.json()["results"])


class PostEntityListTest(EntityListTestCase):
    """Tests for POST /entities/."""

    def test_create_entity_admin(self):
        entity_json = {
            "type": "entity",
            "name": "entity1",
            "subtype": self.entryclass1.subtype,
            "description": "description1",
        }

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_admin,
        )

        self.assertEqual(response_post.status_code, 201)
        self.assertEqual(Entry.entities.count(), 1)

        self.assertEqual(Entry.entities.get().name, "entity1")

    def test_create_entity_no_description_admin(self):
        entity_json = {"name": "entity1", "subtype": "case", "type": "entity"}

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_admin,
        )
        self.assertEqual(response_post.status_code, 201)

        self.assertEqual(Entry.entities.count(), 1)
        self.assertEqual(Entry.entities.get().name, "entity1")

    def test_create_entity_duplicate_admin(self):
        entity_json = {
            "type": "entity",
            "name": "entity1",
            "subtype": "case",
            "description": "description1",
        }

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_admin,
        )
        self.assertEqual(response_post.status_code, 201)

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_admin,
        )
        self.assertEqual(response_post.status_code, 409)

    def test_create_invalid_entity(self):
        entity_json = {"description": "description1"}

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_admin,
        )
        self.assertEqual(response_post.status_code, 400)

        with self.assertRaises(Entry.DoesNotExist):
            Entry.entities.get(name="entity1")

    def test_entry_class_problems_are_named(self):
        artifact_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        cases = {
            "": ("ENTRY_CLASS_REQUIRED", 400),
            "nope": ("ENTRY_CLASS_NOT_FOUND", 404),
            artifact_class.subtype: ("ENTRY_TYPE_MISMATCH", 400),
        }
        for subtype, (code, status_code) in cases.items():
            with self.subTest(subtype=subtype):
                response = self.client.post(
                    reverse("entity_list"), {"name": "x", "subtype": subtype}, format="json", **self.headers_admin
                )
                self.assertEqual(response.status_code, status_code, response.content)
                self.assertEqual(response.json()["code"], code)

    def test_create_entity_authenticated_not_admin(self):
        entity_json = {
            "type": "entity",
            "name": "entity1",
            "subtype": "case",
            "description": "description1",
        }

        response_post = self.client.post(
            reverse("entity_list"),
            entity_json,
            format="json",
            **self.headers_normal,
        )
        self.assertEqual(response_post.status_code, 403)

    def test_create_entity_not_authenticated(self):
        entity_json = {
            "type": "entity",
            "name": "entity1",
            "subtype": "case",
            "description": "description1",
        }

        response_post = self.client.post(reverse("entity_list"), entity_json, format="json")
        self.assertEqual(response_post.status_code, 401)
