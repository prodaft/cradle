"""Query-count and exact-count regression tests for entity and entry class lists."""

import json

from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from rest_framework.test import APIClient

from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import EntryType
from ..models import Entry, EntryClass
from .utils import EntriesTestCase


class EntityListQueryCountTest(EntriesTestCase):
    """The entity list and stream must not query per row for entry_class or its children."""

    def setUp(self):
        super().setUp()
        self.client = APIClient()
        admin = CradleUser.objects.create_user(
            username="admin", password="password", role=UserRoles.ADMIN, is_staff=True, email="admin@example.com"
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        self.created = 0

    def add_entities(self, count: int) -> None:
        """Create entities, each in its own entity class with a child class, so per-row lookups would show."""
        for _ in range(count):
            i = self.created
            self.created += 1
            entity_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype=f"kind{i}")
            entity_class.children.add(self.entryclass_username)
            Entry.objects.create(name=f"entity{i}", entry_class=entity_class)

    def count_list_queries(self) -> int:
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(reverse("entity_list"), {"page_size": "50"}, **self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["results"]), self.created)
        self.assertTrue(all(row["children"] for row in response.json()["results"]))
        return len(queries)

    def count_stream_queries(self) -> int:
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(reverse("entity_list_stream"), **self.headers)
            body = b"".join(response.streaming_content)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len([line for line in body.splitlines() if line.strip()]), self.created)
        return len(queries)

    def test_list_query_count_is_constant(self):
        self.add_entities(2)
        few = self.count_list_queries()
        self.add_entities(6)
        self.assertEqual(self.count_list_queries(), few)

    def test_stream_query_count_is_constant(self):
        self.add_entities(2)
        few = self.count_stream_queries()
        self.add_entities(6)
        self.assertEqual(self.count_stream_queries(), few)


class EntryClassCountTest(EntriesTestCase):
    """show_count returns the exact number of entries, with no cap."""

    def setUp(self):
        super().setUp()
        self.client = APIClient()
        admin = CradleUser.objects.create_user(
            username="admin", password="password", role=UserRoles.ADMIN, is_staff=True, email="admin@example.com"
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        Entry.objects.bulk_create(Entry(name=f"user{i}", entry_class=self.entryclass_username) for i in range(150))

    def test_list_count_is_not_capped(self):
        response = self.client.get(
            reverse("entry_class_list"), {"show_count": "true", "page_size": "50"}, **self.headers
        )
        self.assertEqual(response.status_code, 200)
        counts = {row["subtype"]: row["count"] for row in response.json()["results"]}
        self.assertEqual(counts["username"], 150)
        self.assertEqual(counts["password"], 0)

    def test_stream_count_is_not_capped(self):
        response = self.client.get(reverse("entry_class_list_stream"), {"show_count": "true"}, **self.headers)
        self.assertEqual(response.status_code, 200)
        rows = [json.loads(line) for line in b"".join(response.streaming_content).splitlines() if line.strip()]
        counts = {row["subtype"]: row["count"] for row in rows}
        self.assertEqual(counts["username"], 150)
