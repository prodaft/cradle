import { parseNote } from '@/lib/editor/note-parser';
import { StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view';
import type { components } from '@services/openapi/schema';

type NoteStatusIssue = components['schemas']['NoteStatusIssue'];

/** One place a note status issue points at; `from`/`line` are null when the link wasn't found in the text. */
export type NoteIssueRow = {
    issue: NoteStatusIssue;
    text: string;
    from: number | null;
    to: number | null;
    line: number | null;
};

// Mirrors the backend's cradle link pattern (notes/markdown/constants.py ENTRY_LINK_REGEX):
// an optional ~ that keeps the link out of the graph, then [[class:value|alias]], then an
// optional (HH:MM dd-mm-yyyy).
const LINK =
    /(?<hidden>~)?\[\[(?<key>[^:|\]]+?):(?<value>(?:\\[[\]|]|[^[\]|])+?)(?:\|(?<alias>(?:\\[[\]|]|[^[\]|])+?))?\]\](?:\((?:\d{2}:\d{2}\s+)?\d{2}-\d{2}-\d{4}\))?/g;
const LINK_PARTS = new RegExp(`^${LINK.source}$`, 'd');

// Mirrors the backend's INTERNAL_SUBTYPES (entries/constants.py): notes can't link to them.
const INTERNAL_SUBTYPES = new Set(['alias', 'note', 'file', 'digest', 'enrichment']);

const NO_ROWS: NoteIssueRow[] = [];

/** Where a link's class and value sit in its text, and the text it shows without the link. */
export function parseNoteLink(
    text: string,
): { key: [number, number]; value: [number, number]; plain: string } | null {
    const match = LINK_PARTS.exec(text);
    const key = match?.indices?.groups?.key;
    const value = match?.indices?.groups?.value;
    if (!match?.groups || !key || !value) return null;
    const shown = (match.groups.alias ?? match.groups.value ?? '').trim();
    return { key, value, plain: shown.replace(/\\([[\]|])/g, '$1') };
}

// Optimal string alignment distance: edits plus swaps of neighbouring letters.
function editDistance(a: string, b: string): number {
    const width = b.length + 1;
    const d = new Array<number>((a.length + 1) * width).fill(0);
    const at = (i: number, j: number) => d[i * width + j] ?? 0;
    for (let i = 0; i <= a.length; i++) d[i * width] = i;
    for (let j = 0; j <= b.length; j++) d[j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            let best = Math.min(
                at(i - 1, j) + 1,
                at(i, j - 1) + 1,
                at(i - 1, j - 1) + cost,
            );
            if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                best = Math.min(best, at(i - 2, j - 2) + 1);
            }
            d[i * width + j] = best;
        }
    }
    return at(a.length, b.length);
}

/** The entry class a mistyped one most likely meant: one edit away, two for names over 4 letters. */
function suggestEntryClass(key: string, subtypes: readonly string[]): string | null {
    const typed = key.toLowerCase();
    let best: string | null = null;
    let bestDistance = typed.length > 4 ? 3 : 2;
    for (const subtype of subtypes) {
        if (INTERNAL_SUBTYPES.has(subtype)) continue;
        const distance = editDistance(typed, subtype.toLowerCase());
        if (distance < bestDistance) {
            best = subtype;
            bestDistance = distance;
        }
    }
    return best;
}

type NoteIssueFix = { label: string; text: string; suggested: boolean };

/** Edits that replace a row's link: point it at the class it likely meant, or keep only its text. */
export function noteIssueFixes(
    row: NoteIssueRow,
    subtypes: readonly string[],
): NoteIssueFix[] {
    if (row.from === null) return [];
    const link = parseNoteLink(row.text);
    if (!link) return [];
    const fixes: NoteIssueFix[] = [];
    if (row.issue.code === 'unknown_class') {
        const subtype = suggestEntryClass(row.issue.key, subtypes);
        if (subtype) {
            fixes.push({
                label: `Change to ${subtype}`,
                text: `${row.text.slice(0, link.key[0])}${subtype}${row.text.slice(link.key[1])}`,
                suggested: true,
            });
        }
    }
    fixes.push({ label: 'Unlink', text: link.plain, suggested: false });
    return fixes;
}

/** Every link in `content` a status issue points at, in document order, then any issue not found. */
export function locateNoteIssues(
    content: string,
    issues: NoteStatusIssue[],
): NoteIssueRow[] {
    if (issues.length === 0) return NO_ROWS;
    const doc = Text.of(content.split('\n'));
    const rows: NoteIssueRow[] = [];
    const found = new Set<NoteStatusIssue>();
    parseNote(content).iterate({
        enter: (node) => {
            if (node.name !== 'CradleLink') return;
            LINK.lastIndex = node.from;
            const m = LINK.exec(content);
            if (!m?.groups || m.index >= node.to || m.groups.hidden) return false;
            const key = (m.groups.key ?? '').trim();
            const value = (m.groups.value ?? '').trim();
            const issue = issues.find(
                (i) => i.key === key && (i.value === null || i.value === value),
            );
            if (!issue) return false;
            found.add(issue);
            rows.push({
                issue,
                text: m[0],
                from: m.index,
                to: m.index + m[0].length,
                line: doc.lineAt(m.index).number,
            });
            return false;
        },
    });
    for (const issue of issues) {
        if (found.has(issue)) continue;
        rows.push({
            issue,
            text: `[[${issue.key}:${issue.value ?? '…'}]]`,
            from: null,
            to: null,
            line: null,
        });
    }
    return rows;
}

const setNoteIssueRanges = StateEffect.define<{ from: number; to: number }[]>();
const issueMark = Decoration.mark({ class: 'cm-note-issue' });

const noteIssueField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(decorations, tr) {
        decorations = decorations.map(tr.changes);
        for (const effect of tr.effects) {
            if (effect.is(setNoteIssueRanges)) {
                decorations = Decoration.set(
                    effect.value.map((r) => issueMark.range(r.from, r.to)),
                    true,
                );
            }
        }
        return decorations;
    },
    provide: (field) => EditorView.decorations.from(field),
});

/** Underlines the links behind an invalid note status; set them with `highlightNoteIssues`. */
export const noteIssueHighlight = [
    noteIssueField,
    EditorView.baseTheme({
        '.cm-note-issue': {
            textDecoration: 'underline wavy var(--destructive)',
            textDecorationSkipInk: 'none',
            textUnderlineOffset: '3px',
        },
    }),
];

export function highlightNoteIssues(view: EditorView, rows: NoteIssueRow[]): void {
    // Rows come from the latest synced text; skip any the view has already moved past.
    const length = view.state.doc.length;
    const ranges = rows.flatMap((r) =>
        r.from === null || r.to === null || r.to > length
            ? []
            : [{ from: r.from, to: r.to }],
    );
    view.dispatch({ effects: setNoteIssueRanges.of(ranges) });
}
