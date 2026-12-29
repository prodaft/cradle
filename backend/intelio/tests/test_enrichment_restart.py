"""Restarting an enrichment: refused while it runs, allowed once it finished or got stuck."""

from datetime import timedelta
from unittest.mock import patch

from django.urls import reverse
from django.utils import timezone

from intelio.models.base import EnricherSettings, EnrichmentRequest

from .utils import IntelioTestCase


@patch("intelio.tasks.start_enrich.apply_async")
class EnrichmentRestartTest(IntelioTestCase):
    def setUp(self):
        super().setUp()
        settings = EnricherSettings.objects.create(enricher_type="VirusTotalEnricher", enabled=True)
        settings.for_eclasses.add(self.ip)
        self.request = EnrichmentRequest.objects.create(
            title="r", user=self.admin, artifact={"entry_class": "ip", "name": "1.1.1.1"}
        )
        self.request.enrichers_settings.add(settings)
        self.url = reverse("enrichment_restart", kwargs={"enrichment_id": self.request.id})

    def restart(self, **state):
        EnrichmentRequest.objects.filter(pk=self.request.pk).update(**state)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post(self.url, **self.headers)

    def test_running_request_cannot_restart(self, start):
        response = self.restart(completed_at=None, started_at=timezone.now())

        self.assertEqual(response.status_code, 409, response.content)
        self.assertEqual(response.json()["code"], "ENRICHMENT_RUNNING")
        start.assert_not_called()

    def test_finished_or_stuck_request_restarts(self, start):
        for state in (
            {"completed_at": timezone.now(), "started_at": timezone.now()},
            {"completed_at": None, "started_at": timezone.now() - timedelta(hours=1)},
        ):
            with self.subTest(state=state):
                start.reset_mock()
                response = self.restart(**state)

                self.assertEqual(response.status_code, 200, response.content)
                start.assert_called_once()
                self.request.refresh_from_db()
                self.assertIsNotNone(self.request.started_at)

    def test_request_whose_owner_was_deleted_restarts(self, start):
        response = self.restart(user=None, completed_at=timezone.now())

        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.json()["created_by"])
        start.assert_called_once()
