import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
    defaultKeymap,
    history,
    historyKeymap,
    indentWithTab,
} from '@codemirror/commands';
import {
    bracketMatching,
    foldKeymap,
    HighlightStyle,
    indentOnInput,
    syntaxHighlighting,
} from '@codemirror/language';
import { lintKeymap } from '@codemirror/lint';
import { searchKeymap } from '@codemirror/search';
import { EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { markdownTags } from '@prosemark/core';

// The CodeMirror basics prosemarkBasicSetup() gives rich mode, for source mode, which
// has no prosemark: all but its fold gutter (source mode shows line numbers), its
// formatting keys and its drop cursor, which never shows (the dock handles dragover
// before the editor). Both modes add autocompletion, which brings its own keymap.
export const sourceModeSetup = [
    history(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...foldKeymap,
        ...lintKeymap,
        indentWithTab,
    ]),
    EditorView.lineWrapping,
];

export const sourceModeSyntaxHighlighting = syntaxHighlighting(
    HighlightStyle.define([
        { tag: markdownTags.headerMark, color: 'var(--pm-header-mark-color)' },
        { tag: markdownTags.listMark, color: 'var(--pm-header-mark-color)' },
        { tag: tags.strong, fontWeight: 'bold' },
        { tag: tags.emphasis, fontStyle: 'italic' },
        { tag: tags.strikethrough, textDecoration: 'line-through' },
        { tag: tags.meta, color: 'var(--pm-muted-color)' },
        { tag: tags.comment, color: 'var(--pm-syntax-comment)' },
        { tag: markdownTags.escapeMark, color: 'var(--pm-muted-color)' },
        { tag: tags.monospace, color: 'var(--pm-syntax-keyword)' },
        {
            tag: markdownTags.linkURL,
            color: 'var(--pm-link-color)',
            textDecoration: 'underline',
        },
        { tag: tags.link, color: 'var(--pm-syntax-link)' },
        { tag: tags.keyword, color: 'var(--pm-syntax-keyword)' },
        {
            tag: [
                tags.atom,
                tags.bool,
                tags.url,
                tags.contentSeparator,
                tags.labelName,
            ],
            color: 'var(--pm-syntax-atom)',
        },
        { tag: [tags.literal, tags.inserted], color: 'var(--pm-syntax-literal)' },
        { tag: [tags.string, tags.deleted], color: 'var(--pm-syntax-string)' },
        {
            tag: [tags.regexp, tags.escape, tags.special(tags.string)],
            color: 'var(--pm-syntax-regexp)',
        },
        {
            tag: tags.definition(tags.variableName),
            color: 'var(--pm-syntax-definition-variable)',
        },
        {
            tag: tags.local(tags.variableName),
            color: 'var(--pm-syntax-local-variable)',
        },
        {
            tag: [tags.typeName, tags.namespace],
            color: 'var(--pm-syntax-type-namespace)',
        },
        { tag: tags.className, color: 'var(--pm-syntax-class-name)' },
        {
            tag: [tags.special(tags.variableName), tags.macroName],
            color: 'var(--pm-syntax-special-variable-macro)',
        },
        {
            tag: tags.definition(tags.propertyName),
            color: 'var(--pm-syntax-definition-property)',
        },
        { tag: tags.invalid, color: 'var(--pm-syntax-invalid)' },
    ]),
);
