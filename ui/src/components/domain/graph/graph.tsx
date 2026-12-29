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
    useRegisterEvents,
    useSigma,
} from '@react-sigma/core';
import '@react-sigma/core/lib/style.css';
import { useWorkerLayoutForceAtlas2 } from '@react-sigma/layout-forceatlas2';
import { createColorLayerProgram } from '@sigma/layer-webgl';
import { DirectedGraph, UndirectedGraph } from 'graphology';
import louvain from 'graphology-communities-louvain';
import type { ForceAtlas2LayoutParameters } from 'graphology-layout-forceatlas2';
import circlepack from 'graphology-layout/circlepack';
import type { AbstractGraph, Attributes } from 'graphology-types';
import { useTheme } from 'next-themes';
import {
    createContext,
    useContext,
    useEffect,
    useEffectEvent,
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
import type { Settings } from 'sigma/settings';
import type { PrimitivesDeclaration, RenderParams, SigmaOptions } from 'sigma/types';
import { isLargeGraph, LARGE_GRAPH_EDGES, type GraphConfig } from './graph-config';
import { Edge, Node } from './graph-filter-utils';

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
    config: GraphConfig;
    nodes?: Node[];
    edges?: Edge[];
    hiddenNodeIds?: ReadonlySet<string>;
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

const NO_NODES: ReadonlySet<string> = new Set();

function buildForceAtlas2Params(
    config: GraphConfig,
    nodeCount: number,
    large: boolean,
): ForceAtlas2LayoutParameters {
    const {
        simulationFriction: friction,
        simulationRepulsion: repulsion,
        simulationGravity: gravity,
    } = config;

    return {
        settings: {
            slowDown: 2.4 + friction * 12,
            scalingRatio: 2 + repulsion * 4,
            gravity: gravity * 0.07,
            outboundAttractionDistribution: false,
            linLogMode: true,
            barnesHutOptimize: nodeCount >= 80,
            barnesHutTheta: 0.85,
            adjustSizes: large,
        },
    };
}

interface SigmaGraphBindingsProps {
    validNodes: Node[];
    linksData: Edge[];
    hiddenNodeIds: ReadonlySet<string>;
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

/** Red, green and blue (0 to 255) of a colour as toSigmaColor writes it. */
function rgbChannels(rgba: string): [number, number, number] {
    const [r = 0, g = 0, b = 0] = (rgba.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    return [r, g, b];
}

/** `color` at opacity `alpha` (0 to 1). */
function withAlpha(color: string, alpha: number): string {
    const [r, g, b] = rgbChannels(color);
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

/**
 * Radius of a node with `degree` links: hubs stand out, leaves stay small. In pixels on small graphs, in layout units
 * on large ones (see MAP_SIZES).
 */
function nodeSize(degree: number | undefined): number {
    return Math.min(20, 2 + 2 * Math.log2(1 + (degree ?? 1)));
}

/** Link thickness: a fraction of the smallest node, never thinner than sigma's minEdgeThickness. */
const EDGE_SIZE = 0.15;

/** How far a curved link bends away from the straight line, as a fraction of its length. */
const EDGE_CURVATURE = 0.25;

/** Nodes are packed as circles this many times their radius, so that neighbours don't touch. */
const PACKING_SPACE = 1.3;

/** The same sequence of numbers in [0, 1) every time, so that a graph is always laid out the same way. */
function seededRandom(): () => number {
    let seed = 1;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/**
 * Positions for `nodes`, in the units of nodeSize. Louvain splits the graph into communities of densely linked nodes;
 * circlepack packs each community as a disc, with a smaller disc inside it for each type of node, and the communities'
 * discs next to each other.
 */
function packedLayout(
    nodes: Node[],
    links: Edge[],
): Record<string, { x: number; y: number }> {
    const graph = new UndirectedGraph();
    nodes.forEach((node) =>
        graph.addNode(node.id, {
            size: nodeSize(node.degree) * PACKING_SPACE,
            // Prefixed: circlepack keys a plain object by it, so a type named __proto__ would break it.
            kind: `kind:${node.subtype ?? node.type ?? ''}`,
        }),
    );
    links.forEach(({ source, target }) => {
        if (source !== target) graph.mergeEdge(source, target);
    });
    louvain.assign(graph, { rng: seededRandom() });
    return circlepack(graph, {
        hierarchyAttributes: ['community', 'kind'],
        rng: seededRandom(),
    });
}

/**
 * On large graphs sizes are in layout units and scale exactly with the zoom, like objects on a map: ForceAtlas2 keeps
 * nodes apart by their sizes (adjustSizes), so nodes apart at one zoom level stay apart at all of them, and zooming
 * into a dense cluster spreads it out. Small graphs use sigma 3's defaults (sizes in pixels, growing slowly with the
 * zoom): fitted to the screen, their few nodes would otherwise be drawn huge.
 */
const MAP_SIZES: Partial<Settings> = {
    itemSizesReference: 'positions',
    zoomToSizeRatioFunction: (ratio) => ratio,
};
const SCREEN_SIZES: Partial<Settings> = {
    itemSizesReference: 'screen',
    zoomToSizeRatioFunction: Math.sqrt,
};

/** The settings that follow the graph's size and the link width. */
function drawSettings(
    large: boolean,
    denseLinks: boolean,
    linkWidth: number,
): Partial<Settings> {
    return {
        // Edge clicks need every edge drawn again for hit-testing, too costly with this many links. Links stay drawn
        // while moving: with hideEdgesOnMove, sigma processes every node and link again after each pan, seconds on a
        // large graph.
        enableEdgeEvents: !denseLinks,
        ...(large ? MAP_SIZES : SCREEN_SIZES),
        // With this many links, most are thinner than a pixel at the full view; sigma draws them at least this thick
        // (default 1.7), which would cover the clusters in grey. Most links are drawn at this thickness, so the link
        // width scales it as well as their sizes.
        minEdgeThickness: (denseLinks ? 0.5 : 1.7) * linkWidth,
    };
}

/**
 * Sets the settings that differ from sigma's: any setSettings has sigma index every node and link again at once and
 * process them all on its next frame, seconds on a large graph.
 */
function applySettings(sigma: GraphSigma, settings: Partial<Settings>) {
    const changed = Object.entries(settings).filter(
        ([key, value]) => sigma.getSetting(key as keyof Settings) !== value,
    );
    if (changed.length > 0) sigma.setSettings(Object.fromEntries(changed));
}

/**
 * The theme's colours in a form sigma can draw (see toSigmaColor). Written onto every node and link (see paintGraph)
 * rather than read from sigma's graph state by the styles: sigma restyles every node and link whenever a style reads
 * its graph state and that state changes, which sigma itself does at the start and end of every zoom, pan and hover
 * (a second or more each time on a graph with 100k links).
 */
interface GraphColors {
    background: string;
    nodeColor: string;
    edgeColor: string;
    focusedEdgeColor: string;
    labelColor: string;
    labelBackground: string;
}

/**
 * Opacity of a link in the theme's text colour (white on dark, near black on light). Links are see-through, so where
 * many overlap they add up and show the graph's structure.
 */
const LINK_ALPHA = 0.25;

/**
 * How much of LINK_ALPHA links keep on a graph with LARGE_GRAPH_EDGES of them or more: sigma draws a link at full
 * strength however thin it is, so their sheer number would otherwise cover the nodes. The more links, the fainter:
 * about a third at 5,000, down to a fifth (5% opacity) from 13,000. Fainter than that, links no longer show when
 * zoomed in; stronger, the whole of a 110k-link graph turns grey.
 */
function denseLinkStrength(linkCount: number): number {
    return Math.max(0.2, 23 / Math.sqrt(linkCount));
}

/**
 * Reads the theme's CSS variables. `linkStrength`: see SigmaGraphAppearance. Lit links are the primary orange; on a
 * light background a darker shade of it, as the primary itself is pale against white.
 */
function readGraphColors(linkStrength: number): GraphColors {
    const background = toSigmaColor('var(--background)');
    const isDark =
        rgbChannels(background).reduce((sum, channel) => sum + channel) < 384;
    return {
        background,
        nodeColor: toSigmaColor('var(--color-primary)'),
        edgeColor: withAlpha(
            toSigmaColor('var(--color-foreground)'),
            LINK_ALPHA * linkStrength,
        ),
        focusedEdgeColor: toSigmaColor(
            isDark
                ? 'var(--color-primary)'
                : 'oklch(from var(--color-primary) calc(l - 0.07) c h)',
        ),
        labelColor: toSigmaColor('var(--color-popover-foreground)'),
        labelBackground: toSigmaColor('var(--color-popover)'),
    };
}

/** The display panel's settings that are drawn from the nodes' and links' attributes (see paintGraph). */
type GraphLook = Pick<
    GraphConfig,
    'nodeRadiusCoefficient' | 'linkWidthCoefficient' | 'showLinks' | 'curvedLinks'
>;

/**
 * A node's colours and size; one with an entry class colour (`ownColor`) keeps it. `baseSize` is its radius before the
 * display panel's multiplier, which the layout packs it by.
 */
function nodeLook(
    ownColor: string | undefined,
    baseSize: number,
    colors: GraphColors,
    look: GraphLook,
) {
    return {
        color: ownColor ?? colors.nodeColor,
        labelColor: colors.labelColor,
        labelBackground: colors.labelBackground,
        size: baseSize * look.nodeRadiusCoefficient,
    };
}

/** A link's colours, thickness and path, and whether links are shown at all. */
function linkLook(colors: GraphColors, look: GraphLook) {
    return {
        color: colors.edgeColor,
        focusColor: colors.focusedEdgeColor,
        size: EDGE_SIZE * look.linkWidthCoefficient,
        path: look.curvedLinks ? 'curved' : 'straight',
        visibility: look.showLinks ? 'visible' : 'hidden',
    };
}

/** What paintGraph writes onto the nodes (but their own colours and sizes) and onto the links. */
const paintKeys = (colors: GraphColors, look: GraphLook) => ({
    nodes: JSON.stringify(nodeLook(undefined, 1, colors, look)),
    links: JSON.stringify(linkLook(colors, look)),
});

/** The paintKeys each graph is painted with, so painting its nodes or links with the same again is skipped. */
const paintedWith = new WeakMap<AbstractGraph, ReturnType<typeof paintKeys>>();

/** Writes `colors` and `look` onto the nodes and links of `graph`, where they changed. */
function paintGraph(graph: AbstractGraph, colors: GraphColors, look: GraphLook) {
    const keys = paintKeys(colors, look);
    const painted = paintedWith.get(graph);
    paintedWith.set(graph, keys);
    if (painted?.nodes !== keys.nodes) {
        graph.updateEachNodeAttributes((_node, attributes) => ({
            ...attributes,
            ...nodeLook(
                attributes.ownColor as string | undefined,
                attributes.baseSize as number,
                colors,
                look,
            ),
        }));
    }
    if (painted?.links !== keys.links) {
        graph.updateEachEdgeAttributes((_edge, attributes) => ({
            ...attributes,
            ...linkLook(colors, look),
        }));
    }
}

/**
 * What the dimming layer draws with (see dimmingLayer). Graph state, which costs nothing to change as no style reads
 * it (see GraphColors).
 */
interface GraphState {
    background: string;
    /** Opacity of the background drawn over the whole graph, below the lit neighbourhood. */
    dimming: number;
    /** Whether the lit neighbourhood is a selection's (see SigmaFocus): it stays, so the rest is dimmed less. */
    held: boolean;
}

/** How much of the dimming is left while a selection holds the highlight, so the other links stay readable. */
const HELD_DIMMING = 0.5;

/**
 * Opacity of the dimming layer: nodes and links keep about a quarter of their colour (on screenshots, 0.75 draws dense
 * graphs' dark colours darker than its opacity says, so they get 0.7).
 */
function dimmingFor(denseLinks: boolean): Pick<GraphState, 'dimming'> {
    return { dimming: denseLinks ? 0.7 : 0.75 };
}

/**
 * How sigma draws links, and the order it draws everything in: the dimming layer (see dimmingLayer) goes between the
 * graph and the lit neighbourhood (see SigmaFocus).
 */
const PRIMITIVES = {
    depthLayers: ['edges', 'nodes', 'dim', 'topEdges', 'topNodes'] as const,
    edges: {
        paths: [pathLine(), pathCurved()],
        variables: { curvature: { type: 'number', default: EDGE_CURVATURE } },
    },
} satisfies PrimitivesDeclaration;

/** The graph's sigma instance, as `sigmaRef` hands it out. */
export type GraphSigma = Sigma<
    Attributes,
    Attributes,
    Attributes,
    object,
    object,
    GraphState,
    typeof PRIMITIVES
>;

const useGraphSigma = () =>
    useSigma<
        Attributes,
        Attributes,
        Attributes,
        object,
        object,
        GraphState,
        typeof PRIMITIVES
    >();

/**
 * A layer that covers what sigma has drawn below its depth in the theme's background, at the graph state's `dimming`,
 * while a node is hovered or selected (see SigmaFocus) and none is dragged (a dragged node stays hovered, and the rest
 * of the graph is what it is placed against). One quad (sigma's colour layer) instead of a dimmed colour for every node
 * and link, which sigma would restyle one by one on each hover.
 */
function dimmingLayer(sigma: GraphSigma) {
    const ColorLayer = createColorLayerProgram();
    return (gl: WebGL2RenderingContext) => {
        const layer = new ColorLayer(gl, null, sigma as unknown as Sigma);
        return {
            render(params: RenderParams) {
                const state = sigma.getGraphState();
                const alpha = state.dimming * (state.held ? HELD_DIMMING : 1);
                if (!state.hasHighlighted || state.isDragging || alpha === 0) return;
                ColorLayer.setColor(withAlpha(state.background, alpha));
                layer.render(params);
            },
            kill: () => layer.kill(),
        };
    };
}

/**
 * How sigma draws the graph. A constant: SigmaContainer builds a new sigma, with an empty graph, whenever its options
 * change, so what changes later goes through settings, graph state and the items' attributes instead (see
 * SigmaGraphAppearance). No style is a function or reads the graph state, for the reason given at GraphColors.
 */
const SIGMA_OPTIONS: SigmaOptions<
    Attributes,
    Attributes,
    Attributes,
    object,
    object,
    GraphState,
    typeof PRIMITIVES
> = {
    primitives: PRIMITIVES,
    customGraphState: {
        background: 'rgba(255, 255, 255, 1)',
        ...dimmingFor(false),
        held: false,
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
            color: { attribute: 'color' },
            visibility: { whenState: 'isHidden', then: 'hidden', else: 'visible' },
            // A hovered node that a selection leaves dimmed (see SigmaFocus) is still drawn in full, with its label.
            depth: {
                whenState: 'isHighlighted',
                then: 'topNodes',
                else: { whenState: 'isHovered', then: 'topNodes', else: 'nodes' },
            },
            // Only the hovered node shows its label, in a box of the theme's popover colours.
            label: { attribute: 'label' },
            labelVisibility: {
                whenState: 'isHovered',
                then: 'visible',
                else: 'hidden',
            },
            labelColor: { attribute: 'labelColor' },
            labelSize: 14,
            backdropVisibility: {
                whenState: 'isHovered',
                then: 'visible',
                else: 'hidden',
            },
            backdropColor: { attribute: 'labelBackground' },
            backdropShadowColor: 'rgba(0, 0, 0, 0.5)',
            backdropShadowBlur: 8,
            backdropPadding: 2,
        },
        edges: {
            size: { attribute: 'size' },
            path: { attribute: 'path' },
            color: {
                whenState: 'isHighlighted',
                then: { attribute: 'focusColor' },
                else: { attribute: 'color' },
            },
            visibility: {
                whenState: 'isHidden',
                then: 'hidden',
                else: { attribute: 'visibility' },
            },
            depth: { whenState: 'isHighlighted', then: 'topEdges', else: 'edges' },
        },
    },
};

/**
 * Draws the graph in the theme's colours and as the display panel says, without building it again.
 * `denseLinks`: the graph has LARGE_GRAPH_EDGES links or more, so they are drawn faint, at `linkStrength` (1 when not
 * dense, otherwise see denseLinkStrength).
 */
function SigmaGraphAppearance({
    large,
    denseLinks,
    linkStrength,
    nodeRadiusCoefficient,
    linkWidthCoefficient,
    showLinks,
    curvedLinks,
}: GraphLook & {
    large: boolean;
    denseLinks: boolean;
    linkStrength: number;
}) {
    const sigma = useGraphSigma();
    const isDarkMode = useTheme().resolvedTheme === 'dark';

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            const colors = readGraphColors(linkStrength);
            const look = {
                nodeRadiusCoefficient,
                linkWidthCoefficient,
                showLinks,
                curvedLinks,
            };
            try {
                paintGraph(sigma.getGraph(), colors, look);
            } catch (error) {
                logger.debug('Graph repaint fell back to a full refresh', {
                    cause: error,
                });
                sigma.scheduleRefresh();
            }
            applySettings(sigma, drawSettings(large, denseLinks, linkWidthCoefficient));
            sigma.setGraphState({
                background: colors.background,
                ...dimmingFor(denseLinks),
            });
        });
        return () => cancelAnimationFrame(frame);
    }, [
        sigma,
        isDarkMode,
        large,
        denseLinks,
        linkStrength,
        nodeRadiusCoefficient,
        linkWidthCoefficient,
        showLinks,
        curvedLinks,
    ]);

    return null;
}

/**
 * While a node is hovered, it, its neighbours and the links between them stay in full colour, the links in orange (see
 * readGraphColors); everything else stays where it is, only darker (see dimmingLayer), so the neighbourhood stands out
 * without losing the rest of the graph.
 * The selected nodes that are shown are lit the same way, with the connections the explorer panel lists for them, and
 * keep the highlight to themselves: hovering another node then only shows that node and its label.
 */
function SigmaFocus({
    selectedNodes,
    hiddenNodeIds,
}: Pick<SigmaGraphBindingsProps, 'selectedNodes' | 'hiddenNodeIds'>) {
    const sigma = useGraphSigma();
    const registerEvents = useRegisterEvents();
    const [hovered, setHovered] = useState<string | null>(null);
    /** How many times the graph was built again: a build drops what was lit, so the selection is lit again after it. */
    const [builds, setBuilds] = useState(0);
    const focusedRef = useRef<{ nodes: string[]; edges: string[] }>({
        nodes: [],
        edges: [],
    });
    const selected = useMemo(
        () =>
            Array.from(selectedNodes, (node) => node.id).filter(
                (id) => !hiddenNodeIds.has(id),
            ),
        [selectedNodes, hiddenNodeIds],
    );
    const held = selected.length > 0;
    const focused = useMemo(
        () => (held ? selected : hovered ? [hovered] : []),
        [held, selected, hovered],
    );

    useEffect(() => {
        sigma.addCustomLayerProgram('dim', 'dim', dimmingLayer(sigma));
        return () => {
            sigma.removeCustomLayerProgram('dim');
        };
    }, [sigma]);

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
            setBuilds((count) => count + 1);
            focusedRef.current = { nodes: [], edges: [] };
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
        const lit = { nodes: new Set<string>(), edges: new Set<string>() };
        focused.forEach((id) => {
            if (!graph.hasNode(id)) return;
            lit.nodes.add(id);
            graph.forEachNeighbor(id, (neighbour) => lit.nodes.add(neighbour));
            graph.forEachEdge(id, (edge) => lit.edges.add(edge));
        });
        const nodes = [...lit.nodes];
        const edges = [...lit.edges];
        sigma.setNodesState(nodes, { isHighlighted: true });
        sigma.setEdgesState(edges, { isHighlighted: true });
        sigma.setGraphState({ held });
        focusedRef.current = { nodes, edges };
    }, [focused, held, builds, sigma]);

    return null;
}

/**
 * Redraws the graph at its container's new size, such as when a side panel opens or closes: sigma itself only follows
 * the window's size. A render measures the container first, so this costs a frame, not a refresh.
 */
function SigmaResize() {
    const sigma = useGraphSigma();
    useEffect(() => {
        const observer = new ResizeObserver(() => sigma.scheduleRender());
        observer.observe(sigma.getContainer());
        return () => observer.disconnect();
    }, [sigma]);
    return null;
}

function SigmaGraphologyLoader({
    validNodes,
    linksData,
    hiddenNodeIds,
    config,
    large,
    denseLinks,
    linkStrength,
}: Pick<
    SigmaGraphBindingsProps,
    'validNodes' | 'linksData' | 'hiddenNodeIds' | 'config'
> & { large: boolean; denseLinks: boolean; linkStrength: number }) {
    const sigma = useGraphSigma();
    /** The nodes hidden in the graph as sigma draws it. */
    const hiddenRef = useRef<ReadonlySet<string>>(NO_NODES);
    /** The display settings at the time of a build; later changes go through SigmaGraphAppearance. */
    const readLook = useEffectEvent((): GraphLook => ({
        nodeRadiusCoefficient: config.nodeRadiusCoefficient,
        linkWidthCoefficient: config.linkWidthCoefficient,
        showLinks: config.showLinks,
        curvedLinks: config.curvedLinks,
    }));

    /**
     * Hides `hiddenNodeIds` and their links, and shows again the nodes hidden before that are not in it any more, with
     * their links to shown nodes. Hiding instead of building the graph again keeps a filter change to the nodes and
     * links it touches.
     */
    const applyHidden = useEffectEvent(() => {
        const graph = sigma.getGraph();
        const before = hiddenRef.current;
        hiddenRef.current = hiddenNodeIds;
        const nodes = { hide: [] as string[], show: [] as string[] };
        const links = { hide: [] as string[], show: [] as string[] };
        const update = (node: string) => {
            if (!graph.hasNode(node)) return;
            nodes[hiddenNodeIds.has(node) ? 'hide' : 'show'].push(node);
            graph.forEachEdge(node, (edge, _attributes, source, target) => {
                const hidden = hiddenNodeIds.has(source) || hiddenNodeIds.has(target);
                links[hidden ? 'hide' : 'show'].push(edge);
            });
        };
        before.forEach((node) => {
            if (!hiddenNodeIds.has(node)) update(node);
        });
        hiddenNodeIds.forEach((node) => {
            if (!before.has(node)) update(node);
        });
        sigma.setNodesState(nodes.hide, { isHidden: true });
        sigma.setNodesState(nodes.show, { isHidden: false });
        sigma.setEdgesState(links.hide, { isHidden: true });
        sigma.setEdgesState(links.show, { isHidden: false });
    });

    useEffect(() => {
        const graph = sigma.getGraph();
        graph.clear();
        sigma.setGraph(new DirectedGraph());
        hiddenRef.current = NO_NODES;
        const colors = readGraphColors(linkStrength);
        const look = readLook();
        applySettings(
            sigma,
            drawSettings(large, denseLinks, look.linkWidthCoefficient),
        );
        const sigmaColors = new Map<string, string>();
        const resolveColor = (color: string) => {
            let resolved = sigmaColors.get(color);
            if (!resolved) {
                resolved = toSigmaColor(color);
                sigmaColors.set(color, resolved);
            }
            return resolved;
        };
        const positions = packedLayout(validNodes, linksData);
        validNodes.forEach((node) => {
            const ownColor =
                node.color && !node.color.startsWith('var(')
                    ? resolveColor(node.color)
                    : undefined;
            const baseSize = nodeSize(node.degree);
            graph.addNode(node.id, {
                ...positions[node.id]!,
                baseSize,
                label: node.label || node.id,
                ownColor,
                ...nodeLook(ownColor, baseSize, colors, look),
            });
        });
        const edgeAttributes = linkLook(colors, look);
        linksData.forEach((edge) => {
            graph.mergeEdge(edge.source, edge.target, { ...edgeAttributes });
        });
        paintedWith.set(graph, paintKeys(colors, look));
        sigma.setGraph(graph);
        applyHidden();
    }, [sigma, validNodes, linksData, large, denseLinks, linkStrength]);

    useEffect(() => {
        applyHidden();
    }, [hiddenNodeIds]);

    return null;
}

/** What nodeDragStart changed besides the view's bounds, to undo when the drag ends. */
interface DragChanges {
    stoppedLayout: boolean;
}

function SigmaGraphEvents({
    idToNode,
    selectedNodes,
    setSelectedNodes,
    onTogglePanel,
    activePanel,
    dragRef,
}: Omit<
    SigmaGraphBindingsProps,
    'validNodes' | 'linksData' | 'hiddenNodeIds' | 'config'
> & {
    dragRef: RefObject<DragChanges | null>;
}) {
    const registerEvents = useRegisterEvents();
    const sigma = useGraphSigma();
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
                                .filter((key) => !sigma.getNodeState(key).isHidden)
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
                let stoppedLayout = false;
                const lc = layoutContextRef.current;
                if (lc?.isRunning) {
                    lc.stop();
                    stoppedLayout = true;
                }
                dragRef.current = { stoppedLayout };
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
    const { zoomIn, zoomOut, reset: resetCamera } = useCamera({ duration: 200 });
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
    hiddenNodeIds,
    idToNode,
    config,
    selectedNodes,
    setSelectedNodes,
    onTogglePanel,
    activePanel,
}: SigmaGraphBindingsProps) {
    const denseLinks = linksData.length >= LARGE_GRAPH_EDGES;
    const linkStrength = denseLinks ? denseLinkStrength(linksData.length) : 1;
    const large = isLargeGraph(validNodes.length, linksData.length);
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
        ],
    );

    return (
        <>
            <SigmaGraphAppearance
                large={large}
                denseLinks={denseLinks}
                linkStrength={linkStrength}
                nodeRadiusCoefficient={config.nodeRadiusCoefficient}
                linkWidthCoefficient={config.linkWidthCoefficient}
                showLinks={config.showLinks}
                curvedLinks={config.curvedLinks}
            />
            <SigmaGraphologyLoader
                validNodes={validNodes}
                linksData={linksData}
                hiddenNodeIds={hiddenNodeIds}
                config={config}
                large={large}
                denseLinks={denseLinks}
                linkStrength={linkStrength}
            />
            <SigmaFocus selectedNodes={selectedNodes} hiddenNodeIds={hiddenNodeIds} />
            <SigmaResize />
            {/* Only on Start: the graph is laid out already (see packedLayout). Remounted on new parameters, as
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
    config,
    nodes = [],
    edges = [],
    hiddenNodeIds = NO_NODES,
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

    const shownCounts = useMemo(() => {
        if (hiddenNodeIds.size === 0) {
            return { nodes: validNodes.length, links: linksData.length };
        }
        const shown = (id: string) => !hiddenNodeIds.has(id);
        return {
            nodes: validNodes.filter((node) => shown(node.id)).length,
            links: linksData.filter((edge) => shown(edge.source) && shown(edge.target))
                .length,
        };
    }, [validNodes, linksData, hiddenNodeIds]);

    const hasNodes = validNodes.length > 0;

    return (
        <div className='w-full h-full bg-background relative overflow-hidden'>
            {hasNodes ? (
                <>
                    <div className='absolute bottom-2 left-2 z-10 bg-background/90 backdrop-blur-sm border border-border rounded-lg px-3 py-1.5 flex items-center gap-3 shadow-md text-xs'>
                        <span className='text-muted-foreground'>
                            <span className='font-medium text-foreground'>
                                {shownCounts.nodes}
                            </span>{' '}
                            nodes
                        </span>
                        <span className='text-muted-foreground'>
                            <span className='font-medium text-foreground'>
                                {shownCounts.links}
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
                            graph={DirectedGraph}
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
                                hiddenNodeIds={hiddenNodeIds}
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
