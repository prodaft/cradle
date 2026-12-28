import { createFileRoute } from '@tanstack/react-router';

/** Permission checks are handled by the _manage-auth.tsx layout route (canOpenManagePath). */
export const Route = createFileRoute('/_authenticated/manage')();
