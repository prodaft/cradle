"""Creating a digest from a multipart upload stores it as its digest type's subclass."""

from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse

from intelio.enums import DigestStatus
from intelio.models.base import BaseDigest
from intelio.models.digest.falcon import FalconDigest

from .utils import IntelioTestCase


class MultipartDigestTest(IntelioTestCase):
    @patch("intelio.tasks.core.start_digest.delay")
    @patch("file_transfer.storage.DigestStorage.save", side_effect=lambda name, content, max_length=None: name)
    def test_digest_is_created_as_its_subclass(self, _save, _start):
        response = self.client.post(
            reverse("digest_list"),
            {"title": "f", "digest_type": "FalconDigest", "file": SimpleUploadedFile("f.json", b"[]")},
            format="multipart",
            **self.headers,
        )

        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["display_name"], FalconDigest.display_name)
        digest = BaseDigest.objects.get(id=response.json()["id"])
        self.assertEqual(digest.digest_type, "FalconDigest")
        self.assertTrue(digest.file.name)

    @patch("intelio.tasks.core.start_digest.delay", side_effect=ConnectionError("broker down"))
    @patch("file_transfer.storage.DigestStorage.save", side_effect=lambda name, content, max_length=None: name)
    def test_digest_that_can_not_be_queued_ends_with_an_error(self, _save, _start):
        with self.captureOnCommitCallbacks(execute=True):
            response = self.client.post(
                reverse("digest_list"),
                {"title": "f", "digest_type": "FalconDigest", "file": SimpleUploadedFile("f.json", b"[]")},
                format="multipart",
                **self.headers,
            )

        self.assertEqual(response.status_code, 201, response.content)
        digest = BaseDigest.objects.get(id=response.json()["id"])
        self.assertEqual(digest.status, DigestStatus.ERROR)
        self.assertEqual(digest.errors, ["Processing could not be started. Please upload the digest again."])
