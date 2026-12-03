"""Updating enricher settings through the enricher schema endpoint."""

from django.urls import reverse

from intelio.models.base import EnricherSettings

from .utils import IntelioTestCase


class EnricherSettingsPatchTest(IntelioTestCase):
    def test_patch_without_classes_keeps_them(self):
        settings = EnricherSettings.objects.create(enricher_type="VirusTotalEnricher", enabled=False)
        settings.for_eclasses.add(self.ip)

        response = self.client.patch(
            reverse("enrichment_schema", kwargs={"enricher_type": "VirusTotalEnricher"}),
            {"enabled": True},
            format="json",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200, response.content)
        settings.refresh_from_db()
        self.assertTrue(settings.enabled)
        self.assertEqual(list(settings.for_eclasses.all()), [self.ip])
