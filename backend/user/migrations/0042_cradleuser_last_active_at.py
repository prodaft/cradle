from django.db import migrations, models
from django.db.models import OuterRef, Subquery


def backfill_last_active_at(apps, schema_editor):
    """Take each user's newest login session as their last activity; users with no sessions stay empty."""
    CradleUser = apps.get_model("user", "CradleUser")
    UserSession = apps.get_model("user", "UserSession")
    newest_session = (
        UserSession.objects.filter(user=OuterRef("pk")).order_by("-last_activity_at").values("last_activity_at")[:1]
    )
    CradleUser.objects.update(last_active_at=Subquery(newest_session))


class Migration(migrations.Migration):
    dependencies = [
        ("user", "0041_rename_token_expiry_and_last_activity"),
    ]

    operations = [
        migrations.AddField(
            model_name="cradleuser",
            name="last_active_at",
            field=models.DateTimeField(
                blank=True,
                help_text="When the user last signed in, renewed a session or used their API key",
                null=True,
            ),
        ),
        migrations.RunPython(backfill_last_active_at, migrations.RunPython.noop),
    ]
