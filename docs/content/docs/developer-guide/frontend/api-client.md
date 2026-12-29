+++
title = "API Client"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 4
+++

The UI consumes the backend API through generated types and a typed client.

## Generated types
- `bun run generate-api` generates the API types into `src/services/openapi/schema.ts`.
- Types are used throughout hooks and components.

## Usage patterns
- Read data with `$api.useQuery` from `src/services/openapi/client.ts`; for writes
  and one-off requests, call `fetchClient` (usually inside `useMutation`).
- Query keys and invalidation helpers live in `src/hooks/query`.
- Prefer typed model responses for UI state.
