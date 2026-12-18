+++
title = "Enrichment Configuration"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 4
+++

Enrichers add context to artifacts by querying external sources or running
internal processors. Each enricher exposes settings and produces related
entries and relations.

## Enricher management
Use **enricher management** to enable or disable techniques based on policy or
availability, maintain **API keys** and credentials for external services, and
review supported **entry classes** for each technique.

**Manage > Enrichment** lists every enricher with its status and entry classes.
Select rows to enable or disable several enrichers at once, or open one to edit
its settings. An enricher can only be enabled once its required settings, such
as an API key, are filled in.

## Request settings
**Request defaults** define timeouts and features exposed by each enricher.
You can also limit enrichment to approved artifact classes.
