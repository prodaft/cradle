import { CradleEditor } from '@/lib/editor/enhancements';
import { markdown } from '@codemirror/lang-markdown';
import { yamlFrontmatter } from '@codemirror/lang-yaml';
import type { Tree } from '@lezer/common';
import { GFM } from '@lezer/markdown';

const parser = yamlFrontmatter({
    content: markdown({ extensions: [GFM, CradleEditor.extension()] }),
}).language.parser;

let last: { content: string; tree: Tree } | undefined;

/**
 * Parses a note with the editor's block and link syntax, so code blocks, frontmatter and links
 * are told apart. The outline and the issue list read the same text after each edit, so the
 * last parse is kept for the second.
 */
export function parseNote(content: string): Tree {
    if (last?.content !== content) last = { content, tree: parser.parse(content) };
    return last.tree;
}
