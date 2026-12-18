import type { components } from '@services/openapi/schema';
import { graphColors } from './graph-colors';

export type GraphEdge = components['schemas']['GraphEdge'];

export interface Node {
    id: string;
    label?: string;
    color?: string;
    degree?: number;
    type?: string;
    [key: string]: any;
}

export interface Edge {
    source: string;
    target: string;
}

/** The entries of a graph response as graph nodes, coloured by subtype (see graphColors). */
export function graphNodes(graph: components['schemas']['SubGraph']): Node[] {
    const colors = graphColors(graph.colors);
    return graph.nodes.map((entry) => ({
        id: String(entry.id),
        degree: entry.degree,
        type: entry.type,
        subtype: entry.subtype,
        name: entry.name,
        noteId: entry.note_id ?? undefined,
        label:
            entry.subtype === 'note'
                ? `note: ${entry.name || 'untitled'}`
                : `${entry.subtype}: ${entry.name || entry.id}`,
        color: colors[entry.subtype] || 'var(--color-primary)',
    }));
}

/**
 * Filters nodes based on disabled types
 * @param nodes - All nodes in the graph
 * @param disabledTypes - Set of disabled node types
 * @returns Filtered nodes
 */
function filterNodes<T extends Node>(nodes: T[], disabledTypes: Set<string>): T[] {
    if (!disabledTypes || disabledTypes.size === 0) {
        return nodes;
    }

    return nodes.filter((node) => {
        if (!node.subtype) return true;
        return !disabledTypes.has(node.subtype);
    });
}

/**
 * Filters edges based on disabled types and available nodes
 * @param edges - All edges in the graph
 * @param filteredNodes - Filtered nodes array
 * @returns Filtered edges
 */
function filterEdges<T extends Node, E extends GraphEdge>(
    edges: E[],
    filteredNodes: T[],
): E[] {
    if (!filteredNodes || filteredNodes.length === 0) {
        return [];
    }

    // Create a set of visible node IDs for quick lookup
    const visibleNodeIds = new Set(filteredNodes.map((node) => node.id));

    // Only keep edges where both source and target nodes are visible
    return edges.filter((edge) => {
        return (
            visibleNodeIds.has(String(edge.src)) && visibleNodeIds.has(String(edge.dst))
        );
    });
}

/**
 * Filters both nodes and edges based on disabled types. When a type is hidden, nodes left without any link are
 * hidden too.
 * @param nodes - All nodes in the graph
 * @param edges - All edges in the graph
 * @param disabledTypes - Set of disabled node types
 * @returns Object containing filtered nodes and edges
 */
export function filterGraph<T extends Node, E extends GraphEdge>(
    nodes: T[],
    edges: E[],
    disabledTypes: Set<string>,
): { nodes: T[]; edges: E[] } {
    const filteredNodes = filterNodes(nodes, disabledTypes);
    const filteredEdges = filterEdges(edges, filteredNodes);
    if (filteredNodes.length === nodes.length) {
        return { nodes: filteredNodes, edges: filteredEdges };
    }

    const linked = new Set<string>();
    for (const edge of filteredEdges) {
        linked.add(String(edge.src));
        linked.add(String(edge.dst));
    }
    return {
        nodes: filteredNodes.filter((node) => linked.has(node.id)),
        edges: filteredEdges,
    };
}
