import { pluralize } from '@/lib/utils';
import { type UseMutationOptions, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';

export interface BulkDeleteResult {
    deleted: string[];
    failed: string[];
}

/**
 * Delete several items, one request each, and report the outcome in a single toast:
 * "Successfully deleted N items" or, when only some went through, "Deleted N items, M failed".
 * `onSuccess` receives which ids were deleted and which were not.
 *
 * When every delete fails, the mutation fails with the first error, so the app's global
 * mutation error handling applies (its message toast, or the expired-session redirect).
 */
export function useBulkDelete(
    deleteOne: (id: string) => Promise<unknown>,
    noun: { singular: string; plural?: string },
    options?: Omit<
        UseMutationOptions<BulkDeleteResult, unknown, string[]>,
        'mutationFn'
    >,
) {
    return useMutation<BulkDeleteResult, unknown, string[]>({
        ...options,
        mutationFn: async (ids) => {
            const results = await Promise.allSettled(ids.map(deleteOne));
            const deleted = ids.filter((_, i) => results[i]!.status === 'fulfilled');
            const failed = ids.filter((_, i) => results[i]!.status === 'rejected');
            const count = (n: number) => pluralize(n, noun.singular, noun.plural);

            if (failed.length === 0) {
                toast.success(`Successfully deleted ${count(deleted.length)}`);
            } else if (deleted.length === 0) {
                throw results.find(
                    (r): r is PromiseRejectedResult => r.status === 'rejected',
                )!.reason;
            } else {
                toast.warning(
                    `Deleted ${count(deleted.length)}, ${failed.length} failed`,
                );
            }
            return { deleted, failed };
        },
    });
}
