import { toast } from 'sonner';

/** How long a copy control shows "Copied" after confirming a copy in place. */
export const COPIED_FOR_MS = 1500;

/**
 * Copy text to the clipboard and confirm it in a toast (none when `successMessage` is null),
 * or say in a toast that copying failed.
 */
export async function copyText(
    text: string,
    successMessage: string | null = 'Copied to clipboard',
): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        if (successMessage) toast.success(successMessage);
        return true;
    } catch {
        toast.error("Couldn't copy to clipboard");
        return false;
    }
}
