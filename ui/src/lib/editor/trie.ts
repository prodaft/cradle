class TrieNode<T = any> {
    children: { [key: string]: TrieNode<T> };
    eow: boolean;
    data?: T;
    isFullyFetched: boolean; // Indicates if all children of this node have been fetched

    constructor() {
        this.children = {};
        this.eow = false; // End of Word
        this.data = undefined;
        this.isFullyFetched = false;
    }
}

export class DynamicTrie {
    root: TrieNode<string[]>;
    defaultType: string; // Type of every word merged from fetched tries, which carry no types
    fetchFunction: null | ((prefix: string) => Promise<{ [key: string]: any }>);
    minQueryLength: number; // Minimum query length before fetching

    /**
     * Creates a new DynamicTrie with a function to fetch serialized tries.
     * @param fetchFunction Function that accepts a prefix and returns a Promise of serialized trie data
     * @param minQueryLength Minimum length of query before fetching (default: 0, -1 for never fetch)
     */
    constructor(
        fetchFunction: null | ((prefix: string) => Promise<{ [key: string]: any }>),
        defaultType: string,
        minQueryLength: number = 0,
    ) {
        this.root = new TrieNode<string[]>();
        this.fetchFunction = fetchFunction;
        this.defaultType = defaultType;
        this.minQueryLength = minQueryLength;
    }

    /**
     * Merges another DynamicTrie instance into this trie
     * @param otherTrie The DynamicTrie to merge into this one
     * @returns The current trie instance (for chaining)
     */
    merge(otherTrie: DynamicTrie): DynamicTrie {
        this.mergeTrieNodes(this.root, otherTrie.root);
        return this;
    }

    private mergeTrieNodes(
        targetNode: TrieNode<string[]>,
        sourceNode: TrieNode<string[]>,
    ): void {
        if (sourceNode.eow) {
            targetNode.eow = true;

            if (sourceNode.data) {
                if (targetNode.data) {
                    targetNode.data = [
                        ...new Set([...targetNode.data, ...sourceNode.data]),
                    ];
                } else {
                    targetNode.data = [...sourceNode.data];
                }
            }
        }

        if (sourceNode.isFullyFetched) {
            targetNode.isFullyFetched = true;
        }

        for (const [char, sourceChildNode] of Object.entries(sourceNode.children)) {
            if (!targetNode.children[char]) {
                targetNode.children[char] = new TrieNode<string[]>();
            }

            this.mergeTrieNodes(targetNode.children[char], sourceChildNode);
        }
    }

    public mergeTrie(prefix: string, serializedTrie: { [key: string]: any }): void {
        let currentNode = this.root;

        for (const char of prefix) {
            if (!currentNode.children[char]) {
                currentNode.children[char] = new TrieNode<string[]>();
            }
            currentNode = currentNode.children[char];
        }

        this.mergeNode(currentNode, serializedTrie);
        currentNode.isFullyFetched = true;
    }

    private mergeNode(
        targetNode: TrieNode<string[]>,
        serializedData: { [key: string]: any },
    ): void {
        targetNode.isFullyFetched = true;

        if (serializedData.eow) {
            targetNode.eow = true;
            targetNode.data = targetNode.data
                ? [...new Set([...targetNode.data, this.defaultType])]
                : [this.defaultType];
        }

        if (serializedData.c) {
            for (const [char, childData] of Object.entries(serializedData.c)) {
                if (!targetNode.children[char]) {
                    targetNode.children[char] = new TrieNode<string[]>();
                }
                this.mergeNode(
                    targetNode.children[char],
                    childData as { [key: string]: any },
                );
            }
        }
    }

    private shouldFetch(prefix: string): boolean {
        if (this.minQueryLength === -1) {
            return false;
        }

        return prefix.length >= this.minQueryLength;
    }

    private async ensurePrefix(prefix: string): Promise<void> {
        if (!this.fetchFunction || !this.shouldFetch(prefix)) {
            return;
        }

        let currentNode = this.root;

        for (const char of prefix) {
            // If we don't have this character path, we need to fetch from here
            if (!currentNode.children[char]) {
                break;
            }

            currentNode = currentNode.children[char];
        }

        if (currentNode.isFullyFetched) {
            return;
        }

        try {
            const serializedData = await this.fetchFunction(prefix);
            this.mergeTrie(prefix, serializedData);
        } catch (error) {
            console.error(`Failed to fetch data for prefix "${prefix}":`, error);
        }
    }

    search(word: string): { found: boolean; types?: string[] } {
        let currentNode = this.root;
        for (const char of word) {
            if (!currentNode.children[char]) {
                return { found: false };
            }
            currentNode = currentNode.children[char];
        }

        return { found: currentNode.eow, types: currentNode.data };
    }

    async allWordsWithPrefixFetch(
        prefix: string,
    ): Promise<{ word: string; types: string[] }[]> {
        await this.ensurePrefix(prefix);
        return this.allWordsWithPrefix(prefix);
    }

    allWordsWithPrefix(prefix: string): { word: string; types: string[] }[] {
        let currentNode = this.root;
        for (const char of prefix) {
            if (!currentNode.children[char]) {
                return [];
            }
            currentNode = currentNode.children[char];
        }

        const collectWords = (
            node: TrieNode<string[]>,
            currentPrefix: string,
            results: { word: string; types: string[] }[],
        ) => {
            if (node.eow && node.data) {
                results.push({ word: currentPrefix, types: node.data });
            }

            for (const [char, childNode] of Object.entries(node.children)) {
                collectWords(childNode, currentPrefix + char, results);
            }
        };

        const words: { word: string; types: string[] }[] = [];
        collectWords(currentNode, prefix, words);
        return words;
    }
}
