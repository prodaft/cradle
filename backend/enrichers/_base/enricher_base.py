"""Shared base for container enrichers.

Each container enricher imports this module, implements ``enrich(job: dict) -> dict``,
and calls ``main(enrich_fn)`` as its entry point.

The container:
- Loads the job JSON from ``/job.json`` when the worker bind-mounts it; otherwise
  reads stdin (for local testing).
- Calls ``enrich_fn(job)`` and writes the result JSON to stdout.
- Uses exit code 0 when the result envelope is written (including parse failures
  and :func:`_fatal`); tracebacks from ``enrich_fn`` go to stderr and become
  structured errors in the JSON.

No database or Django inside the image.
"""

import json
import os
import re
import sys
import traceback
from collections.abc import Iterable
from typing import Callable
from urllib.parse import quote, quote_plus

_JOB_FILE = "/job.json"
_SECRET_SETTING = re.compile(r"(?:^|_)(?:api_?key|key|password|passwd|secret|token)(?:_|$)", re.IGNORECASE)


def main(enrich_fn: Callable[[dict], dict]) -> None:
    """Entry point for all container enrichers.

    Args:
        enrich_fn: A callable that accepts the parsed job dict and returns a
            result dict matching the ``EnricherResult`` schema::

                {
                    "relations": [...],
                    "warnings": [...],
                    "errors": [...]
                }
    """
    try:
        if os.path.isfile(_JOB_FILE):
            with open(_JOB_FILE, encoding="utf-8") as job_f:
                raw = job_f.read()
        else:
            raw = sys.stdin.read()
        job = json.loads(raw)
    except Exception as exc:
        _fatal(f"Failed to parse job payload: {exc}")

    try:
        result = enrich_fn(job)
    except Exception:
        tb = traceback.format_exc()
        print(tb, file=sys.stderr)
        # Return a structured error so the caller can record it
        result = error_result("Enricher process raised an unhandled exception. Check container logs.")

    # Ensure required keys are present
    result.setdefault("relations", [])
    result.setdefault("warnings", [])
    result.setdefault("errors", [])
    redact_secrets(result, job.get("settings") or {})

    sys.stdout.write(json.dumps(result))
    sys.stdout.flush()


def redact_secrets(result: dict, settings: dict) -> dict:
    """Replace secret settings (API keys, passwords) in the result's warnings and errors with "[redacted]".

    Library errors can quote them, e.g. a failed request's URL whose query string holds the API key, and
    warnings and errors are shown to everyone who can see the enrichment.
    """
    secrets = {
        form
        for name, value in settings.items()
        # Values under 4 characters are left alone, so a near-empty value cannot blank out ordinary words.
        if _SECRET_SETTING.search(name) and isinstance(value, str) and len(value) >= 4
        for form in (value, quote(value, safe=""), quote_plus(value))
    }
    for field in ("warnings", "errors"):
        messages = []
        for message in result.get(field, []):
            for secret in sorted(secrets, key=len, reverse=True):
                message = message.replace(secret, "[redacted]")
            messages.append(message)
        result[field] = messages
    return result


def _fatal(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.stdout.write(json.dumps(error_result(msg)))
    sys.stdout.flush()
    sys.exit(0)


def enrichment_entry(job: dict) -> dict:
    """Return the sentinel entry dict (name + entry_class) for this enrichment request."""
    return job["enrichment_entry"]


def make_relation(
    e1_name: str,
    e1_class: str,
    e2_name: str,
    e2_class: str,
    details: dict | None = None,
) -> dict:
    """Build a relation dict for the result envelope."""
    return {
        "e1_name": e1_name,
        "e1_class": e1_class,
        "e2_name": e2_name,
        "e2_class": e2_class,
        "details": details or {},
    }


def sentinel_relation(entry: dict, sentinel: dict, details: dict | None = None) -> dict:
    """Build a relation linking ``entry`` to the enrichment sentinel entry."""
    return make_relation(
        e1_name=entry["name"],
        e1_class=entry["entry_class"],
        e2_name=sentinel["name"],
        e2_class=sentinel["entry_class"],
        details=details,
    )


def error_result(msg: str) -> dict:
    """Return a result envelope with no relations or warnings and a single error."""
    return {"relations": [], "warnings": [], "errors": [msg]}


def missing_mapping_warning(source: str, feature: str) -> str:
    """Warning for when no ``source`` type mappings are configured, disabling ``feature``."""
    return (
        f"No {source} type mappings are configured. "
        f"{feature} will be disabled until an administrator adds them in the admin site."
    )


def unmapped_types_warning(noun: str, source: str, types: Iterable[str]) -> str:
    """Warning listing the (deduplicated, sorted) ``types`` skipped for lack of a mapping."""
    return (
        f"Some {noun} were skipped because no mapping exists for them: "
        f"{', '.join(sorted(set(types)))}. "
        f"An administrator can add {source} type mappings in the admin site."
    )
