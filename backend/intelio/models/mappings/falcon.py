from django.db import models

from ..base import ClassMapping


class FalconMapping(ClassMapping):
    """Maps Falcon entity/artifact types to CRADLE entry classes. Used by FalconDigest."""

    display_name = "falcon"
    external_type_field = "type"
    type = models.CharField(max_length=255, unique=True, help_text="Falcon type identifier")
