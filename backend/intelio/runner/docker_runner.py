"""Docker-based enricher container launcher.

The Celery worker calls :func:`run_enricher_container` instead of invoking
``enricher.enrich()`` directly.  The function:

1. Serializes ORM data to a JSON job payload.
2. Starts a short-lived Docker container with ``--network none`` (or the
   ``enricher_external`` network for internet-capable enrichers) and writes the
   payload to its stdin. Nothing is mounted, so this also works when the worker
   itself runs in a container, where its paths don't exist on the Docker host.
3. Captures stdout and parses it as an :class:`~.serializers.EnricherResult`.
4. Applies the result to the database (creates ``Entry`` / ``Relation`` rows,
   appends warnings/errors to the ``EnrichmentRequest``).

The container image is ``<ENRICHER_DOCKER_IMAGE_PREFIX>/<slug>`` (see
:meth:`~intelio.models.base.BaseEnricher.docker_image_slug`), e.g. ``cradle/enricher/virustotalenricher``.

No database credentials, Django source code, or internal network routes are
available inside the container.
"""

import logging
import socket

import requests.exceptions
from django.conf import settings

from entries.enums import EntryType, RelationReason
from entries.models import Entry, EntryClass, Relation

from ..models.base import BaseEnricher, EnrichmentRequest
from .network import NETWORK_EXTERNAL, NETWORK_NONE, ensure_enricher_network, resolve_network_mode
from .serializers import EnricherResult, deserialize_result, serialize_job

logger = logging.getLogger(__name__)


def _apply_result(
    result: EnricherResult,
    request: EnrichmentRequest,
    enricher_type: str,
    access_vector,
) -> None:
    """Write the container result into the database.

    Creates ``Entry`` rows (via ``get_or_create``) and bulk-creates ``Relation``
    rows.  Appends any warnings/errors to the ``EnrichmentRequest``.
    """
    ec_cache: dict[str, EntryClass] = {}

    def _get_ec(subtype: str) -> EntryClass:
        if subtype not in ec_cache:
            ec_cache[subtype] = EntryClass.objects.get(subtype=subtype, type=EntryType.ARTIFACT)
        return ec_cache[subtype]

    relations_to_create = []

    for rel_spec in result.relations:
        try:
            e1_ec = _get_ec(rel_spec.e1_class)
            e2_ec = _get_ec(rel_spec.e2_class)
            e1, _ = Entry.objects.get_or_create(name=rel_spec.e1_name, entry_class=e1_ec)
            e2, _ = Entry.objects.get_or_create(name=rel_spec.e2_name, entry_class=e2_ec)

            relations_to_create.append(
                Relation(
                    e1=e1,
                    e2=e2,
                    content_object=request,
                    access_vector=access_vector,
                    reason=RelationReason.ENRICHMENT,
                    reason_context=enricher_type,
                    details=rel_spec.details,
                )
            )
        except EntryClass.DoesNotExist:
            logger.warning(
                "Container enricher %s returned unknown entry class in relation: %r",
                enricher_type,
                rel_spec.model_dump(),
            )

    if relations_to_create:
        before = len(relations_to_create)
        relations_to_create = [r for r in relations_to_create if Relation.is_scoped(r.e1, r.e2, r.access_vector)]
        skipped = before - len(relations_to_create)
        if skipped:
            logger.warning(
                "Container enricher %s skipped %d artifact-artifact relations without entity access",
                enricher_type,
                skipped,
            )
        if relations_to_create:
            Relation.objects.bulk_create(relations_to_create)

    for warning in result.warnings:
        request.append_warning(warning, enricher_type)

    for error in result.errors:
        request.append_error(error, enricher_type)


def _write_and_close(attached, data: bytes) -> None:
    """Write ``data`` to a container's attached stdin, then close it so the enricher reads to the end."""
    sock = getattr(attached, "_sock", attached)
    sock.sendall(data)
    sock.shutdown(socket.SHUT_WR)


def run_enricher_container(
    enricher_type: str,
    enricher_settings: dict,
    entries: list,
    request: EnrichmentRequest,
) -> EnricherResult:
    """Run an enricher inside an isolated Docker container and return its result.

    Args:
        enricher_type: Python class name, e.g. ``"VirusTotalEnricher"``.
        enricher_settings: The ``EnricherSettings.settings`` dict (API keys, etc.).
        entries: List of ORM ``Entry`` objects to enrich.
        request: The parent ``EnrichmentRequest`` (used for the sentinel entry and
            access vector; never passed into the container).

    Returns:
        An :class:`~.serializers.EnricherResult` with relations, warnings, errors.

    Raises:
        ``ValueError``: If ``enricher_type`` names no ``BaseEnricher`` subclass.
        ``docker.errors.ImageNotFound``: If the image is not in the registry
            (including after an attempted pull).
        ``docker.errors.DockerException`` / ``docker.errors.APIError``: On other
            Docker API failures.
        ``pydantic.ValidationError`` / ``json.JSONDecodeError``: If stdout is
            non-empty but not valid ``EnricherResult`` JSON.
    """
    enricher_class = BaseEnricher.get_subclass(enricher_type)
    if enricher_class is None:
        raise ValueError(f"Unknown enricher type: {enricher_type}")

    default_network = NETWORK_EXTERNAL if enricher_class.needs_external_network else NETWORK_NONE
    network_setting = enricher_settings.get("network", default_network)
    external_network = settings.ENRICHER_EXTERNAL_NETWORK

    if network_setting == NETWORK_EXTERNAL:
        ensure_enricher_network(external_network)

    network_mode = resolve_network_mode(network_setting, external_network)

    sentinel = request.entry
    enrichment_entry_name = sentinel.name
    enrichment_entry_class = sentinel.entry_class.subtype

    job_json = serialize_job(
        enricher_type=enricher_type,
        settings=enricher_settings,
        entries=entries,
        enrichment_entry_name=enrichment_entry_name,
        enrichment_entry_class=enrichment_entry_class,
        extra=enricher_class.job_payload(),
    )

    image = f"{settings.ENRICHER_DOCKER_IMAGE_PREFIX}/{enricher_class.docker_image_slug()}"
    mem_limit = settings.ENRICHER_MEM_LIMIT
    cpu_quota = settings.ENRICHER_CPU_QUOTA
    timeout = settings.ENRICHER_TIMEOUT

    logger.info(
        "Launching enricher container: image=%r network=%r entries=%d",
        image,
        network_mode,
        len(entries),
    )

    import docker
    import docker.errors

    client = docker.from_env()
    container = None
    stdin = None
    raw_output: bytes = b""
    try:
        try:
            client.images.get(image)
        except docker.errors.ImageNotFound:
            logger.info("Enricher image %r not present locally; pulling", image)
            client.images.pull(image)

        create_kw = dict(
            image=image,
            network_mode=network_mode,
            mem_limit=mem_limit,
            cpu_quota=cpu_quota,
            environment={},
            stdin_open=True,
            read_only=True,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"],
            tmpfs={"/tmp": "rw,nosuid,noexec,size=64m"},
        )

        container = client.containers.create(**create_kw)
        stdin = container.attach_socket(params={"stdin": 1, "stream": 1})
        container.start()
        _write_and_close(stdin, job_json.encode())

        wait_result: dict = {}
        try:
            wait_result = container.wait(timeout=timeout)
        except requests.exceptions.ReadTimeout:
            logger.warning(
                "Enricher container %r exceeded wait timeout of %ss; sending SIGKILL",
                image,
                timeout,
            )
            try:
                container.kill()
            except docker.errors.APIError:
                pass
            try:
                wait_result = container.wait(timeout=60)
            except requests.exceptions.ReadTimeout:
                logger.warning("Enricher container %r did not exit promptly after kill", image)
                wait_result = {"StatusCode": -1}

        if wait_result.get("StatusCode", 0) != 0:
            err_log = container.logs(stdout=False, stderr=True, tail=256)
            logger.warning(
                "Enricher container %r exited with status %s stderr_tail=%r",
                image,
                wait_result.get("StatusCode"),
                err_log.decode("utf-8", errors="replace")[:2000],
            )

        raw_output = container.logs(stdout=True, stderr=False)
    finally:
        if stdin is not None:
            getattr(stdin, "_response", stdin).close()
        if container is not None:
            try:
                container.remove(force=True)
            except docker.errors.APIError:
                pass
        client.close()

    stdout = raw_output.decode("utf-8", errors="replace").strip()

    if not stdout:
        logger.warning("Enricher container %r produced no stdout output", image)
        return EnricherResult()

    result = deserialize_result(stdout)

    _apply_result(result, request, enricher_type, request.access_vector)

    return result
