import {
    pluginReplaceSpansLineBreak,
    revealSelection,
    revealStateChanged,
    treeChanged,
} from '@/lib/editor/plugin-decoration-utils';
import type { CopyableWidget } from '@/lib/editor/rendered-copy';
import { syntaxTree } from '@codemirror/language';
import { Diagnostic, forEachDiagnostic, setDiagnosticsEffect } from '@codemirror/lint';
import {
    EditorState,
    Range,
    RangeSet,
    StateEffect,
    StateField,
    type Text,
} from '@codemirror/state';
import {
    Decoration,
    EditorView,
    gutterLineClass,
    GutterMarker,
    ViewPlugin,
    WidgetType,
    type ViewUpdate,
} from '@codemirror/view';
import { SyntaxNode } from '@lezer/common';
import { WarningCircleIcon } from '@phosphor-icons/react';
import type { NavigateOptions } from '@tanstack/react-router';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * Widget to render Cradle links as clickable elements in the editor
 */
class CradleLinkWidget extends WidgetType implements CopyableWidget {
    type: string;
    name: string;
    alias: string;
    color: string;
    url: string;
    navigate: (url: string, options?: NavigateOptions) => void;
    fullText: string;
    timestamp: string;
    hasPrefix: boolean;
    lintIssues: Diagnostic[];

    constructor(
        type: string,
        name: string,
        alias: string,
        color: string,
        navigate: (url: string, options?: NavigateOptions) => void,
        fullText: string,
        timestamp: string,
        hasPrefix: boolean,
        lintIssues: Diagnostic[],
    ) {
        super();
        this.type = type;
        this.name = name;
        this.alias = alias;
        this.color = color || 'var(--pm-link-color)';
        this.url = `/dashboards/${encodeURIComponent(this.type)}/${encodeURIComponent(this.name)}/`;
        this.navigate = navigate;
        this.fullText = fullText;
        this.timestamp = timestamp;
        this.hasPrefix = hasPrefix;
        this.lintIssues = lintIssues;
    }

    eq(other: CradleLinkWidget): boolean {
        return (
            other.type === this.type &&
            other.name === this.name &&
            other.alias === this.alias &&
            other.color === this.color &&
            other.timestamp === this.timestamp &&
            other.hasPrefix === this.hasPrefix &&
            other.lintIssues.length === this.lintIssues.length
        );
    }

    copyText(): string {
        const name = this.alias || this.name;
        return this.timestamp ? `${name} ${this.timestamp}` : name;
    }

    toDOM(_view: EditorView): HTMLElement {
        const container = document.createElement('span');
        container.className = 'cradle-link-widget-container';

        const linkSpan = this.createLinkElement();
        container.appendChild(linkSpan);

        if (this.timestamp) {
            const timestampSpan = this.createTimestampElement();
            container.appendChild(timestampSpan);
        }

        if (this.lintIssues.length) {
            const warningSpan = this.createLintWarningElement();
            container.appendChild(warningSpan);
        }

        return container;
    }

    private attachLinkBehavior(el: HTMLElement, url: string): void {
        el.setAttribute('data-link-url', url);
        el.setAttribute('data-link-full-text', this.fullText);

        el.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.navigate(url);
        });

        el.addEventListener('mouseenter', () => {
            el.style.opacity = '0.8';
        });

        el.addEventListener('mouseleave', () => {
            el.style.opacity = '1';
        });
    }

    createLinkElement(): HTMLSpanElement {
        const linkSpan = document.createElement('span');
        const displayName = this.alias || this.name;
        const url = this.url;
        const a = document.createElement('a');
        const path = document.location.pathname;
        a.href = `${path}#${url}`;

        a.textContent = displayName;
        a.style.color = this.color;
        linkSpan.style.color = this.color;
        linkSpan.style.cursor = 'pointer';
        linkSpan.style.textDecoration = 'underline';
        linkSpan.className = 'cradle-link-widget';
        linkSpan.appendChild(a);

        this.attachLinkBehavior(linkSpan, url);

        return linkSpan;
    }

    createTimestampElement(): HTMLSpanElement {
        const timestampSpan = document.createElement('span');
        timestampSpan.textContent = this.timestamp;
        timestampSpan.style.color = this.color;
        timestampSpan.style.marginLeft = '4px';
        timestampSpan.style.textDecoration = 'underline';
        timestampSpan.style.cursor = 'pointer';
        timestampSpan.className = 'cradle-link-timestamp';
        this.attachLinkBehavior(timestampSpan, this.url);
        return timestampSpan;
    }

    createLintWarningElement(): HTMLSpanElement {
        const warningSpan = document.createElement('span');
        warningSpan.className = 'cradle-link-lint-warning';
        warningSpan.setAttribute('aria-label', 'Lint issues in link');
        warningSpan.innerHTML = renderToStaticMarkup(
            createElement(WarningCircleIcon, { size: 12, weight: 'fill' }),
        );
        return warningSpan;
    }

    // Must return false so CodeMirror handles pointer events (e.g. collapsing a
    // full-document selection on click). If true, eventBelongsToEditor() bails
    // and mousedown never runs — clicks on widgets would leave selection stuck.
    // Navigation still runs from the click listener below.
    ignoreEvent(): boolean {
        return false;
    }
}

/**
 * Creates a ViewPlugin to render CradleLink nodes as widgets
 */
export function cradleLinksPlugin(
    entryColors: Map<string, string>,
    navigate: (url: string, options?: NavigateOptions) => void,
    sourceMode: boolean,
) {
    return ViewPlugin.fromClass(
        class {
            entryColors: Map<string, string>;
            navigate: (url: string) => void;
            sourceMode: boolean;
            decorations: ReturnType<typeof Decoration.set>;

            constructor(view: EditorView) {
                this.entryColors = entryColors;
                this.navigate = navigate;
                this.sourceMode = sourceMode;
                this.decorations = this.buildDecorations(view);
            }

            update(update: ViewUpdate) {
                if (
                    update.docChanged ||
                    update.viewportChanged ||
                    update.selectionSet ||
                    treeChanged(update) ||
                    revealStateChanged(update) ||
                    diagnosticsChanged(update)
                ) {
                    this.decorations = this.buildDecorations(update.view);
                }
            }

            buildDecorations(view: EditorView) {
                if (this.sourceMode) {
                    return Decoration.set([], true);
                }

                const widgets: Range<Decoration>[] = [];
                const doc = view.state.doc;
                const text = doc.toString();
                const {
                    head: cursorPos,
                    from: selFrom,
                    to: selTo,
                } = revealSelection(view.state);
                const tree = syntaxTree(view.state);
                const diagnostics = collectDiagnostics(view.state);

                tree.iterate({
                    enter: (node) => {
                        if (node.type.name === 'CradleLink') {
                            const linkInfo = parseCradleLink(
                                doc,
                                node,
                                text,
                                cursorPos,
                                selFrom,
                                selTo,
                                diagnostics,
                                this.entryColors,
                                this.navigate,
                            );
                            if (linkInfo) {
                                widgets.push(linkInfo);
                            }
                        }
                    },
                });

                return Decoration.set(widgets, true);
            }
        },
        {
            decorations: (v) => v.decorations,
        },
    );
}

/**
 * Adds heading-level classes to lines so widgets inherit heading typography.
 */
export function headingLineClassPlugin(sourceMode: boolean) {
    return ViewPlugin.fromClass(
        class {
            sourceMode: boolean;
            decorations: ReturnType<typeof Decoration.set>;

            constructor(view: EditorView) {
                this.sourceMode = sourceMode;
                this.decorations = this.buildDecorations(view);
            }

            update(update: ViewUpdate) {
                if (
                    update.docChanged ||
                    update.viewportChanged ||
                    treeChanged(update)
                ) {
                    this.decorations = this.buildDecorations(update.view);
                }
            }

            buildDecorations(view: EditorView) {
                if (this.sourceMode) {
                    return Decoration.set([], true);
                }

                const decorations: Range<Decoration>[] = [];
                const seenLines = new Set<number>();
                const doc = view.state.doc;
                const tree = syntaxTree(view.state);

                tree.iterate({
                    enter: (node) => {
                        const level = headingLevelFromNodeName(node.type.name);
                        if (!level) return;
                        const line = doc.lineAt(node.from);
                        if (seenLines.has(line.from)) return;
                        seenLines.add(line.from);
                        decorations.push(
                            Decoration.line({
                                class: `cm-heading-${level}`,
                            }).range(line.from),
                        );
                    },
                });

                return Decoration.set(decorations, true);
            }
        },
        {
            decorations: (v) => v.decorations,
        },
    );
}

/** A gutter "marker" that only adds a class to its gutter row. */
export class GutterClass extends GutterMarker {
    constructor(readonly elementClass: string) {
        super();
    }
}

const headingGutterClasses = [1, 2, 3].map(
    (level) => new GutterClass(`cm-gutter-heading-${level}`),
);

/** Gutter classes for ATX heading lines (levels 1-3) among lines `first`..`last`. */
function headingGutterMarkers(doc: Text, first: number, last: number) {
    const markers: Range<GutterMarker>[] = [];
    for (let i = first; i <= last; i++) {
        const line = doc.line(i);
        const hashes = /^ {0,3}(#{1,3})(?:\s|$)/.exec(line.text)?.[1];
        const marker = hashes && headingGutterClasses[hashes.length - 1];
        if (marker) markers.push(marker.range(line.from));
    }
    return markers;
}

/**
 * Tags gutter rows of ATX heading lines (levels 1-3, the ones prosemark enlarges)
 * so gutter markers can be sized to the heading's row. A plain line scan instead
 * of the syntax tree, which finishes parsing in transactions without doc changes
 * and would leave this stale; an edit rescans only the lines it touched. A false
 * hit (e.g. a `#` comment in a code block) only resizes an empty gutter row;
 * setext headings and headings nested in quotes or lists are not tagged.
 */
export const headingGutterLineClass = StateField.define<RangeSet<GutterMarker>>({
    create: (state) => RangeSet.of(headingGutterMarkers(state.doc, 1, state.doc.lines)),
    update(markers, tr) {
        if (!tr.docChanged) return markers;
        let updated = markers.map(tr.changes);
        tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
            const first = tr.state.doc.lineAt(fromB);
            const last = tr.state.doc.lineAt(toB);
            updated = updated.update({
                filterFrom: first.from,
                filterTo: last.to,
                filter: () => false,
                add: headingGutterMarkers(tr.state.doc, first.number, last.number),
            });
        });
        return updated;
    },
    provide: (field) => gutterLineClass.from(field),
});

const setHoveredLine = StateEffect.define<number | null>();

/** Start of the line under the mouse, gutter included; null when it is outside. */
const hoveredLine = StateField.define<number | null>({
    create: () => null,
    update(pos, tr) {
        for (const e of tr.effects) if (e.is(setHoveredLine)) return e.value;
        return pos === null ? null : tr.changes.mapPos(pos);
    },
});

const hoveredGutterClass = new GutterClass('cm-gutter-hovered');

/**
 * Tags the gutter row of the line under the mouse (`cm-gutter-hovered`), so
 * gutter markers such as fold chevrons can show only on hover.
 */
export const hoveredGutterLineClass = [
    hoveredLine,
    gutterLineClass.compute([hoveredLine], (state) => {
        const pos = state.field(hoveredLine);
        if (pos === null) return RangeSet.empty;
        return RangeSet.of(hoveredGutterClass.range(state.doc.lineAt(pos).from));
    }),
    ViewPlugin.define((view) => {
        const hover = (pos: number | null) => {
            if (view.state.field(hoveredLine) !== pos) {
                view.dispatch({ effects: setHoveredLine.of(pos) });
            }
        };
        // Last mouse position over the editor, to follow the line under it while
        // the editor scrolls, which fires no mousemove.
        let mouse: { x: number; y: number } | null = null;
        const update = () => {
            if (!mouse) return hover(null);
            // lineBlockAtHeight clamps to the first or last line, so check that
            // the mouse is on a line, not on padding, empty space or a panel.
            const height = mouse.y - view.documentTop;
            const block = view.lineBlockAtHeight(height);
            const target = view.dom.ownerDocument.elementFromPoint(mouse.x, mouse.y);
            const onLine =
                !!target &&
                view.scrollDOM.contains(target) &&
                height >= block.top &&
                height < block.bottom;
            hover(onLine ? block.from : null);
        };
        const move = (event: MouseEvent) => {
            mouse = { x: event.clientX, y: event.clientY };
            update();
        };
        const leave = () => {
            mouse = null;
            update();
        };
        view.dom.addEventListener('mousemove', move);
        view.dom.addEventListener('mouseleave', leave);
        view.scrollDOM.addEventListener('scroll', update);
        return {
            destroy() {
                view.dom.removeEventListener('mousemove', move);
                view.dom.removeEventListener('mouseleave', leave);
                view.scrollDOM.removeEventListener('scroll', update);
            },
        };
    }),
];

/**
 * Creates a ViewPlugin to style CradleLink text when uncollapsed
 */
export function cradleLinkColorPlugin(
    entryColors: Map<string, string>,
    sourceMode: boolean,
) {
    return ViewPlugin.fromClass(
        class {
            entryColors: Map<string, string>;
            sourceMode: boolean;
            decorations: ReturnType<typeof Decoration.set>;

            constructor(view: EditorView) {
                this.entryColors = entryColors;
                this.sourceMode = sourceMode;
                this.decorations = this.buildDecorations(view);
            }

            update(update: ViewUpdate) {
                if (
                    update.docChanged ||
                    update.viewportChanged ||
                    update.selectionSet ||
                    treeChanged(update) ||
                    revealStateChanged(update) ||
                    diagnosticsChanged(update)
                ) {
                    this.decorations = this.buildDecorations(update.view);
                }
            }

            buildDecorations(view: EditorView) {
                const marks: Range<Decoration>[] = [];
                const doc = view.state.doc;
                const text = doc.toString();
                const {
                    head: cursorPos,
                    from: selFrom,
                    to: selTo,
                } = revealSelection(view.state);
                const tree = syntaxTree(view.state);
                const diagnostics = collectDiagnostics(view.state);

                tree.iterate({
                    enter: (node) => {
                        if (node.type.name === 'CradleLink') {
                            const colorMarks = createColorMarks(
                                node,
                                text,
                                cursorPos,
                                selFrom,
                                selTo,
                                diagnostics,
                                this.entryColors,
                                this.sourceMode,
                            );
                            marks.push(...colorMarks);
                        }
                    },
                });

                return Decoration.set(marks, true);
            }
        },
        {
            decorations: (v) => v.decorations,
        },
    );
}

/** Whether the update set new diagnostics, e.g. after a lint run. */
function diagnosticsChanged(update: ViewUpdate): boolean {
    return update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(setDiagnosticsEffect)),
    );
}

function collectDiagnostics(state: EditorState): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    forEachDiagnostic(state, (diagnostic) => {
        diagnostics.push(diagnostic);
    });
    return diagnostics;
}

function headingLevelFromNodeName(name: string): number | null {
    const atxMatch = /^ATXHeading([1-6])$/.exec(name);
    if (atxMatch) {
        return Number(atxMatch[1]);
    }
    const setextMatch = /^SetextHeading([1-2])$/.exec(name);
    if (setextMatch) {
        return Number(setextMatch[1]);
    }
    return null;
}

function parseCradleLink(
    doc: Text,
    node: { from: number; to: number; node: SyntaxNode },
    text: string,
    cursorPos: number,
    selFrom: number,
    selTo: number,
    diagnostics: Diagnostic[],
    entryColors: Map<string, string>,
    navigate: (url: string) => void,
): Range<Decoration> | null {
    const from = node.from;
    const to = node.to;

    if (to > text.length) {
        return null;
    }

    const linkText = text.slice(from, to);

    let hasPrefix = false;
    let type = '';
    let name = '';
    let alias = '';
    let timestamp = '';

    let child = node.node.firstChild;
    while (child) {
        const childText = text.slice(child.from, child.to);
        if (child.type.name === 'CradleLinkPrefix') {
            hasPrefix = true;
        } else if (child.type.name === 'CradleLinkType') {
            type = childText;
        } else if (child.type.name === 'CradleLinkValue') {
            name = childText;
        } else if (child.type.name === 'CradleLinkAlias') {
            alias = childText;
        } else if (child.type.name === 'CradleLinkTimestamp') {
            timestamp = childText;
        }
        child = child.nextSibling;
    }

    const cursorInLink = cursorPos >= from && cursorPos < to;
    const selectionOverlapsLink = selFrom < to && selTo > from;
    if (cursorInLink || selectionOverlapsLink) {
        return null;
    }

    if (!type || !name) {
        return null;
    }

    const lintIssues = diagnostics.filter(
        (diagnostic) => diagnostic.from < to && diagnostic.to > from,
    );

    if (pluginReplaceSpansLineBreak(doc, from, to)) {
        return null;
    }

    const color = entryColors.get(type) || 'var(--pm-link-color)';

    return Decoration.replace({
        widget: new CradleLinkWidget(
            type,
            name,
            alias,
            color,
            navigate,
            linkText,
            timestamp,
            hasPrefix,
            lintIssues,
        ),
        inclusive: false,
        block: false,
    }).range(from, to);
}

function createColorMarks(
    node: { from: number; to: number; node: SyntaxNode },
    text: string,
    cursorPos: number,
    selFrom: number,
    selTo: number,
    diagnostics: Diagnostic[],
    entryColors: Map<string, string>,
    sourceMode: boolean,
): Range<Decoration>[] {
    const marks: Range<Decoration>[] = [];
    const from = node.from;
    const to = node.to;

    if (to > text.length) {
        return marks;
    }

    let type = '';
    let child = node.node.firstChild;

    while (child) {
        if (child.type.name === 'CradleLinkType') {
            type = text.slice(child.from, child.to);
        }
        child = child.nextSibling;
    }

    const cursorInLink = cursorPos >= from && cursorPos < to;
    const selectionOverlapsLink = selFrom < to && selTo > from;

    const hasLintIssues = diagnostics.some(
        (diagnostic) => diagnostic.from < to && diagnostic.to > from,
    );

    if (cursorInLink || hasLintIssues || sourceMode || selectionOverlapsLink) {
        if (!type) {
            return marks;
        }

        const color = entryColors.get(type) || 'var(--pm-link-color)';

        marks.push(
            Decoration.mark({
                attributes: {
                    style: `color: ${color} !important;`,
                },
            }).range(from, to),
        );

        child = node.node.firstChild;
        while (child) {
            if (child.type.name === 'CradleLinkPrefix' && child.from !== child.to) {
                marks.push(
                    Decoration.mark({
                        attributes: {
                            style: `color: ${color} !important; opacity: 0.8; font-weight: 600;`,
                        },
                    }).range(child.from, child.to),
                );
            } else if (
                child.type.name === 'CradleLinkType' &&
                child.from !== child.to
            ) {
                marks.push(
                    Decoration.mark({
                        attributes: {
                            style: `color: ${color} !important; opacity: 0.9;`,
                        },
                    }).range(child.from, child.to),
                );
            } else if (
                child.type.name === 'CradleLinkValue' &&
                child.from !== child.to
            ) {
                marks.push(
                    Decoration.mark({
                        attributes: {
                            style: `color: ${color} !important; font-weight: 600;`,
                        },
                    }).range(child.from, child.to),
                );
            } else if (
                child.type.name === 'CradleLinkAlias' &&
                child.from !== child.to
            ) {
                marks.push(
                    Decoration.mark({
                        attributes: {
                            style: `color: ${color} !important; font-style: italic;`,
                        },
                    }).range(child.from, child.to),
                );
            } else if (
                child.type.name === 'CradleLinkTimestamp' &&
                child.from !== child.to
            ) {
                marks.push(
                    Decoration.mark({
                        attributes: {
                            style: `color: ${color} !important; font-style: italic; opacity: 0.7; text-decoration: underline; font-size: 0.85em;`,
                        },
                    }).range(child.from, child.to),
                );
            }
            child = child.nextSibling;
        }
    }

    return marks;
}
