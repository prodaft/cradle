from django.db import models

from ..base import BaseEnricher
from ..mappings.opencti import OpenCTIMapping


class OpenCTIEnricher(BaseEnricher):
    """Enriches observables with OpenCTI threat intelligence data.

    Supported entry classes: all.
    Execution runs inside an isolated container (enrichers/opencti/).
    This class exists solely to register settings_fields for admin validation.
    """

    display_name = "OpenCTI"
    needs_external_network = True

    settings_fields = {
        "api_key": models.CharField(max_length=255, help_text="OpenCTI API token"),
        "instance_url": models.URLField(help_text="OpenCTI instance URL (e.g., https://demo.opencti.io)"),
        "ssl_verify": models.BooleanField(default=True, blank=True, help_text="Verify SSL certificates"),
        "exact_search": models.BooleanField(default=True, blank=True, help_text="Only return exact matches"),
        "timeout": models.IntegerField(default=30, help_text="API request timeout in seconds"),
        "extract_observables": models.BooleanField(
            default=False,
            blank=True,
            help_text="Extract matching observables as separate entries (none while exact search is on)",
        ),
    }

    @classmethod
    def job_payload(cls) -> dict:
        return {"opencti_rev_typemapping": OpenCTIMapping.subtype_mapping()}
