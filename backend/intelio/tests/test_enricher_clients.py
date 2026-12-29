"""What the AbuseIPDB and OpenCTI enrichers ask of the external service, and what they keep of the answer."""

import importlib.util
import sys
from pathlib import Path
from types import ModuleType
from unittest import TestCase
from unittest.mock import MagicMock, patch

ENRICHERS = Path(__file__).resolve().parents[2] / "enrichers"


def load_enricher(name: str) -> ModuleType:
    """Import ``enrichers/<name>/enricher.py``, which runs in its own container and is not a package here."""
    spec = importlib.util.spec_from_file_location(f"{name}_enricher", ENRICHERS / name / "enricher.py")
    module = importlib.util.module_from_spec(spec)
    with patch.object(sys, "path", list(sys.path)):
        spec.loader.exec_module(module)
    return module


def job(**settings) -> dict:
    """A job payload for one IP address, with ``settings`` added to the API key."""
    return {
        "settings": {"api_key": "key", **settings},
        "entries": [{"name": "203.0.113.1", "entry_class": "ip"}],
        "enrichment_entry": {"name": "request", "entry_class": "enrichment"},
    }


class AbuseIPDBVerboseTest(TestCase):
    def enrich(self, **settings):
        enricher = load_enricher("abuseipdb")
        reports = [{"categories": [18]}, {"categories": [18, 22]}]
        with patch.object(enricher.requests, "get") as get:
            get.return_value.json.return_value = {"data": {"totalReports": 2, "reports": reports}}
            result = enricher.enrich(job(**settings))
        return get.call_args.kwargs["params"], result["relations"][0]["details"]

    def test_reports_are_requested_and_included_only_when_verbose(self):
        params, details = self.enrich(verbose=False)
        self.assertNotIn("verbose", params)
        self.assertEqual(details["total_reports"], 2)
        self.assertNotIn("reports", details)
        self.assertNotIn("categories_found", details)

        params, details = self.enrich(verbose=True, max_reports=1)
        self.assertIn("verbose", params)
        self.assertEqual(len(details["reports"]), 1)
        self.assertEqual(details["categories_found"], {"Brute Force": 2, "SSH": 1})


class OpenCTITest(TestCase):
    def enrich(self, observables, reports=(), **settings):
        pycti = MagicMock()
        api = pycti.OpenCTIApiClient.return_value.stix_cyber_observable
        api.list.return_value = observables
        api.reports.return_value = list(reports)
        with patch.dict(sys.modules, {"pycti": pycti}):
            result = load_enricher("opencti").enrich(job(instance_url="https://opencti.example", **settings))
        self.assertEqual(result["warnings"], [])
        return pycti, result["relations"][0]["details"]

    def test_timeout_reaches_the_client(self):
        pycti, _ = self.enrich([], timeout=7)
        self.assertEqual(pycti.OpenCTIApiClient.call_args.kwargs["requests_timeout"], 7)

    def test_observables_come_with_their_reports(self):
        observable = {"id": "observable-1", "observable_value": "203.0.113.1"}
        report = {"id": "report-1", "name": "Campaign", "parent_types": ["Container"]}

        pycti, details = self.enrich([observable], [report])

        pycti.OpenCTIApiClient.return_value.stix_cyber_observable.reports.assert_called_once_with(id="observable-1")
        self.assertEqual(details["observables"][0]["reports"], [{"id": "report-1", "name": "Campaign"}])
        self.assertNotIn("error", details["observables"][0])
