"""Link the entities that invalid or still-processing notes resolve but don't link yet.

Saves now link the entities they resolve at once (see ``TaskScheduler.run_pipeline``). Before, an invalid note kept
only its last processed links, so who may read it lagged behind its content.
"""

from django.db import migrations
from django.db.models import Q


def link_resolved_entities(apps, schema_editor):
    """Add the entities each such note's content links, resolved as validation does, to the ones it links."""
    Note = apps.get_model("notes", "Note")
    Entry = apps.get_model("entries", "Entry")
    notes = Note.objects.filter(
        fleeting=False, status__in=["invalid", "processing"], entries__entry_class__type="entity"
    ).distinct()
    if not notes.exists():
        return

    from core.exceptions import CradleAPIException
    from notes.markdown.to_links import build_reference_tree

    for note in notes.iterator():
        try:
            links = build_reference_tree(note.content).all_links(ignore_connectors=True)
        except CradleAPIException:
            continue
        named = Q()
        for link in links:
            named |= Q(entry_class__subtype=link.key, name=link.value)
        if named:
            note.entries.add(*Entry.objects.filter(named, entry_class__type="entity"))


class Migration(migrations.Migration):
    dependencies = [
        ("entries", "0071_entry_class_wording"),
        ("notes", "0037_status_issues_entry_class"),
    ]

    operations = [migrations.RunPython(link_resolved_entities, migrations.RunPython.noop)]
