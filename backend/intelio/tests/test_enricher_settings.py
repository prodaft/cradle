"""Listing enrichers and updating their settings through the enricher endpoints."""

from django.urls import reverse

from entries.enums import EntryType
from entries.models import EntryClass
from intelio.models.base import BaseEnricher, EnricherSettings

from .utils import IntelioTestCase


def _settings_url(enricher_type: str) -> str:
    return reverse("enrichment_schema", kwargs={"enricher_type": enricher_type})


class EnricherSettingsPatchTest(IntelioTestCase):
    def test_patch_without_classes_keeps_them(self):
        settings = EnricherSettings.objects.create(
            enricher_type="DNSEnricher",
            enabled=False,
            settings=BaseEnricher.get_subclass("DNSEnricher").get_default_settings(),
        )
        settings.for_eclasses.add(self.ip)

        response = self.client.patch(_settings_url("DNSEnricher"), {"enabled": True}, format="json", **self.headers)

        self.assertEqual(response.status_code, 200, response.content)
        settings.refresh_from_db()
        self.assertTrue(settings.enabled)
        self.assertEqual(list(settings.for_eclasses.all()), [self.ip])

    def test_enable_is_refused_while_a_required_setting_is_empty(self):
        # VirusTotal has no default API key, so it cannot be turned on before one is saved.
        response = self.client.patch(
            _settings_url("VirusTotalEnricher"), {"enabled": True}, format="json", **self.headers
        )

        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("api_key", response.json()["errors"]["enabled"][0])
        self.assertFalse(EnricherSettings.objects.filter(enricher_type="VirusTotalEnricher", enabled=True).exists())

    def test_enable_with_default_settings(self):
        # Every DNS setting has a default, so it can be turned on without saving settings first.
        response = self.client.patch(_settings_url("DNSEnricher"), {"enabled": True}, format="json", **self.headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertTrue(EnricherSettings.objects.get(enricher_type="DNSEnricher").enabled)

    def test_disable_does_not_need_settings(self):
        EnricherSettings.objects.create(enricher_type="VirusTotalEnricher", enabled=True)

        response = self.client.patch(
            _settings_url("VirusTotalEnricher"), {"enabled": False}, format="json", **self.headers
        )

        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(EnricherSettings.objects.get(enricher_type="VirusTotalEnricher").enabled)


class EnricherListTest(IntelioTestCase):
    def test_lists_status_and_entry_classes(self):
        domain = EntryClass.objects.create(type=EntryType.ARTIFACT, subtype="domain")
        settings = EnricherSettings.objects.create(enricher_type="VirusTotalEnricher", enabled=True)
        settings.for_eclasses.add(self.ip, domain)

        response = self.client.get(reverse("enrichment_subclasses"), {"page_size": 50}, **self.headers)

        self.assertEqual(response.status_code, 200, response.content)
        by_class = {item["class_name"]: item for item in response.json()["results"]}
        self.assertTrue(by_class["VirusTotalEnricher"]["enabled"])
        self.assertEqual(by_class["VirusTotalEnricher"]["for_eclass_subtypes"], ["domain", "ip"])
        # An enricher nobody has saved settings for is listed as off, with no classes.
        self.assertFalse(by_class["AbuseIPDBEnricher"]["enabled"])
        self.assertEqual(by_class["AbuseIPDBEnricher"]["for_eclass_subtypes"], [])

    def test_pages_through_enrichers_in_name_order(self):
        names = sorted((c.display_name for c in BaseEnricher.__subclasses__()), key=str.casefold)

        first = self.client.get(reverse("enrichment_subclasses"), {"page_size": 3}, **self.headers).json()
        second = self.client.get(reverse("enrichment_subclasses"), {"page_size": 3, "page": 2}, **self.headers).json()

        self.assertEqual(first["count"], len(names))
        self.assertEqual(first["total_pages"], -(-len(names) // 3))
        self.assertEqual([item["name"] for item in first["results"]], names[:3])
        self.assertEqual([item["name"] for item in second["results"]], names[3:6])

    def test_search_narrows_the_count(self):
        response = self.client.get(reverse("enrichment_subclasses"), {"search": "virustotal"}, **self.headers)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual([item["class_name"] for item in response.json()["results"]], ["VirusTotalEnricher"])
        self.assertEqual(response.json()["count"], 1)
