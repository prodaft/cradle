"""Publish app constants."""

from datetime import timedelta

# Presigned download URL lifetime (published report files).
PUBLISH_REPORT_PRESIGNED_DOWNLOAD_EXPIRY_SECONDS = int(timedelta(hours=8).total_seconds())

# Largest image or font a report template may embed; every asset is inlined into each report.
REPORT_TEMPLATE_ASSET_MAX_BYTES = 5 * 1024 * 1024
