import { parseNote } from '@/lib/editor/note-parser';
import { titleHeadingNumber } from '@/lib/editor/title-line';
import { Text } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';

export interface HeaderNode {
    nodeName: string;
    onNodeClick: () => void;
    children: HeaderNode[];
    separatorBefore?: boolean;
    startLine: number;
    endLine: number;
}

const HEADING = /^(?:ATXHeading|SetextHeading)(\d)$/;

/** Syntax markers left out of a heading's displayed text. */
const HIDDEN_NODES = new Set([
    'HeaderMark',
    'EmphasisMark',
    'CodeMark',
    'StrikethroughMark',
    'LinkMark',
]);

/** A heading's plain text: markdown markers removed, cradle links shown by alias or value. */
function inlineText(node: SyntaxNode, source: string): string {
    if (HIDDEN_NODES.has(node.name)) return '';
    if (node.name === 'Escape') return source.slice(node.from + 1, node.to);
    if (node.name === 'CradleLink') {
        const shown =
            node.getChild('CradleLinkAlias') ?? node.getChild('CradleLinkValue');
        if (!shown) return '';
        return source.slice(shown.from, shown.to).replace(/\\([[\]|])/g, '$1');
    }

    // A link shows only its label, not its destination, title or reference.
    const end =
        node.name === 'Link' || node.name === 'Image'
            ? (node.getChildren('LinkMark')[1]?.from ?? node.to)
            : node.to;
    let text = '';
    let pos = node.from;
    for (
        let child = node.firstChild;
        child && child.from < end;
        child = child.nextSibling
    ) {
        text += source.slice(pos, child.from) + inlineText(child, source);
        pos = child.to;
    }
    return text + source.slice(pos, Math.max(pos, end));
}

/**
 * Builds the heading hierarchy of a markdown note, leaving out its title heading.
 * A heading gets `separatorBefore` when a horizontal rule sits between it and the
 * previous heading. Clicking a node calls `onClick` with the end of its first line.
 */
export default function extractHeaderHierarchy(
    content: string,
    onClick?: (pos: number) => void,
): HeaderNode[] {
    const doc = Text.of(content.split('\n'));
    const titleNumber = titleHeadingNumber(doc);
    const result: HeaderNode[] = [];
    const stack: { level: number; node: HeaderNode }[] = [];
    let pendingSeparator = false;

    parseNote(content).iterate({
        enter: (ref) => {
            if (ref.name === 'HorizontalRule') {
                pendingSeparator = true;
                return false;
            }
            const match = HEADING.exec(ref.name);
            if (!match) return;
            const level = Number(match[1]);

            const startLine = doc.lineAt(ref.from).number;
            const nodeName = inlineText(ref.node, content).replace(/\s+/g, ' ').trim();
            if (startLine === titleNumber || !nodeName) return false;

            const node: HeaderNode = {
                nodeName,
                onNodeClick: () => onClick?.(doc.line(startLine).to),
                children: [],
                startLine,
                endLine: doc.lines,
            };
            if (pendingSeparator && result.length > 0) node.separatorBefore = true;
            pendingSeparator = false;

            while (stack.length > 0 && stack[stack.length - 1]!.level >= level)
                stack.pop()!.node.endLine = startLine - 1;

            const parent = stack[stack.length - 1];
            if (parent) parent.node.children.push(node);
            else result.push(node);
            stack.push({ level, node });
            return false;
        },
    });

    return result;
}
