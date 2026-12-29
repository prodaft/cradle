"""Custom managers and querysets for EntryClass, Entry, Relation, and Edge models."""

from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import BooleanField, Case, Exists, OuterRef, Value, When
from django.db.models.query_utils import Q

from user.models import CradleUser

from .constants import INTERNAL_ENTRY_CLASS_DEFAULTS, INTERNAL_SUBTYPES
from .enums import EntryType, RelationReason


class EntryQuerySet(models.QuerySet):
    """QuerySet with entry-specific filters and access control."""

    def is_artifact(self) -> models.QuerySet:
        """Filter to artifact entries only."""
        return self.filter(entry_class__type=EntryType.ARTIFACT)

    def is_entity(self) -> models.QuerySet:
        """Filter to entity entries only."""
        return self.filter(entry_class__type=EntryType.ENTITY)

    def unreferenced(self) -> models.QuerySet:
        """Filter to entries nothing points at: no relations, no notes, not an alias, and not an internal type."""
        return self.filter(relations_1=None, relations_2=None, notes=None, aliased_by=None).exclude(
            entry_class__subtype__in=INTERNAL_SUBTYPES
        )

    def accessible(self, user: CradleUser) -> models.QuerySet:
        """Filter to entries accessible to the user (via edges, or by being an entity)."""
        Edge = apps.get_model("entries", "Edge")
        has_accessible_edge = Exists(Edge.objects.accessible(user).filter(src=OuterRef("pk")))
        return self.filter(has_accessible_edge | Q(entry_class__type=EntryType.ENTITY))

    def readable_entities(self, user: CradleUser) -> models.QuerySet:
        """Filter to entities the user has read access to (all entities for admins)."""
        entities = self.is_entity()
        if user.is_admin:
            return entities
        Access = apps.get_model("access", "Access")
        return entities.filter(id__in=Access.objects.get_accessible_entity_ids(user.id))

    def readable(self, user: CradleUser) -> models.QuerySet:
        """Filter to entries the user may read: accessible entries, with entities also needing read access."""
        accessible = self.accessible(user)
        if user.is_admin:
            return accessible
        Access = apps.get_model("access", "Access")
        return accessible.filter(
            ~Q(entry_class__type=EntryType.ENTITY) | Q(id__in=Access.objects.get_accessible_entity_ids(user.id))
        )

    def non_virtual(self) -> models.QuerySet:
        """Exclude internal/virtual entry classes."""
        return self.exclude(entry_class__subtype__in=INTERNAL_SUBTYPES)


class RelationQuerySet(models.QuerySet):
    """QuerySet with access-vector filtering for relations."""

    def involving(self, entries) -> models.QuerySet:
        return self.filter(Q(e1__in=entries) | Q(e2__in=entries))

    def accessible(self, user: CradleUser) -> models.QuerySet:
        """Filter to relations accessible to the user.

        Relations with reason NOTE must reference a note that passes ``Note``
        access rules (access-vector alone is insufficient for orphan notes).
        """
        qs = self.filter(user.covers_access_vector())
        if user.is_admin:
            return qs

        Note = apps.get_model("notes", "Note")
        note_ct_id = ContentType.objects.get_for_model(Note).id
        accessible_note = Note.objects.accessible(user).filter(pk=OuterRef("object_id"))
        return qs.annotate(
            _note_accessible=Case(
                When(~Q(reason=RelationReason.NOTE), then=Value(True)),
                When(~Q(content_type_id=note_ct_id), then=Value(True)),
                default=Exists(accessible_note),
                output_field=BooleanField(),
            ),
        ).filter(_note_accessible=True)


class EdgeQuerySet(models.QuerySet):
    """QuerySet with access-vector filtering for edges."""

    def accessible(self, user: CradleUser) -> models.QuerySet:
        """Filter to edges accessible to the user."""
        return self.filter(user.covers_access_vector())


class EntryClassQuerySet(models.QuerySet):
    def non_virtual(self) -> models.QuerySet:
        return self.exclude(subtype__in=INTERNAL_SUBTYPES)


class EntryClassManager(models.Manager.from_queryset(EntryClassQuerySet)):
    """Manager for EntryClass with lookup of the internal (virtual) classes."""

    def internal(self, subtype: str):
        """Return the internal entry class ``subtype`` (one of INTERNAL_SUBTYPES), creating it if needed."""
        entry_class, _ = self.get_or_create(subtype=subtype, defaults=INTERNAL_ENTRY_CLASS_DEFAULTS[subtype])
        return entry_class


class EntryManager(models.Manager.from_queryset(EntryQuerySet)):
    """Manager for Entry with access control and type-specific filters."""

    def internal(self, subtype: str, name: str):
        """Return the entry ``name`` of the internal entry class ``subtype``, creating both if needed."""
        EntryClass = apps.get_model("entries", "EntryClass")
        entry, _ = self.get_or_create(name=name, entry_class=EntryClass.objects.internal(subtype))
        return entry


class EntityManager(EntryManager):
    """Manager for Entry querysets restricted to entities."""

    def get_queryset(self) -> models.QuerySet:
        """Return queryset filtered to entity entries only."""
        return super().get_queryset().is_entity()


class ArtifactManager(EntryManager):
    """Manager for Entry querysets restricted to artifacts."""

    def get_queryset(self) -> models.QuerySet:
        """Return queryset filtered to artifact entries only."""
        return super().get_queryset().is_artifact()


class RelationManager(models.Manager.from_queryset(RelationQuerySet)):
    """Manager for Relation with access-vector filtering and e1/e2 normalization."""

    def bulk_create(self, objs, **kwargs):
        """Bulk create relations: normalize e1/e2 order (e1.id <= e2.id), require them to be scoped (see is_scoped)."""
        for obj in objs:
            if obj.e1.id > obj.e2.id:
                obj.e1, obj.e2 = obj.e2, obj.e1
            if not self.model.is_scoped(obj.e1, obj.e2, obj.access_vector):
                raise ValidationError("Each relation must involve an entity or carry an entity's access.")
        return super().bulk_create(objs, **kwargs)


class EdgeManager(models.Manager.from_queryset(EdgeQuerySet)):
    """Manager for Edge materialized view with access filtering."""
