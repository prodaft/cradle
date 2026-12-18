"""Cleanup of expired pending uploads."""

import logging

from celery import shared_task
from django.apps import apps

from file_transfer.s3_utils import delete_object

logger = logging.getLogger("django.request")


@shared_task(autoretry_for=(Exception,), retry_backoff=30, max_retries=5)
def delete_late_upload_object(bucket_name: str, object_key: str):
    """Delete what was PUT for a cancelled or failed upload after it ended, once its presigned URL has expired."""
    delete_object(bucket_name, object_key)


@shared_task
def cleanup_all_expired_uploads():
    """Delete every expired pending upload (files and digests) with its stored object.

    Celery Beat runs it every 10 minutes (``cradle/celery.py``).
    """
    from file_transfer.models import PendingUpload

    PendingDigestUpload = apps.get_model("intelio", "PendingDigestUpload")
    cleaned = []
    for model in (PendingUpload, PendingDigestUpload):
        count = 0
        for pending in model.objects.expired():
            try:
                pending.discard()
                count += 1
            except Exception:
                logger.exception("Could not clean up expired %s %s", model.__name__, pending.id)
        cleaned.append(count)

    logger.info("Cleaned up %s file uploads and %s digest uploads", *cleaned)
