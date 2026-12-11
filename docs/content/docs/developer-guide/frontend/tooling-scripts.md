+++
title = "Tooling and Scripts"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 11
+++

## Development scripts

Common Bun scripts:

- `bun run dev`: start the web dev server.
- `bun run build`: build the production web bundle.
- `bun run format`: format with Prettier.
- `bun run format:check`: check formatting without writing changes (used by CI).
- `bun run typecheck`: run TypeScript checks on `src/` and `vite.config.ts`.
- `bun run lint`: run ESLint on `src/**/*.{ts,tsx}`.
- `bun run knip`: report unused files, exports and dependencies.
- `bun run verify`: run `format:check`, `typecheck`, `lint` and `knip` in turn.
- `bun run generate-api`: regenerate the API types in
  `src/services/openapi/schema.ts` from `../backend/schema.json`.

## API types

CI fails when `backend/schema.json` or `ui/src/services/openapi/schema.ts` is
out of date. After an API change, regenerate both; neither step needs a
database or a running backend:

```bash
cd backend
uv run python manage.py spectacular --file schema.json --settings=cradle.settings_test
cd ../ui
bun run generate-api
```

## Prettier

Code formatting is managed by Prettier. The configuration file is located in
`.prettierrc`.
