"""Deleting a user keeps their digests, without an owner."""

from unittest.mock import patch

from django.urls import reverse

from intelio.enums import DigestStatus
from intelio.models.base import BaseDigest
from intelio.models.digest.cradle import CradleDigest
from intelio.models.digest.falcon import FalconDigest
from intelio.tasks.falcon import digest_chunk
from notes.models import Note
from notifications.models import MessageNotification
from user.models import CradleUser

from .utils import IntelioTestCase


class DigestOwnerDeletedTest(IntelioTestCase):
    def setUp(self):
        super().setUp()
        self.owner = CradleUser.objects.create_user(username="owner", password="pw", email="owner@example.com")
        self.digests = [
            model.objects.create(title="d", user=self.owner, status=DigestStatus.DONE)
            for model in (CradleDigest, FalconDigest)
        ]
        self.note = Note.objects.create(content="# Kit", title="Kit", author=self.owner, digest=self.digests[0])

    def delete_owner(self):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.delete(
                reverse("user_detail", kwargs={"user_id": self.owner.id}),
                {"password": "pw"},
                format="json",
                **self.headers,
            )
        self.assertEqual(response.status_code, 204, response.content)

    def test_digests_and_their_notes_stay_for_admins(self):
        self.delete_owner()

        self.assertFalse(CradleUser.objects.filter(pk=self.owner.pk).exists())
        self.note.refresh_from_db()
        self.assertEqual((self.note.author, self.note.digest_id), (None, self.digests[0].id))
        for digest in self.digests:
            with self.subTest(digest=digest.digest_type):
                response = self.client.get(reverse("digest_detail", kwargs={"digest_id": digest.id}), **self.headers)
                self.assertEqual(response.status_code, 200, response.content)
                self.assertIsNone(response.data["created_by"])

    def test_unprocessed_digests_end_with_an_error(self):
        BaseDigest.objects.update(status=DigestStatus.WORKING)
        self.delete_owner()

        with patch.object(FalconDigest, "digest_chunk") as process, self.captureOnCommitCallbacks(execute=True):
            BaseDigest.objects.get(pk=self.digests[0].pk).digest()
            digest_chunk(self.digests[1].pk, 0, 1, True)

        process.assert_not_called()
        for digest in BaseDigest.objects.all():
            self.assertEqual(digest.status, DigestStatus.ERROR)
            self.assertIn("was deleted", digest.errors[0])
        self.assertFalse(MessageNotification.objects.filter(digest__isnull=False).exists())

    def test_digest_being_processed_still_finishes(self):
        BaseDigest.objects.update(status=DigestStatus.WORKING)
        digest = BaseDigest.objects.select_related("user").get(pk=self.digests[0].pk)
        self.delete_owner()

        with self.captureOnCommitCallbacks(execute=True):
            digest.finalize()

        self.assertEqual(BaseDigest.objects.get(pk=digest.pk).status, DigestStatus.DONE)
        self.assertFalse(MessageNotification.objects.filter(digest=digest).exists())

    def test_rows_load_without_their_digest_type(self):
        for digest in self.digests:
            with self.assertNumQueries(1):
                loaded = BaseDigest.objects.only("id").get(pk=digest.pk)
            self.assertEqual(loaded.digest_type, digest.digest_type)
            self.assertIs(type(BaseDigest.objects.get(pk=digest.pk)), type(digest))
