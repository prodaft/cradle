"""Tests for EntryClass.rename."""

from unittest.mock import patch

from django.contrib.contenttypes.models import ContentType
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from notes.models import Note
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..constants import ENTRY_CLASS_NAME_TAKEN
from ..enums import EntryType
from ..models import Entry, EntryClass
from .utils import EntriesTestCase


class EntryClassRenameTestCase(TestCase):
    def setUp(self):
        self.patcher = patch("file_transfer.s3_utils.ensure_all_buckets_exist")
        self.patcher.start()
        self.remap_patcher = patch("entries.tasks.remap_notes_task.delay")
        self.remap = self.remap_patcher.start()

    def tearDown(self):
        self.patcher.stop()
        self.remap_patcher.stop()
        super().tearDown()

    def class_linked_from_notes(self, subtype, entry_count):
        author = CradleUser.objects.create_user(username=f"author-{subtype}", password="x", email=f"{subtype}@e.com")
        entry_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype=subtype)
        notes = []
        for i in range(entry_count):
            note = Note.objects.create(author=author, content=f"[[{subtype}:e{i}]]")
            note.entries.add(Entry.objects.create(name=f"e{i}", entry_class=entry_class))
            notes.append(note)
        return entry_class, notes

    def test_rename_and_delete_query_count_does_not_grow_with_entries(self):
        for action in ("rename", "delete"):
            counts = []
            for entry_count in (2, 20):
                entry_class, _ = self.class_linked_from_notes(f"{action}-{entry_count}", entry_count)
                ContentType.objects.clear_cache()
                with CaptureQueriesContext(connection) as queries:
                    entry_class.rename(f"renamed-{entry_count}" if action == "rename" else None)
                counts.append(len(queries))
            with self.subTest(action=action):
                self.assertEqual(counts[0], counts[1])

    def test_rename_remaps_each_linking_note_once(self):
        entry_class, notes = self.class_linked_from_notes("PTI", 2)
        notes[0].entries.add(*notes[1].entries.all())
        unrelated = Note.objects.create(author=notes[0].author, content="x")
        unrelated.entries.add(Entry.objects.create(name="other", entry_class=EntryClass.objects.create(subtype="o")))

        with self.captureOnCommitCallbacks(execute=True):
            entry_class.rename("renamed-pti")

        note_ids, mapping = self.remap.call_args.args[:2]
        self.assertCountEqual(note_ids, [notes[0].id, notes[1].id])
        self.assertEqual(mapping, {"PTI": "renamed-pti"})

    def test_rename_updates_subtype_without_duplicating(self):
        entry_class = EntryClass.objects.create(
            type=EntryType.ARTIFACT,
            subtype="PTI",
            description="Original description",
            color="#ff0000",
        )
        child = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="child-type")
        entry_class.children.add(child)

        entry = Entry.objects.create(name="example", entry_class=entry_class)

        renamed = entry_class.rename("renamed-pti")

        self.assertEqual(renamed.subtype, "renamed-pti")
        self.assertFalse(EntryClass.objects.filter(subtype="PTI").exists())
        self.assertTrue(EntryClass.objects.filter(subtype="renamed-pti").exists())
        self.assertEqual(EntryClass.objects.count(), 2)

        renamed.refresh_from_db()
        self.assertEqual(renamed.description, "Original description")
        self.assertEqual(renamed.color, "#ff0000")
        self.assertIn(child, renamed.children.all())

        entry.refresh_from_db()
        self.assertEqual(entry.entry_class_id, "renamed-pti")

    def test_rename_same_subtype_returns_self(self):
        entry_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="PTI")
        result = entry_class.rename("PTI")
        self.assertIs(result, entry_class)
        self.assertEqual(EntryClass.objects.filter(subtype="PTI").count(), 1)

    def test_rename_strips_slashes_and_whitespace(self):
        entry_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="PTI")
        renamed = entry_class.rename(" /new-name/ ")
        self.assertEqual(renamed.subtype, "new-name")

    def test_rename_rejects_empty_name(self):
        entry_class = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="PTI")
        with self.assertRaises(ValidationError) as ctx:
            entry_class.rename("   ")
        self.assertIn("subtype", ctx.exception.detail)

    def test_rename_rejects_duplicate_target_name(self):
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="PTI")
        other = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="taken")
        with self.assertRaises(ValidationError) as ctx:
            other.rename("PTI")
        self.assertEqual(ctx.exception.detail["subtype"], [ENTRY_CLASS_NAME_TAKEN])


class EntryClassRenameAPITestCase(EntriesTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.manager = CradleUser.objects.create_user(
            username="entrymgr",
            password="password",
            role=UserRoles.MANAGER,
            email="entrymgr@example.com",
            is_active=True,
        )
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.manager)}"}
        self.entry_class = EntryClass.objects.create(
            type=EntryType.ARTIFACT,
            subtype="PTI",
            description="Original description",
            color="#ff0000",
        )
        self.remap_patcher = patch("entries.tasks.remap_notes_task.delay")
        self.remap_patcher.start()

    def tearDown(self):
        self.remap_patcher.stop()
        super().tearDown()

    def test_update_entry_class_name_via_api(self):
        payload = {
            "type": "artifact",
            "subtype": "renamed-pti",
            "description": "Updated description",
            "color": "#00ff00",
            "prefix": "",
            "regex": "",
            "options": [],
            "generative_regex": "",
            "format": None,
            "child_subtypes": [],
        }
        response = self.client.put(
            reverse("entry_class_detail", kwargs={"class_subtype": "PTI"}),
            payload,
            format="json",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["subtype"], "renamed-pti")
        self.assertFalse(EntryClass.objects.filter(subtype="PTI").exists())
        self.assertTrue(EntryClass.objects.filter(subtype="renamed-pti").exists())
        self.assertEqual(EntryClass.objects.count(), 4)

    def test_taken_name_reads_alike_on_create_and_rename(self):
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="taken")
        created = self.client.post(
            reverse("entry_class_list"), {"type": "artifact", "subtype": "taken"}, format="json", **self.headers
        )
        renamed = self.client.put(
            reverse("entry_class_detail", kwargs={"class_subtype": "PTI"}),
            {"type": "artifact", "subtype": "taken"},
            format="json",
            **self.headers,
        )
        for response in (created, renamed):
            self.assertEqual(response.status_code, 400, response.content)
            self.assertEqual(response.json()["code"], "VALIDATION_ERROR")
            self.assertEqual(response.json()["errors"]["subtype"], [ENTRY_CLASS_NAME_TAKEN])

    def test_nesting_conflict_names_both_classes(self):
        EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="ip")
        response = self.client.post(
            reverse("entry_class_list"), {"type": "artifact", "subtype": "ip/v4"}, format="json", **self.headers
        )
        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(
            response.json()["detail"],
            'The entry class "ip/v4" conflicts with the existing entry class "ip": '
            "one name cannot be nested under the other.",
        )

    def test_built_in_classes_are_named_in_the_refusal(self):
        response = self.client.put(
            reverse("entry_class_detail", kwargs={"class_subtype": "note"}),
            {"type": "artifact", "subtype": "note"},
            format="json",
            **self.headers,
        )
        self.assertEqual(response.status_code, 403, response.content)
        self.assertEqual(response.json()["code"], "CANNOT_EDIT_BUILT_IN_ENTRY_CLASS")
        self.assertEqual(response.json()["detail"], '"note" is a built-in entry class and cannot be edited.')
