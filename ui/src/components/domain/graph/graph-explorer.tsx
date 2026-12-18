import {
    ResizableHandle,
    ResizablePanel,
    ResizablePanelGroup,
} from '@/components/ui/resizable';
import { logger } from '@/lib/logger';
import { cn } from '@/lib/utils';
import {
    ComponentType,
    Suspense,
    useCallback,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { usePanelRef } from 'react-resizable-panels';
import Graph, { type GraphSigma } from './graph';
import { DEFAULT_GRAPH_CONFIG, type GraphConfig, isLargeGraph } from './graph-config';
import { filterGraph, type GraphEdge, type Node } from './graph-filter-utils';
import GraphQuery from './graph-query';

interface FetchProgress {
    currentPage: number;
    totalPages: number;
    isPaused: boolean;
}

interface FetchControls {
    pause: () => void;
    resume: () => void;
}

interface SearchComponentProps {
    addEdges: (edges: GraphEdge[]) => void;
    addNodes: (nodes: Node[]) => void;
    onLoadingChange?: (isLoading: boolean) => void;
    onFetchProgressChange?: (progress: FetchProgress | null) => void;
    onFetchControlsReady?: (controls: FetchControls) => void;
}

interface GraphExplorerProps {
    GraphSearchComponent: ComponentType<SearchComponentProps>;
}

const edgeId = (edge: GraphEdge) => `${edge.src}-${edge.dst}`;

export default function GraphExplorer({ GraphSearchComponent }: GraphExplorerProps) {
    const [nodes, setNodes] = useState<Node[]>([]);
    const [edges, setEdges] = useState<GraphEdge[]>([]);
    const [disabledTypes, setDisabledTypes] = useState<Set<string>>(new Set());
    const [entryGraphColors, setEntryGraphColors] = useState<Record<string, string>>(
        {},
    );
    const [config, setConfig] = useState<GraphConfig>(DEFAULT_GRAPH_CONFIG);
    const [selectedNodes, setSelectedNodes] = useState<Set<Node>>(new Set());
    const [activePanel, setActivePanel] = useState<
        'explorer' | 'display' | 'filters' | null
    >(null);
    const [isLoading, setIsLoading] = useState(true);
    const [fetchProgress, setFetchProgress] = useState<FetchProgress | null>(null);
    const [fetchControls, setFetchControls] = useState<FetchControls | null>(null);
    const sigmaRef = useRef<GraphSigma | null>(null);
    const queryPanelRef = usePanelRef();

    const handleLoadingChange = useCallback((loading: boolean) => {
        setIsLoading(loading);
    }, []);

    const handleFetchProgressChange = useCallback((progress: FetchProgress | null) => {
        setFetchProgress(progress);
    }, []);

    const handleFetchControlsReady = useCallback((controls: FetchControls) => {
        setFetchControls(controls);
    }, []);

    // Maintain sets for tracking existing IDs
    const [nodeIds, setNodeIds] = useState<Set<string>>(new Set());
    const [edgeIds, setEdgeIds] = useState<Set<string>>(new Set());

    /**
     * Add nodes and edges atomically to prevent race conditions.
     * This ensures edges are only added after their corresponding nodes exist.
     */
    const addNodesAndEdges = (
        newNodes: Node[] | Node,
        newEdges: GraphEdge[] | GraphEdge,
    ) => {
        const nodesToProcess = Array.isArray(newNodes) ? newNodes : [newNodes];
        const edgesToProcess = Array.isArray(newEdges) ? newEdges : [newEdges];

        // Filter valid nodes
        const nodesToAdd = nodesToProcess.filter((node) => {
            if (!node.id) {
                logger.warn('Skipping graph node without id', { node });
                return false;
            }
            return !nodeIds.has(node.id);
        });

        // Create a set of all node IDs (existing + new)
        const allNodeIds = new Set([...nodeIds, ...nodesToAdd.map((n) => n.id)]);

        // Filter valid edges (must reference existing or new nodes)
        const edgesToAdd = edgesToProcess.filter((edge) => {
            // Check for duplicates
            if (edgeIds.has(edgeId(edge))) {
                return false;
            }

            // Convert edge src/dst to strings for comparison (nodes have string IDs)
            const srcStr = String(edge.src);
            const dstStr = String(edge.dst);

            // Validate that both source and destination nodes exist or will exist
            const srcExists = allNodeIds.has(srcStr);
            const dstExists = allNodeIds.has(dstStr);

            if (!srcExists || !dstExists) {
                logger.warn('Skipping graph edge with unknown endpoint', {
                    src: edge.src,
                    dst: edge.dst,
                    srcExists,
                    dstExists,
                    availableNodeIds: Array.from(allNodeIds),
                });
                return false;
            }

            return true;
        });

        // Update all state atomically
        if (nodesToAdd.length > 0 || edgesToAdd.length > 0) {
            if (nodesToAdd.length > 0) {
                setNodes((prevNodes) => [...prevNodes, ...nodesToAdd]);
                setNodeIds((prevIds) => {
                    const newIds = new Set(prevIds);
                    nodesToAdd.forEach((node) => newIds.add(node.id));
                    return newIds;
                });
                setEntryGraphColors((prevColors) => {
                    const newColors = { ...prevColors };
                    nodesToAdd.forEach((node) => {
                        if (node.subtype && node.color && !newColors[node.subtype]) {
                            newColors[node.subtype] = node.color;
                        }
                    });
                    return newColors;
                });
            }

            if (edgesToAdd.length > 0) {
                setEdges((prevEdges) => [...prevEdges, ...edgesToAdd]);
                setEdgeIds((prevIds) => {
                    const newIds = new Set(prevIds);
                    edgesToAdd.forEach((edge) => newIds.add(edgeId(edge)));
                    return newIds;
                });
            }
        }
    };

    const addNodes = (newNodes: Node[] | Node) => {
        const nodesToProcess = Array.isArray(newNodes) ? newNodes : [newNodes];
        addNodesAndEdges(nodesToProcess, []);
    };

    const addEdges = (newEdges: GraphEdge[] | GraphEdge) => {
        const edgesToProcess = Array.isArray(newEdges) ? newEdges : [newEdges];
        addNodesAndEdges([], edgesToProcess);
    };

    /**
     * Add both nodes and edges together atomically.
     * This is the preferred method when you have both nodes and edges to add.
     */
    const addBoth = (newNodes: Node[] | Node, newEdges: GraphEdge[] | GraphEdge) => {
        const nodesToProcess = Array.isArray(newNodes) ? newNodes : [newNodes];
        const edgesToProcess = Array.isArray(newEdges) ? newEdges : [newEdges];
        addNodesAndEdges(nodesToProcess, edgesToProcess);
    };

    // Links as the graph takes them, made again only when the links change, not on every filter change.
    const links = useMemo(
        () =>
            edges.map((edge) => ({
                ...edge,
                source: edge.src.toString(),
                target: edge.dst.toString(),
            })),
        [edges],
    );

    // The graph keeps all nodes and links and hides what the filters leave out (hiddenNodeIds); the panels list
    // only what is shown.
    const { nodes: filteredNodes, edges: filteredEdges } = useMemo(
        () => filterGraph(nodes, links, disabledTypes),
        [nodes, links, disabledTypes],
    );
    const hiddenNodeIds = useMemo(() => {
        if (filteredNodes.length === nodes.length) return undefined;
        const shown = new Set(filteredNodes.map((node) => node.id));
        return new Set(
            nodes.filter((node) => !shown.has(node.id)).map((node) => node.id),
        );
    }, [nodes, filteredNodes]);

    const graphQueryProps = {
        selectedEntries: selectedNodes,
        setSelectedEntries: setSelectedNodes,
        config,
        setConfig,
        large: isLargeGraph(nodes.length, links.length),
        SearchComponent: GraphSearchComponent,
        entryGraphColors,
        disabledTypes,
        setDisabledTypes,
        addNodes,
        addEdges,
        addBoth,
        nodes: filteredNodes,
        edges: filteredEdges,
        activePanel: (activePanel ?? 'explorer') as 'explorer' | 'display' | 'filters',
        onClosePanel: () => setActivePanel(null),
        sigmaRef,
        onLoadingChange: handleLoadingChange,
        onFetchProgressChange: handleFetchProgressChange,
        onFetchControlsReady: handleFetchControlsReady,
    };

    useLayoutEffect(() => {
        const panel = queryPanelRef.current;
        if (!panel) return;
        if (activePanel) {
            panel.expand();
        } else {
            panel.collapse();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- queryPanelRef is stable; only sync when activePanel changes
    }, [activePanel]);

    return (
        <div className='w-full h-full overflow-y-hidden relative'>
            <ResizablePanelGroup
                orientation='horizontal'
                defaultLayout={{
                    'graph-explorer-query': 0,
                    'graph-explorer-main': 100,
                }}
            >
                <ResizablePanel
                    id='graph-explorer-query'
                    panelRef={queryPanelRef}
                    minSize='20%'
                    maxSize='50%'
                    collapsible
                    collapsedSize='0%'
                >
                    <div className='h-full min-h-0 overflow-hidden'>
                        <Suspense fallback={null}>
                            <GraphQuery {...graphQueryProps} />
                        </Suspense>
                    </div>
                </ResizablePanel>
                <ResizableHandle
                    disabled={!activePanel}
                    className={cn(
                        'w-[2px] bg-card border-x border-border hover:bg-primary hover:bg-opacity-50 transition-colors',
                        !activePanel &&
                            'pointer-events-none opacity-0 w-0 min-w-0 border-0 p-0',
                    )}
                />
                <ResizablePanel id='graph-explorer-main' minSize='50%'>
                    <div className='relative h-full'>
                        <Graph
                            selectedNodes={selectedNodes}
                            setSelectedNodes={setSelectedNodes}
                            onClearGraph={() => {
                                setNodes([]);
                                setEdges([]);
                                setNodeIds(new Set());
                                setEdgeIds(new Set());
                                setEntryGraphColors({});
                            }}
                            config={config}
                            nodes={nodes}
                            edges={links}
                            hiddenNodeIds={hiddenNodeIds}
                            activePanel={activePanel}
                            onTogglePanel={(panel) =>
                                setActivePanel(activePanel === panel ? null : panel)
                            }
                            sigmaRef={sigmaRef}
                            isLoading={isLoading}
                            fetchProgress={fetchProgress}
                            fetchControls={fetchControls}
                        />
                    </div>
                </ResizablePanel>
            </ResizablePanelGroup>
        </div>
    );
}
