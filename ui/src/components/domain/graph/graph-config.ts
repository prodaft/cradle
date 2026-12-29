/** The display panel's settings (see GraphSettings), as the graph explorer keeps them. */
export interface GraphConfig {
    nodeRadiusCoefficient: number;
    linkWidthCoefficient: number;
    showLinks: boolean;
    curvedLinks: boolean;
    simulationGravity: number;
    simulationRepulsion: number;
    simulationFriction: number;
}

export const DEFAULT_GRAPH_CONFIG: GraphConfig = {
    nodeRadiusCoefficient: 1,
    linkWidthCoefficient: 1,
    showLinks: true,
    curvedLinks: false,
    simulationGravity: 0.15,
    simulationRepulsion: 0,
    simulationFriction: 0.75,
};

/**
 * Graphs with this many links or nodes are large: map-like sizes (see MAP_SIZES in graph.tsx), and Link Width applied
 * only once its slider is let go, as it redraws every link. The node count matters on its own: a few thousand nodes
 * drawn at a fixed pixel size merge into blobs at the full view however few links they have. With this many links,
 * links are also drawn faint and can't be hovered or clicked (see denseLinks in graph.tsx).
 */
export const LARGE_GRAPH_EDGES = 5000;
const LARGE_GRAPH_NODES = 1000;

export function isLargeGraph(nodeCount: number, linkCount: number): boolean {
    return linkCount >= LARGE_GRAPH_EDGES || nodeCount >= LARGE_GRAPH_NODES;
}
