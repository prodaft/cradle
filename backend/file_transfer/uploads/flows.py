"""Generic two-phase presigned upload flow."""

import logging
import os
import uuid
from dataclasses import dataclass
from datetime import timedelta
from typing import TYPE_CHECKING, Callable, Generic, Protocol, Type, TypeVar

from django.db import models
from django.template.defaultfilters import filesizeformat
from django.utils import timezone
from pathvalidate import sanitize_filename

from file_transfer.s3_utils import (
    delete_object,
    exists,
    presign_client,
    storage_for_bucket,
)
from management.settings import system_settings

from .exceptions import (
    AlreadyUploadingException,
    FileNotUploadedException,
    InvalidFileNameException,
    InvalidFileSizeException,
    QuotaExceededException,
    UploadExpiredException,
    UploadNotFoundException,
)

if TYPE_CHECKING:
    from user.models import CradleUser

    from .models import BasePendingUpload

logger = logging.getLogger("django.request")

T = TypeVar("T", bound="BasePendingUpload")


def sanitize_upload_filename(name: str | None, *, default: str | None = None) -> str:
    """Sanitize filename: strip path traversal, replace invalid chars.

    If default is set, return it on invalid input; otherwise raise InvalidFileNameException.
    """

    def _on_empty(_=None):
        if default is not None:
            return default
        raise InvalidFileNameException(detail="The file name is invalid or missing.")

    if not name or not name.strip():
        return _on_empty()

    # Treat backslashes as separators too: Windows paths (e.g. C:\fakepath\x.png) must not survive as names.
    base = os.path.basename(name.strip().replace("\\", "/"))
    # "." and ".." name directories, not files; they would otherwise pass through sanitize_filename unchanged.
    if base in ("", ".", ".."):
        return _on_empty()

    try:
        safe = sanitize_filename(
            base,
            replacement_text="_",
            platform="universal",
            max_len=255,
            null_value_handler=_on_empty,
        )
        return safe if safe else (default or "")
    except InvalidFileNameException:
        raise
    except ValueError, TypeError, OSError:
        if default is not None:
            return default
        raise InvalidFileNameException(detail="The file name contains invalid characters.")


def parse_initiate_request(data) -> tuple[str, int]:
    """Read `file_name` and `file_size` from an upload initiation request body."""
    file_name = data.get("file_name")
    if not file_name or not isinstance(file_name, str):
        raise InvalidFileNameException(detail="A file name is required.")

    file_size = data.get("file_size")
    if file_size in (None, ""):
        raise InvalidFileSizeException(detail="The file size is required.")

    try:
        return file_name, int(file_size)
    except ValueError, TypeError:
        raise InvalidFileSizeException(detail="Use a whole number for the file size.")


def check_upload_quota(user, file_size: int) -> None:
    """Raise QuotaExceededException if one file of ``file_size`` bytes is over the user's limit or quota."""
    from file_transfer.models import FileReference

    limit = system_settings.files.upload_limit
    if file_size > limit:
        raise QuotaExceededException(
            detail=f"This file is {_size(file_size)}, which is over your upload limit of {_size(limit)}."
        )

    existing_total = FileReference.objects.filter(user=user).aggregate(total=models.Sum("file_size"))["total"] or 0
    if existing_total + file_size > limit:
        raise QuotaExceededException(
            detail=f"This file ({_size(file_size)}) would take you over your upload limit: "
            f"you have used {_size(existing_total)} of {_size(limit)}."
        )


def _size(num_bytes: int) -> str:
    return filesizeformat(num_bytes).replace("\xa0", " ")


@dataclass
class UploadConfig:
    """Configuration for presigned upload flow.

    Attributes:
        expiry_seconds: Presigned URL validity (default 5 min).
        allow_concurrent_per_user: If False, one upload per user at a time.
        object_key_generator: Callable(upload_id, file_name, user) -> object key.
    """

    expiry_seconds: int = 5 * 60  # 5 minutes
    allow_concurrent_per_user: bool = False
    object_key_generator: Callable[[uuid.UUID, str, "CradleUser"], str] = lambda upload_id, _file_name, _user: str(
        upload_id
    )


class UploadFlowCallbacks(Protocol):
    """Protocol defining callbacks for upload lifecycle events.

    Implementations should provide domain-specific logic for handling
    successful upload finalization.
    """

    def on_finalize_success(self, pending_upload: "BasePendingUpload", **kwargs) -> dict:
        """Called after upload is verified and before pending record is deleted.

        Args:
            pending_upload: The pending upload record.
            **kwargs: Additional domain-specific parameters from finalize() call.

        Returns:
            dict: Response data to return to client.
        """
        ...


class PresignedUploadFlow(Generic[T]):
    """Reusable presigned upload flow (initiate -> client PUT to object storage -> finalize).

    This class encapsulates the common logic for handling S3 presigned URL uploads:
    1. Initiate: Generate presigned URL and create pending upload record.
    2. Upload: Client uploads directly to S3 (external to this flow).
    3. Finalize: Verify upload exists, call domain callback, cleanup.

    Type Parameters:
        T: The concrete BasePendingUpload subclass to use.

    Example:
        >>> config = UploadConfig()
        >>> class MyCallbacks:
        ...     def on_finalize_success(self, pending_upload, **kwargs):
        ...         # Create domain model
        ...         return {"id": "..."}
        >>> flow = PresignedUploadFlow(config, PendingUpload, MyCallbacks())
        >>> result = flow.initiate(user, "file.txt")
        >>> # Client uploads to result["presigned_url"]
        >>> final = flow.finalize(result["upload_id"], user)
    """

    def __init__(
        self,
        config: UploadConfig,
        pending_model: Type[T],
        callbacks: UploadFlowCallbacks,
    ):
        """Initialize upload flow.

        Args:
            config: Upload configuration.
            pending_model: Concrete model class for pending uploads; its ``bucket_name`` is the bucket uploaded to.
            callbacks: Domain-specific lifecycle callbacks.
        """
        self.config = config
        self.pending_model = pending_model
        self.callbacks = callbacks

    def _get_storage(self):
        """Get storage instance for the pending model's bucket."""
        return storage_for_bucket(self.pending_model.bucket_name)

    def initiate(self, user: "CradleUser", file_name: str, file_size: int) -> dict:
        """Phase 1: Generate presigned URL and create pending upload.

        Args:
            user: The user initiating the upload.
            file_name: Original filename.
            file_size: Size of file to be uploaded in bytes.

        Returns:
            dict with keys:
                - upload_id: UUID for this upload.
                - presigned_url: S3 presigned PUT URL.
                - object_key: S3 object key where file will be stored.
                - expires_at: When the URL expires.

        Raises:
            AlreadyUploadingException: If the user has an unexpired pending upload and
                allow_concurrent_per_user is False.
            InvalidFileSizeException: If file_size is <= 0.
            QuotaExceededException: If the file exceeds the user's upload limit or quota.
        """
        if file_size <= 0:
            raise InvalidFileSizeException(detail="The file size must be greater than zero.")

        check_upload_quota(user, file_size)

        if not self.config.allow_concurrent_per_user:
            if self.pending_model.objects.open().filter(user=user).exists():
                raise AlreadyUploadingException()

        upload_id = uuid.uuid4()
        object_key = self.config.object_key_generator(upload_id, file_name, user)

        expires_at = timezone.now() + timedelta(seconds=self.config.expiry_seconds)

        pending_upload = self.pending_model.objects.create(
            id=upload_id,
            object_key=object_key,
            file_name=file_name,
            user=user,
            expires_at=expires_at,
        )

        storage = self._get_storage()
        try:
            presigned_url = presign_client(storage).generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": storage.bucket_name,
                    "Key": object_key,
                    "ContentLength": file_size,
                },
                ExpiresIn=self.config.expiry_seconds,
            )
        except Exception:
            pending_upload.delete()
            raise

        return {
            "upload_id": upload_id,
            "presigned_url": presigned_url,
            "object_key": object_key,
            "expires_at": expires_at,
        }

    def cancel(self, upload_id: uuid.UUID, user: "CradleUser") -> None:
        """Drop an unfinished upload of ``user`` and anything already stored for it.

        Its presigned URL stays valid until it expires, so the object is deleted once more after that.

        Raises:
            UploadNotFoundException: If the user has no such pending upload.
        """
        pending_upload = self.pending_model.objects.filter(id=upload_id, user=user).first()
        if pending_upload is None or not self.pending_model.objects.filter(pk=pending_upload.pk).delete()[0]:
            raise UploadNotFoundException(detail="That upload could not be found.")
        self._drop_claimed_object(pending_upload)

    def _drop_claimed_object(self, pending_upload: T) -> None:
        """Delete the object of an upload whose record is gone, now and again once its presigned URL has expired."""
        bucket_name = pending_upload.bucket_name
        try:
            delete_object(bucket_name, pending_upload.object_key)
        except Exception:
            logger.exception("Could not delete uploaded object %s", pending_upload.object_key)

        from .tasks import delete_late_upload_object

        try:
            delete_late_upload_object.apply_async(
                args=(bucket_name, pending_upload.object_key),
                eta=pending_upload.expires_at + timedelta(seconds=60),
            )
        except Exception as e:
            logger.warning(f"Could not schedule cleanup task: {e}")

    def finalize(self, upload_id: uuid.UUID, user: "CradleUser", **kwargs) -> dict:
        """Phase 2: Verify upload exists and finalize.

        Args:
            upload_id: The upload ID from initiate().
            user: The user finalizing the upload.
            **kwargs: Domain-specific parameters passed to callback.

        Returns:
            dict: Response data from on_finalize_success callback.

        Raises:
            UploadNotFoundException: If pending upload not found.
            UploadExpiredException: If upload has expired.
            FileNotUploadedException: If file not found in storage.
        """
        try:
            pending_upload = self.pending_model.objects.get(id=upload_id, user=user)
        except self.pending_model.DoesNotExist:
            raise UploadNotFoundException(detail="That upload could not be found.")

        if not exists(pending_upload.bucket_name, pending_upload.object_key):
            raise FileNotUploadedException(detail="The file upload did not complete.")

        if pending_upload.is_expired:
            pending_upload.discard()
            raise UploadExpiredException(detail="This upload has expired. Start the upload again.")

        claimed, _ = self.pending_model.objects.filter(pk=pending_upload.pk).delete()
        if not claimed:
            raise UploadNotFoundException(detail="That upload could not be found.")

        try:
            return self.callbacks.on_finalize_success(pending_upload, **kwargs)
        except Exception:
            self._drop_claimed_object(pending_upload)
            raise
