"""Querysets for history events: which of them a user may see."""

from typing import TYPE_CHECKING, Self

from django.apps import apps
from django.contrib.contenttypes.models import ContentType
from django.db import models
from django.db.models import CharField, Q
from django.db.models.functions import Cast

from .enums import EventType

if TYPE_CHECKING:
    from notes.models import Note
    from user.models import CradleUser


def _fleeting_activity() -> Q:
    """An open of a note while it is a draft, or a change to whom a draft is shared with."""
    from notes.revisions import FLEETING_OPEN_DETAILS

    return Q(type=EventType.FETCH, details=FLEETING_OPEN_DETAILS) | Q(type=EventType.SHARE)


class HistoryEventQuerySet(models.QuerySet):
    """History events, filtered to what a non-admin may see."""

    def readable(self, user: "CradleUser") -> Self:
        """The events a non-admin may see.

        Each must be about a note or entry they can read, or about themselves. A note's creation or edit must
        point at a version they may see, since an old version can link entities the note no longer does; older
        events that hold a patch instead are left out for the same reason. Like a draft's versions, an open of a
        note while it was a draft, and a change to whom a draft is shared with, show only while the note is still
        a draft, or to whoever did it. A copy on a linked object needs its source event to pass too.
        """
        from notes.revisions import readable_revisions, revision_details_of

        Note = apps.get_model("notes", "Note")
        Entry = apps.get_model("entries", "Entry")
        note_type, entry_type = ContentType.objects.get_for_model(Note), ContentType.objects.get_for_model(Entry)
        user_type = ContentType.objects.get_for_model(apps.get_model("user", "CradleUser"))
        notes = Note.objects.accessible(user).annotate(key=Cast("pk", output_field=CharField())).values("key")
        fleeting_notes = notes.filter(fleeting=True)
        entries = Entry.objects.readable(user).annotate(key=Cast("pk", output_field=CharField())).values("key")
        seen_versions = revision_details_of(readable_revisions(user))

        def readable(prefix: str) -> Q:
            def where(**lookups) -> Q:
                return Q(**{prefix + name: value for name, value in lookups.items()})

            about = (
                where(content_type=note_type, object_id__in=notes)
                | where(content_type=entry_type, object_id__in=entries)
                | where(content_type=user_type, object_id=str(user.pk))
            )
            version = where(content_type=note_type, type__in=[EventType.CREATE, EventType.EDIT])
            return about & ~(version & ~where(details__in=seen_versions))

        unseen_fleeting_activity = (
            Q(content_type=note_type) & _fleeting_activity() & ~Q(user=user) & ~Q(object_id__in=fleeting_notes)
        )
        return self.filter(
            readable("") & ~unseen_fleeting_activity & (Q(src_event__isnull=True) | readable("src_event__"))
        )

    def readable_on_note(self, note: "Note", user: "CradleUser") -> Self:
        """The events of ``note`` that a non-admin, already allowed to read it, may see.

        The rules of ``readable`` for one note, checked against that note's revisions alone rather than every
        note, entry and revision the user can read, so the cost follows the note's history. The note counts as
        readable even while its access vector lags behind (see ``get_readable_note``). Notes receive no copies of
        other objects' events, so only the note's own events are listed.
        """
        from notes.revisions import revision_details_of, visible_revisions

        seen_versions = revision_details_of(visible_revisions(note, user))
        hidden = Q(type__in=[EventType.CREATE, EventType.EDIT]) & ~Q(details__in=seen_versions)
        if not note.fleeting:
            hidden |= _fleeting_activity() & ~Q(user=user)
        own = Q(content_type=ContentType.objects.get_for_model(note), object_id=str(note.id), src_event__isnull=True)
        return self.filter(own & ~hidden)
