import { parseAPIError } from '@/lib/api';
import { pluralize } from '@/lib/utils';
import { type UseMutationOptions, useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';

interface BulkResult {
    done: string[];
    failed: string[];
}

interface BulkMessages {
    /** Toast when every item went through. */
    success: (count: number) => string;
    /** Toast when only some went through. */
    partial: (done: number, failed: number) => string;
}

type BulkOptions = Omit<
    UseMutationOptions<BulkResult, unknown, string[]>,
    'mutationFn'
>;

/**
 * Run one request per item and report the outcome in a single toast (`messages.success`, or
 * `messages.partial` with the reasons when only some went through). `onSuccess` receives
 * which ids went through.
 *
 * When every item fails, the mutation fails with the first error, so the app's global
 * mutation error handling applies (its message toast, or the expired-session redirect).
 */
export function useBulkAction(
    runOne: (id: string) => Promise<unknown>,
    messages: BulkMessages,
    options?: BulkOptions,
) {
    return useMutation<BulkResult, unknown, string[]>({
        ...options,
        mutationFn: async (ids) => {
            if (ids.length === 0) return { done: [], failed: [] };
            const results = await Promise.allSettled(ids.map(runOne));
            const done = ids.filter((_, i) => results[i]!.status === 'fulfilled');
            const failed = ids.filter((_, i) => results[i]!.status === 'rejected');
            const rejections = results.filter(
                (r): r is PromiseRejectedResult => r.status === 'rejected',
            );

            if (failed.length === 0) {
                toast.success(messages.success(done.length));
            } else if (done.length === 0) {
                throw rejections[0]!.reason;
            } else {
                const reasons = await Promise.all(
                    rejections.map(async (r) => (await parseAPIError(r.reason)).detail),
                );
                toast.warning(messages.partial(done.length, failed.length), {
                    description: [...new Set(reasons)].join(' '),
                });
            }
            return { done, failed };
        },
    });
}

/** {@link useBulkAction} for deleting: "Successfully deleted 3 notes" / "Deleted 2 notes, 1 failed". */
export function useBulkDelete(
    deleteOne: (id: string) => Promise<unknown>,
    noun: { singular: string; plural?: string },
    options?: BulkOptions,
) {
    const count = (n: number) => pluralize(n, noun.singular, noun.plural);
    return useBulkAction(
        deleteOne,
        {
            success: (n) => `Successfully deleted ${count(n)}`,
            partial: (done, failed) => `Deleted ${count(done)}, ${failed} failed`,
        },
        options,
    );
}

/** {@link useBulkAction} for saving edited rows: `success` / "Saved 2 changes, 1 failed". */
export function useBulkSave(
    saveOne: (id: string) => Promise<unknown>,
    success: string,
    options?: BulkOptions,
) {
    return useBulkAction(
        saveOne,
        {
            success: () => success,
            partial: (done, failed) =>
                `Saved ${pluralize(done, 'change')}, ${failed} failed`,
        },
        options,
    );
}
