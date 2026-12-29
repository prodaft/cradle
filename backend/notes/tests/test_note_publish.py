from unittest.mock import patch

from django.contrib.contenttypes.models import ContentType
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from rest_framework.test import APIClient

from access.enums import AccessType
from access.models import Access
from entries.enums import RelationReason
from entries.models import Entry, Relation
from management.models import Setting
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..enums import NoteStatus
from ..models import Note
from .utils import NotesTestCase


class NotePublishTest(NotesTestCase):
    def test_publish_locks_the_note_and_runs_once(self):
        self.user.role = UserRoles.ADMIN  # access to the linked entity
        self.user.save(update_fields=["role"])
        client = APIClient()
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        Entry.objects.create(name="c1", entry_class=self.entryclass1)
        note = Note.objects.create(author=self.user, content="[[case:c1]] [[ip:1.1.1.1]]", fleeting=True)
        url = reverse("note_publish", kwargs={"note_id": note.id})

        with self.captureOnCommitCallbacks(execute=False), CaptureQueriesContext(connection) as queries:
            first = client.post(url, **headers)
        # Read now: the captured list is a live view of the query log, which the next request clears.
        locked = any("FOR UPDATE" in q["sql"] for q in queries)
        second = client.post(url, **headers)

        self.assertEqual(first.status_code, 200, first.content)
        self.assertTrue(locked)
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.json()["code"], "NOTE_NOT_FLEETING")
        note.refresh_from_db()
        self.assertFalse(note.fleeting)

    def test_malformed_frontmatter_entries_are_400(self):
        client = APIClient()
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        # A list item that is not text, a date YAML has already parsed, and a bare number.
        for entries in ("ip:\n    - 123", "ip:\n    1.1.1.1: 2026-11-27", "ip: 5"):
            with self.subTest(entries=entries):
                content = f"---\nentries:\n  {entries}\n---\nbody"
                note = Note.objects.create(author=self.user, content=content, fleeting=True)

                response = client.post(reverse("note_publish", kwargs={"note_id": note.id}), **headers)

                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.json()["code"], "INVALID_REQUEST")
                self.assertTrue(response.json()["detail"].startswith('Frontmatter "entries.ip": '))

    def test_bad_frontmatter_date_names_the_key(self):
        client = APIClient()
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        content = '---\nentries:\n  ip:\n    1.1.1.1: "31-02-2026"\n---\nbody'
        note = Note.objects.create(author=self.user, content=content, fleeting=True)

        response = client.post(reverse("note_publish", kwargs={"note_id": note.id}), **headers)

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json()["code"], "INVALID_DATE_FORMAT")
        self.assertEqual(
            response.json()["detail"],
            'Frontmatter "entries.ip": enter a date as DD-MM-YYYY, or a date and time as HH:mm DD-MM-YYYY.',
        )

    def test_empty_note_is_asked_for_content(self):
        client = APIClient()
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        note = Note.objects.create(author=self.user, title="Only a title", content="", fleeting=True)

        response = client.post(reverse("note_publish", kwargs={"note_id": note.id}), **headers)

        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(response.json()["detail"], "Add some content before publishing the note.")

    def test_read_only_entities_are_named_but_unreadable_ones_are_not(self):
        client = APIClient()
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        readable = Entry.objects.create(name="readable", entry_class=self.entryclass1)
        Access.objects.create(user=self.user, entity=readable, access_type=AccessType.READ)
        Entry.objects.create(name="hidden", entry_class=self.entryclass1)
        with self.captureOnCommitCallbacks(execute=True):
            Setting.objects.update_or_create(key="notes.min_entries", defaults={"value": 0})
            Setting.objects.update_or_create(key="notes.min_entities", defaults={"value": 0})
        cases = {
            "[[case:readable]]": "You need read-write access to link this entity: [[case:readable]].",
            "[[case:readable]] [[case:hidden]]": "You do not have read-write access to some of the linked entities.",
        }
        for content, detail in cases.items():
            with self.subTest(content=content):
                note = Note.objects.create(author=self.user, content=content, fleeting=True)

                response = client.post(reverse("note_publish", kwargs={"note_id": note.id}), **headers)

                self.assertEqual(response.status_code, 403, response.content)
                self.assertEqual(response.json()["code"], "NO_ACCESS_TO_ENTRIES")
                self.assertEqual(response.json()["detail"], detail)
                self.assertNotIn("hidden", response.json()["detail"])


class NoteUnpublishTest(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.note = Note.objects.create(author=self.user, content="[[case:a]] [[case:b]]", status=NoteStatus.HEALTHY)
        a = Entry.objects.create(name="a", entry_class=self.entryclass1)
        b = Entry.objects.create(name="b", entry_class=self.entryclass1)
        self.note.entries.add(a, b)
        self.relation = Relation.objects.create(
            e1=a,
            e2=b,
            content_type=ContentType.objects.get_for_model(Note),
            object_id=self.note.id,
            reason=RelationReason.NOTE,
            access_vector=1,
        )
        self.url = reverse("note_unpublish", kwargs={"note_id": self.note.id})

    @patch("notes.views.notes.refresh_edges_materialized_view")
    def test_unpublish_removes_the_note_from_the_graph(self, refresh):
        with self.captureOnCommitCallbacks(execute=True):
            first = self.client.post(self.url, **self.headers)
        second = self.client.post(self.url, **self.headers)

        self.assertEqual(first.status_code, 200, first.content)
        self.assertEqual(second.status_code, 409)
        self.assertEqual(second.json()["code"], "NOTE_NOT_PUBLISHED")
        self.note.refresh_from_db()
        self.assertTrue(self.note.fleeting)
        self.assertEqual(self.note.status, NoteStatus.HEALTHY)
        self.assertFalse(self.note.entries.exists())
        self.assertFalse(Relation.objects.filter(pk=self.relation.pk).exists())
        refresh.apply_async.assert_called_once()

    def test_only_the_author_can_unpublish(self):
        other = CradleUser.objects.create_user(
            username="other", password="other", email="other@example.com", is_active=True, email_confirmed=True
        )
        other.role = UserRoles.ADMIN
        other.save(update_fields=["role"])
        headers = {"HTTP_COOKIE": f"access_token={session_access_token(other)}"}

        response = self.client.post(self.url, **headers)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["code"], "NOTE_AUTHOR_ONLY")
        self.note.refresh_from_db()
        self.assertFalse(self.note.fleeting)

    def test_cannot_unpublish_while_processing(self):
        self.note.write_status(NoteStatus.PROCESSING)

        response = self.client.post(self.url, **self.headers)

        self.assertEqual(response.status_code, 409)
        self.note.refresh_from_db()
        self.assertFalse(self.note.fleeting)
        self.assertTrue(Relation.objects.filter(pk=self.relation.pk).exists())
