from django.core.cache import cache
from django.urls import reverse
from rest_framework.test import APIClient

from entries.models import Entry
from history.enums import EventType
from history.models import HistoryEvent
from management.models import Setting
from notifications.models import NoteSharedNotification
from user.models import CradleUser, UserRoles
from user.tests.utils import session_access_token

from ..models import Note, NoteShare, NoteShareLink
from .utils import NotesTestCase


def _headers(user):
    return {"HTTP_COOKIE": f"access_token={session_access_token(user)}"}


class NoteShareTest(NotesTestCase):
    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.other = CradleUser.objects.create_user(
            username="other", password="other", email="other@example.com", is_active=True, email_confirmed=True
        )
        self.note = Note.objects.create(author=self.user, content="draft", title="Draft", fleeting=True)

    def create_link(self, access_type, as_user=None):
        return self.client.post(
            reverse("note_share_link_list", kwargs={"note_id": self.note.id}),
            {"access_type": access_type},
            format="json",
            **_headers(as_user or self.user),
        )

    def join(self, token, as_user=None, note=None):
        return self.client.post(
            reverse("note_share_join", kwargs={"note_id": (note or self.note).id}),
            {"token": token},
            format="json",
            **_headers(as_user or self.other),
        )

    def share(self, user, access_type):
        """Share the note with ``user`` the way the UI does: create a link and have them open it."""
        link = self.create_link(access_type)
        return self.join(link.json()["token"], as_user=user)

    def update_share(self, user, access_type, as_user=None):
        return self.client.put(
            reverse("note_share_detail", kwargs={"note_id": self.note.id, "user_id": user.id}),
            {"access_type": access_type},
            format="json",
            **_headers(as_user or self.user),
        )

    def set_sharing(self, allowed):
        Setting.objects.update_or_create(key="notes.allow_sharing", defaults={"value": allowed})
        # Setting clears its cache key on commit, which never comes inside a TestCase.
        cache.delete("setting:notes.allow_sharing")
        self.addCleanup(cache.delete, "setting:notes.allow_sharing")

    def share_events(self):
        events = HistoryEvent.objects.filter(object_id=str(self.note.id), type=EventType.SHARE).order_by("created_at")
        return [(event.user.username, event.details) for event in events]

    def test_joining_a_read_link_grants_read_but_not_write(self):
        self.assertFalse(Note.objects.accessible(self.other).filter(id=self.note.id).exists())

        response = self.share(self.other, "read")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["access_type"], "read")
        self.assertTrue(Note.objects.accessible(self.other).filter(id=self.note.id).exists())
        self.assertTrue(self.note.has_read_access(self.other))
        self.assertFalse(self.note.has_write_access(self.other))
        detail = self.client.get(reverse("note_detail", kwargs={"note_id": self.note.id}), **_headers(self.other))
        self.assertEqual(detail.status_code, 200)
        self.assertEqual(detail.json()["permission"], "read")
        self.assertEqual(NoteSharedNotification.objects.filter(user=self.user, note=self.note).count(), 1)

    def test_read_write_link_can_edit_but_not_delete(self):
        self.share(self.other, "read-write")

        self.assertTrue(self.note.has_write_access(self.other))
        url = reverse("note_detail", kwargs={"note_id": self.note.id})
        edited = self.client.patch(url, {"content": "edited"}, format="json", **_headers(self.other))
        deleted = self.client.delete(url, **_headers(self.other))

        self.assertEqual(edited.status_code, 200, edited.content)
        self.assertEqual(deleted.status_code, 403)
        self.assertEqual(deleted.json()["code"], "NOTE_AUTHOR_ONLY")
        self.assertTrue(Note.objects.filter(id=self.note.id).exists())

    def test_joining_never_lowers_access(self):
        self.share(self.other, "read-write")
        response = self.share(self.other, "read")

        self.assertEqual(response.json()["access_type"], "read-write")
        self.assertEqual(NoteShare.objects.get(note=self.note, user=self.other).access_type, "read-write")
        self.assertEqual(NoteSharedNotification.objects.filter(user=self.user).count(), 1)

    def test_joining_twice_notifies_once(self):
        token = self.create_link("read").json()["token"]
        self.join(token)
        self.join(token)

        self.assertEqual(NoteShare.objects.filter(note=self.note, user=self.other).count(), 1)
        self.assertEqual(NoteSharedNotification.objects.filter(user=self.user).count(), 1)

    def test_author_joining_own_link_is_a_no_op(self):
        token = self.create_link("read").json()["token"]

        response = self.join(token, as_user=self.user)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(NoteShare.objects.filter(note=self.note).exists())

    def test_bad_revoked_and_foreign_tokens_look_the_same(self):
        token = self.create_link("read").json()["token"]
        other_note = Note.objects.create(author=self.user, content="x", title="Other", fleeting=True)
        revoked = self.create_link("read").json()
        self.client.delete(
            reverse("note_share_link_detail", kwargs={"note_id": self.note.id, "link_id": revoked["id"]}),
            **_headers(self.user),
        )

        responses = [
            self.join("not-a-token"),
            self.join(revoked["token"]),
            self.join(token, note=other_note),
        ]

        self.assertEqual([r.status_code for r in responses], [404, 404, 404])
        self.assertEqual({r.json()["code"] for r in responses}, {"SHARE_LINK_NOT_FOUND"})
        self.assertFalse(self.note.has_read_access(self.other))

    def test_revoking_a_link_keeps_joined_users(self):
        link = self.create_link("read").json()
        self.join(link["token"])

        response = self.client.delete(
            reverse("note_share_link_detail", kwargs={"note_id": self.note.id, "link_id": link["id"]}),
            **_headers(self.user),
        )

        self.assertEqual(response.status_code, 204)
        self.assertFalse(NoteShareLink.objects.filter(note=self.note).exists())
        self.assertTrue(self.note.has_read_access(self.other))

    def test_links_cannot_grant_none(self):
        response = self.create_link("none")
        self.assertEqual(response.status_code, 400, response.content)

    def test_author_changes_existing_share(self):
        self.share(self.other, "read")

        response = self.update_share(self.other, "read-write")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(NoteShare.objects.get(note=self.note, user=self.other).access_type, "read-write")
        self.assertEqual(NoteSharedNotification.objects.filter(user=self.other).count(), 1)

    def test_none_stops_sharing(self):
        self.share(self.other, "read")
        response = self.update_share(self.other, "none")

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(NoteShare.objects.filter(note=self.note).exists())
        self.assertFalse(self.note.has_read_access(self.other))

    def test_cannot_share_directly_with_users_who_did_not_join(self):
        # Without a join, any user id (existing or not) gets the same answer, so ids cannot be probed.
        third = CradleUser.objects.create_user(
            username="third", password="third", email="third@example.com", is_active=True, email_confirmed=True
        )

        response = self.update_share(third, "read")

        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(response.json()["code"], "SHARE_NOT_FOUND")
        self.assertFalse(self.note.has_read_access(third))

    def test_only_the_author_manages_sharing(self):
        self.share(self.other, "read-write")

        created = self.create_link("read", as_user=self.other)
        links = self.client.get(
            reverse("note_share_link_list", kwargs={"note_id": self.note.id}), **_headers(self.other)
        )
        listing = self.client.get(reverse("note_share_list", kwargs={"note_id": self.note.id}), **_headers(self.other))
        changed = self.update_share(self.other, "none", as_user=self.other)

        self.assertEqual([r.status_code for r in (created, links, listing, changed)], [403, 403, 403, 403])
        self.assertEqual({r.json()["code"] for r in (created, links, listing, changed)}, {"NOTE_AUTHOR_ONLY"})

    def test_strangers_get_not_found(self):
        response = self.client.get(
            reverse("note_share_link_list", kwargs={"note_id": self.note.id}), **_headers(self.other)
        )
        self.assertEqual(response.status_code, 404)

    def test_published_notes_cannot_be_shared(self):
        token = self.create_link("read").json()["token"]
        self.note.fleeting = False
        self.note.save()

        created = self.create_link("read")
        joined = self.join(token)

        self.assertEqual(created.status_code, 409)
        self.assertEqual(joined.status_code, 404)

    def test_publish_removes_shares_and_links(self):
        self.user.role = UserRoles.ADMIN  # access to the linked entity
        self.user.save(update_fields=["role"])
        Entry.objects.create(name="c1", entry_class=self.entryclass1)
        self.note.content = "[[case:c1]] [[ip:1.1.1.1]]"
        self.note.save()
        self.share(self.other, "read")

        with self.captureOnCommitCallbacks(execute=False):
            response = self.client.post(
                reverse("note_publish", kwargs={"note_id": self.note.id}), **_headers(self.user)
            )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(NoteShare.objects.filter(note=self.note).exists())
        self.assertFalse(NoteShareLink.objects.filter(note=self.note).exists())

    def test_listing_shows_joined_users_and_links(self):
        self.share(self.other, "read")

        shares = self.client.get(reverse("note_share_list", kwargs={"note_id": self.note.id}), **_headers(self.user))
        links = self.client.get(
            reverse("note_share_link_list", kwargs={"note_id": self.note.id}), **_headers(self.user)
        )

        self.assertEqual([(s["user"]["username"], s["access_type"]) for s in shares.json()], [("other", "read")])
        self.assertEqual([link["access_type"] for link in links.json()], ["read"])

    def test_sharing_changes_are_logged(self):
        link = self.create_link("read-write").json()
        self.join(link["token"])
        self.update_share(self.other, "read")
        self.update_share(self.other, "none")
        self.client.delete(
            reverse("note_share_link_detail", kwargs={"note_id": self.note.id, "link_id": link["id"]}),
            **_headers(self.user),
        )

        self.assertEqual(
            self.share_events(),
            [
                ("user", "created a read-write share link"),
                ("other", "joined through a read-write share link"),
                ("user", "changed other's access to read"),
                ("user", "stopped sharing with other"),
                ("user", "revoked a read-write share link"),
            ],
        )

    def test_unchanged_sharing_logs_nothing(self):
        write_token = self.create_link("read-write").json()["token"]
        read_token = self.create_link("read").json()["token"]
        self.join(write_token)
        self.join(write_token)
        self.join(read_token)
        self.join(read_token, as_user=self.user)
        self.update_share(self.other, "read-write")

        self.assertEqual(
            self.share_events(),
            [
                ("user", "created a read-write share link"),
                ("user", "created a read share link"),
                ("other", "joined through a read-write share link"),
            ],
        )

    def test_turning_sharing_off_suspends_existing_shares(self):
        admin = CradleUser.objects.create_user(
            username="admin", password="admin", email="admin@example.com", role=UserRoles.ADMIN
        )
        self.share(self.other, "read-write")
        self.share(admin, "read")
        detail_url = reverse("note_detail", kwargs={"note_id": self.note.id})

        self.set_sharing(False)

        self.assertFalse(self.note.has_read_access(self.other))
        self.assertFalse(self.note.has_write_access(self.other))
        self.assertFalse(Note.objects.accessible(self.other).filter(id=self.note.id).exists())
        self.assertFalse(Note.objects.accessible(admin).filter(id=self.note.id).exists())
        self.assertEqual(self.client.get(detail_url, **_headers(self.other)).status_code, 404)
        self.assertTrue(self.note.has_write_access(self.user))
        self.assertTrue(Note.objects.accessible(self.user).filter(id=self.note.id).exists())
        self.assertEqual(NoteShare.objects.filter(note=self.note).count(), 2)

        self.set_sharing(True)

        self.assertTrue(self.note.has_write_access(self.other))
        self.assertTrue(Note.objects.accessible(admin).filter(id=self.note.id).exists())
        self.assertEqual(self.client.get(detail_url, **_headers(self.other)).status_code, 200)

    def test_turning_sharing_off_refuses_every_share_endpoint(self):
        third = CradleUser.objects.create_user(
            username="third", password="third", email="third@example.com", is_active=True, email_confirmed=True
        )
        link = self.create_link("read").json()
        self.join(link["token"])
        events_before = self.share_events()

        self.set_sharing(False)

        note = {"note_id": self.note.id}
        responses = [
            self.create_link("read"),
            self.client.get(reverse("note_share_link_list", kwargs=note), **_headers(self.user)),
            self.client.get(reverse("note_share_list", kwargs=note), **_headers(self.user)),
            self.client.delete(
                reverse("note_share_link_detail", kwargs={**note, "link_id": link["id"]}), **_headers(self.user)
            ),
            self.update_share(self.other, "none"),
            self.join(link["token"], as_user=third),
        ]

        self.assertEqual([r.status_code for r in responses], [403] * len(responses))
        self.assertEqual({r.data["code"] for r in responses}, {"SHARING_DISABLED"})
        self.assertEqual(NoteShareLink.objects.filter(note=self.note).count(), 1)
        self.assertEqual(
            list(NoteShare.objects.filter(note=self.note).values_list("user__username", flat=True)), ["other"]
        )
        self.assertEqual(self.share_events(), events_before)

    def test_detail_says_whether_the_user_can_share(self):
        self.share(self.other, "read-write")
        url = reverse("note_detail", kwargs={"note_id": self.note.id})

        def can_share(user):
            response = self.client.get(url, **_headers(user))
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()["can_share"]

        self.assertIs(can_share(self.user), True)
        self.assertIs(can_share(self.other), False)

        self.set_sharing(False)
        self.assertIs(can_share(self.user), False)

        self.set_sharing(True)
        self.note.fleeting = False
        self.note.save()
        self.assertIs(can_share(self.user), False)
