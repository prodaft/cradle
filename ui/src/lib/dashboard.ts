/**
 * Dashboard entry structure
 * Matches OptimizedEntryResponse fields used for navigation
 */
interface DashboardEntry {
    name: string;
    subtype?: string; // Optional to match API response
    type?: string;
}

interface TreeNode {
    [key: string]: TreeNode;
}

export class SubtypeHierarchy {
    private tree: TreeNode;
    private pathsMap: Record<string, boolean>;

    constructor(paths: string[]) {
        this.tree = {};
        this.pathsMap = {};

        for (const path of paths) {
            this.pathsMap[path] = true;

            path.split('/').reduce((acc, cur) => {
                const next = acc[cur] ?? (acc[cur] = {});
                return next;
            }, this.tree);
        }
    }

    convert<T>(
        node_callback: (value: string, children: T[], childPaths: string[]) => T,
        leaf_callback: (value: string, path: string) => T,
    ): T[] {
        const traverse = (value: string, children: TreeNode, path: string): T => {
            if (Object.keys(children).length === 0) {
                return leaf_callback(value, path);
            }

            const childResults: T[] = [];

            const childPaths = this.collectChildPaths(path + value + '/', children);

            const sortedKeys = Object.keys(children).sort((a, b) => {
                const ca = children[a];
                const cb = children[b];
                if (!ca || !cb) return 0;
                return this.getDepth(ca) - this.getDepth(cb);
            });

            for (const key of sortedKeys) {
                const child = children[key];
                if (!child) continue;
                childResults.push(traverse(key, child, path + value + '/'));
            }

            return node_callback(value, childResults, childPaths);
        };

        const sortedKeys = Object.keys(this.tree).sort((a, b) => {
            const ta = this.tree[a];
            const tb = this.tree[b];
            if (!ta || !tb) return 0;
            return this.getDepth(ta) - this.getDepth(tb);
        });

        return sortedKeys.flatMap((key) => {
            const node = this.tree[key];
            return node !== undefined ? [traverse(key, node, '')] : [];
        });
    }

    private collectChildPaths(currentPath: string, node: TreeNode): string[] {
        const paths: string[] = [];

        const collectPaths = (nodePath: string, subNode: TreeNode): void => {
            // Check if this is a valid path in our original data
            if (this.pathsMap[nodePath.slice(0, -1)]) {
                paths.push(nodePath.slice(0, -1)); // Remove trailing slash
            }

            for (const key of Object.keys(subNode)) {
                const child = subNode[key];
                if (child) {
                    collectPaths(nodePath + key + '/', child);
                }
            }
        };

        collectPaths(currentPath, node);
        return paths;
    }

    private getDepth(node: TreeNode): number {
        if (Object.keys(node).length === 0) {
            return 0;
        }
        return (
            1 + Math.max(...Object.values(node).map((child) => this.getDepth(child)))
        );
    }
}

/** Dashboard subtype for files; the name segment starts with the file id. */
export const FILE_DASHBOARD_SUBTYPE = 'file';

export const createDashboardLink = (entry: DashboardEntry | null): string => {
    if (!entry) {
        return '/not-found';
    }

    const { name, subtype } = entry;

    if (!name || !subtype) {
        return '/not-found';
    }

    return `/dashboards/${encodeURIComponent(subtype)}/${encodeURIComponent(name)}`;
};

export const truncateText = (
    text: string | null | undefined,
    maxLength: number,
    defaultText: string = '-',
): string => {
    if (!text) {
        return defaultText;
    }

    if (text.length <= maxLength) {
        return text;
    }

    return text.slice(0, maxLength) + '...';
};
