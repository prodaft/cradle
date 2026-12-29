"""Tests for file_transfer.uploads: the presigned upload flow and the cleanup of expired uploads."""

import uuid
from datetime import timedelta
from unittest.mock import MagicMock, PropertyMock, call, patch

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from file_transfer.models import FileReference, PendingUpload
from file_transfer.storage import DigestStorage, FileTransferStorage
from file_transfer.uploads.exceptions import (
    AlreadyUploadingException,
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
from file_transfer.uploads.models import BasePendingUpload
from file_transfer.uploads.tasks import cleanup_all_expired_uploads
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
            UploadConfig(),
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

    @patch("file_transfer.uploads.tasks.delete_late_upload_object.apply_async")
    @patch("file_transfer.uploads.flows.exists", return_value=True)
    @patch("file_transfer.uploads.flows.delete_object")
    def test_finalize_removes_pending_when_callback_fails(self, mock_delete, _mock_exists, mock_late_delete):
        self.callbacks.on_finalize_success.side_effect = ValueError("callback boom")

        with self.assertRaises(ValueError):
            self.flow.finalize(self.upload_id, self.user)

        self.assertFalse(PendingUpload.objects.filter(pk=self.upload_id).exists())
        mock_delete.assert_called_once_with("cradle-files", str(self.upload_id))
        mock_late_delete.assert_called_once()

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
            UploadConfig(),
            PendingUpload,
            self.callbacks,
        )

    @patch.object(PresignedUploadFlow, "_get_storage")
    def test_initiate_removes_pending_when_presign_fails(self, mock_get_storage):
        mock_storage = MagicMock()
        mock_storage.bucket_name = "cradle-files"
        mock_storage.connection.meta.client.generate_presigned_url.side_effect = RuntimeError("presign failed")
        mock_get_storage.return_value = mock_storage

        with self.assertRaises(RuntimeError):
            self.flow.initiate(self.user, "ok.txt", 1024)

        self.assertEqual(PendingUpload.objects.filter(user=self.user).count(), 0)


@patch.object(PresignedUploadFlow, "_get_storage")
class PresignedUploadOneAtATimeTests(TestCase):
    """Only an unexpired pending upload blocks a new one."""

    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="flow_u3",
            email="flow_u3@example.com",
            password="test-pass-123",
            is_active=True,
            email_confirmed=True,
        )
        self.flow = PresignedUploadFlow(UploadConfig(), PendingUpload, MagicMock())

    def pending(self, minutes):
        upload_id = uuid.uuid4()
        PendingUpload.objects.create(
            id=upload_id,
            object_key=str(upload_id),
            file_name="a.txt",
            user=self.user,
            expires_at=timezone.now() + timedelta(minutes=minutes),
        )
        return upload_id

    def test_open_upload_blocks_a_second_one(self, _mock_get_storage):
        self.pending(10)

        with self.assertRaises(AlreadyUploadingException) as ctx:
            self.flow.initiate(self.user, "b.txt", 10)

        self.assertIn("still in progress", str(ctx.exception.detail))

    def test_expired_upload_does_not_block(self, _mock_get_storage):
        self.pending(-1)

        self.flow.initiate(self.user, "b.txt", 10)

        self.assertEqual(PendingUpload.objects.filter(user=self.user).count(), 2)

    @patch("celery.app.task.Task.apply_async")
    def test_initiate_queues_no_cleanup(self, apply_async, _mock_get_storage):
        # Expired uploads are left to the periodic cleanup_all_expired_uploads.
        self.flow.initiate(self.user, "b.txt", 10)

        apply_async.assert_not_called()

    @patch("file_transfer.uploads.tasks.delete_late_upload_object.apply_async")
    @patch("file_transfer.uploads.flows.delete_object")
    def test_cancel_frees_the_slot_at_once(self, mock_delete, mock_late_delete, _mock_get_storage):
        upload_id = self.pending(10)
        expires_at = PendingUpload.objects.get(pk=upload_id).expires_at

        self.flow.cancel(upload_id, self.user)

        mock_delete.assert_called_once_with("cradle-files", str(upload_id))
        mock_late_delete.assert_called_once_with(
            args=("cradle-files", str(upload_id)), eta=expires_at + timedelta(seconds=60)
        )
        self.flow.initiate(self.user, "b.txt", 10)
        self.assertEqual(PendingUpload.objects.filter(user=self.user).count(), 1)

    @patch("file_transfer.uploads.flows.delete_object")
    def test_cancel_after_finalize_claimed_it_is_not_found(self, mock_delete, _mock_get_storage):
        upload_id = self.pending(10)
        real_filter = PendingUpload.objects.filter

        def finalize_claims_first(*args, **kwargs):
            if "pk" in kwargs:
                real_filter(pk=upload_id).delete()
            return real_filter(*args, **kwargs)

        with (
            patch.object(PendingUpload.objects, "filter", side_effect=finalize_claims_first),
            self.assertRaises(UploadNotFoundException),
        ):
            self.flow.cancel(upload_id, self.user)

        mock_delete.assert_not_called()

    def test_cancel_of_another_users_upload_is_not_found(self, _mock_get_storage):
        upload_id = self.pending(10)
        other = CradleUser.objects.create_user(username="flow_u4", email="flow_u4@example.com", password="x")

        with self.assertRaises(UploadNotFoundException):
            self.flow.cancel(upload_id, other)

        self.assertTrue(PendingUpload.objects.filter(pk=upload_id).exists())


class CheckUploadQuotaTests(TestCase):
    def setUp(self):
        self.user = CradleUser.objects.create_user(
            username="quota_u", email="quota_u@example.com", password="test-pass-123"
        )
        limit = patch.object(FileSettings, "upload_limit", new_callable=PropertyMock, return_value=100)
        limit.start()
        self.addCleanup(limit.stop)

    def test_file_over_limit_rejected(self):
        with self.assertRaises(QuotaExceededException) as raised:
            check_upload_quota(self.user, 101)
        self.assertEqual(
            str(raised.exception.detail), "This file is 101 bytes, which is over your upload limit of 100 bytes."
        )

    def test_upload_over_quota_rejected(self):
        FileReference.objects.create(user=self.user, file_name="old.txt", file_size=60)

        with self.assertRaises(QuotaExceededException) as raised:
            check_upload_quota(self.user, 50)
        self.assertEqual(
            str(raised.exception.detail),
            "This file (50 bytes) would take you over your upload limit: you have used 60 bytes of 100 bytes.",
        )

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

    def test_row_is_deleted_when_the_object_cannot_be(self, mock_delete):
        mock_delete.side_effect = RuntimeError("storage down")
        upload = self.pending(expired=True)

        with self.assertLogs("file_transfer.uploads.models", "ERROR"):
            cleanup_all_expired_uploads()

        self.assertFalse(PendingUpload.objects.filter(pk=upload.pk).exists())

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
        discard = BasePendingUpload.discard

        def fail_first_of_each_kind(pending):
            if type(pending) not in failed:
                failed[type(pending)] = pending.id
                raise RuntimeError("database error")
            return discard(pending)

        with (
            patch.object(BasePendingUpload, "discard", autospec=True, side_effect=fail_first_of_each_kind),
            self.assertLogs("django.request", "ERROR"),
        ):
            cleanup_all_expired_uploads()

        self.assertEqual(list(PendingUpload.objects.values_list("id", flat=True)), [failed[PendingUpload]])
        self.assertEqual(list(PendingDigestUpload.objects.values_list("id", flat=True)), [failed[PendingDigestUpload]])
        self.assertEqual(mock_delete.call_count, 2)
