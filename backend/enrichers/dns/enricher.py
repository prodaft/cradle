"""DNS enricher container.

Resolves A and AAAA records for domain entries using the configured DNS server.
No database access - DNS type mappings are passed in the job payload.

Network requirement: external (needs outbound UDP/TCP 53).
"""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import dns.resolver
from _base.enricher_base import main, make_relation, missing_mapping_warning, unmapped_types_warning


def enrich(job: dict) -> dict:
    """Process the job payload and return relations, warnings, and errors."""
    settings = job["settings"]
    entries = job["entries"]
    dns_typemapping: dict[str, str] = job.get("dns_typemapping") or {}

    dns_server = settings.get("dns_server", "1.1.1.1")
    resolve_ipv4 = settings.get("resolve_ipv4", True)
    resolve_ipv6 = settings.get("resolve_ipv6", True)

    resolver = dns.resolver.Resolver()
    resolver.nameservers = [dns_server]

    relations = []
    warnings = []
    unmapped_types: set[str] = set()

    lookups = [
        (record_type, dns_typemapping.get(record_type))
        for record_type, enabled in (("A", resolve_ipv4), ("AAAA", resolve_ipv6))
        if enabled
    ]

    if not dns_typemapping:
        warnings.append(missing_mapping_warning("DNS", "IP address extraction"))

    for entry in entries:
        hostname = entry["name"]

        for record_type, target_class in lookups:
            if not target_class:
                unmapped_types.add(record_type)
                continue
            try:
                answers = resolver.resolve(hostname, record_type)
                for answer in answers:
                    ip = answer.to_text()
                    relations.append(
                        make_relation(
                            e1_name=hostname,
                            e1_class=entry["entry_class"],
                            e2_name=ip,
                            e2_class=target_class,
                            details={"record_type": record_type, "ip": ip, "domain": hostname},
                        )
                    )
            except dns.resolver.NXDOMAIN, dns.resolver.NoAnswer:
                pass
            except Exception as exc:
                warnings.append(f"DNS {record_type} lookup failed for {hostname}: {exc}")

    if unmapped_types:
        warnings.append(unmapped_types_warning("DNS record types", "DNS", unmapped_types))

    return {"relations": relations, "warnings": warnings, "errors": []}


if __name__ == "__main__":
    main(enrich)
