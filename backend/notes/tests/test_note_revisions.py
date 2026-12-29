import difflib
import importlib
import json
from datetime import timedelta
from unittest.mock import patch

from django.apps import apps
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone

from access.enums import AccessType
from access.models import Access
from entries.models import Entry, calculate_acvec
from history.enums import EventType
from history.models import HistoryEvent
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..collab.persist import persist_document
from ..models import Note, NoteRevision, NoteShare
from ..pipeline.scheduler import TaskScheduler
from ..revisions import (
    REVISION_CO_EDIT_GAP,
    REVISION_IDLE_GAP,
    REVISION_MAX_SPAN,
    line_stats,
    record_revision,
    revision_details,
    unified_diff,
)
from .utils import NotesTestCase


class RevisionTestCase(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.other = CradleUser.objects.create_user(
            username="other", password="pass", email="o@c.d", is_active=True, email_confirmed=True
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.other_headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.other)}"}
        self.now = timezone.now()

    def at(self, offset: timedelta):
        """Run the code under the context manager as if ``offset`` had passed since the test started."""
        return patch("notes.revisions.timezone.now", return_value=self.now + offset)

    def revisions(self, note):
        return list(NoteRevision.objects.filter(note=note).order_by("created_at"))

    def authors(self, revision):
        return set(revision.authors.values_list("username", flat=True))

    def edit(self, note, content, headers=None):
        return self.client.patch(
            reverse("note_detail", kwargs={"note_id": note.id}),
            {"content": content},
            content_type="application/json",
            **(headers or self.headers),
        )


class RecordRevisionTest(RevisionTestCase):
    def setUp(self):
        super().setUp()
        self.note = Note.objects.create(author=self.user, fleeting=True, content="one\n")
        with self.at(timedelta()):
            self.first, _ = record_revision(self.note, self.user)

    def save(self, content, user=None, offset=timedelta(minutes=1), **kwargs):
        self.note.content = content
        with self.at(offset):
            return record_revision(self.note, user or self.user, **kwargs)

    def test_first_save_creates_root_revision(self):
        self.assertIsNone(self.first.parent)
        self.assertEqual(self.first.content, "one\n")
        self.assertEqual(self.first.content_hash, self.note.content_hash)
        self.assertEqual((self.first.lines_added, self.first.lines_removed), (1, 0))

    def test_unchanged_content_records_nothing(self):
        self.assertEqual(self.save("one\n"), (None, False))
        self.assertEqual(len(self.revisions(self.note)), 1)

    def test_close_saves_by_same_user_merge(self):
        revision, joined = self.save("one\ntwo\n")
        self.assertFalse(joined)
        self.assertEqual(revision.id, self.first.id)
        revision.refresh_from_db()
        self.assertEqual(revision.content, "one\ntwo\n")
        self.assertEqual((revision.lines_added, revision.lines_removed), (2, 0))
        self.assertEqual(revision.updated_at, self.now + timedelta(minutes=1))

    def test_save_after_idle_gap_starts_new_revision(self):
        revision, created = self.save("one\ntwo\n", offset=REVISION_IDLE_GAP + timedelta(seconds=1))
        self.assertTrue(created)
        self.assertEqual(revision.parent_id, self.first.id)
        self.assertEqual((revision.lines_added, revision.lines_removed), (1, 0))

    def test_merging_stops_after_max_span(self):
        step = REVISION_IDLE_GAP - timedelta(minutes=1)
        offset = timedelta()
        while offset + step <= REVISION_MAX_SPAN:
            offset += step
            self.assertFalse(self.save(f"edit {offset}", offset=offset)[1])
        self.assertTrue(self.save("past the span", offset=offset + step)[1])

    def test_co_editor_joins_recent_revision(self):
        revision, joined = self.save("one\ntwo\n", user=self.other, offset=REVISION_CO_EDIT_GAP)
        self.assertTrue(joined)
        self.assertEqual(revision.id, self.first.id)
        self.assertEqual(self.authors(revision), {"user", "other"})
        # Alternating saves of a live session stay in the one revision.
        self.assertEqual(self.save("one\ntwo\nthree\n", offset=REVISION_CO_EDIT_GAP * 2), (revision, False))
        self.assertEqual(len(self.revisions(self.note)), 1)

    def test_later_edit_by_someone_else_starts_new_revision(self):
        revision, joined = self.save("one\ntwo\n", user=self.other, offset=REVISION_CO_EDIT_GAP + timedelta(seconds=1))
        self.assertTrue(joined)
        self.assertEqual(revision.parent_id, self.first.id)
        self.assertEqual(self.authors(revision), {"other"})

    def test_system_revisions_take_no_merges(self):
        self.note.content = "remapped"
        with self.at(timedelta(seconds=1)):
            system, _ = record_revision(self.note, None)
        self.assertEqual(self.authors(system), set())
        revision, joined = self.save("edited after remap", offset=timedelta(seconds=2))
        self.assertTrue(joined)
        self.assertEqual(revision.parent_id, system.id)

    def test_no_merge_flag_starts_new_revision(self):
        self.assertTrue(self.save("restored", merge=False)[1])

    def test_publishing_starts_new_revision_with_same_content(self):
        self.note.fleeting = False
        revision, created = self.save("one\n")
        self.assertTrue(created)
        self.assertFalse(revision.fleeting)
        self.assertEqual((revision.lines_added, revision.lines_removed), (0, 0))

    def test_merge_keeps_union_of_access_vectors(self):
        self.note.fleeting = False
        self.note.access_vector = 0b011
        self.save("published")
        self.note.access_vector = 0b101
        revision, joined = self.save("narrowed", offset=timedelta(minutes=2))
        self.assertFalse(joined)
        revision.refresh_from_db()
        self.assertEqual(int(revision.access_vector), 0b111)


class DiffHelpersTest(RevisionTestCase):
    def test_line_stats(self):
        self.assertEqual(line_stats("a\nb\nc", "a\nB\nc\nd"), (2, 1))

    def test_unified_diff_is_git_style(self):
        self.assertEqual(
            unified_diff("a\nb\n", "a\nc\n"),
            "--- a/note.md\n+++ b/note.md\n@@ -1,2 +1,2 @@\n a\n-b\n+c",
        )

    def test_unified_diff_from_nothing(self):
        self.assertEqual(unified_diff(None, "x"), "--- /dev/null\n+++ b/note.md\n@@ -0,0 +1 @@\n+x")

    def test_unified_diff_of_equal_texts_is_empty(self):
        self.assertEqual(unified_diff("a\nb", "a\nb\n"), "")

    def test_unified_diff_matches_difflib_on_prose(self):
        old = [f"line {i}" for i in range(60)]
        new = old[:5] + ["inserted"] + old[5:20] + old[22:40] + ["changed 40"] + old[41:58] + ["appended"]
        expected = "\n".join(difflib.unified_diff(old, new, "a/note.md", "b/note.md", lineterm=""))
        self.assertEqual(unified_diff("\n".join(old), "\n".join(new)), expected)

    def test_text_with_nul_byte_is_diffed(self):
        self.assertEqual(line_stats("a\x00\nb", "a\x00\nc"), (1, 1))
        self.assertTrue(unified_diff("a\x00\nb", "a\x00\nc").endswith("\n-b\n+c"))

    def test_repeated_lines_diff_only_what_changed(self):
        table = "\n".join(["| a | b |"] * 2000 + ["", "text"] * 1000)
        edited = table.replace("text", "TEXT", 1)
        self.assertEqual(line_stats(table, edited), (1, 1))
        # File headers, one hunk header, 3 context lines on each side of the changed line.
        self.assertEqual(len(unified_diff(table, edited).splitlines()), 2 + 1 + 3 + 2 + 3)


class PipelineRevisionTest(RevisionTestCase):
    """Published notes record revisions through the processing pipeline, with one history event per revision."""

    def run_pipeline(self, note=None, user=None, **kwargs):
        return TaskScheduler(user or self.user, tasks=[], **kwargs).run_pipeline(note, validate=False)

    def note_events(self, note):
        return list(HistoryEvent.objects.filter(object_id=str(note.id)).order_by("created_at"))

    def test_create_logs_event_pointing_at_revision(self):
        note = self.run_pipeline(content="hello")
        [revision] = self.revisions(note)
        [event] = self.note_events(note)
        self.assertEqual(event.type, EventType.CREATE)
        self.assertEqual(json.loads(event.details), {"revision": str(revision.id)})

    def test_merged_saves_log_one_edit(self):
        note = self.run_pipeline(content="hello")
        with self.at(REVISION_IDLE_GAP * 2):
            self.run_pipeline(note, content="hello world")
        with self.at(REVISION_IDLE_GAP * 2 + timedelta(seconds=2)):
            self.run_pipeline(note, content="hello world!")

        first, second = self.revisions(note)
        self.assertEqual(second.content, "hello world!")
        self.assertEqual([e.type for e in self.note_events(note)], [EventType.CREATE, EventType.EDIT])
        self.assertEqual(json.loads(self.note_events(note)[1].details), {"revision": str(second.id)})

    def test_reprocessing_without_changes_records_nothing(self):
        note = self.run_pipeline(content="hello")
        self.run_pipeline(note)
        self.assertEqual(len(self.revisions(note)), 1)
        self.assertEqual(len(self.note_events(note)), 1)

    def test_co_editor_first_save_logs_edit(self):
        note = self.run_pipeline(content="hello")
        with self.at(timedelta(seconds=5)):
            self.run_pipeline(note, user=self.other, content="hello there")
        with self.at(timedelta(seconds=10)):
            self.run_pipeline(note, user=self.other, content="hello there!")

        [revision] = self.revisions(note)
        self.assertEqual(self.authors(revision), {"user", "other"})
        events = self.note_events(note)
        self.assertEqual(
            [(e.type, e.user) for e in events], [(EventType.CREATE, self.user), (EventType.EDIT, self.other)]
        )

    def test_system_edits_never_merge(self):
        note = self.run_pipeline(content="hello")
        note.content = "remapped"
        record_revision(note, None)
        note.content = "remapped again"
        record_revision(note, None)
        self.assertEqual([self.authors(r) for r in self.revisions(note)], [{"user"}, set(), set()])


class FleetingRevisionApiTest(RevisionTestCase):
    def test_create_and_edit_record_revisions(self):
        response = self.client.post(
            reverse("note_list"), {"content": "draft"}, content_type="application/json", **self.headers
        )
        note = Note.objects.get(id=response.json()["id"])
        self.assertEqual([r.content for r in self.revisions(note)], ["draft"])

        self.assertEqual(self.edit(note, "draft v2").status_code, 200)
        [revision] = self.revisions(note)
        self.assertEqual(revision.content, "draft v2")
        self.assertTrue(revision.fleeting)


class RevisionEndpointsTest(RevisionTestCase):
    def setUp(self):
        super().setUp()
        self.note = Note.objects.create(author=self.user, fleeting=True, content="a\nb")
        with self.at(-REVISION_IDLE_GAP * 4):
            self.v1, _ = record_revision(self.note, self.user)
        self.note.content = "a\nc"
        self.note.save()
        with self.at(-REVISION_IDLE_GAP * 2):
            self.v2, _ = record_revision(self.note, self.user)

    def url(self, name, revision=None, **kwargs):
        kwargs["note_id"] = self.note.id
        if revision is not None:
            kwargs["revision_id"] = revision.id
        return reverse(name, kwargs=kwargs)

    def listed(self, **query):
        response = self.client.get(self.url("note_revision_list"), query, **self.headers)
        self.assertEqual(response.status_code, 200, response.content)
        return [r["id"] for r in response.json()["results"]]

    def test_search_filters(self):
        v1, v2 = str(self.v1.id), str(self.v2.id)
        self.assertEqual(self.listed(search="b"), [v1])
        self.assertEqual(self.listed(search="a AND -b"), [v2])
        self.assertEqual(self.listed(author="user"), [v2, v1])
        self.assertEqual(self.listed(author="other"), [])
        self.assertEqual(self.listed(status="fleeting"), [v2, v1])
        self.assertEqual(self.listed(status="published"), [])
        self.assertEqual(self.listed(updated_at_gte=(self.v2.updated_at - timedelta(minutes=1)).isoformat()), [v2])
        self.assertEqual(self.listed(updated_at_lte=(self.v1.updated_at + timedelta(minutes=1)).isoformat()), [v1])

    def test_invalid_filters_are_rejected(self):
        for query in ({"updated_at_gte": "yesterday"}, {"status": "maybe"}):
            with self.subTest(query=query):
                response = self.client.get(self.url("note_revision_list"), query, **self.headers)
                self.assertEqual(response.status_code, 400, response.content)

    def test_co_authored_version_is_listed_once(self):
        self.v2.authors.add(self.other)
        self.assertEqual(self.listed(author="other"), [str(self.v2.id)])
        self.assertEqual(self.listed(), [str(self.v2.id), str(self.v1.id)])

    def test_list_newest_first(self):
        response = self.client.get(self.url("note_revision_list"), **self.headers)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual([r["id"] for r in body["results"]], [str(self.v2.id), str(self.v1.id)])
        self.assertEqual(body["results"][0]["parent"], str(self.v1.id))
        self.assertEqual(body["results"][0]["authors"], [{"id": str(self.user.id), "username": "user"}])
        self.assertNotIn("content", body["results"][0])

    def test_unreadable_note_is_not_found(self):
        response = self.client.get(self.url("note_revision_list"), **self.other_headers)
        self.assertEqual(response.status_code, 404)
        response = self.client.get(self.url("note_revision_detail", self.v1), **self.other_headers)
        self.assertEqual(response.status_code, 404)

    def test_detail_has_content(self):
        response = self.client.get(self.url("note_revision_detail", self.v1), **self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["content"], "a\nb")

    def test_revision_of_other_note_is_not_found(self):
        other_note = Note.objects.create(author=self.user, fleeting=True, content="x")
        revision, _ = record_revision(other_note, self.user)
        response = self.client.get(
            reverse("note_revision_detail", kwargs={"note_id": self.note.id, "revision_id": revision.id}),
            **self.headers,
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json()["code"], "REVISION_NOT_FOUND")

    def test_diff_against_previous(self):
        response = self.client.get(self.url("note_revision_diff", self.v2), **self.headers)
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["base"], str(self.v1.id))
        self.assertEqual(body["diff"], unified_diff("a\nb", "a\nc"))

    def test_diff_of_first_revision_starts_from_nothing(self):
        body = self.client.get(self.url("note_revision_diff", self.v1), **self.headers).json()
        self.assertIsNone(body["base"])
        self.assertTrue(body["diff"].startswith("--- /dev/null"))

    def test_diff_against_chosen_base(self):
        response = self.client.get(self.url("note_revision_diff", self.v1), {"base": str(self.v2.id)}, **self.headers)
        self.assertEqual(response.json()["diff"], unified_diff("a\nc", "a\nb"))

        response = self.client.get(self.url("note_revision_diff", self.v1), {"base": "nope"}, **self.headers)
        self.assertEqual(response.status_code, 400)

    def test_restore_starts_new_revision(self):
        response = self.client.post(self.url("note_revision_restore", self.v1), **self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["content"], "a\nb")

        self.note.refresh_from_db()
        self.assertEqual(self.note.content, "a\nb")
        revisions = self.revisions(self.note)
        self.assertEqual(len(revisions), 3)
        self.assertEqual(revisions[-1].parent_id, self.v2.id)
        self.assertEqual(revisions[-1].content, "a\nb")

    def test_restore_needs_write_access(self):
        NoteShare.objects.create(note=self.note, user=self.other, access_type=AccessType.READ)
        self.assertEqual(self.client.get(self.url("note_revision_list"), **self.other_headers).status_code, 200)

        response = self.client.post(self.url("note_revision_restore", self.v1), **self.other_headers)
        self.assertEqual(response.status_code, 403)
        self.note.refresh_from_db()
        self.assertEqual(self.note.content, "a\nc")

    def test_restore_published_note_runs_pipeline(self):
        Note.objects.filter(id=self.note.id).update(fleeting=False)
        response = self.client.post(self.url("note_revision_restore", self.v1), **self.headers)
        self.assertEqual(response.status_code, 200)
        self.note.refresh_from_db()
        self.assertEqual(self.note.content, "a\nb")
        self.assertEqual(self.revisions(self.note)[-1].fleeting, False)
        self.assertTrue(HistoryEvent.objects.filter(object_id=str(self.note.id), type=EventType.EDIT).exists())


class RevisionVisibilityTest(RevisionTestCase):
    """Old revisions can link entities the note no longer does, so reading the note doesn't reveal them all."""

    def setUp(self):
        super().setUp()
        self.shared = Entry.objects.create(name="shared", entry_class=self.entryclass1)
        self.secret = Entry.objects.create(name="secret", entry_class=self.entryclass1)
        Access.objects.create(user_id=self.other.id, entity_id=self.shared.id, access_type=AccessType.READ)
        for entity in (self.shared, self.secret):
            Access.objects.create(user_id=self.user.id, entity_id=entity.id, access_type=AccessType.READ_WRITE)

        self.note = Note.objects.create(author=self.user, fleeting=True, content="draft")
        self.note.entries.add(self.shared)
        self.draft, _ = record_revision(self.note, self.user)

        self.note.fleeting = False
        self.note.content = "mentions secret"
        self.note.access_vector = calculate_acvec([self.shared, self.secret])
        self.secret_revision, _ = record_revision(self.note, self.user)

        self.note.content = "only shared"
        self.note.access_vector = calculate_acvec([self.shared])
        self.note.save()
        with self.at(REVISION_IDLE_GAP * 2):
            self.public_revision, _ = record_revision(self.note, self.user)

    def listed(self, headers):
        response = self.client.get(reverse("note_revision_list", kwargs={"note_id": self.note.id}), **headers)
        self.assertEqual(response.status_code, 200)
        return [r["id"] for r in response.json()["results"]]

    def test_author_sees_everything_they_wrote(self):
        self.assertEqual(
            self.listed(self.headers),
            [str(self.public_revision.id), str(self.secret_revision.id), str(self.draft.id)],
        )

    def test_reader_sees_only_published_revisions_they_cover(self):
        self.assertEqual(self.listed(self.other_headers), [str(self.public_revision.id)])

    def history(self, headers, **query):
        return self.client.get(reverse("history_list"), query, **headers)

    def test_history_shows_edits_only_of_versions_the_reader_sees(self):
        for revision in (self.draft, self.secret_revision, self.public_revision):
            self.note.log_edit(self.user, revision_details(revision))
        self.note.log_edit(self.user, "@@ -1,5 +1,7 @@\n secret")  # an old patch may hold any version's text
        self.note.log_fetch(self.other)

        def listed(headers):
            response = self.history(headers, content_type="note", object_id=str(self.note.id), page_size=50)
            self.assertEqual(response.status_code, 200, response.content)
            return {(event["type"], event["details"]) for event in response.json()["results"]}

        public_edit = ("edit", revision_details(self.public_revision))
        self.assertEqual(listed(self.other_headers), {public_edit, ("fetch", None)})
        # The author sees every version they wrote; old patches stay admin-only.
        self.assertEqual(len(listed(self.headers)), 4)

    def test_note_history_while_its_access_vector_lags(self):
        # The vector still names the secret entity though the note no longer links it: the note is readable.
        Note.objects.filter(id=self.note.id).update(access_vector=calculate_acvec([self.shared, self.secret]))
        self.note.log_edit(self.user, revision_details(self.public_revision))
        response = self.history(self.other_headers, content_type="note", object_id=str(self.note.id))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([e["type"] for e in response.json()["results"]], ["edit"])

    def test_note_history_is_checked_against_that_note_alone(self):
        # Checking against every note and entry the reader can read made a note's history slow on large instances.
        self.note.log_edit(self.user, revision_details(self.public_revision))
        with CaptureQueriesContext(connection) as queries:
            response = self.history(self.other_headers, content_type="note", object_id=str(self.note.id))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([e["type"] for e in response.json()["results"]], ["edit"])
        listing = [query["sql"] for query in queries.captured_queries if 'FROM "history_historyevent"' in query["sql"]]
        self.assertEqual(len(listing), 2)
        for sql in listing:
            self.assertNotIn('"notes_note"', sql)
            self.assertNotIn('"entries_entry"', sql)

    def test_entry_history_hides_copies_of_unseen_versions_and_unreadable_entries(self):
        # Edits are copied onto the entries the note links: here, the shared one.
        visible = self.note.log_edit(self.user, revision_details(self.public_revision))
        self.note.log_edit(self.user, revision_details(self.secret_revision))

        response = self.history(self.other_headers, content_type="entry", object_id=str(self.shared.id))
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([e["src_event"]["id"] for e in response.json()["results"]], [str(visible.id)])
        response = self.history(self.other_headers, content_type="entry", object_id=str(self.secret.id))
        self.assertEqual(response.status_code, 404)

    def test_history_beyond_one_readable_object_or_own_actions_is_admin_only(self):
        self.note.log_fetch(self.other)
        self.assertEqual(self.history(self.other_headers).status_code, 403)
        self.assertEqual(self.history(self.other_headers, user=self.user.username).status_code, 403)
        self.assertEqual(self.history(self.other_headers, content_type="team", object_id="1").status_code, 403)
        self.assertEqual(self.history(self.other_headers, content_type="note", object_id="x").status_code, 404)

        own = self.history(self.other_headers, user=self.other.username).json()["results"]
        self.assertEqual([(e["type"], e["object_id"]) for e in own], [("fetch", str(self.note.id))])

    def test_hidden_revision_cannot_be_fetched_or_used_as_base(self):
        url = reverse("note_revision_detail", kwargs={"note_id": self.note.id, "revision_id": self.secret_revision.id})
        self.assertEqual(self.client.get(url, **self.other_headers).status_code, 404)

        diff_url = reverse(
            "note_revision_diff", kwargs={"note_id": self.note.id, "revision_id": self.public_revision.id}
        )
        body = self.client.get(diff_url, **self.other_headers).json()
        self.assertIsNone(body["base"])
        self.assertNotIn("secret", body["diff"])
        response = self.client.get(diff_url, {"base": str(self.secret_revision.id)}, **self.other_headers)
        self.assertEqual(response.status_code, 404)


class SnapshotMigrationTest(RevisionTestCase):
    def test_existing_notes_get_a_baseline_revision(self):
        migration = importlib.import_module("notes.migrations.0035_noterevision")
        note = Note.objects.create(author=self.user, editor=self.other, content="x\ny", fleeting=False)
        Note.objects.filter(id=note.id).update(updated_at=self.now)

        migration.snapshot_existing_notes(apps, None)

        [revision] = self.revisions(note)
        self.assertEqual(revision.content, "x\ny")
        self.assertEqual(revision.content_hash, note.content_hash)
        self.assertEqual(self.authors(revision), {"other"})
        self.assertEqual(revision.created_at, self.now)
        self.assertEqual((revision.lines_added, revision.fleeting), (2, False))


class LiveSessionRevisionTest(RevisionTestCase):
    """Live-editing autosave goes through ``persist_document``, attributed to whoever typed last."""

    def test_co_typing_shares_one_revision(self):
        note = Note.objects.create(author=self.user, fleeting=True, content="start")
        NoteShare.objects.create(note=note, user=self.other, access_type=AccessType.READ_WRITE)
        record_revision(note, self.user)

        for i, user in enumerate([self.other, self.user, self.other, self.user]):
            note.refresh_from_db()
            with self.at(timedelta(seconds=3 * (i + 1))):
                result = persist_document(note.id, f"start {i}", note.content_hash, user.id, force=False)
            self.assertEqual(result.status, "saved")

        [revision] = self.revisions(note)
        self.assertEqual(revision.content, "start 3")
        self.assertEqual(self.authors(revision), {"user", "other"})


class PatchedEditRevisionTest(RevisionTestCase):
    """Notes from before revisions got a first revision of their content then; their last patched edit made it."""

    def setUp(self):
        super().setUp()
        admin = CradleUser.objects.create_user(
            username="admin",
            password="admin",
            email="a@c.d",
            role=UserRoles.ADMIN,
            is_active=True,
            email_confirmed=True,
        )
        self.admin_headers = {"HTTP_COOKIE": f"access_token={session_access_token(admin)}"}
        self.note = Note.objects.create(author=self.user, content="two")
        self.created = self.note.log_create(self.user, "@@ -0,0 +1,3 @@\n+one")
        self.patched = self.note.log_edit(self.user, "@@ -1,3 +1,3 @@\n-one\n+two")
        self.first = NoteRevision.objects.create(note=self.note, content="two", content_hash="h", lines_added=1)
        self.note.content = "three"
        self.later, _ = record_revision(self.note, self.user, merge=False)
        self.edited = self.note.log_edit(self.user, revision_details(self.later))

    def revisions_listed(self, **query):
        response = self.client.get(
            reverse("history_list"),
            {"content_type": "note", "object_id": str(self.note.id), **query},
            **self.admin_headers,
        )
        self.assertEqual(response.status_code, 200, response.content)
        return {event["id"]: event["revision"] for event in response.json()["results"]}

    def test_last_patched_edit_made_the_first_revision(self):
        self.assertEqual(
            self.revisions_listed(),
            {
                str(self.edited.id): str(self.later.id),
                str(self.patched.id): str(self.first.id),
                str(self.created.id): None,
            },
        )

    def test_mapping_does_not_depend_on_the_page(self):
        self.assertEqual(self.revisions_listed(page_size=1, page=3), {str(self.created.id): None})
        self.assertEqual(self.revisions_listed(page_size=1, page=2), {str(self.patched.id): str(self.first.id)})
