"""Query-count tests for the history list."""

from unittest.mock import patch

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from rest_framework.test import APIClient

from entries.enums import EntryType
from entries.models import Entry, EntryClass
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import EventType
from ..models import HistoryEvent


class HistoryListQueryCountTest(TestCase):
    """Listing history must not query per row for content objects or the nested source event."""

    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.client = APIClient()
        self.admin = CradleUser.objects.create_user(
            username="admin", password="password", role=UserRoles.ADMIN, is_staff=True, email="admin@example.com"
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.admin)}"}
        self.entity_class = EntryClass.objects.create(type=EntryType.ENTITY, subtype="case")
        self.artifact_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        self.created = 0

    def tearDown(self):
        self.patcher.stop()
        super().tearDown()

    def add_logs(self, count: int) -> None:
        """Add, per step, a propagated event (with a src_event) plus a standalone event, each by a distinct user."""
        for _ in range(count):
            i = self.created
            self.created += 1
            user = CradleUser.objects.create_user(username=f"u{i}", password="password", email=f"u{i}@example.com")
            entity = Entry.objects.create(name=f"case{i}", entry_class=self.entity_class)
            artifact = Entry.objects.create(name=f"10.0.0.{i}", entry_class=self.artifact_class)
            source = HistoryEvent.objects.create(user=user, content_object=entity, type=EventType.EDIT)
            source.propagate(artifact)
            HistoryEvent.objects.create(user=user, content_object=user, type=EventType.LOGIN)

    def count_queries(self) -> int:
        with CaptureQueriesContext(connection) as queries:
            response = self.client.get(reverse("history_list"), {"page_size": "100"}, **self.headers)
        self.assertEqual(response.status_code, 200)
        results = response.json()["results"]
        self.assertEqual(len(results), 2 * self.created)
        nested = [row["src_event"] for row in results if row["src_event"]]
        self.assertEqual(len(nested), self.created)
        self.assertTrue(all(row["object_repr"] != "DELETED" for row in results + nested))
        return len(queries)

    def test_query_count_is_constant(self):
        self.add_logs(2)
        few = self.count_queries()
        self.add_logs(6)
        self.assertEqual(self.count_queries(), few)

    def test_date_filters_accept_only_iso_8601(self):
        response = self.client.get(reverse("history_list"), {"created_at_gte": "03/01/2026 00:00"}, **self.headers)

        self.assertEqual(response.status_code, 400, response.content)

    def test_deleted_content_object_is_reported(self):
        self.add_logs(1)
        Entry.objects.filter(entry_class=self.artifact_class).delete()
        response = self.client.get(reverse("history_list"), **self.headers)
        self.assertEqual(response.status_code, 200)
        propagated = next(row for row in response.json()["results"] if row["src_event"])
        self.assertEqual(propagated["object_repr"], "DELETED")
