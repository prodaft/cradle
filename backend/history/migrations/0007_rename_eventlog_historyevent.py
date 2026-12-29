import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def adopt_legacy_content_type(apps, schema_editor):
    """Move the content type of the former ``logs`` app here, so RenameModel renames it instead of orphaning it.

    Its permissions are renamed too. Otherwise the old ones stay beside the new ones Django creates.
    """
    ContentType = apps.get_model("contenttypes", "ContentType")
    Permission = apps.get_model("auth", "Permission")
    db = schema_editor.connection.alias
    if not ContentType.objects.using(db).filter(app_label="history", model="eventlog").exists():
        ContentType.objects.using(db).filter(app_label="logs", model="eventlog").update(app_label="history")
    for action in ("add", "change", "delete", "view"):
        Permission.objects.using(db).filter(
            content_type__app_label="history", content_type__model="eventlog", codename=f"{action}_eventlog"
        ).update(codename=f"{action}_historyevent", name=f"Can {action} history event")


class Migration(migrations.Migration):
    dependencies = [
        ("auth", "0001_initial"),
        ("contenttypes", "0002_remove_content_type_name"),
        ("history", "0006_rename_eventlog_timestamp"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.RunPython(adopt_legacy_content_type, migrations.RunPython.noop),
        migrations.RenameModel(old_name="EventLog", new_name="HistoryEvent"),
        migrations.AlterModelTable(name="historyevent", table=None),
        migrations.AlterModelOptions(
            name="historyevent",
            options={
                "ordering": ["-created_at"],
                "verbose_name": "history event",
                "verbose_name_plural": "history events",
            },
        ),
        migrations.RenameField(model_name="historyevent", old_name="src_log", new_name="src_event"),
        migrations.AlterField(
            model_name="historyevent",
            name="content_type",
            field=models.ForeignKey(
                help_text="Type of the content object this event refers to.",
                on_delete=django.db.models.deletion.CASCADE,
                to="contenttypes.contenttype",
            ),
        ),
        migrations.AlterField(
            model_name="historyevent",
            name="id",
            field=models.UUIDField(
                default=uuid.uuid4,
                editable=False,
                help_text="Unique identifier for the history event.",
                primary_key=True,
                serialize=False,
            ),
        ),
        migrations.AlterField(
            model_name="historyevent",
            name="src_event",
            field=models.ForeignKey(
                blank=True,
                help_text="Event that triggered this one, for propagated events.",
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name="propagated_events",
                to="history.historyevent",
            ),
        ),
        migrations.AlterField(
            model_name="historyevent",
            name="user",
            field=models.ForeignKey(
                help_text="User who performed the action.",
                on_delete=django.db.models.deletion.CASCADE,
                related_name="history_events",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
    ]
