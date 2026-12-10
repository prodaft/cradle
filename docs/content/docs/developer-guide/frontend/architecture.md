+++
title = "Architecture Overview"
date = "2025-03-05T12:55:52+01:00"
draft = false
weight = 1
+++

## File structure

The UI package contains configuration files, runtime assets, and source code.
After building the app, a `dist` folder is generated with bundled files.

### Root overview

- `public`: static assets and the service worker.
- `scripts`: build helpers such as OpenAPI import fixes.
- `src`: application source code.
- `index.html`: the page shell. It loads `src/main.tsx` and sets the theme before the first paint.
- `.env`: environment variables (see Vite docs).
- Config files: `vite.config.ts`, `tsconfig.json`, and `eslint.config.mjs`.
- Tailwind v4 is configured in CSS (`styles/globals.css`) and loaded through `@tailwindcss/vite`.

### Inside src

- `assets`: images and static resources.
- `components`: React components.
- `contexts`: React context providers.
- `hooks`: custom React hooks.
- `routes`: route definitions and page-level modules.
- `services`: business logic and API clients.
- `utils`: shared utility functions.
