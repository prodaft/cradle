import json
from datetime import timedelta
from unittest.mock import patch

from django.contrib import admin
from django.test import RequestFactory
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from access.enums import AccessType
from access.models import Access
from entries.models import Entry, calculate_acvec
from history.enums import EventType
from history.models import HistoryEvent
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..admin import NoteAdmin
from ..enums import NoteStatus
from ..models import Note, NoteRevision, NoteShare
from ..pipeline.scheduler import TaskScheduler
from ..revisions import FLEETING_OPEN_DETAILS, record_revision
from ..views.history import OPEN_LOG_INTERVAL
from .utils import NotesTestCase


class HistoryEventsTestCase(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.other = CradleUser.objects.create_user(
            username="other", password="pass", email="o@c.d", is_active=True, email_confirmed=True
        )
        self.other_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.other)}"}

    def events(self, note, **filters):
        return list(HistoryEvent.objects.filter(object_id=str(note.id), **filters).order_by("created_at"))

    def open(self, note, headers=None):
        return self.client.post(reverse("note_open", kwargs={"note_id": note.id}), **(headers or self.headers))

    def backdate(self, event, by):
        HistoryEvent.objects.filter(id=event.id).update(created_at=timezone.now() - by)


class NoteOpenTest(HistoryEventsTestCase):
    def setUp(self):
        super().setUp()
        self.note = Note.objects.create(author=self.user, content="published")

    def test_open_is_logged_once_per_interval(self):
        self.assertEqual(self.open(self.note).status_code, 204)
        self.assertEqual(self.open(self.note).status_code, 204)
        [event] = self.events(self.note, type=EventType.FETCH)
        self.assertEqual(event.user, self.user)

        self.backdate(event, OPEN_LOG_INTERVAL + timedelta(seconds=1))
        self.open(self.note)
        self.assertEqual(len(self.events(self.note, type=EventType.FETCH)), 2)

    def test_opens_are_not_propagated(self):
        entity = Entry.objects.create(name="case", entry_class=self.entryclass1)
        self.note.entries.add(entity)
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        self.open(self.note)
        self.assertFalse(HistoryEvent.objects.filter(object_id=str(entity.id)).exists())

    def test_draft_and_published_opens_are_logged_apart(self):
        draft = Note.objects.create(author=self.user, content="draft", fleeting=True)
        self.assertEqual(self.open(draft).status_code, 204)
        self.open(draft)
        Note.objects.filter(id=draft.id).update(fleeting=False)
        self.open(draft)  # within the interval, but the last open was of the draft
        opens = [(e.user, e.details) for e in self.events(draft, type=EventType.FETCH)]
        self.assertEqual(opens, [(self.user, FLEETING_OPEN_DETAILS), (self.user, None)])

        self.open(self.note)
        Note.objects.filter(id=self.note.id).update(fleeting=True)
        self.open(self.note)
        self.assertEqual(
            [e.details for e in self.events(self.note, type=EventType.FETCH)], [None, FLEETING_OPEN_DETAILS]
        )

    def test_unreadable_note_is_not_found(self):
        self.assertEqual(self.open(self.note, self.other_headers).status_code, 404)
        self.assertEqual(self.events(self.note), [])


class DraftActivityVisibilityTest(HistoryEventsTestCase):
    """A draft's opens and sharing show while it is a draft and, once published, only to whoever did them."""

    def setUp(self):
        super().setUp()
        self.entity = Entry.objects.create(name="case", entry_class=self.entryclass1)
        for user in (self.user, self.other):
            Access.objects.create(user_id=user.id, entity_id=self.entity.id, access_type=AccessType.READ)
        self.note = Note.objects.create(author=self.user, content="draft", fleeting=True)
        NoteShare.objects.create(note=self.note, user=self.other, access_type=AccessType.READ)

    def listed(self, headers):
        query = {"content_type": "note", "object_id": str(self.note.id)}
        response = self.client.get(reverse("history_list"), query, **headers)
        self.assertEqual(response.status_code, 200, response.content)
        return {(e["user"]["username"], e["type"], e["details"]) for e in response.json()["results"]}

    def test_draft_activity_shows_while_draft_then_only_to_who_did_it(self):
        self.open(self.note)
        self.open(self.note, self.other_headers)
        self.note.log_share(self.user, "created a read share link")
        self.note.log_share(self.other, "joined through a read share link")
        by_user = {("user", "fetch", FLEETING_OPEN_DETAILS), ("user", "share", "created a read share link")}
        by_other = {("other", "fetch", FLEETING_OPEN_DETAILS), ("other", "share", "joined through a read share link")}
        self.assertEqual(self.listed(self.headers), by_user | by_other)
        self.assertEqual(self.listed(self.other_headers), by_user | by_other)

        self.note.shares.all().delete()
        self.note.fleeting = False
        self.note.access_vector = calculate_acvec([self.entity])
        self.note.save()
        self.note.entries.add(self.entity)
        self.open(self.note, self.other_headers)

        published_open = {("other", "fetch", None)}
        self.assertEqual(self.listed(self.headers), by_user | published_open)
        self.assertEqual(self.listed(self.other_headers), by_other | published_open)


class DraftEventsTest(HistoryEventsTestCase):
    def test_draft_create_and_edits_are_logged_once_per_revision(self):
        response = self.client.post(
            reverse("note_list"), {"content": "draft"}, content_type="application/json", **self.headers
        )
        note = Note.objects.get(id=response.json()["id"])
        url = reverse("note_detail", kwargs={"note_id": note.id})
        self.client.patch(url, {"content": "draft 2"}, format="json", **self.headers)
        self.client.patch(url, {"content": "draft 3"}, format="json", **self.headers)  # merged: no new event

        [revision] = NoteRevision.objects.filter(note=note)
        events = self.events(note)
        self.assertEqual([e.type for e in events], [EventType.CREATE])
        self.assertEqual(json.loads(events[0].details), {"revision": str(revision.id)})

    def test_unchanged_draft_save_logs_nothing(self):
        note = Note.objects.create(author=self.user, content="draft", fleeting=True)
        record_revision(note, self.user)
        url = reverse("note_detail", kwargs={"note_id": note.id})
        self.client.patch(url, {"content": "draft"}, format="json", **self.headers)
        self.assertEqual(self.events(note), [])

    def test_co_editor_edit_is_logged(self):
        note = Note.objects.create(author=self.user, content="draft", fleeting=True)
        note.shares.create(user=self.other, access_type="read-write")
        record_revision(note, self.user)
        url = reverse("note_detail", kwargs={"note_id": note.id})
        self.client.patch(url, {"content": "draft, edited"}, format="json", **self.other_headers)
        self.assertEqual([(e.type, e.user) for e in self.events(note)], [(EventType.EDIT, self.other)])


class PublishDeleteEventsTest(HistoryEventsTestCase):
    def setUp(self):
        super().setUp()
        self.user.role = UserRoles.ADMIN  # access to the linked entity
        self.user.save(update_fields=["role"])
        self.entity = Entry.objects.create(name="c1", entry_class=self.entryclass1)

    def published_note(self):
        note = Note.objects.create(author=self.user, content="[[case:c1]]", status=NoteStatus.HEALTHY)
        note.entries.add(self.entity)
        return note

    def entity_events(self):
        return list(HistoryEvent.objects.filter(object_id=str(self.entity.id)).select_related("src_event"))

    def test_publish_is_logged(self):
        note = Note.objects.create(author=self.user, content="[[case:c1]] [[ip:1.1.1.1]]", fleeting=True)
        record_revision(note, self.user)
        with self.captureOnCommitCallbacks(execute=False):
            response = self.client.post(reverse("note_publish", kwargs={"note_id": note.id}), **self.headers)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([e.type for e in self.events(note)], [EventType.PUBLISH])

    @patch("notes.views.notes.refresh_edges_materialized_view")
    def test_unpublish_is_logged_and_reaches_linked_entities(self, _refresh):
        note = self.published_note()
        response = self.client.post(reverse("note_unpublish", kwargs={"note_id": note.id}), **self.headers)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([e.type for e in self.events(note)], [EventType.UNPUBLISH])
        [copy] = self.entity_events()
        self.assertEqual(copy.src_event.type, EventType.UNPUBLISH)

    @patch("notes.views.notes.refresh_edges_materialized_view")
    def test_delete_is_logged_and_reaches_linked_entities(self, _refresh):
        note = self.published_note()
        note_id = note.id
        response = self.client.delete(reverse("note_detail", kwargs={"note_id": note_id}), **self.headers)
        self.assertEqual(response.status_code, 204)
        [event] = HistoryEvent.objects.filter(object_id=str(note_id))
        self.assertEqual((event.type, event.user), (EventType.DELETE, self.user))
        [copy] = self.entity_events()
        self.assertEqual(copy.src_event_id, event.id)


class AdminEventsTest(HistoryEventsTestCase):
    """Django admin edits and deletes are logged like API ones."""

    def setUp(self):
        super().setUp()
        self.model_admin = NoteAdmin(Note, admin.site)
        self.request = RequestFactory().post("/")
        self.request.user = self.user

    def test_create_and_edit_are_logged(self):
        note = Note(author=self.user, content="from admin")
        self.model_admin.save_model(self.request, note, form=None, change=False)
        note.content = "edited in admin"
        with patch("notes.revisions.timezone.now", return_value=timezone.now() + timedelta(hours=2)):
            self.model_admin.save_model(self.request, note, form=None, change=True)
        self.assertEqual([e.type for e in self.events(note)], [EventType.CREATE, EventType.EDIT])
        self.assertEqual(NoteRevision.objects.filter(note=note).count(), 2)

    def test_deletes_are_logged(self):
        notes = [Note.objects.create(author=self.user, content=f"note {i}") for i in range(3)]
        ids = [str(note.id) for note in notes]  # delete() clears the instance's id
        self.model_admin.delete_model(self.request, notes[0])
        self.model_admin.delete_queryset(self.request, Note.objects.filter(id__in=ids[1:]))
        for note_id in ids:
            self.assertEqual([e.type for e in HistoryEvent.objects.filter(object_id=note_id)], [EventType.DELETE])
        self.assertFalse(Note.objects.exists())


class AdminHistoryListTest(HistoryEventsTestCase):
    """The admin history log lists the new note events, including those of deleted notes."""

    @patch("notes.views.notes.refresh_edges_materialized_view")
    def test_admin_log_shows_note_events(self, _refresh):
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        self.entity = Entry.objects.create(name="c1", entry_class=self.entryclass1)
        note = Note.objects.create(author=self.user, content="[[case:c1]]", status=NoteStatus.HEALTHY)
        note.entries.add(self.entity)
        self.open(note)
        self.client.delete(reverse("note_detail", kwargs={"note_id": note.id}), **self.headers)
        lone = Note.objects.create(author=self.user, content="no links")
        self.open(lone)

        response = self.client.get(reverse("history_list"), {"page_size": 50}, **self.headers)
        self.assertEqual(response.status_code, 200, response.content)
        rows = {
            (r["type"], r["content_type"], r["object_repr"], (r["src_event"] or {}).get("type"))
            for r in response.json()["results"]
        }
        # The linked note's open stays on the note; its delete is shown through the entity's copy.
        self.assertIn(("fetch", "note", "DELETED", None), rows)
        self.assertIn(("edit", "entry", repr(self.entity), "delete"), rows)
        self.assertIn(("fetch", "note", repr(lone), None), rows)

    @patch("notes.views.notes.refresh_edges_materialized_view")
    def test_entry_history_names_notes_and_sizes_their_edits(self, _refresh):
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        entity = Entry.objects.create(name="c1", entry_class=self.entryclass1)
        note = TaskScheduler(self.user, tasks=[], content="# Kit report\n\none").run_pipeline(None, validate=False)
        note.title = "Kit report"
        note.save()
        note.entries.add(entity)
        with patch("notes.revisions.timezone.now", return_value=timezone.now() + timedelta(hours=2)):
            TaskScheduler(self.user, tasks=[], content="# Kit report\n\ntwo\nthree").run_pipeline(note, validate=False)
        entity.log_edit(self.user, details="owning team set to Blue")

        def listed(**query):
            query = {"content_type": "entry", "object_id": entity.id, **query}
            response = self.client.get(reverse("history_list"), query, **self.headers)
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()["results"]

        own, edit = sorted(listed(), key=lambda e: e["src_event"] is not None)
        self.assertEqual((own["src_event"], own["object_label"], own["changes"]), (None, "c1", None))
        source = edit["src_event"]
        self.assertEqual((source["type"], source["object_label"]), ("edit", "Kit report"))
        self.assertEqual(source["changes"], {"added": 2, "removed": 1})
        self.assertEqual([e["id"] for e in listed(source="own")], [own["id"]])
        self.assertEqual([e["id"] for e in listed(source="linked")], [edit["id"]])

        # A user's history lists what they did, named, not the copies on linked objects.
        response = self.client.get(
            reverse("history_list"), {"user": self.user.username, "page_size": 50}, **self.headers
        )
        mine = response.json()["results"]
        self.assertTrue(all(e["src_event"] is None for e in mine))
        self.assertIn(("edit", "note", "Kit report"), {(e["type"], e["content_type"], e["object_label"]) for e in mine})
        self.assertEqual(self.client.get(reverse("history_list"), {"source": "x"}, **self.headers).status_code, 400)

    def test_entry_history_filters_copies_by_what_they_show(self):
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        entity = Entry.objects.create(name="c1", entry_class=self.entryclass1)
        note = Note.objects.create(author=self.user, content="[[case:c1]]")
        note.entries.add(entity)
        note.log_create(self.user)
        entity.log_edit(self.user, details="owner set")

        def listed(**query):
            query = {"content_type": "entry", "object_id": entity.id, **query}
            response = self.client.get(reverse("history_list"), query, **self.headers)
            self.assertEqual(response.status_code, 200, response.content)
            return [((e["src_event"] or e)["type"], e["details"]) for e in response.json()["results"]]

        # The note's create is copied onto the entity as an edit, but listed (and filtered) as a create.
        self.assertEqual(listed(type="create"), [("create", None)])
        self.assertEqual(listed(type="edit"), [("edit", "owner set")])
        self.assertEqual(listed(search="create"), [("create", None)])
        self.assertEqual(listed(search="note"), [("create", None)])
        self.assertEqual(listed(search=str(note.id)), [("create", None)])
        self.assertEqual(listed(search="entry"), [("edit", "owner set")])

    def test_history_labels_teams_users_and_entry_classes(self):
        from teams.models import Team

        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        team = Team.objects.create(name="Red")
        entity = Entry.objects.create(name="c1", entry_class=self.entryclass1, team=team)
        team.log_edit(self.user, details="renamed")
        self.other.log_edit(self.user, details="role set")
        self.entryclass1.log_edit(self.user, details="colour set")
        entity.log_edit(self.user, details="owner set")
        gone = Team.objects.create(name="Gone")
        gone.log_create(self.user)
        gone_id = gone.id
        gone.delete()

        def labels(content_type, object_id):
            query = {"content_type": content_type, "object_id": object_id}
            response = self.client.get(reverse("history_list"), query, **self.headers)
            self.assertEqual(response.status_code, 200, response.content)
            return [(e["details"], e["object_label"]) for e in response.json()["results"]]

        # A team keeps its own history only; its entities' events are not copied onto it.
        self.assertEqual(labels("team", team.id), [("renamed", "Red")])
        self.assertEqual(labels("cradleuser", self.other.id), [("role set", "other")])
        self.assertIn(("colour set", self.entryclass1.subtype), labels("entryclass", self.entryclass1.subtype))
        self.assertEqual(labels("team", gone_id), [(None, None)])
