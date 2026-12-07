"""Tests for file_transfer.uploads: the presigned upload flow and the cleanup of expired uploads."""

import uuid
from datetime import timedelta
from unittest.mock import MagicMock, PropertyMock, call, patch

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from file_transfer.models import FileReference, PendingUpload
from file_transfer.storage import DigestStorage, FileTransferStorage
from file_transfer.uploads.exceptions import (
    InvalidFileNameException,
    QuotaExceededException,
    UploadNotFoundException,
)
from file_transfer.uploads.flows import (
    PresignedUploadFlow,
    UploadConfig,
    check_upload_quota,
    sanitize_upload_filename,
)
from file_transfer.uploads.tasks import cleanup_all_expired_uploads, cleanup_expired_upload_generic
from intelio.models import PendingDigestUpload
from management.settings import FileSettings
from user.models import CradleUser


class PresignedUploadFinalizeCleanupTests(TestCase):
    """When finalize callback fails, pending row and storage object must be released."""

    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="flow_u1",
            email="flow_u1@example.com",
            password="test-pass-123",
            is_active=True,
            email_confirmed=True,
        )
        self.callbacks = MagicMock()
        self.flow = PresignedUploadFlow(
            UploadConfig(bucket_name="cradle-files"),
            PendingUpload,
            self.callbacks,
        )
        self.upload_id = uuid.uuid4()
        PendingUpload.objects.create(
            id=self.upload_id,
            object_key=str(self.upload_id),
            file_name="doc.txt",
            user=self.user,
            expires_at=timezone.now() + timedelta(minutes=10),
        )

    @patch("file_transfer.uploads.flows.exists", return_value=True)
    @patch("file_transfer.uploads.flows.delete_object")
    def test_finalize_removes_pending_when_callback_fails(self, mock_delete, _mock_exists):
        self.callbacks.on_finalize_success.side_effect = ValueError("callback boom")

        with self.assertRaises(ValueError):
            self.flow.finalize(self.upload_id, self.user)

        self.assertFalse(PendingUpload.objects.filter(pk=self.upload_id).exists())
        mock_delete.assert_called_once_with("cradle-files", str(self.upload_id))

    @patch("file_transfer.uploads.flows.delete_object")
    def test_concurrent_finalize_does_not_touch_the_object(self, mock_delete):
        def other_request_claims_it(*_args):
            PendingUpload.objects.filter(pk=self.upload_id).delete()
            return True

        with patch("file_transfer.uploads.flows.exists", side_effect=other_request_claims_it):
            with self.assertRaises(UploadNotFoundException):
                self.flow.finalize(self.upload_id, self.user)

        self.callbacks.on_finalize_success.assert_not_called()
        mock_delete.assert_not_called()


class PresignedUploadInitiatePresignTests(TestCase):
    """If presign fails after creating PendingUpload, the row must not be left behind."""

    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="flow_u2",
            email="flow_u2@example.com",
            password="test-pass-123",
            is_active=True,
            email_confirmed=True,
        )
        self.callbacks = MagicMock()
        self.flow = PresignedUploadFlow(
            UploadConfig(bucket_name="cradle-files"),
            PendingUpload,
            self.callbacks,
        )

    @patch("file_transfer.uploads.tasks.cleanup_expired_upload_generic.apply_async")
    @patch.object(PresignedUploadFlow, "_get_storage")
    def test_initiate_removes_pending_when_presign_fails(self, mock_get_storage, _mock_celery):
        mock_storage = MagicMock()
        mock_storage.bucket_name = "cradle-files"
        mock_storage.connection.meta.client.generate_presigned_url.side_effect = RuntimeError("presign failed")
        mock_get_storage.return_value = mock_storage

        with self.assertRaises(RuntimeError):
            self.flow.initiate(self.user, "ok.txt", 1024)

        self.assertEqual(PendingUpload.objects.filter(user=self.user).count(), 0)


class CheckUploadQuotaTests(TestCase):
    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="quota_u", email="quota_u@example.com", password="test-pass-123"
        )
        limit = patch.object(FileSettings, "upload_limit", new_callable=PropertyMock, return_value=100)
        limit.start()
        self.addCleanup(limit.stop)

    def test_file_over_limit_rejected(self):
        with self.assertRaises(QuotaExceededException):
            check_upload_quota(self.user, 101)

    def test_upload_over_quota_rejected(self):
        FileReference.objects.create(user=self.user, file_name="old.txt", file_size=60)

        with self.assertRaises(QuotaExceededException):
            check_upload_quota(self.user, 50)

    def test_upload_within_quota_allowed(self):
        FileReference.objects.create(user=self.user, file_name="old.txt", file_size=60)

        check_upload_quota(self.user, 40)


class SanitizeUploadFilenameTest(SimpleTestCase):
    def test_cleans_names(self):
        def clean(name):
            return sanitize_upload_filename(name, default="file")

        self.assertEqual(clean("abc-report.pdf"), "abc-report.pdf")
        self.assertEqual(clean("../../etc/passwd"), "passwd")
        self.assertEqual(clean("..\\..\\boot.ini"), "boot.ini")
        self.assertEqual(clean("C:\\fakepath\\report.pdf"), "report.pdf")
        self.assertEqual(clean("a\r\nb.txt"), "a__b.txt")
        self.assertEqual(clean("../"), "file")
        self.assertEqual(clean(".."), "file")
        self.assertEqual(clean("."), "file")
        self.assertEqual(clean("a/.."), "file")
        self.assertEqual(clean("..."), "file")
        with self.assertRaises(InvalidFileNameException):
            sanitize_upload_filename("..")
        self.assertEqual(len(clean("x" * 500)), 255)


@patch("file_transfer.uploads.models.delete_object")
class ExpiredUploadCleanupTests(TestCase):
    """Expired pending uploads lose their stored object and their row; live ones stay."""

    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="cleanup_u", email="cleanup_u@example.com", password="test-pass-123"
        )

    def pending(self, model=PendingUpload, *, expired):
        upload_id = uuid.uuid4()
        return model.objects.create(
            id=upload_id,
            object_key=f"{self.user.id}/{upload_id}",
            file_name="doc.txt",
            user=self.user,
            expires_at=timezone.now() + timedelta(minutes=-1 if expired else 10),
        )

    def test_expired_upload_is_deleted_with_its_object(self, mock_delete):
        upload = self.pending(expired=True)

        cleanup_expired_upload_generic(str(upload.id), "file_transfer.PendingUpload", "cradle-files")

        self.assertFalse(PendingUpload.objects.filter(pk=upload.pk).exists())
        mock_delete.assert_called_once_with("cradle-files", upload.object_key)

    def test_live_upload_is_kept(self, mock_delete):
        upload = self.pending(expired=False)

        cleanup_expired_upload_generic(str(upload.id), "file_transfer.PendingUpload", "cradle-files")

        self.assertTrue(PendingUpload.objects.filter(pk=upload.pk).exists())
        mock_delete.assert_not_called()

    def test_upload_already_gone_is_ignored(self, mock_delete):
        cleanup_expired_upload_generic(str(uuid.uuid4()), "file_transfer.PendingUpload", "cradle-files")

        mock_delete.assert_not_called()

    def test_row_is_deleted_when_the_object_cannot_be(self, mock_delete):
        mock_delete.side_effect = RuntimeError("storage down")
        upload = self.pending(expired=True)

        with self.assertLogs("file_transfer.uploads.models", "ERROR"):
            cleanup_expired_upload_generic(str(upload.id), "file_transfer.PendingUpload", "cradle-files")

        self.assertFalse(PendingUpload.objects.filter(pk=upload.pk).exists())

    def test_invalid_model_path_is_ignored(self, mock_delete):
        upload = self.pending(expired=True)

        for model_path in ("PendingUpload", "file_transfer.NoSuchModel"):
            with self.subTest(model_path), self.assertLogs("django.request", "ERROR"):
                cleanup_expired_upload_generic(str(upload.id), model_path, "cradle-files")

        self.assertTrue(PendingUpload.objects.filter(pk=upload.pk).exists())
        mock_delete.assert_not_called()

    def test_periodic_cleanup_removes_every_expired_upload(self, mock_delete):
        expired_file, live_file = self.pending(expired=True), self.pending(expired=False)
        expired_digest = self.pending(PendingDigestUpload, expired=True)
        live_digest = self.pending(PendingDigestUpload, expired=False)

        cleanup_all_expired_uploads()

        self.assertEqual(list(PendingUpload.objects.values_list("id", flat=True)), [live_file.id])
        self.assertEqual(list(PendingDigestUpload.objects.values_list("id", flat=True)), [live_digest.id])
        self.assertCountEqual(
            mock_delete.call_args_list,
            [
                call(FileTransferStorage.bucket_name, expired_file.object_key),
                call(DigestStorage.bucket_name, expired_digest.object_key),
            ],
        )

    def test_periodic_cleanup_continues_after_a_failure(self, mock_delete):
        for model in (PendingUpload, PendingDigestUpload):
            self.pending(model, expired=True)
            self.pending(model, expired=True)
        failed = {}

        def fail_first_of_each_kind(upload_id, model_path, bucket_name):
            if model_path not in failed:
                failed[model_path] = uuid.UUID(upload_id)
                raise RuntimeError("database error")
            return cleanup_expired_upload_generic(upload_id, model_path, bucket_name)

        with (
            patch("file_transfer.uploads.tasks.cleanup_expired_upload_generic", side_effect=fail_first_of_each_kind),
            self.assertLogs("django.request", "ERROR"),
        ):
            cleanup_all_expired_uploads()

        self.assertEqual(
            list(PendingUpload.objects.values_list("id", flat=True)), [failed["file_transfer.PendingUpload"]]
        )
        self.assertEqual(
            list(PendingDigestUpload.objects.values_list("id", flat=True)), [failed["intelio.PendingDigestUpload"]]
        )
        self.assertEqual(mock_delete.call_count, 2)
