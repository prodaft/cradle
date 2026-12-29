import logging
import os
import uuid
from collections import defaultdict
from typing import Any

from django.conf import settings
from django.contrib.contenttypes.fields import GenericRelation
from django.core.exceptions import ValidationError
from django.db import models, transaction
from django.db.models.signals import class_prepared
from django.dispatch import receiver
from django.utils import timezone
from django_lifecycle import (
    AFTER_DELETE,
    AFTER_UPDATE,
    LifecycleModel,
    hook,
)
from pydantic import BaseModel
from pydantic import ValidationError as PydanticValidationError

from entries.constants import SUBTYPE_DIGEST, SUBTYPE_ENRICHMENT
from entries.enums import EntryType
from entries.models import Entry, EntryClass, Relation, calculate_acvec
from file_transfer.storage import DigestStorage
from user.models import CradleUser

from ..enums import DigestStatus, EnrichmentStatus
from ..managers import BaseDigestQuerySet, EnrichmentRequestManager

logger = logging.getLogger(__name__)

_ENRICHMENT_REQUEST_SAVE_SKIP_FULL_CLEAN = frozenset(
    {"errors", "warnings", "enricher_status", "completed_at", "status", "ignored"}
)


def digest_upload_path(instance: "BaseDigest", _filename: str) -> str:
    """Generate upload path for digest: {user_id}/{digest_id}."""
    return f"{instance.user_id}/{instance.id}"


class SubclassLookupMixin:
    """Look up a direct subclass by class name (the name stored in ``digest_type`` / ``enricher_type``)."""

    @classmethod
    def get_subclass(cls, name):
        return next((subclass for subclass in cls.__subclasses__() if subclass.__name__ == name), None)


class EntitiesAccessVectorMixin:
    """For models with ``entities`` and generic ``relations``: their access vector comes from those entities."""

    @property
    def access_vector(self) -> int:
        return calculate_acvec(self.entities.all())

    def update_access_vector(self) -> None:
        """Give the model's relations its current access vector."""
        self.relations.update(access_vector=self.access_vector)


class LockedJSONFieldsMixin:
    """Race-free updates of JSON fields that concurrent tasks write to: each change locks the row first."""

    def _locked_row(self):
        """Fetch this row again, locked until the surrounding transaction ends (call inside ``transaction.atomic``)."""
        return self._meta.concrete_model._default_manager.select_for_update().get(pk=self.pk)

    def _locked_append(self, field: str, value, key: str | None = None) -> None:
        """Append ``value`` to the list in JSON ``field`` unless it is already there, and refresh it on ``self``.

        Without ``key`` the field is a list; with ``key`` it is a dict of lists and ``value`` goes into ``key``'s list.
        """
        current = getattr(self, field)
        if value in (current if key is None else current.get(key, [])):
            return
        with transaction.atomic():
            instance = self._locked_row()
            data = getattr(instance, field)
            if key is None:
                items = data
            else:
                data = data or {}
                setattr(instance, field, data)
                items = data.setdefault(key, [])
            if value not in items:
                items.append(value)
                instance.save(update_fields=[field])
            setattr(self, field, data)

    def locked_increment(self, field: str, key: str, amount: int = 1):
        """Add ``amount`` to counter ``key`` of JSON dict ``field``; return the locked, freshly loaded row."""
        with transaction.atomic():
            instance = self._locked_row()
            getattr(instance, field)[key] += amount
            instance.save(update_fields=[field])
        return instance


class BaseDigest(SubclassLookupMixin, EntitiesAccessVectorMixin, LockedJSONFieldsMixin, LifecycleModel):
    """An import of multiple external objects and connections, bulk "digested" into the platform."""

    infer_entities = False

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4)
    title: models.CharField = models.CharField(
        max_length=255, null=False, blank=False, help_text="Human-readable title for the digest"
    )
    digest_type = models.CharField(
        max_length=255, null=False, blank=False, help_text="Subclass name (e.g. CradleDigest, FalconDigest)"
    )
    user = models.ForeignKey(
        "user.CradleUser",
        on_delete=models.SET_NULL,
        null=True,
        related_name="digests",
        help_text="User who created the digest; null once that user is deleted",
    )

    file: models.FileField = models.FileField(
        upload_to=digest_upload_path,
        storage=DigestStorage,
        null=True,
        blank=True,
        help_text="Uploaded digest file (stored in S3)",
    )
    status = models.CharField(
        max_length=255,
        choices=DigestStatus.choices,
        default=DigestStatus.WORKING,
        help_text="Processing status of the digest",
    )
    errors = models.JSONField(default=list, blank=True, help_text="List of error messages from processing")
    warnings = models.JSONField(default=list, blank=True, help_text="List of warning messages from processing")
    summary = models.JSONField(default=dict, blank=True, help_text="Summary statistics from digest processing")
    entities = models.ManyToManyField(
        Entry,
        related_name="digests",
        help_text="Entities associated with this digest",
    )
    relations = GenericRelation(Relation, related_query_name="digest")

    created_at = models.DateTimeField(auto_now_add=True)

    objects = BaseDigestQuerySet.as_manager()

    class Meta:
        ordering = ["-created_at"]

        # digest_type cannot be BaseDigest
        constraints = [
            models.CheckConstraint(
                condition=~models.Q(digest_type="BaseDigest"),
                name="digest_type_not_base_digest",
            ),
        ]

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        if "digest_type" not in self.get_deferred_fields() and not self.digest_type:
            self.digest_type = self.__class__.__name__

    @property
    def entry(self) -> Entry:
        """Return the entry representing this digest."""
        return Entry.objects.internal(SUBTYPE_DIGEST, f"{self.digest_type} Digest {self.title} [{self.id}]")

    @classmethod
    def from_db(cls, db, field_names, values):
        """Load a row as the class of its ``digest_type``."""
        if cls is BaseDigest and "digest_type" in field_names:
            cls = cls.get_subclass(values[field_names.index("digest_type")]) or cls
        return super(BaseDigest, cls).from_db(db, field_names, values)

    @hook(AFTER_DELETE)
    def delete_file(self):
        self.id = self._initial_state.get_value(self, "id")

        self.cleanup_local_file()

    @hook(AFTER_UPDATE, when="status", has_changed=True)
    def status_updated_cleanup_file(self):
        """Cleanup local digest file after reaching a terminal state.

        This covers digests that do not call finalize() (e.g. FalconDigest chunks).
        """
        if self.status in [DigestStatus.DONE, DigestStatus.ERROR, DigestStatus.WARNING]:
            self.cleanup_local_file()

    @hook(AFTER_UPDATE, when="status", has_changed=True, on_commit=True)
    def status_updated_notify(self):
        """Tell the uploader once the digest ends, however it ended (finalize, mark_error or a failed chunk)."""
        from notifications.models import DigestCompleteNotification, DigestErrorNotification

        user_id = BaseDigest.objects.filter(pk=self.pk).values_list("user_id", flat=True).first()
        if user_id is None:
            return

        if self.status == DigestStatus.ERROR:
            DigestErrorNotification.objects.create(
                user_id=user_id, digest=self, message=f'Your digest "{self.title}" failed.'
            )
        elif self.status in (DigestStatus.DONE, DigestStatus.WARNING):
            outcome = "finished with warnings" if self.status == DigestStatus.WARNING else "is complete"
            DigestCompleteNotification.objects.create(
                user_id=user_id, digest=self, message=f'Your digest "{self.title}" {outcome}.'
            )

    @property
    def path(self):
        """Local cache path for digest file."""
        upload_dir = os.path.join(settings.MEDIA_ROOT, "digests")
        os.makedirs(upload_dir, exist_ok=True)
        fpath = os.path.join(upload_dir, str(self.id))
        return fpath

    def ensure_local_file(self) -> None:
        """Ensure the digest file exists at self.path by fetching it from S3."""
        if os.path.exists(self.path) and os.path.getsize(self.path) > 0:
            return

        with self.file.open("rb") as source:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            with open(self.path, "wb") as dest:
                for chunk in source.chunks():
                    dest.write(chunk)

    def cleanup_local_file(self) -> None:
        """Remove the local cached digest file (best-effort)."""
        try:
            if os.path.exists(self.path):
                os.remove(self.path)
        except OSError, PermissionError:
            # Best-effort cleanup; never fail digest completion due to local FS issues.
            pass

    def digest(self):
        """Perform the actual digesting of the external data.

        ``_digest`` may hand work to background tasks that finalize the digest on their own, so nothing here
        saves the whole row afterwards: that would overwrite their status, errors and warnings.
        """
        if self.stop_without_user():
            return
        try:
            self.ensure_local_file()
            self.status = DigestStatus.WORKING
            self.save(update_fields=["status"])
            self._digest()
        except OSError:
            self.mark_error("An unknown error has occurred, please contact your administrator")
            raise
        except Exception:
            self.mark_error("The file could not be processed.")
            raise

    def _digest(self):
        raise NotImplementedError

    def finalize(self):
        if len(self.errors) > 0:
            self.status = DigestStatus.ERROR
        elif len(self.warnings) > 0:
            self.status = DigestStatus.WARNING
        else:
            self.status = DigestStatus.DONE

        self.save(update_fields=["status"])
        self.cleanup_local_file()

    def mark_error(self, error: str) -> None:
        """Record ``error``, end the digest with ERROR status and drop the local file."""
        self.append_error(error)
        self.status = DigestStatus.ERROR
        self.save(update_fields=["status"])
        self.cleanup_local_file()

    def stop_without_user(self) -> bool:
        """End the digest with an error if its uploader was deleted: what it may import goes by their access."""
        if self.user is None:
            self.mark_error("The user who uploaded this digest was deleted before it was processed.")
        return self.user is None

    def start_processing(self) -> None:
        """Queue the digest's processing once committed; if that fails, end the digest with an error instead."""
        from ..tasks import start_digest

        def start() -> None:
            try:
                start_digest.delay(self.id)
            except Exception:
                logger.exception("Could not queue digest %s", self.id)
                self.mark_error("Processing could not be started. Please upload the digest again.")

        transaction.on_commit(start)

    def append_error(self, error):
        self._locked_append("errors", error)

    def append_warning(self, warning):
        self._locked_append("warnings", warning)


class BaseEnricher(SubclassLookupMixin):
    display_name = None
    settings_fields = {}
    # Whether the container gets outbound internet by default (admins can override per enricher).
    needs_external_network = False
    # Image repository segment (``<prefix>/<slug>``), matching backend/enrichers/build.sh; defaults to the
    # lowercased class name.
    image_slug: str | None = None

    @classmethod
    def docker_image_slug(cls) -> str:
        return cls.image_slug or cls.__name__.lower()

    @classmethod
    def job_payload(cls) -> dict:
        """Type mappings to add to the container's job JSON, read here so the container needs no database."""
        return {}

    @classmethod
    def display_label_for_type(cls, enricher_type: str) -> str:
        """Human-readable label for an enricher implementation (not a Python class name)."""
        config_cls = cls.get_subclass(enricher_type)
        if config_cls and getattr(config_cls, "display_name", None):
            return config_cls.display_name
        base = enricher_type[:-8] if enricher_type.endswith("Enricher") else enricher_type
        b = str(base)
        return (b.replace("_", " ").strip() or b) or enricher_type

    @classmethod
    def enricher_messages_for_ui(cls, raw: dict | None) -> dict[str, list]:
        """Map per-enricher keys from internal class names to display labels (errors, warnings, etc.)."""
        if not raw:
            return {}
        out: dict[str, list] = {}
        for enricher_type, msgs in raw.items():
            label = cls.display_label_for_type(enricher_type)
            msg_list = list(msgs) if msgs is not None else []
            if label in out:
                out[label] = out[label] + msg_list
            else:
                out[label] = msg_list
        return out

    @classmethod
    def get_default_settings(cls):
        """Build a dictionary of default settings values based on the defined model fields."""
        defaults = {}
        for field_name, field in cls.settings_fields.items():
            defaults[field_name] = field.get_default() if field.has_default() else None
        return defaults

    @classmethod
    def validate_settings(cls, settings_data):
        """Validate the provided settings_data using the defined model fields.

        Returns a dictionary of errors (empty if valid).
        """
        errors = {}
        for field_name, field in cls.settings_fields.items():
            try:
                field.clean(settings_data.get(field_name), None)
            except ValidationError as e:
                msgs = getattr(e, "messages", None)
                if msgs:
                    errors[field_name] = msgs[0]
                elif getattr(e, "message", None):
                    errors[field_name] = e.message
                else:
                    errors[field_name] = "This value is not valid."
            except Exception:
                logger.warning(
                    "Unexpected error validating enricher setting %s",
                    field_name,
                    exc_info=True,
                )
                errors[field_name] = "This value is not valid."
        return errors


class EnricherSettings(models.Model):
    """A strategy for enriching an entry with additional information."""

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4)
    enricher_type = models.CharField(
        max_length=255, unique=True, help_text="Enricher class name (e.g. AbuseIPDBEnricher)"
    )
    enabled = models.BooleanField(default=False, help_text="Whether this enricher is enabled")

    for_eclasses = models.ManyToManyField(
        EntryClass, related_name="enrichers", blank=True, help_text="Entry classes this enricher applies to"
    )
    settings = models.JSONField(default=dict, blank=True, help_text="Enricher-specific configuration")

    def __str__(self):
        display = self.enricher_type
        return f"{display} ({self.for_eclasses})"

    def clean(self):
        config = BaseEnricher.get_subclass(self.enricher_type)
        if config is None:
            raise ValidationError("That enrichment is not available.")
        errors = config.validate_settings(self.settings)
        if errors:
            raise ValidationError({str(k): v for k, v in errors.items()})


class ClassMapping(models.Model):
    """Abstract model for mapping internal entry class to external type.

    Subclasses should implement the actual key-value pairs.
    """

    # Field holding the external type name; set it to use get_typemapping_rev() / subtype_mapping().
    external_type_field: str | None = None

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4)

    internal_class = models.ForeignKey(
        EntryClass,
        related_name="%(class)ss",
        on_delete=models.CASCADE,
        help_text="CRADLE entry class this mapping targets",
    )

    class Meta:
        abstract = True

    @classmethod
    def get_typemapping_rev(cls) -> dict:
        """External type name -> EntryClass (missing names give None)."""
        typemapping = defaultdict(lambda: None)
        for mapping in cls.objects.select_related("internal_class"):
            typemapping[getattr(mapping, cls.external_type_field)] = mapping.internal_class
        return typemapping

    @classmethod
    def subtype_mapping(cls) -> dict[str, str]:
        """External type name -> entry class subtype, as plain strings for enricher containers."""
        return {external_type: ec.subtype for external_type, ec in cls.get_typemapping_rev().items()}


@receiver(class_prepared)
def _require_display_name(sender, **kwargs):
    """Digest and mapping models must name themselves.

    Checked once the model is prepared (Django skips this signal for abstract models): during
    ``__init_subclass__`` a model's ``_meta`` is still its parent's. Connected after ``BaseDigest`` is prepared.
    """
    if issubclass(sender, (BaseDigest, ClassMapping)) and not isinstance(getattr(sender, "display_name", None), str):
        raise TypeError(f"{sender.__name__} must define a class attribute 'display_name' as a string")


class EnrichmentRequestArtifactSchema(BaseModel):
    """Schema for the single artifact on an enrichment request."""

    entry_class: str
    name: str


class EnrichmentRequest(EntitiesAccessVectorMixin, LockedJSONFieldsMixin, LifecycleModel):
    """A request to enrich exactly one artifact using configured enrichers."""

    id: models.UUIDField = models.UUIDField(primary_key=True, default=uuid.uuid4)
    title = models.CharField(max_length=255, help_text="Human-readable title")
    status = models.CharField(
        max_length=255,
        choices=EnrichmentStatus.choices,
        default=EnrichmentStatus.WAITING,
        help_text="Overall status of the enrichment request",
    )
    user = models.ForeignKey(
        CradleUser,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="enrichment_requests",
        help_text="User who created the request; null once that user is deleted",
    )
    enrichers_settings = models.ManyToManyField(EnricherSettings, help_text="Enrichers to run for this request")
    entities = models.ManyToManyField(
        Entry,
        related_name="enrichment_requests",
        blank=True,
        help_text="Optional entity entries for access control (who may see this request)",
    )
    enricher_status = models.JSONField(
        default=dict, blank=True, help_text="Per-enricher status (enricher_type -> status)"
    )
    artifact = models.JSONField(
        default=dict,
        blank=False,
        help_text='Single artifact: {"entry_class": subtype string, "name": artifact value}',
    )
    errors = models.JSONField(default=dict, blank=True, help_text="Per-enricher error messages")
    warnings = models.JSONField(default=dict, blank=True, help_text="Per-enricher warning messages")
    ignored = models.JSONField(
        default=list,
        blank=True,
        help_text="Ignored artifact (no matching enricher), at most one object matching `artifact` shape",
    )
    relations = GenericRelation(Relation, related_query_name="enrichment")
    created_at = models.DateTimeField(auto_now_add=True)
    started_at = models.DateTimeField(null=True, blank=True, help_text="When enrichment last started")
    completed_at = models.DateTimeField(null=True, blank=True, help_text="When all enrichers finished")

    objects = EnrichmentRequestManager()

    def clean(self):
        # Only validate M2M relationships if the instance already exists in the database
        # (not during initial creation when M2M fields haven't been set yet)
        if not self._state.adding:
            if not self.enrichers_settings.count():
                raise ValidationError("Select at least one enrichment.")

        if not isinstance(self.artifact, dict):
            raise ValidationError({"artifact": "Provide a single object with entry_class and name."})

        try:
            EnrichmentRequestArtifactSchema(**self.artifact)
        except PydanticValidationError:
            raise ValidationError({"artifact": "Include an entry class (entry_class) and a name for it."})

        subtype = self.artifact["entry_class"]
        if not EntryClass.objects.filter(subtype=subtype, type=EntryType.ARTIFACT).exists():
            label = str(subtype).replace("_", " ").strip() or str(subtype)
            raise ValidationError({"artifact": f'This entry class cannot be used for enrichment: "{label}".'})

    def save(self, *args, **kwargs):
        update_fields = kwargs.get("update_fields")
        if update_fields and frozenset(update_fields) <= _ENRICHMENT_REQUEST_SAVE_SKIP_FULL_CLEAN:
            super().save(*args, **kwargs)
            return
        self.full_clean()
        super().save(*args, **kwargs)

    @property
    def entry(self):
        """Return the entry representing this enrichment request."""
        return Entry.objects.internal(SUBTYPE_ENRICHMENT, f"Enrichment Request {self.title} [{self.id}]")

    def entries(self, classes: set[str] | None = None):
        req = self.artifact
        if not req or not isinstance(req, dict):
            return []
        subtype = req.get("entry_class")
        name = req.get("name")
        if not subtype or name is None or name == "":
            return []
        if classes is not None and subtype not in classes:
            return []
        entry_class = EntryClass.objects.get(subtype=subtype, type=EntryType.ARTIFACT)
        entry, _ = Entry.objects.get_or_create(name=name, entry_class=entry_class)
        return [entry]

    def start_enrichment(self):
        """Start the enrichment process after creation."""
        from ..tasks import start_enrich

        # Trigger the enrichment process
        # This could be handled by a background task or Celery
        all_eclasses = set(self.enrichers_settings.all().values_list("for_eclasses__subtype", flat=True))
        self.relations.clear()

        req = self.artifact if isinstance(self.artifact, dict) else {}
        subtype = req.get("entry_class")
        ignored: list[dict] = []
        if subtype and subtype not in all_eclasses:
            ignored = [{"entry_class": subtype, "name": req.get("name", "")}]

        self.ignored = ignored

        if len(ignored) > 0:
            self.status = EnrichmentStatus.WARNING
            logger.info("Enrichment request %s has ignored artifact (no matching enricher)", self.id)
        else:
            self.status = EnrichmentStatus.WORKING

        self.started_at = timezone.now()
        self.save(update_fields=["status", "ignored", "started_at"])
        transaction.on_commit(lambda: start_enrich.apply_async((self.id,)))

    @property
    def is_running(self) -> bool:
        """Unfinished and started recently enough that its enrichers may still be working."""
        from ..constants import INTELIO_ENRICHMENT_RESTART_AFTER

        return (
            self.completed_at is None
            and self.started_at is not None
            and timezone.now() - self.started_at < INTELIO_ENRICHMENT_RESTART_AFTER
        )

    def set_enricher_status(self, enricher_type: str, status: EnrichmentStatus):
        if self.enricher_status and self.enricher_status.get(enricher_type) == status.value:
            return
        terminal = frozenset({EnrichmentStatus.DONE.value, EnrichmentStatus.ERROR.value})
        notify_instance: EnrichmentRequest | None = None
        with transaction.atomic():
            instance = self._locked_row()
            if instance.completed_at is not None:
                # Already ended (e.g. failed as stuck): a late report must not change or re-notify it.
                return
            instance.enricher_status = dict(instance.enricher_status or {})
            instance.enricher_status[enricher_type] = status.value

            expected_types = frozenset(instance.enrichers_settings.values_list("enricher_type", flat=True))
            all_reported_terminal = expected_types and all(
                instance.enricher_status.get(t) in terminal for t in expected_types
            )

            if all_reported_terminal:
                instance.completed_at = timezone.now()
                err_count, success_count = 0, 0
                for t in expected_types:
                    stat = instance.enricher_status.get(t)
                    if stat == EnrichmentStatus.ERROR.value:
                        err_count += 1
                    else:
                        success_count += 1

                if err_count > 0 and success_count == 0:
                    instance.status = EnrichmentStatus.ERROR
                elif err_count > 0:
                    instance.status = EnrichmentStatus.WARNING
                elif instance.status != EnrichmentStatus.WARNING and instance.status != EnrichmentStatus.ERROR:
                    instance.status = EnrichmentStatus.DONE

                instance.save(update_fields=["enricher_status", "completed_at", "status"])
                notify_instance = instance
            else:
                instance.save(update_fields=["enricher_status"])

        self.enricher_status = instance.enricher_status
        self.status = instance.status
        if instance.completed_at is not None:
            self.completed_at = instance.completed_at

        if notify_instance is not None:
            self._send_enrichment_notification(notify_instance)

    def fail_enricher(self, enricher_type: str, error: str) -> None:
        """Record ``error`` for one enricher, then mark it failed (which may complete the request)."""
        self.append_error(error, enricher_type)
        self.set_enricher_status(enricher_type, EnrichmentStatus.ERROR)

    def append_error(self, error, enricher_type: str):
        self._locked_append("errors", error, key=enricher_type)

    def append_warning(self, warning, enricher_type: str):
        self._locked_append("warnings", warning, key=enricher_type)

    def _send_enrichment_notification(self, instance):
        """Send notification when enrichment completes or fails.

        Call after all enrichers have finished processing. A request whose user was deleted has no one to tell.
        """
        if instance.user_id is None:
            return

        from notifications.models import (
            EnrichmentCompleteNotification,
            EnrichmentErrorNotification,
        )

        if instance.status == EnrichmentStatus.ERROR:
            # All enrichers failed
            labeled = BaseEnricher.enricher_messages_for_ui(instance.errors)
            lines = [f"{label}: {msg}" for label, msgs in labeled.items() for msg in msgs]
            error_body = "\n".join(lines) if lines else "An error occurred while processing your enrichment."

            EnrichmentErrorNotification.objects.create(
                user=instance.user,
                message=f"There was an error processing your enrichment: {instance.title}",
                enrichment_request=instance,
                error_message=error_body,
            )
        elif instance.status in [EnrichmentStatus.DONE, EnrichmentStatus.WARNING]:
            # At least some enrichers succeeded
            EnrichmentCompleteNotification.objects.create(
                user=instance.user,
                message=f'Your enrichment "{instance.title}" is now complete.',
                enrichment_request=instance,
            )
