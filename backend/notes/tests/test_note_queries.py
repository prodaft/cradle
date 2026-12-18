from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.urls import reverse

from entries.constants import SUBTYPE_FILE
from entries.enums import EntryType
from entries.models import Entry, EntryClass
from file_transfer.models import FileReference
from user.models import UserRoles
from user.tests.utils import session_access_token

from ..models import Note
from .utils import NotesTestCase


class NoteResponseTest(NotesTestCase):
    """Note detail, note list and file list: file entities, entry classes, and query counts."""

    def setUp(self):
        super().setUp()
        self.user.role = UserRoles.ADMIN
        self.user.save(update_fields=["role"])
        self.headers = {"HTTP_COOKIE": f"access_token={session_access_token(self.user)}"}
        self.internal_class, _ = EntryClass.objects.get_or_create(
            subtype=SUBTYPE_FILE, defaults={"type": EntryType.ARTIFACT}
        )
        self.counter = 0

    def make_note(self, entries=1, files=1):
        note = Note.objects.create(author=self.user, editor=self.user, fleeting=False, content="body")
        for _ in range(entries):
            self.counter += 1
            note.entries.add(
                Entry.objects.create(name=f"entity{self.counter}", entry_class=self.entryclass1),
                Entry.objects.create(name=f"10.0.0.{self.counter}", entry_class=self.entryclass_ip),
                Entry.objects.create(name=f"file{self.counter}", entry_class=self.internal_class),
            )
        for i in range(files):
            FileReference.objects.create(note=note, file_name=f"f{i}.txt")
        return note

    def count_queries(self, url, params=None):
        with CaptureQueriesContext(connection) as ctx:
            response = self.client.get(url, params or {}, **self.headers)
        self.assertEqual(response.status_code, 200)
        return len(ctx.captured_queries)

    def test_detail_files_include_note_entities(self):
        note = self.make_note(entries=2, files=2)

        body = self.client.get(reverse("note_detail", kwargs={"note_id": note.id}), **self.headers).json()

        entity_names = sorted(entity["name"] for entity in body["entities"])
        self.assertEqual(len(entity_names), 2)
        self.assertEqual(len(body["files"]), 2)
        for file in body["files"]:
            self.assertEqual(file["note_id"], str(note.id))
            self.assertEqual(sorted(entity["name"] for entity in file["entities"]), entity_names)
        self.assertCountEqual(body["entry_classes"], ["case", "ip"])

    def test_list_entry_classes_exclude_internal_subtypes(self):
        self.make_note()

        row = self.client.get(reverse("note_list"), **self.headers).json()["results"][0]

        self.assertCountEqual(row["entry_classes"], ["case", "ip"])
        self.assertEqual(len(row["files"]), 1)
        self.assertEqual(len(row["files"][0]["entities"]), 1)

    def test_list_and_detail_match_file_shape(self):
        note = self.make_note()

        detail = self.client.get(reverse("note_detail", kwargs={"note_id": note.id}), **self.headers).json()
        row = self.client.get(reverse("note_list"), **self.headers).json()["results"][0]
        listed = self.client.get(reverse("note_files"), **self.headers).json()["results"][0]

        self.assertEqual(row["files"], detail["files"])
        self.assertEqual(listed, detail["files"][0])
        self.assertEqual(row["entry_classes"], detail["entry_classes"])

    def test_detail_query_count_is_constant(self):
        small = self.make_note(entries=1, files=1)
        large = self.make_note(entries=5, files=5)

        self.assertEqual(
            self.count_queries(reverse("note_detail", kwargs={"note_id": large.id})),
            self.count_queries(reverse("note_detail", kwargs={"note_id": small.id})),
        )

    def test_list_query_count_is_constant(self):
        self.make_note(entries=1, files=1)
        few = self.count_queries(reverse("note_list"))

        for _ in range(4):
            self.make_note(entries=3, files=3)
        self.assertEqual(self.count_queries(reverse("note_list")), few)

    def test_file_list_query_count_is_constant(self):
        self.make_note(entries=1, files=1)
        few = self.count_queries(reverse("note_files"))

        for _ in range(4):
            self.make_note(entries=3, files=3)
        self.assertEqual(self.count_queries(reverse("note_files")), few)
