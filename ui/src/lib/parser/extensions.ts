import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { load as loadYaml } from 'js-yaml';
import escapeHtml from 'lodash/escape';
import type { MarkdownIt, Token } from 'markdown-it';

type FileDownload = components['schemas']['FileDownload'];
type FileReferenceWithNote = components['schemas']['FileReferenceWithNote'];

/**
 * Creates a download path for a file. This path corresponds to the download endpoint in the backend.
 * The base URL (e.g. `http://localhost:8000`) is the same as the backend API's.
 *
 * @param file - File information
 * @param apiBaseUrl - Base URL of the backend
 * @returns Download link
 */
const createDownloadPath = (
    file: FileReferenceWithNote,
    apiBaseUrl: string,
): string => {
    return `${apiBaseUrl}/files/${encodeURIComponent(file.id!)}/download/`;
};

/**
 * Returns the file id from a download path made by `createDownloadPath`, or null for any other URL.
 */
const fileIdFromDownloadPath = (href: string): string | null => {
    let url: URL;
    try {
        url = new URL(href, window.location.origin);
    } catch {
        return null;
    }
    const match = url.pathname.match(/\/files\/([^/]+)\/download\/$/);
    return match ? decodeURIComponent(match[1]!) : null;
};

/**
 * Prepends links to the top of the markdown content. This will not be visible in the preview.
 * These links correspond to the backend API download endpoints.
 *
 * @param mdContent - Markdown content
 * @param fileData - File data
 * @param apiBaseUrl - Base URL for creating download paths
 * @returns Markdown content with links prepended
 */
const prependLinks = (
    mdContent: string,
    fileData: FileReferenceWithNote[],
    apiBaseUrl: string,
): string => {
    const mdLinks = fileData
        .map((file) => {
            const apiDownloadPath = createDownloadPath(file, apiBaseUrl);
            let defs = `[${file.id}]: ${apiDownloadPath} "${file.name}"\n\n`;
            const compositeKey = `${file.id}-${file.name}`;
            if (compositeKey !== file.id) {
                defs += `[${compositeKey}]: ${apiDownloadPath} "${file.name}"\n\n`;
            }
            return defs;
        })
        .join('');

    return mdLinks + mdContent;
};

function createDashboardLink({
    name,
    subtype,
}: {
    name: string;
    subtype: string;
}): string {
    return name && subtype
        ? `/dashboards/${encodeURIComponent(subtype)}/${encodeURIComponent(name)}/`
        : '/not-found';
}

const LINK_REGEX =
    /^(?:~)?\[\[([^:|]+?):((?:\\[[\]|]|[^[\]|])+?)(?:\|((?:\\[[\]|]|[^[\]|])+?))?\]\](?:\((?:(\d{2}:\d{2}\s+)?(\d{2}-\d{2}-\d{4}))\))?/;

function ensureCradleLinkRule(md: MarkdownIt): void {
    try {
        md.inline.ruler.at('cradle_link', cradleLinkRule);
    } catch {
        md.inline.ruler.before('link', 'cradle_link', cradleLinkRule);
    }
}

function cradleLinkRule(state: any, silent: boolean): boolean {
    const str = state.src.slice(state.pos);
    const match = LINK_REGEX.exec(str);
    if (!match) return false;
    if (silent) return false;

    const token = state.push('cradle_link', '', 0);
    token.markup = match[0];
    token.hidden = str[0] === '~';
    token.cradle_type = match[1];
    token.cradle_name = match[2];
    token.cradle_alias = match[3];
    token.cradle_time = match[4] ? match[4].trim() : null;
    token.cradle_date = match[5] || null;

    state.pos += match[0].length;
    return true;
}

const SAFE_CSS_COLOR =
    /^(?:var\(--[\w-]+\)|#[\da-fA-F]{3,8}|(?:rgb|hsl)a?\([\d\s,%.]+\)|[a-zA-Z]{1,20})$/;

function safeCssColor(value: string, fallback: string): string {
    return SAFE_CSS_COLOR.test(value) ? value : fallback;
}

type FrontMatter = Record<string, any>;

const FRONT_MATTER_OPEN = /^\uFEFF?---\r?\n/;
const FRONT_MATTER_CLOSE = /^---\r?$\n?/m;

/**
 * Split YAML front matter (between two `---` lines) from a note's body. Nothing is ever evaluated:
 * `---js` and other language-tagged openers are not front matter, which matches the editor.
 * Invalid YAML, or YAML with aliases (refused as on the backend), gives empty metadata; an unclosed
 * block is treated as all front matter.
 */
function splitFrontMatter(text: string): { data: FrontMatter; content: string } {
    const open = FRONT_MATTER_OPEN.exec(text);
    if (!open) return { data: {}, content: text.replace(/^\uFEFF/, '') };
    const rest = text.slice(open[0].length);
    const close = FRONT_MATTER_CLOSE.exec(rest);
    let data: FrontMatter;
    try {
        data = (loadYaml(close ? rest.slice(0, close.index) : rest, {
            maxAliases: 0,
        }) ?? {}) as FrontMatter;
    } catch {
        data = {};
    }
    return { data, content: close ? rest.slice(close.index + close[0].length) : '' };
}

function renderCradleLink(
    entryColors: Map<string, string>,
    token: Token,
    plaintext: boolean = false,
): string {
    const name = (token as any).cradle_name;
    const alias = (token as any).cradle_alias;
    const displayedName = alias || name;

    if (plaintext) {
        return displayedName;
    }

    const type = (token as any).cradle_type;
    const time = (token as any).cradle_time;
    const date = (token as any).cradle_date;
    const url = createDashboardLink({ name, subtype: type });
    const colorClass = safeCssColor(entryColors.get(type) || '', 'var(--foreground)');

    let displayText = escapeHtml(displayedName);

    if (date) {
        displayText += ` (${time ? escapeHtml(time) + ' ' : ''}${escapeHtml(date)})`;
    }

    return `<a style="color: ${colorClass};" href="${url}" data-custom-href="${url}" ${
        date ? `data-timestamp="${escapeHtml(date)}"` : ''
    } ${time ? `data-time="${escapeHtml(time)}"` : ''}>${displayText}</a>`;
}

let DownloadLinkPromiseCache: Record<string, Promise<FileDownload>> = {};
const MinioCache: Record<string, FileDownload> = {};
// Normalized presigned URLs handed out by the backend, so links to attachments can be told
// apart from arbitrary external links pointing at the same host.
const issuedDownloadUrls = new Set<string>();

function normalizeUrl(url: string): string | null {
    try {
        return new URL(url, window.location.href).href;
    } catch {
        return null;
    }
}

export function isFileDownloadUrl(url: string): boolean {
    const normalized = normalizeUrl(url);
    return normalized !== null && issuedDownloadUrls.has(normalized);
}

function fetchMinioDownloadLink(fileId: string): Promise<FileDownload> {
    if (!DownloadLinkPromiseCache[fileId]) {
        DownloadLinkPromiseCache[fileId] = fetchClient
            .GET('/files/{file_id}/download/', {
                params: {
                    path: {
                        file_id: fileId,
                    },
                },
            })
            .then(({ data, error, response }) => {
                if (error) throw { response, error };
                const normalized = normalizeUrl(data!.presigned_url);
                if (normalized) issuedDownloadUrls.add(normalized);
                return {
                    presigned_url: data!.presigned_url,
                    expires_at: data!.expires_at,
                } satisfies FileDownload;
            });
    }
    return DownloadLinkPromiseCache[fileId];
}

async function resolveMinioLinks(token: Token): Promise<void> {
    if (token.type === 'link_open' || token.type === 'image') {
        let hrefIndex = token.attrIndex('href');
        hrefIndex = hrefIndex < 0 ? token.attrIndex('src') : hrefIndex;
        if (hrefIndex < 0) return;
        const attrs = token.attrs;
        if (!attrs || hrefIndex >= attrs.length) return;
        const hrefTuple = attrs[hrefIndex];
        if (!hrefTuple || hrefTuple.length < 2) return;
        const href = String(hrefTuple[1] ?? '');
        const fileId = href ? fileIdFromDownloadPath(href) : null;
        if (!fileId) return;

        const cached = MinioCache[fileId];
        let presigned: string | undefined = cached?.presigned_url;
        const cachedExpiry = cached ? Date.parse(cached.expires_at) : 0;
        if (!presigned || !(Date.now() < cachedExpiry)) {
            const result = await fetchMinioDownloadLink(fileId);
            presigned = result.presigned_url;
            MinioCache[fileId] = result;
        }
        if (presigned) {
            hrefTuple[1] = presigned;
        }
    }
}

async function processTokens(tokens: Token[]): Promise<void> {
    const promises: Promise<void>[] = [];
    for (const token of tokens) {
        promises.push(resolveMinioLinks(token));
        if (token.children) {
            promises.push(processTokens(token.children));
        }
    }
    await Promise.all(promises);
}

export async function parseWithExtensions(
    md: MarkdownIt,
    mdContent: string,
    fileData: FileReferenceWithNote[] | undefined,
    entryColors: Map<string, string>,
    baseURL: string,
): Promise<{ html: string; metadata: Record<string, any> }> {
    DownloadLinkPromiseCache = {};
    ensureCradleLinkRule(md);
    md.renderer.rules.cradle_link = (tokens: Token[], idx: number) => {
        const token = tokens[idx];
        if (!token) return '';
        return renderCradleLink(entryColors, token);
    };

    // Override image renderer to add max-width constraint (matching RichEditor behavior)
    md.renderer.rules.image = (tokens: Token[], idx: number) => {
        const token = tokens[idx];
        if (!token) return '';
        const src = String(token.attrGet('src') ?? '');
        const alt = String(token.attrGet('alt') ?? '');
        const title = String(token.attrGet('title') ?? '');

        let attrs = `src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"`;
        if (title) {
            attrs += ` title="${escapeHtml(title)}"`;
        }

        // Add max-width styling to match RichEditor (40% max-width)
        attrs += ' style="max-width: 40%; cursor: default;"';

        return `<img ${attrs}>`;
    };

    const { data: metadata, content: body } = splitFrontMatter(mdContent);
    mdContent = body;

    // Preprocess to preserve multiple consecutive empty lines
    // Replace patterns of 3+ consecutive newlines (representing 2+ empty lines)
    // with a pattern that markdown-it will preserve as separate paragraphs
    // We use a zero-width space (\u200B) which is invisible but counts as content
    const preprocessedContent = mdContent.replace(/\n\n\n+/g, (match) => {
        // Count how many empty lines we have (number of newlines - 2)
        // e.g., \n\n\n = 3 newlines = 1 empty line, \n\n\n\n = 4 newlines = 2 empty lines
        const emptyLineCount = match.length - 2;
        // Replace with that many empty line markers, each as a separate paragraph
        // Each empty line becomes: \n\n\u200B\n\n (paragraph with zero-width space)
        // We need to preserve the initial \n\n and then add \u200B\n\n for each empty line
        return '\n\n' + '\u200B\n\n'.repeat(emptyLineCount);
    });

    const content = fileData
        ? prependLinks(preprocessedContent, fileData, baseURL)
        : preprocessedContent;
    const env = { metadata };
    const tokens = md.parse(content, env);
    await processTokens(tokens);
    let html = md.renderer.render(tokens, md.options, env);

    // Post-process HTML to convert zero-width space paragraphs to <br> tags
    // This handles paragraphs that only contain zero-width spaces (our empty line markers)
    html = html.replace(/<p>\s*\u200B\s*<\/p>/g, '<p><br></p>');

    return { html, metadata };
}

export function parseWithExtensionsInline(md: MarkdownIt, mdContent: string): string {
    ensureCradleLinkRule(md);

    mdContent = splitFrontMatter(mdContent).content;

    const tokens = md.parse(mdContent, {});
    const plainText = extractPlainText(tokens);

    // Clean up whitespace and return
    return plainText.trim().replace(/\s+/g, ' ');
}

function extractPlainText(tokens: Token[]): string {
    let text = '';

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (!token) continue;

        // For inline tokens, extract their content
        if (token.type === 'inline' && token.children) {
            const inlineText = extractInlineText(token.children);
            if (inlineText) {
                if (text && !text.endsWith(' ')) {
                    text += ' ';
                }
                text += inlineText;
            }
        }
        // For block tokens that might have inline content
        else if (token.children && token.children.length > 0) {
            const childText = extractPlainText(token.children);
            if (childText) {
                if (text && !text.endsWith(' ')) {
                    text += ' ';
                }
                text += childText;
            }
        }
    }

    return text;
}

function extractInlineText(tokens: Token[]): string {
    let text = '';

    for (const token of tokens) {
        switch (token.type) {
            case 'text':
            case 'code_inline':
            case 'reference_link':
            case 'footnote_ref':
                text += token.content;
                break;
            case 'image': {
                const alt = token.attrGet('alt');
                if (alt) {
                    text += alt;
                }
                break;
            }
            case 'softbreak':
            case 'hardbreak':
                text += ' ';
                break;
            case 'link_open':
            case 'link_close':
            case 'strong_open':
            case 'strong_close':
            case 'em_open':
            case 'em_close':
            case 's_open':
            case 's_close':
            case 'html_inline':
                break;
            case 'cradle_link':
                text += (token as any).cradle_alias || (token as any).cradle_name || '';
                break;
            default:
                if (token.content) {
                    text += token.content;
                }
                break;
        }

        // Recursively process children if any
        if (token.children && token.children.length > 0) {
            text += extractInlineText(token.children);
        }
    }

    return text;
}
