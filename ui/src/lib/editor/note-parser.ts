import { CradleEditor } from '@/lib/editor/enhancements';
import { markdown } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import { TreeFragment, type Tree } from '@lezer/common';
import { GFM } from '@lezer/markdown';

const parser = yamlFrontmatter({
    content: markdown({ extensions: [GFM, CradleEditor.extension()] }),
}).language.parser;

let last: { content: string; tree: Tree } | undefined;

/**
 * Parses a note with the editor's block and link syntax, so code blocks, frontmatter and links
 * are told apart. The outline and the issue list read the same text after each edit, so the
 * last parse is kept for the second. A new text, usually that one edited, is parsed
 * incrementally: what lies outside the part that differs is reused.
 */
export function parseNote(content: string): Tree {
    if (last?.content === content) return last.tree;
    const fragments = last && unchangedFragments(last.content, last.tree, content);
    last = { content, tree: parser.parse(content, fragments) };
    return last.tree;
}

/** The parts of `tree`, parsed from `before`, outside where `after` differs from it. */
function unchangedFragments(before: string, tree: Tree, after: string) {
    const max = Math.min(before.length, after.length);
    let start = 0;
    while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
    let end = 0;
    while (
        end < max - start &&
        before.charCodeAt(before.length - 1 - end) ===
            after.charCodeAt(after.length - 1 - end)
    )
        end++;
    return TreeFragment.applyChanges(TreeFragment.addTree(tree), [
        {
            fromA: start,
            toA: before.length - end,
            fromB: start,
            toB: after.length - end,
        },
    ]);
}
