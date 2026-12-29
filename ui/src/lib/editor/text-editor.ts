import { parseMarkdown } from '@/lib/parser/parse';
import type { components } from '@services/openapi/schema';
import DOMPurify from 'dompurify';

type FileReferenceWithNote = components['schemas']['FileReferenceWithNote'];

interface ParseResult {
    html: string;
    metadata: Record<string, any>;
}

export const parseContent = async (
    content: string,
    baseURL: string,
    fileData?: FileReferenceWithNote[],
): Promise<ParseResult> => {
    const result = await parseMarkdown(content, baseURL, fileData);
    if (!result) return { html: '', metadata: {} };
    return {
        html: DOMPurify.sanitize(result.html),
        metadata: result.metadata,
    };
};

export type NavigateHandler = (path: string, options?: { event?: Event }) => void;

/**
 * Local links (cradle links rendered by the markdown parser) carry their path in
 * `data-custom-href`. Middle-clicks on them are left to the browser; on external links they
 * are intercepted too, so they can't bypass openExternalLink's confirmation.
 */
export const handleLinkClick =
    (navigateHandler: NavigateHandler, openExternalLink: (url: string) => void) =>
    (event: MouseEvent): boolean => {
        const anchor = (event.target as HTMLElement | null)?.closest('a');
        if (!anchor?.href) return false;

        const navigatePath = anchor.dataset.customHref;
        if (event.type === 'auxclick' && (event.button !== 1 || navigatePath))
            return false;

        event.preventDefault();
        try {
            new URL(anchor.href);
        } catch {
            return false;
        }
        if (navigatePath) {
            // Local links to dashboards
            navigateHandler(navigatePath, { event });
        } else {
            openExternalLink(anchor.href);
        }
        return true;
    };
