import { snippetCompletion } from '@codemirror/autocomplete';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { yamlFrontmatter, yamlLanguage } from '@codemirror/lang-yaml';
import {
    ensureSyntaxTree,
    syntaxTree,
    type LanguageSupport,
    type LRLanguage,
} from '@codemirror/language';
import { linter, type Diagnostic } from '@codemirror/lint';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import type { Element as MarkdownElement, MarkdownExtension } from '@lezer/markdown';
import { fetchClient } from '@services/openapi/client';
import type { components } from '@services/openapi/schema';
import { format } from 'date-fns';
import { load as loadYaml, type YAMLException } from 'js-yaml';
import { DynamicTrie } from './trie';

type Snippet = components['schemas']['Snippet'];

/*==============================================================================
  HELPER FUNCTIONS
==============================================================================*/

/**
 * Replaces all '/' characters in a string with double underscores ('__').
 * Example: "path/to/example" becomes "path__to__example".
 */
function replaceSlashWithDoubleUnderscore(str: string): string {
    return str.replace(/\//g, '__');
}

/**
 * Replaces all double underscores ('__') in a string with '/' characters.
 * Example: "path__to__example" becomes "path/to/example".
 */
function replaceDoubleUnderscoreWithSlash(str: string): string {
    return str.replace(/__/g, '/');
}

/**
 * The syntax tree of the whole document. The editor parses only around the
 * viewport, so a long note's end may not be parsed yet; this parses the rest, for
 * at most two seconds.
 */
function fullSyntaxTree(state: EditorState) {
    return ensureSyntaxTree(state, state.doc.length, 2000) ?? syntaxTree(state);
}

/**
 * Name matches with overlaps settled: the longest wins, the earlier on a tie, and
 * the matches it overlaps are dropped. Matches of one span (a name in several entry
 * classes) come back together.
 */
function longestMatches<T extends { from: number; to: number }>(matches: T[]): T[][] {
    const spans = new Map<string, { from: number; to: number; matches: T[] }>();
    for (const match of matches) {
        const key = `${match.from}:${match.to}`;
        const span = spans.get(key) ?? { from: match.from, to: match.to, matches: [] };
        span.matches.push(match);
        spans.set(key, span);
    }
    const kept: Array<{ from: number; to: number; matches: T[] }> = [];
    const longestFirst = [...spans.values()].sort(
        (a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from,
    );
    for (const span of longestFirst) {
        if (!kept.some((k) => span.from < k.to && span.to > k.from)) kept.push(span);
    }
    return kept.map((span) => span.matches);
}

/** Nodes whose text is not prose: no link suggestions or snippets there. */
const NOT_PROSE = new Set([
    'Link',
    'Frontmatter',
    'CradleLink',
    'CodeBlock',
    'FencedCode',
    'InlineCode',
    'LinkLabel',
    'URL',
    'Comment',
    'CommentBlock',
    'ProcessingInstruction',
    'ProcessingInstructionBlock',
]);

/** The pairs of a YAML mapping node: each key's text and its key and value nodes. */
function yamlPairs(mapping: SyntaxNode | null | undefined, text: string) {
    return (mapping?.getChildren('Pair') ?? []).map((pair) => {
        const keyNode = pair.getChild('Key') ?? pair;
        const scalar = keyNode.firstChild;
        const key = scalar ? text.slice(scalar.from, scalar.to) : '';
        const value = pair.lastChild === keyNode ? null : pair.lastChild;
        return {
            key: scalar?.name === 'QuotedLiteral' ? key.slice(1, -1) : key,
            keyNode,
            valueNode: value?.name === ':' ? null : value,
        };
    });
}

/*==============================================================================
  INTERFACES
==============================================================================*/
type LspEntryClass = components['schemas']['LspEntryClass'];

interface LintingSuggestion {
    from: number;
    type: string;
    match: string;
}

interface AutocompleteSuggestion {
    type: string;
    match: string;
}

interface AutocompleteContext {
    pos: number;
    explicit?: boolean;
    state: EditorState;
    matchBefore: (regex: RegExp) => { from: number; to: number; text: string };
}

interface AutocompleteResult {
    from: number;
    to?: number;
    options: Array<{ type: string; label: string }>;
    validFor?: RegExp;
}

/**
 * `validFor` of a result from a fixed list (entry classes, frontmatter keys,
 * snippets): while the typed text stays a word, CodeMirror refilters the list
 * instead of asking again. Entry names are fetched by prefix, so not theirs.
 */
const FIXED_LIST = /^\w*$/;

interface MarkdownLanguageConfig {
    base: LRLanguage;
    codeLanguages?: readonly any[];
    extensions?: readonly any[];
}

/*==============================================================================
  CRADLE EDITOR CLASS
  Provides autocomplete, linting, markdown integration, and link auto-
  formatting functionalities for a text editor with LSP integration.
==============================================================================*/
export class CradleEditor {
    /*---------------------------------------------------------------------------
    Static Properties (Cache for EntryClasses, Tries, and Snippets)
  ---------------------------------------------------------------------------*/
    private static entryClassesPromise: Promise<{
        [key: string]: LspEntryClass;
    }> | null = null;
    private static cachedEntryClasses: { [key: string]: LspEntryClass } | null = null;

    private static triesPromise: Promise<{ [key: string]: DynamicTrie }> | null = null;
    private static cachedTries: { [key: string]: DynamicTrie } | null = null;

    private static cachedBigTrie: DynamicTrie | null = null;

    private static snippetsPromise: Promise<Snippet[]> | null = null;
    private static cachedSnippets: Snippet[] | null = null;

    /*---------------------------------------------------------------------------
    Instance Properties
  ---------------------------------------------------------------------------*/
    private entryClasses: { [key: string]: LspEntryClass } | null;
    private tries: { [key: string]: DynamicTrie } | null;
    private bigTrie: DynamicTrie | null;
    private snippets: Snippet[] | null;
    private _ready: Promise<boolean>;
    private _onError: ((error: Error) => void) | null;
    private _onLspLoaded: ((bool: boolean) => void) | null;

    private combinedRegex: RegExp | null = null; // for scanning large text
    private combinedWordRegex: RegExp | null = null; // for whole-word matching

    /*---------------------------------------------------------------------------
    Constructor & Initialization
  ---------------------------------------------------------------------------*/
    constructor(
        onLspLoaded: ((bool: boolean) => void) | null,
        onError: ((error: Error) => void) | null = null,
    ) {
        this.entryClasses = null;
        this.bigTrie = null;
        this.tries = null;
        this.snippets = null;
        this._onError = onError;
        this._onLspLoaded = onLspLoaded;
        this._ready = this.initializeEntryClassesTriesAndSnippets().then((ready) => {
            this._onLspLoaded?.(ready);
            return ready;
        });
    }

    /**
     * Creates the combined regex patterns from all entry classes that define a regex.
     * Builds two regexes:
     *  - combinedRegex: used to scan larger texts (with global & ignore-case flags)
     *  - combinedWordRegex: used for whole-word matching (anchored with ^ and $)
     */
    private buildCombinedRegex(): void {
        if (!this.entryClasses) return;

        const scanPatterns: string[] = [];
        const wordPatterns: string[] = [];

        for (const [type, criteria] of Object.entries(this.entryClasses)) {
            if (criteria.format === 'regex' && criteria.regex) {
                const group = replaceSlashWithDoubleUnderscore(type);
                // Scanning: find occurrences in larger text (with word boundaries)
                scanPatterns.push(`(?<${group}>(?<=^|\\s)${criteria.regex}(?=$|\\s))`);
                // Whole word: match only the word itself (anchored, no global flag)
                wordPatterns.push(`(?<${group}>${criteria.regex})`);
            }
        }

        if (scanPatterns.length > 0) {
            this.combinedRegex = new RegExp(scanPatterns.join('|'), 'gi');
            this.combinedWordRegex = new RegExp(`^(?:${wordPatterns.join('|')})$`, 'i');
        }
    }

    /**
     * Wait until the entry classes, tries, and snippets are fetched and cached.
     * Uses static caching to ensure only one fetch is made for each resource.
     */
    private async initializeEntryClassesTriesAndSnippets(): Promise<boolean> {
        try {
            // Fetch entry classes
            if (CradleEditor.cachedEntryClasses) {
                this.entryClasses = CradleEditor.cachedEntryClasses;
            } else {
                if (!CradleEditor.entryClassesPromise) {
                    CradleEditor.entryClassesPromise = fetchClient
                        .GET('/lsp/entry-classes/')
                        .then(({ data, error, response }) => {
                            if (error) throw { response, error };
                            return data.entry_classes;
                        });
                }
                const entryClasses = await CradleEditor.entryClassesPromise;
                this.entryClasses = entryClasses;
                CradleEditor.cachedEntryClasses = entryClasses;
            }

            // Fetch tries
            if (CradleEditor.cachedTries) {
                this.tries = CradleEditor.cachedTries;
            } else {
                if (!CradleEditor.triesPromise) {
                    CradleEditor.triesPromise = fetchClient
                        .GET('/lsp/trie/')
                        .then(({ data, error, response }) => {
                            if (error) throw { response, error };
                            const triesData = data as { [key: string]: any };
                            const tries: { [key: string]: DynamicTrie } = {};
                            for (const [type, trie] of Object.entries(triesData)) {
                                tries[type] = new DynamicTrie(null, type, -1);
                                tries[type].mergeTrie('', trie);
                            }

                            for (const entryClass of Object.values(
                                this.entryClasses ?? {},
                            )) {
                                if (entryClass.format) continue;
                                if (entryClass.type === 'entity') continue;

                                tries[entryClass.subtype] = new DynamicTrie(
                                    async (x) => {
                                        try {
                                            const {
                                                data: trieResult,
                                                error: trieError,
                                            } = await fetchClient.GET('/lsp/trie/', {
                                                params: {
                                                    query: {
                                                        subtype: entryClass.subtype,
                                                        prefix: x,
                                                    },
                                                },
                                            });
                                            if (trieError) return {};
                                            const result = trieResult as any;
                                            if (result && result[entryClass.subtype]) {
                                                let trie = result[entryClass.subtype];

                                                for (const char of x) {
                                                    if (!trie.c || !trie.c[char]) {
                                                        return {};
                                                    }
                                                    trie = trie.c[char];
                                                }

                                                return trie;
                                            }
                                            return {};
                                        } catch (error) {
                                            console.error(
                                                'Error fetching trie data:',
                                                error,
                                            );
                                            if (this._onError)
                                                this._onError(error as Error);
                                            return {};
                                        }
                                    },
                                    entryClass.subtype,
                                    3,
                                );
                            }
                            return tries;
                        });
                }
                const tries = await CradleEditor.triesPromise;
                this.tries = tries;
                CradleEditor.cachedTries = tries;
            }

            if (CradleEditor.cachedBigTrie) {
                this.bigTrie = CradleEditor.cachedBigTrie;
            } else {
                const bigTrie = new DynamicTrie(null, '', -1);

                for (const entryClass of Object.values(this.entryClasses ?? {})) {
                    if (entryClass.type !== 'entity') continue;
                    if (!this.tries) continue;
                    const subTrie = this.tries[entryClass.subtype];
                    if (!subTrie) continue;
                    bigTrie.merge(subTrie);
                }
                this.bigTrie = bigTrie;
                CradleEditor.cachedBigTrie = bigTrie;
            }

            // Fetch snippets
            if (CradleEditor.cachedSnippets) {
                this.snippets = CradleEditor.cachedSnippets;
            } else {
                if (!CradleEditor.snippetsPromise) {
                    CradleEditor.snippetsPromise = fetchClient
                        .GET('/notes/snippets/')
                        .then(({ data, error, response }) => {
                            if (error) throw { response, error };
                            return data || [];
                        });
                }
                const snippets = await CradleEditor.snippetsPromise;
                this.snippets = snippets;
                CradleEditor.cachedSnippets = snippets;
            }

            this.buildCombinedRegex();
            return true;
        } catch (error) {
            if (this._onError) this._onError(error as Error);
            else throw error;
            return false;
        }
    }

    /**
     * Returns a promise that resolves when the editor is ready.
     */
    ready(): Promise<boolean> {
        return this._ready;
    }

    /**
     * Returns the cached snippets once they are loaded.
     * Should be called after ensuring the editor is ready.
     */
    getSnippets(): Snippet[] | null {
        return this.snippets;
    }

    /**
     * Static method to get cached snippets without needing an instance.
     * Returns null if snippets haven't been fetched yet.
     */
    static getCachedSnippets(): Snippet[] | null {
        return CradleEditor.cachedSnippets;
    }

    /**
     * Static method to invalidate the snippet cache and force a refresh on next access.
     * Useful when snippets are created, updated, or deleted.
     */
    static invalidateSnippetsCache(): void {
        CradleEditor.cachedSnippets = null;
        CradleEditor.snippetsPromise = null;
    }

    /**
     * Instance method to refresh snippets from the server.
     * This will update both the instance and static cache.
     */
    async refreshSnippets(): Promise<Snippet[]> {
        try {
            CradleEditor.invalidateSnippetsCache();
            const { data, error, response } = await fetchClient.GET('/notes/snippets/');
            if (error) throw { response, error };
            const snippets = data || [];
            this.snippets = snippets;
            CradleEditor.cachedSnippets = snippets;
            return snippets;
        } catch (error) {
            console.error('Error refreshing snippets:', error);
            if (this._onError) this._onError(error as Error);
            throw error;
        }
    }

    /**
     * Public method to get snippet completions for testing or external use.
     * @param filter Optional filter string to match against snippet names
     */
    getSnippetCompletions(filter?: string): Array<any> {
        return this.createSnippetCompletions(filter);
    }

    /*============================================================================
    AUTOCOMPLETE METHODS
  =============================================================================*/

    /**
     * Creates snippet completion objects from cached snippets.
     * Converts snippet content into CodeMirror snippet completions with placeholders.
     * @param filter Optional filter string to match against snippet names
     */
    private createSnippetCompletions(filter?: string): Array<any> {
        if (!this.snippets) return [];

        let filteredSnippets = this.snippets;

        // Filter snippets by name if filter is provided
        if (filter && filter.trim().length > 0) {
            const filterLower = filter.toLowerCase();
            filteredSnippets = this.snippets.filter((snippet) =>
                snippet.name.toLowerCase().includes(filterLower),
            );
        }

        return filteredSnippets.map((snippet) =>
            snippetCompletion(snippet.content, {
                label: snippet.name,
                type: 'text',
                info: `${snippet.content.substring(0, 100)}${snippet.content.length > 100 ? '...' : ''}`,
            }),
        );
    }

    /**
     * Public method to retrieve the autocomplete extension.
     * It registers the autocomplete function with the markdown language.
     */
    autocomplete(): any {
        return [
            markdownLanguage.data.of({
                autocomplete: this.provideAutocompleteSuggestions.bind(this),
            }),
            yamlLanguage.data.of({
                autocomplete: this.provideAutocompleteSuggestionsForYaml.bind(this),
            }),
        ];
    }

    /**
     * Returns suggestions for a chunk of text using an optimized approach.
     * This method first builds a combined regex with named groups from all entry classes
     * that have a regex. Then it runs a simplified Aho–Corasick algorithm using the bigTrie.
     */
    private getSuggestionsForText(text: string): LintingSuggestion[] {
        const suggestions: LintingSuggestion[] = [];
        const madeSuggestions = new Set<string>();

        if (this.combinedRegex) {
            this.combinedRegex.lastIndex = 0;

            let match: RegExpExecArray | null;
            while ((match = this.combinedRegex.exec(text)) !== null) {
                if (!match.groups) continue;

                for (const [groupName, groupMatch] of Object.entries(match.groups)) {
                    if (!groupMatch) continue;
                    const type = replaceDoubleUnderscoreWithSlash(groupName);
                    const matchText = groupMatch.trimEnd();
                    const key = `${type}:${matchText}@${match.index}`;

                    if (!madeSuggestions.has(key)) {
                        suggestions.push({
                            type,
                            match: matchText,
                            from: match.index,
                        });
                        madeSuggestions.add(key);
                    }
                    break;
                }
            }
        }

        if (!this.bigTrie) return suggestions;

        for (let i = 0; i < text.length; i++) {
            // Only start a match if this position is a word (or line) boundary.
            const prev = i > 0 ? text[i - 1] : undefined;
            if (prev !== undefined && /\w/.test(prev)) {
                continue; // Not at the beginning of a word.
            }

            let currentNode = this.bigTrie.root;
            let j = i;
            while (j < text.length) {
                const char = text[j];
                if (char === undefined) break;
                if (!currentNode.children[char]) break;
                currentNode = currentNode.children[char];
                if (currentNode.eow && currentNode.data) {
                    // Only consider this match if it ends at a word (or line) boundary.
                    const next = text[j + 1];
                    if (
                        j + 1 === text.length ||
                        (next !== undefined && !/\w/.test(next))
                    ) {
                        const word = text.substring(i, j + 1);
                        for (const type of currentNode.data) {
                            const key = `${type}:${word}@${i}`;
                            if (!madeSuggestions.has(key)) {
                                suggestions.push({
                                    type,
                                    match: word,
                                    from: i,
                                });
                                madeSuggestions.add(key);
                            }
                        }
                    }
                }
                j++;
            }
        }

        return suggestions;
    }

    private async getSuggestionsForWord(
        word: string,
    ): Promise<AutocompleteSuggestion[]> {
        if (!this.entryClasses) return [];
        const suggestions: AutocompleteSuggestion[] = [];
        const madeSuggestions = new Set<string>();

        // 1. Use the combinedWordRegex to check for a full match against class-based regex patterns.
        if (this.combinedWordRegex) {
            const match = this.combinedWordRegex.exec(word);
            if (match && match.groups) {
                for (const [groupName, groupMatch] of Object.entries(match.groups)) {
                    if (groupMatch) {
                        const type = replaceDoubleUnderscoreWithSlash(groupName);
                        const key = `${type}:${word}`;
                        if (!madeSuggestions.has(key)) {
                            suggestions.push({ type, match: word });
                            madeSuggestions.add(key);
                        }
                        break; // Only one group can match a full word.
                    }
                }
            }
        }

        // 2. Process instance-based suggestions using the bigTrie.
        if (this.bigTrie) {
            const matchingInstances = await this.bigTrie.allWordsWithPrefixFetch(word);
            matchingInstances.forEach((matchObj) => {
                for (const type of matchObj.types) {
                    const key = `${type}:${matchObj.word}`;
                    if (!madeSuggestions.has(key)) {
                        suggestions.push({ type, match: matchObj.word });
                        madeSuggestions.add(key);
                    }
                }
            });
        }

        return suggestions;
    }

    /**
     * Provides autocomplete suggestions when the cursor is outside a link.
     */
    private async autocompleteForPlainText(
        context: AutocompleteContext,
    ): Promise<AutocompleteResult> {
        const word = context.matchBefore(/\S*/);
        if (word.from === word.to && !context.explicit)
            return { from: context.pos, options: [] };

        const suggestions = (await this.getSuggestionsForWord(word.text)).map((s) => ({
            type: 'keyword',
            label: `[[${s.type}:${s.match}]]`,
        }));

        // Add snippet completions with filtering based on current word
        const snippetCompletions = this.createSnippetCompletions(word.text);

        return {
            from: word.from,
            to: word.to,
            options: [...suggestions, ...snippetCompletions],
        };
    }

    /**
     * Traverses up from a node until it finds a parent node with the specified type.
     * Returns a list with the path from the parent to that node, or null if no such parent exists.
     * @param node The starting node to traverse from
     * @param type The type of parent node to find
     * @returns Array of nodes from parent to child, or null if no parent found
     */
    private getParent(node: any, type: string): any[] | null {
        const path: any[] = [];
        let current: any = node;

        while (current) {
            path.unshift(current);
            if (current.name === type) return path;
            current = current.parent;
        }

        return null;
    }

    private async provideAutocompleteSuggestionsForYaml(
        context: AutocompleteContext,
    ): Promise<AutocompleteResult> {
        await this.ready();
        if (!this.entryClasses) return { from: context.pos, options: [] };

        const pos = context.pos;
        const tree = syntaxTree(context.state);
        const node = tree.resolve(pos, -1);

        let options: Array<{ label: string; type: string; info?: string }>;
        const from = node.from;
        const to = node.to;

        const path = this.getParent(node, 'BlockMapping');
        if (path && path.length >= 2 && path.length <= 7) {
            const section = path[1];
            if (section && section.firstChild) {
                const sectxt = context.state.doc.sliceString(
                    section.firstChild.from,
                    section.firstChild.to,
                );
                const parent = node.parent;
                if (sectxt === 'entries' && parent !== null) {
                    if (
                        parent.name === 'Key' ||
                        (node.name === 'Literal' && path.length === 3)
                    ) {
                        // Filling out type
                        options = Object.keys(this.entryClasses).map((item) => ({
                            label: item,
                            info: this.entryClasses?.[item]?.description ?? '',
                            type: 'keyword',
                        }));
                        return { from, to, options, validFor: FIXED_LIST };
                    } else if (node.name === 'Literal') {
                        // Filling out value
                        if (!this.tries) return { from: context.pos, options: [] };
                        let sibling = parent?.firstChild;
                        if (parent?.name === 'Item') {
                            sibling = parent.parent?.parent?.firstChild ?? null;
                        }

                        if (!sibling) return { from, to, options: [] };
                        const t = context.state.doc.sliceString(
                            sibling.from,
                            sibling.to,
                        );

                        if (!this.tries[t]) return { from, to, options: [] };

                        const v = context.state.doc.sliceString(from, to);
                        options = (await this.tries[t].allWordsWithPrefixFetch(v)).map(
                            (item) => ({
                                label: item.word,
                                type: 'keyword',
                            }),
                        );
                        return { from, to, options };
                    }
                }
            }
        }
        if (node.name === 'Literal') {
            options = [
                {
                    label: 'title',
                    type: 'keyword',
                    info: 'A title for the note',
                },
                {
                    label: 'entries',
                    type: 'keyword',
                    info: 'A list of entries in this note',
                },
            ];

            // Add snippet completions for YAML context
            const snippetCompletions = this.createSnippetCompletions();

            return {
                from,
                to,
                options: [...options, ...snippetCompletions],
                validFor: FIXED_LIST,
            };
        }

        // Default fallback - include snippet completions. Not FIXED_LIST: the next
        // letter can start a key, which completes to more than snippets.
        const snippetCompletions = this.createSnippetCompletions();
        return { from: context.pos, options: snippetCompletions };
    }

    /**
     * Provides autocomplete suggestions based on the cursor context.
     */
    private async provideAutocompleteSuggestions(
        context: AutocompleteContext,
    ): Promise<AutocompleteResult> {
        await this.ready();
        if (!this.entryClasses) return { from: context.pos, options: [] };

        const pos = context.pos;
        const tree = syntaxTree(context.state);
        const node = tree.resolve(pos, -1);

        let options: Array<{ label: string; type: string }> = [];
        let from = node.from;
        let to = node.to;
        let ratchet = false;
        let ratchetValue = false;
        let validFor: RegExp | undefined;

        switch (node.name) {
            // @ts-expect-error intentional fallthrough into CradleLinkType
            case 'CradleLink': {
                if (!node.lastChild || node.lastChild.name === 'CradleLinkType') {
                    to -= 2;
                } else if (node.lastChild.name === 'CradleLinkValue') {
                    to = node.lastChild.to;
                    ratchet = true;
                } else if (node.lastChild.name === 'CradleLinkAlias') {
                    to = node.lastChild.to;
                    ratchet = true;
                    ratchetValue = true;
                }
                from = to;
                // falls through
            }
            // @ts-expect-error intentional fallthrough into CradleLinkValue
            case 'CradleLinkType': {
                if (!ratchet) {
                    options = Object.keys(this.entryClasses).map((item) => ({
                        label: item + (node.nextSibling ? '' : ':'),
                        info: this.entryClasses?.[item]?.description ?? '',
                        type: 'keyword',
                    }));
                    validFor = FIXED_LIST;
                    break;
                }
                // falls through
            }
            // @ts-expect-error intentional fallthrough into CradleLinkAlias
            case 'CradleLinkValue': {
                if (!ratchetValue) {
                    if (!this.tries) return { from: context.pos, options: [] };
                    const sibling =
                        node.name === 'CradleLink' ? node.firstChild : node.prevSibling;
                    if (!sibling) break;
                    const t = context.state.doc.sliceString(sibling.from, sibling.to);

                    if (!this.tries[t]) break;
                    if (t === 'alias') break;

                    const v = context.state.doc.sliceString(from, to);
                    options = (await this.tries[t].allWordsWithPrefixFetch(v)).map(
                        (item) => ({
                            label: item.word,
                            type: 'keyword',
                        }),
                    );
                    break;
                }
                // falls through
            }
            case 'CradleLinkAlias': {
                if (!this.tries) return { from: context.pos, options: [] };
                if (!this.tries['alias']) return { from: context.pos, options: [] };

                const v = context.state.doc.sliceString(from, to);
                options = (await this.tries['alias'].allWordsWithPrefixFetch(v)).map(
                    (item) => ({
                        label: item.word,
                        type: 'keyword',
                    }),
                );
                break;
            }
            case 'Paragraph':
            case 'TableCell':
                return await this.autocompleteForPlainText(context);
        }

        // If no specific options were found, add snippet completions as fallback
        if (options.length === 0) {
            // Outside a link the node can be a whole heading or the document, so
            // complete the word before the cursor instead.
            if (!node.name.startsWith('CradleLink')) {
                // Not in NOT_PROSE text: in code, Enter would take a snippet
                // instead of a new line.
                for (let n: SyntaxNode | null = node; n; n = n.parent)
                    if (NOT_PROSE.has(n.name)) return { from: pos, options: [] };
                const word = context.matchBefore(/\w*/);
                if (word.from === word.to) {
                    if (!context.explicit) return { from: pos, options: [] };
                    // Ctrl-Space on a blank line: not FIXED_LIST, as the first
                    // letter makes it a paragraph, which also completes entry names.
                    return { from: pos, options: this.createSnippetCompletions() };
                }
                return {
                    from: word.from,
                    options: this.createSnippetCompletions(),
                    validFor: FIXED_LIST,
                };
            }
            options = this.createSnippetCompletions();
        }

        return { from, to, options, validFor };
    }

    /*============================================================================
    SHARED TREE TRAVERSAL LOGIC
  =============================================================================*/

    private traverseTreeForSuggestions(
        editor: any,
        start: number,
        end: number,
        processSuggestion: (
            suggestion: LintingSuggestion,
            absoluteStart: number,
            absoluteEnd: number,
        ) => void,
    ): void {
        const text: string = editor.state.doc.toString();
        const tree = fullSyntaxTree(editor.state);

        tree.iterate({
            from: start,
            to: end,
            enter: (syntaxNode: any) => {
                const node = syntaxNode.node;
                const nodeText = text.slice(node.from, node.to);
                if (NOT_PROSE.has(node.name)) return false;
                if (!node.firstChild) {
                    if (!nodeText.trim()) return;

                    // Get all suggestions for the entire node text.
                    const suggestions = this.getSuggestionsForText(nodeText);

                    // Process suggestions
                    for (const s of suggestions) {
                        const absoluteStart = node.from + s.from;
                        const absoluteEnd = absoluteStart + s.match.length;
                        processSuggestion(s, absoluteStart, absoluteEnd);
                    }
                } else if (node.name === 'Paragraph') {
                    if (!nodeText.trim()) return;

                    // Get all suggestions for the entire node text.
                    const suggestions = this.getSuggestionsForText(nodeText);

                    const childRanges: Array<{ from: number; to: number }> = [];
                    let child = node.firstChild;
                    while (child) {
                        childRanges.push({ from: child.from, to: child.to });
                        child = child.nextSibling;
                    }
                    for (const suggestion of suggestions) {
                        const absoluteStart = node.from + suggestion.from;
                        const absoluteEnd = absoluteStart + suggestion.match.length;

                        const liesWithinChild = childRanges.some(
                            (range) =>
                                absoluteStart >= range.from && absoluteEnd <= range.to,
                        );
                        if (liesWithinChild) continue;

                        processSuggestion(suggestion, absoluteStart, absoluteEnd);
                    }
                }
            },
        });
    }

    /*============================================================================
    AUTO-FORMAT LINK METHODS
  =============================================================================*/

    /**
     * The changes that turn plain text in [start, end] into cradle links and date
     * the links that have no date, with their count.
     */
    async autoFormatLinks(
        editor: any,
        start: number,
        end: number,
        onlyTimestamps: boolean,
        timestampDate: Date,
    ): Promise<[number, Array<{ from: number; to: number; insert: string }>]> {
        await this.ready();
        if (!this.entryClasses) return [0, []];

        const changes: Array<{ from: number; to: number; insert: string }> = [];
        const tree = fullSyntaxTree(editor.state);
        const timestamp = format(timestampDate, 'dd-MM-yyyy');

        // First, add timestamps to existing cradle links that don't have them. The
        // tree also enters links that only touch [start, end]: those are left alone.
        tree.iterate({
            from: start,
            to: end,
            enter: (syntaxNode) => {
                const node = syntaxNode.node;
                if (node.name === 'CradleLink') {
                    if (
                        node.from < end &&
                        node.to > start &&
                        node.lastChild &&
                        node.lastChild.name !== 'CradleLinkTimestamp'
                    ) {
                        changes.push({
                            from: node.to,
                            to: node.to,
                            insert: `(${timestamp})`,
                        });
                    }
                    return true;
                }
            },
        });

        if (!onlyTimestamps) {
            const links: Array<{ from: number; to: number; insert: string }> = [];
            this.traverseTreeForSuggestions(
                editor,
                start,
                end,
                (suggestion, absoluteStart, absoluteEnd) => {
                    // The traversal hands over whole paragraphs, so drop matches
                    // outside [start, end].
                    if (absoluteStart < start || absoluteEnd > end) return;
                    links.push({
                        from: absoluteStart,
                        to: absoluteEnd,
                        insert: `[[${suggestion.type}:${suggestion.match}]](${timestamp})`,
                    });
                },
            );
            // A name in more than one entry class is ambiguous: it stays unlinked.
            for (const span of longestMatches(links)) {
                if (span.length === 1) changes.push(...span);
            }
        }
        return [changes.length, changes];
    }

    async artifactsAndEntries(
        editor: any,
        start: number,
        end: number,
    ): Promise<{
        artifacts: Array<{ type: string; value: string }>;
        entities: Array<{ type: string; value: string }>;
    }> {
        await this.ready();
        if (!this.entryClasses) return { artifacts: [], entities: [] };

        const text: string = editor.state.doc.toString();
        const entries: Array<{
            type: string;
            value: string;
            from: number;
            to: number;
        }> = [];
        const tree = fullSyntaxTree(editor.state);

        // Collect all cradle links and classify them as artifacts or entities
        tree.iterate({
            from: 0,
            to: editor.state.doc.length,
            enter: (syntaxNode) => {
                const node = syntaxNode.node;
                if (node.name === 'CradleLink') {
                    const typeNode = node.getChildren('CradleLinkType');
                    const valueNode = node.getChildren('CradleLinkValue');
                    if (!typeNode || !valueNode) return true;

                    const t0 = typeNode[0];
                    const v0 = valueNode[0];
                    if (!t0 || !v0) return true;

                    const type = text.slice(t0.from, t0.to);
                    const value = text.slice(v0.from, v0.to);

                    entries.push({
                        type,
                        value,
                        from: t0.from,
                        to: v0.to,
                    });
                    return true;
                }
            },
        });

        const artifacts: Array<{ type: string; value: string }> = [];
        const entities: Array<{ type: string; value: string }> = [];
        for (const entry of entries) {
            const ec = this.entryClasses[entry.type];
            if (ec?.type === 'entity') {
                entities.push(entry);
            } else {
                if (entry.from < start || entry.to > end) continue;
                artifacts.push(entry);
            }
        }

        return { artifacts, entities };
    }

    /*============================================================================
    LINTING METHODS
  =============================================================================*/

    /**
     * Returns a CodeMirror lint extension that checks for valid cradle links and
     * suggests link formatting.
     */
    lint(): any {
        return linter(async (view) => {
            await this.ready();
            if (!this.entryClasses) return [];

            const diagnostics: Diagnostic[] = [];
            const text = view.state.doc.toString();
            const tree = fullSyntaxTree(view.state);

            // First handle link validation
            tree.iterate({
                from: 0,
                to: view.state.doc.length,
                enter: (syntaxNode) => {
                    const node = syntaxNode.node;
                    if (node.name === 'Frontmatter') {
                        diagnostics.push(...this.lintFrontmatter(node, text));
                        return false;
                    }
                    if (node.name === 'CradleLinkType') {
                        if (!this.entryClasses) return false;

                        const nodeText = text.slice(node.from, node.to);
                        if (!this.entryClasses[nodeText]) {
                            diagnostics.push({
                                from: node.from,
                                to: node.to,
                                severity: 'error',
                                message: `Unknown entry class: ${nodeText}`,
                            });
                        }
                        return false;
                    } else if (node.name === 'CradleLinkValue') {
                        // Validate link value.
                        const sibling = node.prevSibling;
                        if (!sibling) return false;
                        const t = text.slice(sibling.from, sibling.to);
                        const value = text.slice(node.from, node.to);
                        diagnostics.push(
                            ...this.validateLinkValue(t, value, node.from, node.to),
                        );
                        return false;
                    } else if (node.name === 'CradleLink') {
                        return true;
                    } else if (node.name === 'CradleLinkAlias') {
                        return false;
                    }
                },
            });

            const suggestions: Array<{ from: number; to: number; link: string }> = [];
            this.traverseTreeForSuggestions(
                view,
                0,
                view.state.doc.length,
                (suggestion, absoluteStart, absoluteEnd) => {
                    suggestions.push({
                        from: absoluteStart,
                        to: absoluteEnd,
                        link: `[[${suggestion.type}:${suggestion.match}]]`,
                    });
                },
            );
            // Overlaps settled as Auto Link does; a name in several entry classes
            // gets a warning for each, to pick from.
            for (const { from, to, link } of longestMatches(suggestions).flat()) {
                diagnostics.push({
                    from,
                    to,
                    severity: 'warning',
                    message: `Possible link: ${link}`,
                    actions: [
                        {
                            name: 'Link',
                            apply(view, from, to) {
                                view.dispatch({ changes: { from, to, insert: link } });
                            },
                        },
                    ],
                });
            }

            return diagnostics;
        });
    }

    /**
     * Checks the frontmatter's YAML and its `entries`: each key must be an entry
     * class and each value valid for it. Diagnostics mark the key or value.
     * Aliases are refused, as on the backend.
     */
    private lintFrontmatter(frontmatter: SyntaxNode, text: string): Diagnostic[] {
        const yaml = frontmatter.getChild('Stream');
        if (!yaml) return [];
        let parsed: unknown;
        try {
            parsed = loadYaml(text.slice(yaml.from, yaml.to), { maxAliases: 0 });
        } catch (e) {
            const error = e as YAMLException;
            const pos = yaml.from + (error.mark?.position ?? 0);
            const message = error.reason.startsWith('aliases exceeded')
                ? 'Aliases (*name) are not supported in frontmatter'
                : error.reason;
            return [{ from: pos, to: pos, severity: 'error', message }];
        }
        const entries = (parsed as { entries?: unknown } | null)?.entries;
        if (entries == null) return [];

        const document = yaml.getChild('Document');
        const mapping =
            document?.getChild('BlockMapping') ?? document?.getChild('FlowMapping');
        const entriesPair = yamlPairs(mapping, text).find(
            (pair) => pair.key === 'entries',
        );
        const entriesNode = entriesPair?.valueNode;
        if (typeof entries !== 'object' || Array.isArray(entries)) {
            const at = entriesNode ?? entriesPair?.keyNode ?? yaml;
            return [
                {
                    from: at.from,
                    to: at.to,
                    severity: 'error',
                    message: 'entries must map entry classes to values',
                },
            ];
        }

        const diagnostics: Diagnostic[] = [];
        for (const { key: type, keyNode, valueNode } of yamlPairs(entriesNode, text)) {
            const value = (entries as Record<string, unknown>)[type];
            const at = valueNode ?? keyNode;
            if (!this.entryClasses?.[type]) {
                diagnostics.push({
                    from: keyNode.from,
                    to: keyNode.to,
                    severity: 'error',
                    message: `Unknown entry class: ${type}`,
                });
            } else if (Array.isArray(value)) {
                const items = valueNode?.getChildren('Item') ?? [];
                value.forEach((item, index) => {
                    const { from, to } = items[index] ?? at;
                    diagnostics.push(
                        ...this.validateLinkValue(type, String(item), from, to),
                    );
                });
            } else if (typeof value !== 'object') {
                diagnostics.push(
                    ...this.validateLinkValue(type, String(value), at.from, at.to),
                );
            } else {
                diagnostics.push({
                    from: at.from,
                    to: at.to,
                    severity: 'error',
                    message: `Invalid value for ${type}`,
                });
            }
        }
        return diagnostics;
    }

    /**
     * Validates a link value against its corresponding criteria.
     * Returns an array of diagnostics if the value does not match regex or enums.
     */
    private validateLinkValue(
        linkType: string,
        value: string,
        from: number,
        to: number,
    ): Diagnostic[] {
        if (!this.entryClasses) return [];
        const diagnostics: Diagnostic[] = [];

        const criteria = this.entryClasses[linkType];
        if (!criteria) return [];

        if (criteria.regex) {
            const regex = new RegExp(`^(?:${criteria.regex})$`, 'i');
            if (!regex.test(value)) {
                diagnostics.push({
                    from,
                    to,
                    severity: 'error',
                    message: `${value} doesn't match the ${linkType} format`,
                });
            }
        }

        if (criteria.format === 'options' || criteria.type === 'entity') {
            if (!this.tries?.[linkType]?.search(value).found) {
                diagnostics.push({
                    from,
                    to,
                    severity: 'error',
                    message:
                        criteria.type === 'entity'
                            ? `Unknown ${linkType}: ${value}`
                            : `${value} is not an option for ${linkType}`,
                });
            }
        }

        return diagnostics;
    }

    /*============================================================================
    MARKDOWN LANGUAGE INTEGRATION
  =============================================================================*/

    static extension(): MarkdownExtension {
        const CradleLinkExtension = {
            defineNodes: [
                {
                    name: 'CradleLink',
                    style: [],
                    children: [
                        { name: 'CradleLinkPrefix' },
                        { name: 'CradleLinkType' },
                        { name: 'CradleLinkValue' },
                        { name: 'CradleLinkAlias' },
                        { name: 'CradleLinkTimestamp' },
                    ],
                },
                { name: 'CradleLinkPrefix', style: [] },
                { name: 'CradleLinkType', style: [] },
                { name: 'CradleLinkValue', style: [] },
                { name: 'CradleLinkAlias', style: [] },
                { name: 'CradleLinkTimestamp', style: [] },
            ],
            parseInline: [
                {
                    name: 'CradleLink',
                    before: 'Link',
                    parse(cx, next, pos) {
                        // Check for optional "~" prefix before "[["
                        let hasPrefix = false;
                        let linkStart = pos;

                        if (next === 126) {
                            // 126 is "~"
                            hasPrefix = true;
                            linkStart = pos + 1;
                            next = cx.char(linkStart);
                        }

                        // Check for opening "[["
                        if (next !== 91 || cx.char(linkStart + 1) !== 91) return -1;
                        const start = linkStart + 2;
                        let end = start;

                        // Find the closing "]]"
                        while (end < cx.end) {
                            if (cx.char(end) === 93 && cx.char(end + 1) === 93) break;
                            end++;
                        }
                        if (end >= cx.end) return -1;

                        // Parse the link content
                        let content = '';
                        for (let i = start; i < end; i++) {
                            content += String.fromCharCode(cx.char(i));
                        }

                        // Split into type, value and alias. Each part's node covers
                        // its text without the surrounding spaces, which the backend
                        // ignores.
                        const trimmedSpan = (
                            from: number,
                            to: number,
                        ): [number, number] => {
                            const part = content.slice(from - start, to - start);
                            const lead = part.length - part.trimStart().length;
                            return [from + lead, from + lead + part.trim().length];
                        };
                        const colonIndex = content.indexOf(':');
                        const typeEnd = colonIndex === -1 ? end : start + colonIndex;
                        let valueSpan: [number, number] | null = null;
                        let aliasSpan: [number, number] | null = null;
                        if (colonIndex !== -1) {
                            const remainder = content.slice(colonIndex + 1);

                            // Find unescaped pipe character
                            let pipeIndex = -1;
                            for (let i = 0; i < remainder.length; i++) {
                                if (
                                    remainder[i] === '|' &&
                                    (i === 0 || remainder[i - 1] !== '\\')
                                ) {
                                    pipeIndex = i;
                                    break;
                                }
                            }

                            const valueFrom = typeEnd + 1;
                            if (pipeIndex === -1) {
                                valueSpan = trimmedSpan(valueFrom, end);
                            } else {
                                valueSpan = trimmedSpan(
                                    valueFrom,
                                    valueFrom + pipeIndex,
                                );
                                aliasSpan = trimmedSpan(valueFrom + pipeIndex + 1, end);
                            }
                        }

                        // The link's parts; the link node is made last, once its end
                        // (past a date, if one follows) is known.
                        const children: MarkdownElement[] = [];
                        if (hasPrefix) {
                            children.push(cx.elt('CradleLinkPrefix', pos, pos + 1));
                        }
                        const [typeFrom, typeTo] = trimmedSpan(start, typeEnd);
                        children.push(cx.elt('CradleLinkType', typeFrom, typeTo));
                        if (valueSpan) {
                            children.push(cx.elt('CradleLinkValue', ...valueSpan));
                        }
                        if (aliasSpan) {
                            children.push(cx.elt('CradleLinkAlias', ...aliasSpan));
                        }
                        let linkEnd = end + 2;

                        // Look for timestamp after ]]
                        let timestampStart = end + 2;
                        while (
                            timestampStart < cx.end &&
                            cx.char(timestampStart) === 32
                        )
                            timestampStart++; // Skip spaces

                        if (cx.char(timestampStart) === 40) {
                            // Found opening parenthesis
                            let timestampEnd = timestampStart + 1;
                            while (
                                timestampEnd < cx.end &&
                                cx.char(timestampEnd) !== 41
                            )
                                timestampEnd++;

                            if (timestampEnd < cx.end) {
                                let timestamp = '';
                                for (
                                    let i = timestampStart + 1;
                                    i < timestampEnd;
                                    i++
                                ) {
                                    timestamp += String.fromCharCode(cx.char(i));
                                }

                                // Add timestamp node if valid format
                                const timeRegex =
                                    /^(?:(\d{2}:\d{2}\s+))?\d{2}-\d{2}-\d{4}$/;
                                if (timeRegex.test(timestamp)) {
                                    linkEnd = timestampEnd + 1;
                                    children.push(
                                        cx.elt(
                                            'CradleLinkTimestamp',
                                            timestampStart,
                                            linkEnd,
                                        ),
                                    );
                                }
                            }
                        }

                        return cx.addElement(
                            cx.elt('CradleLink', pos, linkEnd, children),
                        );
                    },
                },
            ],
        };

        return CradleLinkExtension as any;
    }

    /**
     * Creates a cradle markdown language with support for [[type:value|alias]] links.
     */
    markdown(config: MarkdownLanguageConfig): LanguageSupport {
        return yamlFrontmatter({
            content: markdown({
                base: config.base,
                codeLanguages: config.codeLanguages || [],
                extensions: [CradleEditor.extension(), ...(config.extensions || [])],
            }),
        });
    }

    public static clearCache() {
        CradleEditor.entryClassesPromise = null;
        CradleEditor.cachedEntryClasses = null;
        CradleEditor.triesPromise = null;
        CradleEditor.cachedTries = null;
        CradleEditor.cachedBigTrie = null;
    }
}
