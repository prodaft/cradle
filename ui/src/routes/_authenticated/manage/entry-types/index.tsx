import { createFileRoute, redirect } from '@tanstack/react-router';

// Entry types were renamed to entry classes; keep old links and bookmarks working.
export const Route = createFileRoute('/_authenticated/manage/entry-types/')({
    beforeLoad: () => {
        throw redirect({
            to: '/manage/entry-classes',
            replace: true,
        });
    },
});
