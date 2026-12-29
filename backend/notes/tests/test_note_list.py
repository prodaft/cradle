from datetime import datetime
from datetime import timezone as dt_timezone

from django.urls import reverse

from user.models import CradleUser
from user.tests.utils import session_access_token

from ..enums import NoteStatus
from ..models import Note
from .utils import NotesTestCase


class CreateFleetingNoteTest(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.user.default_note_template = "Default note template"
        self.user.save(update_fields=["default_note_template"])
        self.user_token = str(session_access_token(self.user))
        self.headers = {"HTTP_COOKIE": f"access_token={self.user_token}"}

    def test_create_fleeting_note_not_authenticated(self):
        response = self.client.post(
            reverse("note_list"),
            {"content": "Quick thought"},
            content_type="application/json",
        )

        self.assertEqual(response.status_code, 401)

    def test_create_fleeting_note_defaults_content(self):
        response = self.client.post(
            reverse("note_list"),
            {},
            content_type="application/json",
            **self.headers,
        )

        saved_note = Note.objects.first()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["content"], "Default note template")
        self.assertTrue(saved_note.fleeting)

    def test_create_fleeting_note_with_content(self):
        note_content = "Quick thought"
        response = self.client.post(
            reverse("note_list"),
            {"content": note_content},
            content_type="application/json",
            **self.headers,
        )

        saved_note = Note.objects.first()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["content"], note_content)
        self.assertTrue(saved_note.fleeting)
        self.assertEqual(saved_note.content, note_content)

    def test_create_fleeting_note_with_title_skips_frontmatter(self):
        content = "---\ntitle: From frontmatter\n---\nBody"
        response = self.client.post(
            reverse("note_list"),
            {"content": content, "title": "Explicit"},
            content_type="application/json",
            **self.headers,
        )

        self.assertEqual(response.status_code, 201)
        saved_note = Note.objects.get()
        self.assertEqual(saved_note.title, "Explicit")
        self.assertEqual(saved_note.content[saved_note.content_offset :].strip(), "Body")


class NoteListStatusFilterTest(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.user_token = str(session_access_token(self.user))
        self.headers = {"HTTP_COOKIE": f"access_token={self.user_token}"}

    def test_list_notes_multiple_status_or(self):
        healthy = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="h",
            status=NoteStatus.HEALTHY,
        )
        warning = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="w",
            status=NoteStatus.WARNING,
        )
        Note.objects.create(
            author=self.user,
            fleeting=False,
            content="p",
            status=NoteStatus.PROCESSING,
        )

        url = reverse("note_list")
        response = self.client.get(
            url,
            {"status": ["healthy", "warning"]},
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        ids = {row["id"] for row in response.json()["results"]}
        self.assertEqual(ids, {str(healthy.id), str(warning.id)})

    def test_list_notes_fleeting_combined_with_status(self):
        other = CradleUser.objects.create_user(username="other", password="other", email="o@b.c")
        fleeting = Note.objects.create(author=self.user, fleeting=True, content="f")
        Note.objects.create(author=other, fleeting=True, content="other f")
        healthy = Note.objects.create(author=self.user, fleeting=False, content="h", status=NoteStatus.HEALTHY)
        Note.objects.create(author=self.user, fleeting=False, content="p", status=NoteStatus.PROCESSING)

        for statuses, expected in (
            (["fleeting", "healthy"], {fleeting, healthy}),
            (["healthy", "fleeting"], {fleeting, healthy}),
            (["fleeting", "published"], set(Note.objects.exclude(author=other))),
        ):
            with self.subTest(statuses=statuses):
                response = self.client.get(reverse("note_list"), {"status": statuses}, **self.headers)
                self.assertEqual(response.status_code, 200, response.content)
                ids = {row["id"] for row in response.json()["results"]}
                self.assertEqual(ids, {str(n.id) for n in expected})

    def test_list_notes_multiple_status_with_empty_search_param(self):
        healthy = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="healthy note",
            status=NoteStatus.HEALTHY,
        )
        processing = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="processing note",
            status=NoteStatus.PROCESSING,
        )

        response = self.client.get(
            reverse("note_list"),
            {
                "status": ["published", "healthy"],
                "search": "",
                "content": "",
                "author": "",
            },
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        ids = {row["id"] for row in response.json()["results"]}
        self.assertEqual(ids, {str(healthy.id), str(processing.id)})

    def test_list_notes_multiple_status_with_search(self):
        matching = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="alpha keyword here",
            status=NoteStatus.HEALTHY,
        )
        Note.objects.create(
            author=self.user,
            fleeting=False,
            content="no match",
            status=NoteStatus.HEALTHY,
        )
        Note.objects.create(
            author=self.user,
            fleeting=False,
            content="alpha elsewhere",
            status=NoteStatus.PROCESSING,
        )

        response = self.client.get(
            reverse("note_list"),
            {"status": ["healthy", "warning"], "search": "keyword"},
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        ids = {row["id"] for row in response.json()["results"]}
        self.assertEqual(ids, {str(matching.id)})

    def test_list_notes_single_status(self):
        note = Note.objects.create(
            author=self.user,
            fleeting=False,
            content="only",
            status=NoteStatus.INVALID,
        )
        Note.objects.create(
            author=self.user,
            fleeting=False,
            content="other",
            status=NoteStatus.HEALTHY,
        )

        response = self.client.get(
            reverse("note_list"),
            {"status": "invalid"},
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        ids = {row["id"] for row in response.json()["results"]}
        self.assertEqual(ids, {str(note.id)})


class NoteListTimestampTest(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.older = Note.objects.create(author=self.user, fleeting=False, content="older")
        self.newer = Note.objects.create(author=self.user, fleeting=False, content="newer")
        Note.objects.filter(id=self.older.id).update(created_at=datetime(2026, 1, 1, tzinfo=dt_timezone.utc))
        Note.objects.filter(id=self.newer.id).update(created_at=datetime(2026, 6, 1, tzinfo=dt_timezone.utc))

    def test_results_use_created_at_and_updated_at(self):
        response = self.client.get(reverse("note_list"), **self.headers)

        self.assertEqual(response.status_code, 200)
        row = response.json()["results"][0]
        for key in ("created_at", "updated_at", "status_changed_at", "linked_at"):
            self.assertIn(key, row)
        for key in ("timestamp", "edit_timestamp", "status_timestamp", "last_linked"):
            self.assertNotIn(key, row)

    def test_draft_edits_set_updated_at_and_editor(self):
        draft = Note.objects.create(author=self.user, fleeting=True, content="draft")
        url = reverse("note_detail", kwargs={"note_id": draft.id})
        self.client.patch(url, {"content": "draft"}, content_type="application/json", **self.headers)
        draft.refresh_from_db()
        self.assertEqual((draft.editor, draft.updated_at), (None, None))

        self.client.patch(url, {"content": "draft v2"}, content_type="application/json", **self.headers)
        draft.refresh_from_db()
        self.assertEqual(draft.editor, self.user)
        response = self.client.get(
            reverse("note_list"), {"updated_at_gte": draft.updated_at.isoformat()}, **self.headers
        )
        self.assertEqual([row["id"] for row in response.json()["results"]], [str(draft.id)])

    def test_filter_by_created_at(self):
        response = self.client.get(reverse("note_list"), {"created_at_gte": "2026-03-01T00:00:00Z"}, **self.headers)

        self.assertEqual(response.status_code, 200)
        self.assertEqual([row["id"] for row in response.json()["results"]], [str(self.newer.id)])

    def test_date_filters_accept_only_iso_8601(self):
        for value in ("03/01/2026 00:00", "03/01/2026"):
            with self.subTest(value=value):
                response = self.client.get(reverse("note_list"), {"created_at_gte": value}, **self.headers)

                self.assertEqual(response.status_code, 400, response.content)

    def test_order_by_created_at(self):
        response = self.client.get(reverse("note_list"), {"order_by": "created_at"}, **self.headers)

        self.assertEqual(response.status_code, 200)
        ids = [row["id"] for row in response.json()["results"]]
        self.assertEqual(ids, [str(self.older.id), str(self.newer.id)])

    def test_order_by_old_field_name_is_rejected(self):
        response = self.client.get(reverse("note_list"), {"order_by": "-timestamp"}, **self.headers)

        self.assertEqual(response.status_code, 400)

    def test_filter_by_author_username(self):
        matching = self.client.get(reverse("note_list"), {"author": "use"}, **self.headers)
        other = self.client.get(reverse("note_list"), {"author": "nobody"}, **self.headers)

        self.assertEqual(len(matching.json()["results"]), 2)
        self.assertEqual(other.json()["results"], [])
