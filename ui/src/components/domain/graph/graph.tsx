import { TooltipHint } from '@/components/custom/tooltip';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Spinner } from '@/components/ui/spinner';
import { logger } from '@/lib/logger';
import { FunnelIcon, GearIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import {
    ControlsContainer,
    SigmaContainer,
    useCamera,
    useFullScreen,
    useLoadGraph,
    useRegisterEvents,
    useSigma,
} from '@react-sigma/core';
import '@react-sigma/core/lib/style.css';
import { useWorkerLayoutForceAtlas2 } from '@react-sigma/layout-forceatlas2';
import { MiniMap } from '@react-sigma/minimap';
import { MultiDirectedGraph } from 'graphology';
import type { ForceAtlas2LayoutParameters } from 'graphology-layout-forceatlas2';
import type { Attributes } from 'graphology-types';
import { useTheme } from 'next-themes';
import {
    createContext,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type CSSProperties,
    type ReactNode,
    type RefObject,
} from 'react';
import {
    AiFillPauseCircle,
    AiFillPlayCircle,
    AiOutlineFullscreen,
    AiOutlineFullscreenExit,
    AiOutlineZoomIn,
    AiOutlineZoomOut,
} from 'react-icons/ai';
import { MdFilterCenterFocus } from 'react-icons/md';
import type Sigma from 'sigma';
import { pathCurved, pathLine } from 'sigma/rendering';
import type { SigmaOptions } from 'sigma/types';
import { Edge, Node } from './graph-filter-utils';
import { entityLayout } from './graph-layout';

interface GraphConfig {
    nodeRadiusCoefficient?: number;
    linkWidthCoefficient?: number;
    showLinks?: boolean;
    curvedLinks?: boolean;
    simulationGravity?: number;
    simulationRepulsion?: number;
    simulationLinkSpring?: number;
    simulationLinkDistance?: number;
    simulationFriction?: number;
    simulationCluster?: number;
}

interface FetchProgress {
    currentPage: number;
    totalPages: number;
    isPaused: boolean;
}

interface FetchControls {
    pause: () => void;
    resume: () => void;
}

interface GraphViewerProps {
    selectedNodes: Set<Node>;
    setSelectedNodes: (nodes: Set<Node>) => void;
    config?: GraphConfig;
    nodes?: Node[];
    edges?: Edge[];
    onClearGraph?: () => void;
    activePanel?: 'explorer' | 'display' | 'filters' | null;
    onTogglePanel?: (panel: 'explorer' | 'display' | 'filters') => void;
    sigmaRef?: RefObject<GraphSigma | null>;
    isLoading?: boolean;
    fetchProgress?: FetchProgress | null;
    fetchControls?: FetchControls | null;
}

interface LayoutContextValue {
    stop: () => void;
    start: () => void;
    isRunning: boolean;
}

const LayoutContext = createContext<LayoutContextValue | null>(null);

function buildForceAtlas2Params(
    config: GraphConfig,
    nodeCount: number,
    large: boolean,
): ForceAtlas2LayoutParameters {
    const friction = config.simulationFriction ?? 0.75;
    const repulsion = config.simulationRepulsion ?? 0;
    const gravity = config.simulationGravity ?? 0.15;
    const linkSpring = config.simulationLinkSpring ?? 0.6;
    const linkDistance = config.simulationLinkDistance ?? 16;

    const linkTightness = Math.sqrt(Math.min(24, Math.max(4, linkDistance)) / 16);
    const cluster = config.simulationCluster ?? 0.1;
    const clusterScale = 1 + cluster * 0.35;

    return {
        settings: {
            slowDown: 2.4 + friction * 12,
            scalingRatio: 2 + repulsion * 4 * linkTightness * clusterScale,
            gravity: gravity * 0.07,
            outboundAttractionDistribution: false,
            linLogMode: true,
            barnesHutOptimize: nodeCount >= 80,
            barnesHutTheta: 0.85,
            adjustSizes: large,
            edgeWeightInfluence: Math.max(0.2, Math.min(2, 0.45 + linkSpring * 0.75)),
        },
    };
}

interface SigmaGraphBindingsProps {
    validNodes: Node[];
    linksData: Edge[];
    idToNode: Map<string, Node>;
    config: GraphConfig;
    selectedNodes: Set<Node>;
    setSelectedNodes: (nodes: Set<Node>) => void;
    onTogglePanel?: (panel: 'explorer' | 'display' | 'filters') => void;
    activePanel: 'explorer' | 'display' | 'filters' | null;
}

// Sigma's WebGL color parser only understands hex/rgb()/named colors (anything
// else renders black), so CSS colors (var(), oklch, ...) are resolved to rgba.
let colorCtx: CanvasRenderingContext2D | null = null;
function toSigmaColor(color: string): string {
    const probe = document.createElement('span');
    probe.style.color = color;
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    colorCtx ??= document
        .createElement('canvas')
        .getContext('2d', { willReadFrequently: true });
    if (!colorCtx) return computed;
    colorCtx.clearRect(0, 0, 1, 1);
    colorCtx.fillStyle = computed;
    colorCtx.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0, a = 255] = colorCtx.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
}

/** `Node.type` of entities (the compressed entry tree's key for them); artifacts are `'artifacts'`. */
const ENTITY_TYPE = 'entities';

/**
 * Graphs with this many links or nodes are large: map-like sizes (see sizeSettings) and no minimap. The node count
 * matters on its own: a few thousand nodes drawn at a fixed pixel size merge into blobs at the full view however few
 * links they have.
 */
const LARGE_GRAPH_EDGES = 5000;
const LARGE_GRAPH_NODES = 1000;

/**
 * `color` mixed into `background` at `weight` (0 to 1), as a solid colour. Looks the same as sigma's `opacity` style,
 * which was slower to apply when hovering a large graph.
 */
function fade(color: string, background: string, weight: number): string {
    const channels = (rgba: string) =>
        (rgba.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const [r = 0, g = 0, b = 0] = channels(color);
    const [br = 0, bg = 0, bb = 0] = channels(background);
    const mix = (c: number, base: number) => Math.round(base + (c - base) * weight);
    return `rgba(${mix(r, br)}, ${mix(g, bg)}, ${mix(b, bb)}, 1)`;
}

/**
 * Radius of a node with `degree` links: hubs stand out, leaves stay small. In pixels on small graphs, in layout units
 * on large ones (see sizeSettings).
 */
function nodeSize(degree: number | undefined): number {
    return Math.min(20, 2 + 2 * Math.log2(1 + (degree ?? 1)));
}

/** Link thickness: a fraction of the smallest node, never thinner than sigma's minEdgeThickness. */
const EDGE_SIZE = 0.15;

/** How far a curved link bends away from the straight line, as a fraction of its length. */
const EDGE_CURVATURE = 0.25;

/**
 * On large graphs sizes are in layout units and scale exactly with the zoom, like objects on a map: ForceAtlas2 keeps
 * nodes apart by their sizes (adjustSizes), so nodes apart at one zoom level stay apart at all of them, and zooming
 * into a dense cluster spreads it out. Small graphs keep sigma's defaults (sizes in pixels, growing slowly with the
 * zoom): fitted to the screen, their few nodes would otherwise be drawn huge.
 */
function sizeSettings(large: boolean) {
    return large
        ? {
              itemSizesReference: 'positions' as const,
              zoomToSizeRatioFunction: (ratio: number) => ratio,
          }
        : { itemSizesReference: 'screen' as const, zoomToSizeRatioFunction: Math.sqrt };
}

/**
 * What the styles need besides the items themselves: the theme's colours in a form sigma can draw (see toSigmaColor),
 * and the link width chosen in the display panel. Kept as sigma's graph state, so a change redraws the graph.
 */
interface GraphState {
    background: string;
    nodeColor: string;
    edgeColor: string;
    focusedEdgeColor: string;
    dimmedEdgeColor: string;
    labelColor: string;
    labelBackground: string;
    linkWidth: number;
}

/** The graph's sigma instance, as `sigmaRef` hands it out. */
export type GraphSigma = Sigma<
    Attributes,
    Attributes,
    Attributes,
    object,
    object,
    GraphState
>;

const useGraphSigma = () =>
    useSigma<Attributes, Attributes, Attributes, object, object, GraphState>();

/** Colours of the nodes outside the hovered neighbourhood, kept as sigma asks for one per node on every hover. */
const dimmedNodeColors = new Map<string, string>();
function dimmedNodeColor(color: string, background: string): string {
    const key = `${color}|${background}`;
    let dimmed = dimmedNodeColors.get(key);
    if (!dimmed) {
        dimmed = fade(color, background, 0.25);
        dimmedNodeColors.set(key, dimmed);
    }
    return dimmed;
}

/** Not while a node is dragged: it stays hovered then, and the rest of the graph is what it is placed against. */
const isDimming = (graphState: { hasHighlighted: boolean; isDragging: boolean }) =>
    graphState.hasHighlighted && !graphState.isDragging;

/**
 * How sigma draws the graph. A constant: SigmaContainer builds a new sigma, with an empty graph, whenever its options
 * change, so what changes later goes through settings and graph state instead (see SigmaGraphThemeColors).
 */
const SIGMA_OPTIONS: SigmaOptions<
    Attributes,
    Attributes,
    Attributes,
    object,
    object,
    GraphState
> = {
    primitives: { edges: { paths: [pathLine(), pathCurved()] } },
    // Sigma's own colours, until SigmaGraphThemeColors has read the theme's.
    customGraphState: {
        background: '#fff',
        nodeColor: '#666',
        edgeColor: '#ccc',
        focusedEdgeColor: '#666',
        dimmedEdgeColor: '#ccc',
        labelColor: '#000',
        labelBackground: '#fff',
        linkWidth: 1,
    },
    settings: {
        allowInvalidContainer: true,
        enableNodeDrag: true,
        // Nodes a pixel or two wide, as on a large graph seen whole, are otherwise missed by the pointer.
        nodePickingPadding: 1,
    },
    styles: {
        nodes: {
            x: { attribute: 'x' },
            y: { attribute: 'y' },
            size: { attribute: 'size' },
            // While a node is hovered, the nodes that are not its neighbours stay where they are, only darker.
            color: (attributes, state, graphState) => {
                const color =
                    (attributes.color as string | undefined) ?? graphState.nodeColor;
                return isDimming(graphState) && !state.isHighlighted
                    ? dimmedNodeColor(color, graphState.background)
                    : color;
            },
            depth: { whenState: 'isHighlighted', then: 'topNodes', else: 'nodes' },
            // Only the hovered node shows its label, in a box of the theme's popover colours.
            label: { attribute: 'label' },
            labelVisibility: {
                whenState: 'isHovered',
                then: 'visible',
                else: 'hidden',
            },
            labelColor: (_attributes, _state, graphState) => graphState.labelColor,
            labelSize: 14,
            backdropVisibility: {
                whenState: 'isHovered',
                then: 'visible',
                else: 'hidden',
            },
            backdropColor: (_attributes, _state, graphState) =>
                graphState.labelBackground,
            backdropShadowColor: 'rgba(0, 0, 0, 0.5)',
            backdropShadowBlur: 8,
            backdropPadding: 2,
        },
        edges: {
            size: (attributes, _state, graphState) =>
                (attributes.size as number) * graphState.linkWidth,
            path: { attribute: 'path' },
            color: (_attributes, state, graphState) => {
                if (!isDimming(graphState)) return graphState.edgeColor;
                return state.isHighlighted
                    ? graphState.focusedEdgeColor
                    : graphState.dimmedEdgeColor;
            },
            depth: { whenState: 'isHighlighted', then: 'topEdges', else: 'edges' },
        },
    },
};

/**
 * `denseLinks`: the graph has LARGE_GRAPH_EDGES links or more, so they are drawn faint and skipped while moving.
 * `linkWidth`: the display panel's multiplier of how thick links are drawn.
 */
function SigmaGraphThemeColors({
    large,
    denseLinks,
    linkWidth,
}: {
    large: boolean;
    denseLinks: boolean;
    linkWidth: number;
}) {
    const sigma = useGraphSigma();
    const isDarkMode = useTheme().resolvedTheme === 'dark';

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            const mutedColor = toSigmaColor('var(--color-muted-foreground)');
            const background = toSigmaColor('var(--background)');
            sigma.setSettings({
                // Edge clicks need every edge drawn again for hit-testing, too costly with this many links.
                enableEdgeEvents: !denseLinks,
                hideEdgesOnMove: denseLinks,
                ...sizeSettings(large),
                // With this many links, most are thinner than a pixel at the full view; sigma draws them at least this
                // thick (default 1.7), which would cover the clusters in grey. Most links are drawn at this thickness, so
                // the link width scales it as well as their sizes.
                minEdgeThickness: (denseLinks ? 0.5 : 1.7) * linkWidth,
            });
            sigma.setGraphState({
                background,
                nodeColor: toSigmaColor('var(--color-primary)'),
                // Faint when dense: sigma draws a link at full strength however thin it is, so their sheer number
                // would otherwise cover the nodes.
                edgeColor: denseLinks ? fade(mutedColor, background, 0.07) : mutedColor,
                focusedEdgeColor: toSigmaColor('var(--color-foreground)'),
                dimmedEdgeColor: fade(mutedColor, background, denseLinks ? 0.02 : 0.1),
                labelColor: toSigmaColor('var(--color-popover-foreground)'),
                labelBackground: toSigmaColor('var(--color-popover)'),
                linkWidth,
            });
        });
        return () => cancelAnimationFrame(frame);
    }, [sigma, isDarkMode, large, denseLinks, linkWidth]);

    return null;
}

/**
 * While a node is hovered, it, its neighbours and the links between them stay in full colour; everything else stays
 * where it is, only darker, so the neighbourhood stands out without losing the rest of the graph.
 */
function SigmaHoverFocus() {
    const sigma = useGraphSigma();
    const registerEvents = useRegisterEvents();
    const [hovered, setHovered] = useState<string | null>(null);
    const focusedRef = useRef<{ nodes: string[]; edges: string[] }>({
        nodes: [],
        edges: [],
    });

    useEffect(() => {
        registerEvents({
            enterNode: (event) => setHovered(event.node),
            leaveNode: () => setHovered(null),
        });
    }, [registerEvents]);

    useEffect(() => {
        const graph = sigma.getGraph();
        const reset = () => {
            setHovered(null);
            sigma.setGraphState({ hasHighlighted: false });
        };
        graph.on('cleared', reset);
        return () => {
            graph.off('cleared', reset);
        };
    }, [sigma]);

    useEffect(() => {
        const graph = sigma.getGraph();
        const previous = focusedRef.current;
        sigma.setNodesState(previous.nodes, { isHighlighted: false });
        sigma.setEdgesState(previous.edges, { isHighlighted: false });
        if (!hovered || !graph.hasNode(hovered)) {
            focusedRef.current = { nodes: [], edges: [] };
            return;
        }
        const nodes = [hovered, ...graph.neighbors(hovered)];
        const edges = graph.edges(hovered);
        sigma.setNodesState(nodes, { isHighlighted: true });
        sigma.setEdgesState(edges, { isHighlighted: true });
        focusedRef.current = { nodes, edges };
    }, [hovered, sigma]);

    return null;
}

function SigmaGraphologyLoader({
    validNodes,
    linksData,
    config,
}: Pick<SigmaGraphBindingsProps, 'validNodes' | 'linksData' | 'config'>) {
    const loadGraph = useLoadGraph();

    useEffect(() => {
        const sizeCoef = config.nodeRadiusCoefficient ?? 1;
        const g = new MultiDirectedGraph();
        const sigmaColors = new Map<string, string>();
        const resolveColor = (color: string) => {
            let resolved = sigmaColors.get(color);
            if (!resolved) {
                resolved = toSigmaColor(color);
                sigmaColors.set(color, resolved);
            }
            return resolved;
        };
        const entityIds = new Set(
            validNodes
                .filter((node) => node.type === ENTITY_TYPE)
                .map((node) => node.id),
        );
        const sizes = new Map(
            validNodes.map((node) => [node.id, nodeSize(node.degree) * sizeCoef]),
        );
        const positions = entityLayout(
            validNodes.map((node) => node.id),
            linksData,
            (id) => entityIds.has(id),
            (id) => sizes.get(id)!,
        );
        validNodes.forEach((node) => {
            g.addNode(node.id, {
                ...positions.get(node.id)!,
                size: sizes.get(node.id)!,
                label: node.label || node.id,
                color:
                    node.color && !node.color.startsWith('var(')
                        ? resolveColor(node.color)
                        : undefined,
            });
        });
        if (config.showLinks !== false) {
            const edgeAttributes =
                config.curvedLinks === true
                    ? { size: EDGE_SIZE, path: 'curved', curvature: EDGE_CURVATURE }
                    : { size: EDGE_SIZE };
            linksData.forEach((edge) => {
                const edgeKey =
                    edge.id != null && String(edge.id) !== '' ? String(edge.id) : null;
                if (edgeKey) {
                    if (!g.hasEdge(edgeKey)) {
                        g.addEdgeWithKey(edgeKey, edge.source, edge.target, {
                            ...edgeAttributes,
                        });
                    }
                } else if (!g.hasEdge(edge.source, edge.target)) {
                    g.addEdge(edge.source, edge.target, { ...edgeAttributes });
                }
            });
        }
        loadGraph(g, true);
    }, [
        loadGraph,
        validNodes,
        linksData,
        config.showLinks,
        config.curvedLinks,
        config.nodeRadiusCoefficient,
    ]);

    return null;
}

/** What nodeDragStart changed besides the view's bounds, to undo when the drag ends. */
interface DragChanges {
    shownEdges: boolean;
    stoppedLayout: boolean;
}

function SigmaGraphEvents({
    idToNode,
    selectedNodes,
    setSelectedNodes,
    onTogglePanel,
    activePanel,
    dragRef,
}: Omit<SigmaGraphBindingsProps, 'validNodes' | 'linksData' | 'config'> & {
    dragRef: RefObject<DragChanges | null>;
}) {
    const registerEvents = useRegisterEvents();
    const sigma = useSigma();
    const layoutContext = useContext(LayoutContext);
    const selectedNodesRef = useRef(selectedNodes);
    const idToNodeRef = useRef(idToNode);
    const layoutContextRef = useRef(layoutContext);
    const activePanelRef = useRef(activePanel);
    const onTogglePanelRef = useRef(onTogglePanel);
    const setSelectedNodesRef = useRef(setSelectedNodes);

    selectedNodesRef.current = selectedNodes;
    idToNodeRef.current = idToNode;
    layoutContextRef.current = layoutContext;
    activePanelRef.current = activePanel;
    onTogglePanelRef.current = onTogglePanel;
    setSelectedNodesRef.current = setSelectedNodes;

    useEffect(() => {
        const endDrag = () => {
            const drag = dragRef.current;
            if (!drag) return;
            dragRef.current = null;
            sigma.setCustomBBox(null);
            if (drag.shownEdges) sigma.setSetting('hideEdgesOnMove', true);
            if (drag.stoppedLayout) layoutContextRef.current?.start();
        };

        registerEvents({
            clickNode: (event) => {
                try {
                    const nodeKey = event.node;
                    const idToNode = idToNodeRef.current;
                    const node = idToNode.get(nodeKey);
                    if (!node) return;
                    let newNodes = new Set<Node>([node]);
                    if (selectedNodesRef.current.has(node)) {
                        try {
                            const g = sigma.getGraph();
                            const neighbors = g.neighbors(nodeKey);
                            const neighborNodes = neighbors
                                .map((key) => idToNode.get(key))
                                .filter(Boolean) as Node[];
                            neighborNodes.unshift(node);
                            newNodes = new Set(neighborNodes);
                        } catch (e) {
                            logger.warn('Sigma neighbors lookup failed', {
                                cause: e,
                            });
                        }
                    }
                    setSelectedNodesRef.current(newNodes);
                    const onToggle = onTogglePanelRef.current;
                    if (onToggle && activePanelRef.current !== 'explorer') {
                        onToggle('explorer');
                    }
                } catch (error) {
                    logger.error('Graph node click failed', error);
                }
            },
            clickStage: () => {
                setSelectedNodesRef.current(new Set());
            },
            clickEdge: (event) => {
                try {
                    const idToNode = idToNodeRef.current;
                    const g = sigma.getGraph();
                    const [source, target] = g.extremities(event.edge);
                    const sourceNode = source ? idToNode.get(source) : undefined;
                    const targetNode = target ? idToNode.get(target) : undefined;
                    const newNodes = new Set<Node>();
                    if (sourceNode) newNodes.add(sourceNode);
                    if (targetNode) newNodes.add(targetNode);
                    setSelectedNodesRef.current(newNodes);
                    const onToggle = onTogglePanelRef.current;
                    if (onToggle && activePanelRef.current !== 'explorer') {
                        onToggle('explorer');
                    }
                } catch (error) {
                    logger.error('Graph edge click failed', error);
                }
            },
            nodeDragStart: () => {
                sigma.setCustomBBox(sigma.getBBox());
                const shownEdges = sigma.getSetting('hideEdgesOnMove');
                if (shownEdges) sigma.setSetting('hideEdgesOnMove', false);
                let stoppedLayout = false;
                const lc = layoutContextRef.current;
                if (lc?.isRunning) {
                    lc.stop();
                    stoppedLayout = true;
                }
                dragRef.current = { shownEdges, stoppedLayout };
            },
            nodeDragEnd: (event) => {
                endDrag();
                sigma.scheduleRefresh({
                    partialGraph: { nodes: event.allDraggedNodes },
                });
            },
        });
        const graph = sigma.getGraph();
        graph.on('cleared', endDrag);
        endDrag();
        return () => {
            graph.off('cleared', endDrag);
        };
    }, [registerEvents, sigma, dragRef]);

    return null;
}

function GraphControls() {
    const layout = useContext(LayoutContext);
    const {
        zoomIn,
        zoomOut,
        reset: resetCamera,
    } = useCamera({ duration: 200, factor: 1.5 });
    const { toggle: toggleFullScreen, isFullScreen } = useFullScreen();

    // These controls live inside the Sigma container, which is the element made
    // fullscreen. Tooltips portal to <body> and would not show there, so these keep a
    // native title.
    return (
        <>
            <ButtonGroup aria-label='Zoom' orientation='vertical'>
                <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='text-foreground'
                    onClick={() => zoomIn()}
                    title='Zoom in'
                    aria-label='Zoom in'
                >
                    <AiOutlineZoomIn />
                </Button>
                <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='text-foreground'
                    onClick={() => zoomOut()}
                    title='Zoom out'
                    aria-label='Zoom out'
                >
                    <AiOutlineZoomOut />
                </Button>
            </ButtonGroup>
            <ButtonGroup aria-label='View and layout' orientation='vertical'>
                <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='text-foreground'
                    onClick={() => resetCamera()}
                    title='See whole graph'
                    aria-label='See whole graph'
                >
                    <MdFilterCenterFocus />
                </Button>
                {document.fullscreenEnabled && (
                    <Button
                        type='button'
                        variant='outline'
                        size='icon-sm'
                        className='text-foreground'
                        onClick={toggleFullScreen}
                        title={isFullScreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                        aria-label={
                            isFullScreen ? 'Exit fullscreen' : 'Enter fullscreen'
                        }
                    >
                        {isFullScreen ? (
                            <AiOutlineFullscreenExit />
                        ) : (
                            <AiOutlineFullscreen />
                        )}
                    </Button>
                )}
                <Button
                    type='button'
                    variant='outline'
                    size='icon-sm'
                    className='text-foreground'
                    onClick={() =>
                        layout?.isRunning ? layout.stop() : layout?.start()
                    }
                    title={layout?.isRunning ? 'Stop layout' : 'Start layout'}
                    aria-label={layout?.isRunning ? 'Stop layout' : 'Start layout'}
                >
                    {layout?.isRunning ? <AiFillPauseCircle /> : <AiFillPlayCircle />}
                </Button>
            </ButtonGroup>
        </>
    );
}

function GraphScene({
    validNodes,
    linksData,
    idToNode,
    config,
    selectedNodes,
    setSelectedNodes,
    onTogglePanel,
    activePanel,
}: SigmaGraphBindingsProps) {
    const denseLinks = linksData.length >= LARGE_GRAPH_EDGES;
    const large = denseLinks || validNodes.length >= LARGE_GRAPH_NODES;
    const fa2RunningRef = useRef(false);
    const dragRef = useRef<DragChanges | null>(null);
    const fa2Params = useMemo(
        () => buildForceAtlas2Params(config, validNodes.length, large),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- explicit simulation keys only (not whole `config`)
        [
            validNodes.length,
            large,
            config.simulationFriction,
            config.simulationRepulsion,
            config.simulationGravity,
            config.simulationLinkSpring,
            config.simulationLinkDistance,
            config.simulationCluster,
        ],
    );

    return (
        <>
            <SigmaGraphThemeColors
                large={large}
                denseLinks={denseLinks}
                linkWidth={config.linkWidthCoefficient ?? 1}
            />
            <SigmaGraphologyLoader
                validNodes={validNodes}
                linksData={linksData}
                config={config}
            />
            <SigmaHoverFocus />
            {/* The minimap renders the whole graph a second time, and rebuilds it as the camera moves. */}
            {!large && (
                <ControlsContainer
                    position='top-right'
                    className='!border-border !bg-background/90 !rounded-lg'
                >
                    <MiniMap width='120px' height='120px' />
                </ControlsContainer>
            )}
            {/* Only on Start: the graph is laid out already (see entityLayout). Remounted on new parameters, as
                @react-sigma's worker hook keeps the settings it was created with. */}
            <ForceAtlas2Runner
                key={JSON.stringify(fa2Params)}
                params={fa2Params}
                runningRef={fa2RunningRef}
            >
                <SigmaGraphEvents
                    idToNode={idToNode}
                    selectedNodes={selectedNodes}
                    setSelectedNodes={setSelectedNodes}
                    onTogglePanel={onTogglePanel}
                    activePanel={activePanel}
                    dragRef={dragRef}
                />
                <ControlsContainer
                    position='bottom-right'
                    className='!border-0 !bg-transparent !p-0 flex flex-col gap-2'
                >
                    <GraphControls />
                </ControlsContainer>
            </ForceAtlas2Runner>
        </>
    );
}

/** ForceAtlas2 behind the Start/Stop button: runs until paused, and stops on unmount. */
function ForceAtlas2Runner({
    params,
    runningRef,
    children,
}: {
    params: ForceAtlas2LayoutParameters;
    /** Whether ForceAtlas2 was started (and not stopped since), kept by the parent so a remount carries on. */
    runningRef: RefObject<boolean>;
    children: ReactNode;
}) {
    const { start, stop, isRunning } = useWorkerLayoutForceAtlas2(params);
    const layoutContextValue = useMemo(
        () => ({
            start: () => {
                runningRef.current = true;
                start();
            },
            stop: () => {
                runningRef.current = false;
                stop();
            },
            isRunning,
        }),
        [start, stop, isRunning, runningRef],
    );

    useEffect(() => {
        if (runningRef.current) start();
        return stop;
    }, [start, stop, runningRef]);

    return (
        <LayoutContext.Provider value={layoutContextValue}>
            {children}
        </LayoutContext.Provider>
    );
}

export default function GraphViewer({
    selectedNodes,
    setSelectedNodes,
    config = {},
    nodes = [],
    edges = [],
    onClearGraph: _onClearGraph,
    activePanel = null,
    onTogglePanel,
    sigmaRef,
    isLoading = false,
    fetchProgress = null,
    fetchControls = null,
}: GraphViewerProps) {
    const validNodes = useMemo(() => {
        return nodes.filter((node) => {
            const isValid = node.id != null && node.id !== '';
            if (!isValid) logger.warn('Skipping graph node without id', { node });
            return isValid;
        });
    }, [nodes]);

    const idToNode = useMemo(() => {
        const map = new Map<string, Node>();
        validNodes.forEach((node) => map.set(node.id, node));
        return map;
    }, [validNodes]);

    const linksData = useMemo(
        () =>
            edges.filter(
                (edge) => idToNode.has(edge.source) && idToNode.has(edge.target),
            ),
        [edges, idToNode],
    );

    const hasNodes = validNodes.length > 0;

    return (
        <div className='w-full h-full bg-background relative overflow-hidden'>
            {hasNodes ? (
                <>
                    <div className='absolute bottom-2 left-2 z-10 bg-background/90 backdrop-blur-sm border border-border rounded-lg px-3 py-1.5 flex items-center gap-3 shadow-md text-xs'>
                        <span className='text-muted-foreground'>
                            <span className='font-medium text-foreground'>
                                {validNodes.length}
                            </span>{' '}
                            nodes
                        </span>
                        <span className='text-muted-foreground'>
                            <span className='font-medium text-foreground'>
                                {linksData.length}
                            </span>{' '}
                            edges
                        </span>
                    </div>

                    <div className='absolute top-2 left-2 z-10 flex flex-col gap-1'>
                        {onTogglePanel && (
                            <>
                                <TooltipHint label='Toggle explorer panel'>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='icon'
                                        className={
                                            activePanel === 'explorer'
                                                ? 'border-primary'
                                                : undefined
                                        }
                                        aria-label='Toggle explorer panel'
                                        onClick={() => onTogglePanel('explorer')}
                                    >
                                        <MagnifyingGlassIcon weight='bold' />
                                    </Button>
                                </TooltipHint>
                                <TooltipHint label='Toggle display panel'>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='icon'
                                        className={
                                            activePanel === 'display'
                                                ? 'border-primary'
                                                : undefined
                                        }
                                        aria-label='Toggle display panel'
                                        onClick={() => onTogglePanel('display')}
                                    >
                                        <GearIcon weight='bold' />
                                    </Button>
                                </TooltipHint>
                                <TooltipHint label='Toggle filters panel'>
                                    <Button
                                        type='button'
                                        variant='outline'
                                        size='icon'
                                        className={
                                            activePanel === 'filters'
                                                ? 'border-primary'
                                                : undefined
                                        }
                                        aria-label='Toggle filters panel'
                                        onClick={() => onTogglePanel('filters')}
                                    >
                                        <FunnelIcon weight='bold' />
                                    </Button>
                                </TooltipHint>
                            </>
                        )}
                    </div>

                    <div
                        className='h-full w-full rounded-lg'
                        style={
                            {
                                ['--sigma-background-color']: 'var(--background)',
                            } as CSSProperties
                        }
                    >
                        <SigmaContainer
                            id='sigma-graph-viewer'
                            graph={MultiDirectedGraph}
                            options={SIGMA_OPTIONS}
                            ref={sigmaRef}
                            style={{
                                height: '100%',
                                width: '100%',
                                minHeight: 0,
                            }}
                            className='rounded-lg'
                        >
                            <GraphScene
                                validNodes={validNodes}
                                linksData={linksData}
                                idToNode={idToNode}
                                config={config}
                                selectedNodes={selectedNodes}
                                setSelectedNodes={setSelectedNodes}
                                onTogglePanel={onTogglePanel}
                                activePanel={activePanel}
                            />
                        </SigmaContainer>
                    </div>
                </>
            ) : (
                <div className='flex items-center justify-center h-full text-muted-foreground'>
                    <div className='text-center'>
                        {isLoading ? (
                            <>
                                <Spinner className='size-10 mx-auto mb-3' />
                                <p className='text-lg'>Loading</p>
                                <p className='text-sm mt-1'>Downloading data…</p>
                                {fetchProgress != null &&
                                    fetchProgress.totalPages > 0 && (
                                        <p className='text-sm mt-2 text-muted-foreground tabular-nums'>
                                            Page {fetchProgress.currentPage} of{' '}
                                            {fetchProgress.totalPages}
                                            {fetchProgress.isPaused ? ' · paused' : ''}
                                        </p>
                                    )}
                                {fetchControls != null && (
                                    <div className='flex gap-2 mt-4 justify-center'>
                                        <Button
                                            type='button'
                                            variant='outline'
                                            size='sm'
                                            onClick={() => fetchControls.pause()}
                                            disabled={
                                                fetchProgress != null &&
                                                fetchProgress.isPaused
                                            }
                                        >
                                            Pause
                                        </Button>
                                        <Button
                                            type='button'
                                            variant='outline'
                                            size='sm'
                                            onClick={() => fetchControls.resume()}
                                            disabled={
                                                fetchProgress != null &&
                                                !fetchProgress.isPaused
                                            }
                                        >
                                            Resume
                                        </Button>
                                    </div>
                                )}
                            </>
                        ) : (
                            <>
                                <p className='text-lg mb-2'>No graph data available</p>
                                <p className='text-sm'>
                                    Add nodes to visualize the graph
                                </p>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
