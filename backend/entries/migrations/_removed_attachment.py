"""Upload path and storage of the removed relation attachments, kept for migrations 0060 and 0061.

The leading underscore keeps Django's migration loader from treating this module as a migration.
"""

from storages.backends.s3 import S3Storage


def attachment_upload_path(instance, filename: str) -> str:
    return f"{instance.id}-{filename}"


class RelationStorage(S3Storage):
    bucket_name = "cradle-relations"
    file_overwrite = False
    querystring_auth = True
    querystring_expire = 60 * 60 * 24 * 7  # 7 days
