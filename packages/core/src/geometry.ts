/**
 * Geometry: pure measurement of the layer/pipe/pane tree.
 *
 * Coordinate space is **content space per pipe**: children of a pipe are laid
 * out inside that pipe's content track, without any scroll offset applied.
 *
 * Sizing along a pipe's `flowAxis` (see {@link Size}):
 * - `number` fixed pixels
 * - `"fit"` intrinsic: pane = measured content (+ header), pipe = sum of children
 * - `"fill"` equal share of what is left after fixed/fit siblings
 * - omitted `size`: along a horizontal flow, children (columns / panes) default
 *   to ~50% of the parent's visible length (niri-style columns; two fit with
 *   one gap, more scroll). Along a vertical flow they default to `"fill"`, so
 *   two/three children split height equally; a soft `fillMinLength` floor
 *   freezes existing shares and appends/scolls extra children.
 *
 * Effective `flow === "tabs"` (resolved through inherited pipe traits) turns a
 * pipe into a single-tab viewport: only the child containing the layer's active
 * pane is laid out at full inner size; other children get hidden placeholder
 * boxes and stay reachable via the strip.
 *
 * A pipe with more than one child is a visible tab group and reserves
 * `headerSize` at its bottom for the **group strip**. A singleton non-root
 * pipe (one child) behaves as a plain column/pane: no strip, no tabs chrome.
 * Every root pipe always shows a strip (its settings tab + child tabs /
 * launch affordance) regardless of `flowAxis` or child count, so switching a
 * root to vertical never hides the strip. Children are laid out inside the
 * remaining box.
 */
import {
  DEFAULT_CROSS_SIZE,
  DEFAULT_FILL_MIN_LENGTH,
  DEFAULT_MAX_LENGTH,
  getLayer,
  getNode,
  isAncestor,
  isLayerLive,
  isStackItemVisible,
  LAYOUT_GAP_TOKEN,
  isMaxLengthValue,
  pathOf,
  resolveLayerFollow,
  resolvePipeTraits,
  resolveStackItemFollow,
  resolveStackItemOpacity,
  resolveStackItemPointerEvents,
  resolveStackItemWindow,
  resolveStackItemWorld,
  type Axis,
  type DefaultLength,
  type FillMinLength,
  type GapValue,
  type LayerId,
  type LayerPointerEvents,
  type LayerWindow,
  type LayerWorld,
  type LayoutDoc,
  type LayoutNode,
  type MaxLength,
  type MinLength,
  type NodeId,
  type PaneId,
  type Pipe,
  type ResizeMode,
  type Size,
  type StackNode,
  type StripPosition,
} from "./doc.ts";
import {
  canvasFrameForLayer,
  computeCanvasBounds,
  type CanvasBounds,
  type CanvasRect,
} from "./canvas.ts";

export interface LayoutOptions {
  gap: number;
  padding: number;
  /** Inner breathing room reserved inside every pipe's scroll body (px). */
  scrollPadding: number;
  viewportWidth: number;
  viewportHeight: number;
  minPaneWidth: number;
  minPaneHeight: number;
  /** Height of a pane header / group strip, in px. */
  headerSize: number;
  defaultPaneExtent: number;
  defaultPipeSize: number;
  minPipeSize: number;
  maxPipeSize: number;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
  gap: 8,
  padding: 8,
  scrollPadding: 0,
  viewportWidth: 1280,
  viewportHeight: 720,
  minPaneWidth: 120,
  minPaneHeight: 96,
  headerSize: 34,
  defaultPaneExtent: 160,
  defaultPipeSize: 420,
  minPipeSize: 160,
  maxPipeSize: 2400,
};

/**
 * Resolve a `maxLength` token to pixels along a parent's visible flow-axis
 * extent. `null` means unlimited and returns `Infinity`; percentages use
 * `parentExtent`; cqmin/cqmax use optional container box (parent visible box);
 * viewport units use the layout viewport size. Unknown/omitted
 * values (including `undefined` = inherit) fall back to the schema default
 * (`100%`).
 */
export function resolveMaxLengthPx(
  value: MaxLength | null | undefined,
  parentExtent: number,
  optionsInput: Partial<LayoutOptions> = {},
  container?: { width: number; height: number },
): number {
  if (value === null) return Number.POSITIVE_INFINITY;
  const token = typeof value === "string" && isMaxLengthValue(value) ? value : DEFAULT_MAX_LENGTH;
  const options = defaultLayoutOptions(optionsInput);
  const cqWidth = Math.max(0, container?.width ?? parentExtent);
  const cqHeight = Math.max(0, container?.height ?? parentExtent);
  if (token === "0") return 0;
  const match = /^(\d+(?:\.\d+)?|\.\d+)([a-z%]+)$/.exec(token);
  if (!match) return Math.max(0, parentExtent);
  const amount = Number(match[1]);
  const unit = match[2];
  if (unit === "%") return Math.max(0, (parentExtent * amount) / 100);
  if (unit === "px") return amount;
  if (unit === "vw" || unit === "dvw" || unit === "svw" || unit === "lvw") {
    return (options.viewportWidth * amount) / 100;
  }
  if (unit === "vh" || unit === "dvh" || unit === "svh" || unit === "lvh") {
    return (options.viewportHeight * amount) / 100;
  }
  if (unit === "vmin") return (Math.min(options.viewportWidth, options.viewportHeight) * amount) / 100;
  if (unit === "vmax") return (Math.max(options.viewportWidth, options.viewportHeight) * amount) / 100;
  if (unit === "cqmin") return (Math.min(cqWidth, cqHeight) * amount) / 100;
  if (unit === "cqmax") return (Math.max(cqWidth, cqHeight) * amount) / 100;
  return Math.max(0, parentExtent);
}

/**
 * Estimate how many equally-sharing `fill` children fit along a pipe's flow
 * axis for a soft `fillMinLength` floor. Percentage tokens mean "N per screen"
 * (`33%` → 3, `25%` → 4) independent of extent/gap; pixel/container tokens
 * adapt to `parentExtent`. Returns `null` when there is no soft floor
 * (`fillMinLength: null`) or the floor is non-positive/unbounded.
 */
export function estimateFillVisibleCount(
  fillMinLength: FillMinLength | null | undefined,
  parentExtent: number,
  gap: number,
  optionsInput: Partial<LayoutOptions> = {},
  container?: { width: number; height: number },
): number | null {
  if (fillMinLength === null) return null;
  const raw =
    fillMinLength === undefined
      ? DEFAULT_FILL_MIN_LENGTH
      : fillMinLength;
  if (raw === null) return null;
  const token = typeof raw === "string" && isMaxLengthValue(raw)
    ? raw
    : DEFAULT_FILL_MIN_LENGTH ?? "33%";
  if (token.endsWith("%")) {
    const p = Number(token.slice(0, -1)) / 100;
    if (!Number.isFinite(p) || p <= 0) return null;
    return Math.max(1, Math.floor(1 / p + 1e-6));
  }
  const extent = Number.isFinite(parentExtent) ? Math.max(0, parentExtent) : 0;
  if (extent <= 0) return null;
  const safeGap = Number.isFinite(gap) ? Math.max(0, gap) : 0;
  const floorPx = resolveMaxLengthPx(token, extent, optionsInput, container);
  if (!Number.isFinite(floorPx) || floorPx <= 0) return null;
  const denom = floorPx + safeGap;
  if (denom <= 0) return null;
  return Math.max(1, Math.floor((extent + safeGap) / denom + 1e-6));
}

/**
 * Resolve a pipe gap token to pixels along the pipe's inner flow-axis extent.
 * Pixel numbers pass through; `"var(--layout-gap)"` (and `null`/`undefined`)
 * uses `options.gap`; CSS lengths reuse {@link resolveMaxLengthPx} (`%` against
 * `parentExtent`; cqmin/cqmax against `container` when supplied; viewport
 * units against `options`).
 */
export function resolveGapPx(
  value: GapValue | null | undefined,
  optionsInput: Partial<LayoutOptions> = {},
  parentExtent = 0,
  container?: { width: number; height: number },
): number {
  const options = defaultLayoutOptions(optionsInput);
  if (value === null || value === undefined) return options.gap;
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : options.gap;
  }
  if (value === LAYOUT_GAP_TOKEN) return options.gap;
  if (isMaxLengthValue(value)) {
    return resolveMaxLengthPx(value, parentExtent, options, container);
  }
  return options.gap;
}

export function defaultLayoutOptions(overrides: Partial<LayoutOptions> = {}): LayoutOptions {
  const out = { ...DEFAULT_LAYOUT_OPTIONS };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

/** Intrinsic content size measured by an adapter (DOM/TUI). Content box only. */
export interface PaneMeasurement {
  width?: number;
  height?: number;
}

export type MeasurementMap = Record<PaneId, PaneMeasurement>;

export interface Measurement {
  panes?: MeasurementMap;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Resolved geometry & presentation metadata for one item inside a StackNode. */
export interface StackItemBox {
  id: LayerId;
  nodeId: NodeId;
  frame: Rect;
  visible: boolean;
  opacity: number;
  pointerEvents: LayerPointerEvents;
  follow: boolean;
  world: LayerWorld;
  window: LayerWindow | null;
  zIndex: number;
}

export type SizeMode = "root" | "fixed" | "fit" | "fill";

export interface NodeBox {
  id: NodeId;
  kind: LayoutNode["kind"];
  parentId: NodeId | null;
  layerId: LayerId;
  depth: number;
  /** Absolute content-space rect inside the layer. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Only for pipes: which axis flows / scrolls. */
  flowAxis: Axis | null;
  /** Content track size (pipes / layer). */
  contentWidth: number;
  contentHeight: number;
  overflowX: boolean;
  overflowY: boolean;
  sizeMode: SizeMode;
  /** Space allocated along the parent's flow axis (equals width or height). */
  extent: number;
  /** Direct child ids in order; resolve boxes through `LayoutGeometry.byId`. */
  childIds: NodeId[];
  /** Pane: content area excluding header. */
  body?: Rect;
  /** True when the browser may size this node intrinsically (fit panes). */
  autoSize: boolean;
  /** Pipe: height of a top/bottom group strip (0 for left/right or no strip). */
  stripHeight: number;
  /** Pipe: thickness of a left/right group strip (0 otherwise). */
  stripWidth: number;
  /** Pipe: resolved tab-strip edge; `null` on panes. */
  stripPosition: StripPosition | null;
  /** Pipe: absolute layer-space rect of the strip; `null` when no strip is shown. */
  stripRect: Rect | null;
  /** Pipe: usable content rect excluding the strip (track origin). */
  inner: Rect;
  /** Pipe: resolved inherited flow mode. */
  flowMode?: "scroll" | "tabs";
  /** Pipe: resolved inherited auto-close-empty pop-out policy. */
  autoCloseEmpty?: boolean;
  /** Pipe: resolved inherited splitter resize mode. */
  resizeMode?: ResizeMode;
  /** Pipe: resolved effective gap between its children in px. */
  gap?: number;
  /** Pipe: resolved inherited max child length token; `null` = unlimited. */
  maxLength?: MaxLength | null;
  /** Pipe: resolved inherited default child length when child.size is omitted. */
  defaultLength?: DefaultLength;
  /** Pipe: resolved inherited soft floor for fill children; `null` = always split. */
  fillMinLength?: FillMinLength | null;
  /** Pipe: resolved inherited hard child minimum; `null` = no minLength floor. */
  minLength?: MinLength | null;
  /** Pipe: resolved inherited host paneType for new tabs/panes. */
  newPaneType?: string;
  /** Pipe: tab-group identity copied from the node. */
  label?: string;
  color?: string;
  /** True for geometry placeholders of inactive tabs in `flow:"tabs"` pipes. */
  hidden?: boolean;
  /** StackNode: resolved z-ordered item boxes (bottom → top). */
  stackItems?: StackItemBox[];
  /** Pane: id of the pane's internal overlay StackNode (`Pane.stackId`). */
  overlayStackId?: NodeId;
}

export interface LayerGeometry {
  layerId: LayerId;
  /**
   * World-space layer frame: full-canvas layers use the viewport size at their
   * `world` origin; window layers use `window.width`/`window.height` at `world`;
   * maximized windows use the viewport frame at the world origin (0,0).
   */
  frame: CanvasRect;
  root: NodeBox;
  boxes: NodeBox[];
  panes: NodeBox[];
  pipes: NodeBox[];
  contentWidth: number;
  contentHeight: number;
  overflowX: boolean;
  overflowY: boolean;
}

export interface LayoutGeometry {
  options: LayoutOptions;
  layers: LayerGeometry[];
  byId: Map<NodeId, NodeBox>;
  layerById: Map<LayerId, LayerGeometry>;
  /**
   * Union of frames of live (visible, non-detached, non-minimized) layers
   * that follow the canvas camera (`resolveLayerFollow(layer) === true`),
   * including pointer-through layers; hidden/detached/minimized/pinned layers
   * are excluded.
   */
  canvasBounds: CanvasBounds | null;
}

/** Runtime geometry input that never enters the serializable document. */
export interface GeometryOverrides {
  /**
   * Exact extents (px) along each node's parent flow axis. Forced sizes bypass
   * min/max clamps and `size` resolution; used by temporary expansion.
   */
  sizes?: Record<NodeId, number>;
  /** Exact extents (px) perpendicular to each node's parent flow axis. */
  crossSizes?: Record<NodeId, number>;
}

export function computeGeometry(
  doc: LayoutDoc,
  optionsInput: Partial<LayoutOptions> = {},
  measurement: Measurement = {},
  overrides: GeometryOverrides = {},
): LayoutGeometry {
  const options = defaultLayoutOptions(optionsInput);
  const byId = new Map<NodeId, NodeBox>();
  const layerById = new Map<LayerId, LayerGeometry>();
  const layers: LayerGeometry[] = [];
  const liveFrames: CanvasRect[] = [];

  for (const layer of doc.layers) {
    const rootNode = getNode(doc, layer.rootId);
    if (!rootNode || (rootNode.kind !== "pipe" && rootNode.kind !== "stack")) continue;
    const frame = canvasFrameForLayer(
      layer,
      options.viewportWidth,
      options.viewportHeight,
    );
    let root: NodeBox;
    if (rootNode.kind === "pipe") {
      const x = options.padding;
      const y = options.padding;
      const width = Math.max(0, frame.width - options.padding * 2);
      const height = Math.max(0, frame.height - options.padding * 2);
      root = layoutPipe({
        doc,
        pipe: rootNode,
        box: { x, y, width, height },
        parentId: null,
        layerId: layer.id,
        depth: 0,
        sizeMode: "root",
        isRoot: true,
        forceStrip: Boolean(layer.window),
        options,
        measurement,
        byId,
        overrides,
      });
    } else {
      root = layoutStack({
        doc,
        stack: rootNode,
        box: { x: 0, y: 0, width: frame.width, height: frame.height },
        parentId: null,
        layerId: layer.id,
        depth: 0,
        sizeMode: "root",
        isRoot: true,
        options,
        measurement,
        byId,
        overrides,
      });
    }
    const boxes: NodeBox[] = [];
    const collect = (box: NodeBox): void => {
      boxes.push(box);
      for (const childId of box.childIds) {
        const child = byId.get(childId);
        if (child && child.layerId === layer.id) collect(child);
      }
      if (box.overlayStackId) {
        const overlay = byId.get(box.overlayStackId);
        if (overlay && overlay.layerId === layer.id) collect(overlay);
      }
    };
    collect(root);
    if (isLayerLive(layer) && resolveLayerFollow(layer)) liveFrames.push(frame);
    const layerGeometry: LayerGeometry = {
      layerId: layer.id,
      frame,
      root,
      boxes,
      panes: boxes.filter((box) => box.kind === "pane" && !box.hidden),
      pipes: boxes.filter((box) => box.kind === "pipe"),
      contentWidth: root.contentWidth,
      contentHeight: root.contentHeight,
      overflowX: root.flowAxis === "x" ? root.overflowX : false,
      overflowY: root.flowAxis === "y" ? root.overflowY : false,
    };
    layers.push(layerGeometry);
    layerById.set(layer.id, layerGeometry);
  }

  return {
    options,
    layers,
    byId,
    layerById,
    canvasBounds: computeCanvasBounds(liveFrames),
  };
}

/**
 * True when a pipe renders its bottom group strip (tabs bar).
 *
 * - A non-root pipe shows the strip only when it has more than one child: a
 *   singleton pipe is just a column/pane (its `pipeName`/colour stay stored
 *   for when another child joins).
 * - Every root pipe (the layer's root strip) always shows its tab bar — even
 *   with 1 or 0 children and regardless of `flowAxis` — because its settings
 *   tab + `+` are the entry point for launching other pipes/panes (switching a
 *   root to vertical must never hide the strip and lock the user out).
 */
export function pipeHasStrip(pipe: Pipe, isRoot: boolean, singleTabsBar = false): boolean {
  // Global single-tabs-bar mode: the layer root keeps the one settings/tabs
  // strip (even on a vertical root), and nested group pipes hide theirs.
  if (singleTabsBar) return isRoot;
  if (isRoot) return true;
  return pipe.children.length > 1;
}

interface PipeLayoutInput {
  doc: LayoutDoc;
  pipe: Pipe;
  box: Rect;
  parentId: NodeId | null;
  layerId: LayerId;
  depth: number;
  sizeMode: SizeMode;
  isRoot: boolean;
  /** Window layer roots always show their strip even when vertical/singleton. */
  forceStrip?: boolean;
  options: LayoutOptions;
  measurement: Measurement;
  byId: Map<NodeId, NodeBox>;
  overrides: GeometryOverrides;
}

function activeChildOfPipe(
  doc: LayoutDoc,
  pipe: Pipe,
  layerId: LayerId,
): NodeId | null {
  const active = getLayer(doc, layerId)?.activePaneId ?? null;
  if (active) {
    for (const childId of pipe.children) {
      if (doc.nodes[childId] && isAncestor(doc, childId, active)) return childId;
    }
  }
  return pipe.children.find((childId) => Boolean(doc.nodes[childId])) ?? null;
}

/** Build zero-size placeholder boxes for every hidden tab subtree. */
function layoutHiddenNode(input: {
  doc: LayoutDoc;
  node: LayoutNode;
  x: number;
  y: number;
  parentId: NodeId;
  layerId: LayerId;
  depth: number;
  options: LayoutOptions;
  byId: Map<NodeId, NodeBox>;
}): NodeBox {
  const { doc, node, x, y, parentId, layerId, depth, options, byId } = input;
  if (node.kind === "pane") {
    const box: NodeBox = {
      id: node.id,
      kind: "pane",
      parentId,
      layerId,
      depth,
      x,
      y,
      width: 0,
      height: 0,
      flowAxis: null,
      contentWidth: 0,
      contentHeight: 0,
      overflowX: false,
      overflowY: false,
      sizeMode: "fill",
      extent: 0,
      childIds: [],
      body: { x, y, width: 0, height: 0 },
      autoSize: false,
      stripHeight: 0,
      stripWidth: 0,
      stripPosition: null,
      stripRect: null,
      inner: { x, y, width: 0, height: 0 },
      hidden: true,
    };
    byId.set(node.id, box);
    if (node.stackId) {
      const overlay = doc.nodes[node.stackId];
      if (overlay && overlay.kind === "stack") {
        box.overlayStackId = overlay.id;
        layoutHiddenNode({
          doc,
          node: overlay,
          x,
          y,
          parentId: node.id,
          layerId,
          depth: depth + 1,
          options,
          byId,
        });
      }
    }
    return box;
  }
  if (node.kind === "stack") {
    const stackItems: StackItemBox[] = [];
    const box: NodeBox = {
      id: node.id,
      kind: "stack",
      parentId,
      layerId,
      depth,
      x,
      y,
      width: 0,
      height: 0,
      flowAxis: null,
      contentWidth: 0,
      contentHeight: 0,
      overflowX: false,
      overflowY: false,
      sizeMode: "fill",
      extent: 0,
      childIds: [],
      autoSize: false,
      stripHeight: 0,
      stripWidth: 0,
      stripPosition: null,
      stripRect: null,
      inner: { x, y, width: 0, height: 0 },
      hidden: true,
      stackItems,
      ...(node.label !== undefined ? { label: node.label } : {}),
    };
    byId.set(node.id, box);
    for (let index = 0; index < node.items.length; index += 1) {
      const item = node.items[index]!;
      const child = doc.nodes[item.nodeId];
      if (!child) continue;
      stackItems.push({
        id: item.id,
        nodeId: item.nodeId,
        frame: { x, y, width: 0, height: 0 },
        visible: isStackItemVisible(item),
        opacity: resolveStackItemOpacity(item),
        pointerEvents: resolveStackItemPointerEvents(item),
        follow: resolveStackItemFollow(item),
        world: resolveStackItemWorld(item),
        window: resolveStackItemWindow(item),
        zIndex: index + 1,
      });
      const hiddenChild = layoutHiddenNode({
        doc,
        node: child,
        x,
        y,
        parentId: node.id,
        layerId,
        depth: depth + 1,
        options,
        byId,
      });
      box.childIds.push(hiddenChild.id);
    }
    return box;
  }
  const pipe: Pipe = node;
  const traits = resolvePipeTraits(doc, pipe.id);
  const box: NodeBox = {
    id: pipe.id,
    kind: "pipe",
    parentId,
    layerId,
    depth,
    x,
    y,
    width: 0,
    height: 0,
    flowAxis: pipe.flowAxis,
    contentWidth: 0,
    contentHeight: 0,
    overflowX: false,
    overflowY: false,
    sizeMode: "fill",
    extent: 0,
    childIds: [],
    autoSize: false,
    stripHeight: 0,
    stripWidth: 0,
    stripPosition: traits.stripPosition,
    stripRect: null,
    inner: { x, y, width: 0, height: 0 },
    hidden: true,
    flowMode: traits.flow,
    autoCloseEmpty: traits.autoCloseEmpty,
    resizeMode: traits.resizeMode,
    gap: resolveGapPx(traits.gap, options, 0),
    maxLength: traits.maxLength,
    defaultLength: traits.defaultLength,
    fillMinLength: traits.fillMinLength,
    minLength: traits.minLength,
    newPaneType: traits.newPaneType,
    ...(pipe.label !== undefined ? { label: pipe.label } : {}),
    ...(pipe.color !== undefined ? { color: pipe.color } : {}),
  };
  byId.set(pipe.id, box);
  for (const childId of pipe.children) {
    const child = doc.nodes[childId];
    if (!child) continue;
    const hiddenChild = layoutHiddenNode({
      doc,
      node: child,
      x,
      y,
      parentId: pipe.id,
      layerId,
      depth: depth + 1,
      options,
      byId,
    });
    box.childIds.push(hiddenChild.id);
  }
  return box;
}

/** Strip geometry primitive shared by layoutPipe / planPipeExpand / intrinsic. */
function pipeStripGeometry(
  box: Rect,
  side: StripPosition,
  hasStrip: boolean,
  headerSize: number,
  scrollPadding = 0,
): {
  inner: Rect;
  visible: Rect;
  stripRect: Rect | null;
  stripWidth: number;
  stripHeight: number;
} {
  let inner: Rect;
  let stripRect: Rect | null = null;
  let stripWidth = 0;
  let stripHeight = 0;
  if (!hasStrip) {
    inner = { x: box.x, y: box.y, width: box.width, height: box.height };
  } else if (side === "top") {
    inner = {
      x: box.x,
      y: box.y + headerSize,
      width: box.width,
      height: Math.max(0, box.height - headerSize),
    };
    stripRect = { x: box.x, y: box.y, width: box.width, height: headerSize };
    stripHeight = headerSize;
  } else if (side === "left") {
    inner = {
      x: box.x + headerSize,
      y: box.y,
      width: Math.max(0, box.width - headerSize),
      height: box.height,
    };
    stripRect = { x: box.x, y: box.y, width: headerSize, height: box.height };
    stripWidth = headerSize;
  } else if (side === "right") {
    inner = {
      x: box.x,
      y: box.y,
      width: Math.max(0, box.width - headerSize),
      height: box.height,
    };
    stripRect = {
      x: box.x + Math.max(0, box.width - headerSize),
      y: box.y,
      width: headerSize,
      height: box.height,
    };
    stripWidth = headerSize;
  } else {
    inner = {
      x: box.x,
      y: box.y,
      width: box.width,
      height: Math.max(0, box.height - headerSize),
    };
    stripRect = {
      x: box.x,
      y: box.y + Math.max(0, box.height - headerSize),
      width: box.width,
      height: headerSize,
    };
    stripHeight = headerSize;
  }
  const visible: Rect = { ...inner };
  if (scrollPadding > 0) {
    const inset = Math.min(scrollPadding, inner.width / 2, inner.height / 2);
    inner = {
      x: inner.x + inset,
      y: inner.y + inset,
      width: Math.max(0, inner.width - inset * 2),
      height: Math.max(0, inner.height - inset * 2),
    };
  }
  return { inner, visible, stripRect, stripWidth, stripHeight };
}

function stripConsumesAxis(side: StripPosition, axis: Axis): boolean {
  return axis === "x" ? side === "left" || side === "right" : side === "top" || side === "bottom";
}

function layoutPipe(input: PipeLayoutInput): NodeBox {
  const { doc, pipe, box, options, measurement, layerId, depth, byId, overrides } = input;
  const axis = pipe.flowAxis;
  const traits = resolvePipeTraits(doc, pipe.id);
  const stripPosition = traits.stripPosition;
  const hasStrip =
    pipeHasStrip(pipe, input.isRoot, traits.singleTabsBar) ||
    (input.isRoot && input.forceStrip === true);
  const { inner, stripRect, stripWidth, stripHeight } = pipeStripGeometry(
    box,
    stripPosition,
    hasStrip,
    options.headerSize,
    options.scrollPadding,
  );
  const innerFlow = axis === "x" ? inner.width : inner.height;
  const gap = resolveGapPx(traits.gap, options, innerFlow, inner);
  // `100%` is the parent's visible content length inside the strip and scroll
  // padding (the track area where children actually live), so 100% never
  // pushes the scroll body into overflow.
  const maxLengthReference = innerFlow;
  const flow = traits.flow;

  if (flow === "tabs") {
    // Tabs mode: exactly one child (the active tab) fills the inner box; all
    // other children become hidden placeholders carrying their subtree boxes.
    const activeId = activeChildOfPipe(doc, pipe, layerId);
    const nodeBox: NodeBox = {
      id: pipe.id,
      kind: "pipe",
      parentId: input.parentId,
      layerId,
      depth,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      flowAxis: axis,
      contentWidth: inner.width,
      contentHeight: inner.height,
      overflowX: false,
      overflowY: false,
      sizeMode: input.sizeMode,
      extent: axis === "x" ? box.width : box.height,
      childIds: [],
      autoSize: false,
      stripHeight,
      stripWidth,
      stripPosition,
      stripRect,
      inner,
      flowMode: traits.flow,
      autoCloseEmpty: traits.autoCloseEmpty,
      resizeMode: traits.resizeMode,
      gap,
      maxLength: traits.maxLength,
      defaultLength: traits.defaultLength,
      fillMinLength: traits.fillMinLength,
      minLength: traits.minLength,
      newPaneType: traits.newPaneType,
      ...(pipe.label !== undefined ? { label: pipe.label } : {}),
      ...(pipe.color !== undefined ? { color: pipe.color } : {}),
    };
    byId.set(pipe.id, nodeBox);
    for (const childId of pipe.children) {
      const child = doc.nodes[childId];
      if (!child) continue;
      if (childId === activeId) {
        const maxExtent = resolveMaxLengthPx(traits.maxLength, maxLengthReference, options, inner);
        const minTrait =
          traits.minLength === null
            ? null
            : resolveMaxLengthPx(traits.minLength, maxLengthReference, options, inner);
        const activeMin = minTrait ?? 0;
        let extent = Math.min(innerFlow, maxExtent);
        if (Number.isFinite(maxExtent) && maxExtent < innerFlow) {
          extent = Math.max(activeMin, maxExtent);
        } else {
          extent = Math.max(activeMin, extent);
        }
        const activeCross = resolveNodeCrossExtent(
          doc,
          child,
          axis,
          inner,
          options,
          measurement,
          overrides,
        );
        const activeBox: Rect =
          axis === "x"
            ? { x: inner.x, y: inner.y, width: extent, height: activeCross }
            : { x: inner.x, y: inner.y, width: activeCross, height: extent };
        const rendered = layoutNode({
          doc,
          node: child,
          box: activeBox,
          parentId: pipe.id,
          layerId,
          depth: depth + 1,
          sizeMode: "fill",
          options,
          measurement,
          byId,
          overrides: input.overrides,
        });
        if (rendered) nodeBox.childIds.push(rendered.id);
      } else {
        const hiddenChild = layoutHiddenNode({
          doc,
          node: child,
          x: inner.x,
          y: inner.y,
          parentId: pipe.id,
          layerId,
          depth: depth + 1,
          options,
          byId,
        });
        nodeBox.childIds.push(hiddenChild.id);
      }
    }
    return nodeBox;
  }

  const maxChildExtent = resolveMaxLengthPx(traits.maxLength, maxLengthReference, options, inner);
  const minChildExtent =
    traits.minLength === null
      ? null
      : resolveMaxLengthPx(traits.minLength, maxLengthReference, options, inner);
  const childNodes = pipe.children
    .map((childId) => doc.nodes[childId])
    .filter((node): node is LayoutNode => Boolean(node));
  // Percentage defaults share the viewport minus one gap (sway-style half
  // split: two unsized columns + gap fill the parent exactly; extra columns
  // keep the same width and scroll).
  const defaultReference = Math.max(0, innerFlow - gap);
  type Entry = {
    node: LayoutNode;
    mode: SizeMode;
    fixed: number;
    intrinsic: number;
    extent: number;
    explicit: boolean;
  };
  const entries: Entry[] = [];
  const traitMin = (node: LayoutNode): number =>
    Math.max(nodeOwnMin(node, axis, options), minChildExtent ?? 0);
  const fillMin = (node: LayoutNode): number =>
    Math.max(
      nodeOwnMin(node, axis, options),
      minChildExtent ?? minExtent(node, axis, options),
    );
  const clampByTraits = (extent: number, node: LayoutNode): number => {
    let out = Math.max(traitMin(node), extent);
    if (Number.isFinite(maxChildExtent) && out > maxChildExtent) {
      // maxLength only caps; it never undercuts the hard min floor.
      out = Math.max(traitMin(node), maxChildExtent);
    }
    return out;
  };
  for (const node of childNodes) {
    const forced = overrides.sizes?.[node.id];
    let mode: SizeMode;
    let fixed: number;
    let explicit = false;
    if (typeof forced === "number" && Number.isFinite(forced)) {
      // Runtime expansion sizes are exact: "100% of parent inner flow" must
      // not be clamped by trait min/max or legacy bounds.
      mode = "fixed";
      fixed = Math.max(0, forced);
    } else if (node.size === undefined) {
      // No code-requested width/height: fall back to the parent pipe's
      // inherited defaultLength (root default "50%").
      const fallback = traits.defaultLength;
      if (fallback === "fit" || fallback === "fill") {
        mode = fallback;
        fixed = 0;
      } else if (fallback.endsWith("%")) {
        mode = "fixed";
        fixed = resolveMaxLengthPx(fallback, defaultReference, options, inner);
      } else {
        mode = "fixed";
        fixed = resolveMaxLengthPx(fallback, maxLengthReference, options, inner);
      }
    } else {
      explicit = true;
      mode = resolveSizeMode(node);
      fixed = mode === "fixed" && typeof node.size === "number" ? node.size : 0;
    }
    const intrinsic =
      mode === "fit" ? intrinsicExtent(doc, node, axis, options, measurement) : 0;
    entries.push({ node, mode, fixed, intrinsic, extent: 0, explicit });
  }

  const gapTotal = gap * Math.max(0, entries.length - 1);
  // Fixed/fit children are clamped hard first: their final extents determine
  // how much space remains for `fill` siblings.
  for (const entry of entries) {
    if (entry.mode === "fixed") {
      // Code-requested / defaultLength sizes: respect minLength/maxLength hard
      // limits, but do not force legacy default minimums on explicit numbers.
      entry.extent = clampByTraits(entry.fixed, entry.node);
    } else if (entry.mode === "fit") {
      entry.extent = clampByTraits(entry.intrinsic, entry.node);
    }
  }
  const fillEntries = entries.filter((entry) => entry.mode === "fill");
  const fillCount = fillEntries.length;
  const fixedCount = entries.length - fillCount;
  const fixedAndFit = entries.reduce(
    (sum, entry) => (entry.mode === "fill" ? sum : sum + entry.extent),
    0,
  );
  // A = total length available for the F fill children plus the (F - 1) gaps
  // between them. The M fixed/fit siblings consume their own M gaps.
  const availableForFill = innerFlow - fixedAndFit - fixedCount * gap;
  if (fillCount > 0) {
    const shared = (availableForFill - (fillCount - 1) * gap) / fillCount;
    const softToken = traits.fillMinLength;
    if (softToken === null) {
      // No soft floor: preserve the classic unlimited equal split (still
      // bounded by each child's hard minimum via clampByTraits).
      const extent = Math.max(0, shared);
      for (const entry of fillEntries) {
        entry.extent = clampByTraits(Math.max(extent, fillMin(entry.node)), entry.node);
      }
    } else {
      const token =
        typeof softToken === "string" && isMaxLengthValue(softToken)
          ? softToken
          : (DEFAULT_FILL_MIN_LENGTH ?? "33%");
      let softFloor: number;
      if (token.endsWith("%")) {
        // Whole-slot percentage: p of (H + g) minus one gap avoids gap eating
        // into 33% (3 children at H=900,g=8 stay at 294.67 instead of 291.64).
        const p = Number(token.slice(0, -1)) / 100;
        softFloor = Number.isFinite(p) ? Math.max(0, p * (innerFlow + gap) - gap) : 0;
      } else {
        softFloor = resolveMaxLengthPx(token, maxLengthReference, options, inner);
      }
      const effectiveFloor = Math.max(
        softFloor,
        ...fillEntries.map((entry) => fillMin(entry.node)),
      );
      let fillExtent: number;
      if (shared >= effectiveFloor - 0.5) {
        fillExtent = Math.max(0, shared);
      } else {
        // Integer-slot freeze: fit k complete shares, keep all existing fill
        // children at that frozen share and let extra children append/scroll.
        const denom = effectiveFloor + gap;
        const k =
          denom <= 0
            ? fillCount
            : Math.max(
                1,
                Math.min(fillCount, Math.floor((availableForFill + gap) / denom + 1e-6)),
              );
        fillExtent =
          availableForFill < effectiveFloor
            ? effectiveFloor
            : (availableForFill - (k - 1) * gap) / k;
      }
      for (const entry of fillEntries) {
        entry.extent = clampByTraits(Math.max(fillExtent, fillMin(entry.node)), entry.node);
      }
    }
  }

  const contentExtent = entries.reduce((sum, entry) => sum + entry.extent, 0) + gapTotal;
  const contentBox: Rect =
    axis === "x"
      ? { x: inner.x, y: inner.y, width: Math.max(inner.width, contentExtent), height: inner.height }
      : { x: inner.x, y: inner.y, width: inner.width, height: Math.max(inner.height, contentExtent) };

  const nodeBox: NodeBox = {
    id: pipe.id,
    kind: "pipe",
    parentId: input.parentId,
    layerId,
    depth,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    flowAxis: axis,
    contentWidth: contentBox.width,
    contentHeight: contentBox.height,
    overflowX: axis === "x" && contentExtent > inner.width + 0.5,
    overflowY: axis === "y" && contentExtent > inner.height + 0.5,
    sizeMode: input.sizeMode,
    extent: axis === "x" ? box.width : box.height,
    childIds: [],
    autoSize: false,
    stripHeight,
    stripWidth,
    stripPosition,
    stripRect,
    inner,
    flowMode: traits.flow,
    autoCloseEmpty: traits.autoCloseEmpty,
    resizeMode: traits.resizeMode,
    gap,
    maxLength: traits.maxLength,
    defaultLength: traits.defaultLength,
    fillMinLength: traits.fillMinLength,
    minLength: traits.minLength,
    newPaneType: traits.newPaneType,
    ...(pipe.label !== undefined ? { label: pipe.label } : {}),
    ...(pipe.color !== undefined ? { color: pipe.color } : {}),
  };
  byId.set(pipe.id, nodeBox);

  let cursor = 0;
  for (const entry of entries) {
    const childHeightOrWidth = resolveNodeCrossExtent(
      doc,
      entry.node,
      axis,
      inner,
      options,
      measurement,
      overrides,
    );
    const childBox: Rect =
      axis === "x"
        ? { x: inner.x + cursor, y: inner.y, width: entry.extent, height: childHeightOrWidth }
        : { x: inner.x, y: inner.y + cursor, width: childHeightOrWidth, height: entry.extent };
    const child = layoutNode({
      doc,
      node: entry.node,
      box: childBox,
      parentId: pipe.id,
      layerId,
      depth: depth + 1,
      sizeMode: entry.mode,
      options,
      measurement,
      byId,
      overrides: input.overrides,
    });
    if (child) nodeBox.childIds.push(child.id);
    cursor += entry.extent + gap;
  }

  return nodeBox;
}

interface StackLayoutInput {
  doc: LayoutDoc;
  stack: StackNode;
  box: Rect;
  parentId: NodeId | null;
  layerId: LayerId;
  depth: number;
  sizeMode: SizeMode;
  isRoot: boolean;
  parentAxis?: Axis | null;
  options: LayoutOptions;
  measurement: Measurement;
  byId: Map<NodeId, NodeBox>;
  overrides: GeometryOverrides;
}

function layoutStack(input: StackLayoutInput): NodeBox {
  const { doc, stack, box, options, measurement, layerId, depth, byId, overrides } = input;
  const stackItems: StackItemBox[] = [];
  const nodeBox: NodeBox = {
    id: stack.id,
    kind: "stack",
    parentId: input.parentId,
    layerId,
    depth,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    flowAxis: null,
    contentWidth: box.width,
    contentHeight: box.height,
    overflowX: false,
    overflowY: false,
    sizeMode: input.sizeMode,
    extent: input.parentAxis === "y" ? box.height : box.width,
    childIds: [],
    autoSize: false,
    stripHeight: 0,
    stripWidth: 0,
    stripPosition: null,
    stripRect: null,
    inner: { x: box.x, y: box.y, width: box.width, height: box.height },
    stackItems,
    ...(stack.label !== undefined ? { label: stack.label } : {}),
  };
  byId.set(stack.id, nodeBox);

  for (let index = 0; index < stack.items.length; index += 1) {
    const item = stack.items[index]!;
    const child = doc.nodes[item.nodeId];
    if (!child) continue;
    const world = resolveStackItemWorld(item);
    const window = resolveStackItemWindow(item);
    const itemFrame: Rect = window
      ? window.state === "maximized"
        ? { x: box.x, y: box.y, width: box.width, height: box.height }
        : {
            x: box.x + world.x,
            y: box.y + world.y,
            width: Math.max(0, window.width),
            height: Math.max(0, window.height),
          }
      : {
          x: box.x + world.x,
          y: box.y + world.y,
          width: box.width,
          height: box.height,
        };
    stackItems.push({
      id: item.id,
      nodeId: item.nodeId,
      frame: itemFrame,
      visible: isStackItemVisible(item),
      opacity: resolveStackItemOpacity(item),
      pointerEvents: resolveStackItemPointerEvents(item),
      follow: resolveStackItemFollow(item),
      world,
      window,
      zIndex: index + 1,
    });
    let rendered: NodeBox | null = null;
    if (child.kind === "pipe") {
      const pad = input.isRoot ? options.padding : 0;
      const pipeBox: Rect =
        pad > 0
          ? {
              x: itemFrame.x + pad,
              y: itemFrame.y + pad,
              width: Math.max(0, itemFrame.width - pad * 2),
              height: Math.max(0, itemFrame.height - pad * 2),
            }
          : itemFrame;
      rendered = layoutPipe({
        doc,
        pipe: child,
        box: pipeBox,
        parentId: stack.id,
        layerId,
        depth: depth + 1,
        sizeMode: "fill",
        isRoot: true,
        forceStrip: Boolean(window),
        options,
        measurement,
        byId,
        overrides,
      });
    } else if (child.kind === "stack") {
      rendered = layoutStack({
        doc,
        stack: child,
        box: itemFrame,
        parentId: stack.id,
        layerId,
        depth: depth + 1,
        sizeMode: "fill",
        isRoot: input.isRoot,
        options,
        measurement,
        byId,
        overrides,
      });
    } else {
      rendered = layoutPane({
        doc,
        node: child,
        box: itemFrame,
        parentId: stack.id,
        layerId,
        depth: depth + 1,
        sizeMode: "fill",
        options,
        measurement,
        byId,
        overrides,
      });
    }
    if (rendered) nodeBox.childIds.push(rendered.id);
  }
  return nodeBox;
}

interface NodeLayoutInput {
  doc: LayoutDoc;
  node: LayoutNode;
  box: Rect;
  parentId: NodeId | null;
  layerId: LayerId;
  depth: number;
  sizeMode: SizeMode;
  options: LayoutOptions;
  measurement: Measurement;
  byId: Map<NodeId, NodeBox>;
  overrides: GeometryOverrides;
}

function layoutNode(input: NodeLayoutInput): NodeBox | null {
  const { node } = input;
  if (node.kind === "pipe") {
    return layoutPipe({
      doc: input.doc,
      pipe: node,
      box: input.box,
      parentId: input.parentId,
      layerId: input.layerId,
      depth: input.depth,
      sizeMode: input.sizeMode,
      isRoot: false,
      options: input.options,
      measurement: input.measurement,
      byId: input.byId,
      overrides: input.overrides,
    });
  }
  if (node.kind === "stack") {
    const parentNode = input.parentId ? input.doc.nodes[input.parentId] : undefined;
    const parentAxis = parentNode?.kind === "pipe" ? parentNode.flowAxis : null;
    return layoutStack({
      doc: input.doc,
      stack: node,
      box: input.box,
      parentId: input.parentId,
      layerId: input.layerId,
      depth: input.depth,
      sizeMode: input.sizeMode,
      isRoot: false,
      parentAxis,
      options: input.options,
      measurement: input.measurement,
      byId: input.byId,
      overrides: input.overrides,
    });
  }
  return layoutPane(input);
}

function layoutPane(input: NodeLayoutInput): NodeBox {
  const { node, box } = input;
  const pane = node as Extract<LayoutNode, { kind: "pane" }>;
  const header = input.options.headerSize;
  const bodyHeight = Math.max(0, box.height - header);
  const body: Rect = { x: box.x, y: box.y, width: box.width, height: bodyHeight };
  const paneBox: NodeBox = {
    id: pane.id,
    kind: "pane",
    parentId: input.parentId,
    layerId: input.layerId,
    depth: input.depth,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    flowAxis: null,
    contentWidth: box.width,
    contentHeight: bodyHeight,
    overflowX: false,
    overflowY: false,
    sizeMode: input.sizeMode,
    extent: box.width,
    childIds: [],
    body,
    // A fit pane is sized by its content (the adapter measures content height).
    autoSize: input.sizeMode === "fit",
    stripHeight: 0,
    stripWidth: 0,
    stripPosition: null,
    stripRect: null,
    inner: { x: box.x, y: box.y, width: box.width, height: box.height },
  };
  input.byId.set(pane.id, paneBox);
  if (pane.stackId) {
    const overlay = input.doc.nodes[pane.stackId];
    if (overlay && overlay.kind === "stack") {
      paneBox.overlayStackId = overlay.id;
      layoutStack({
        doc: input.doc,
        stack: overlay,
        box: body,
        parentId: pane.id,
        layerId: input.layerId,
        depth: input.depth + 1,
        sizeMode: "fill",
        isRoot: false,
        options: input.options,
        measurement: input.measurement,
        byId: input.byId,
        overrides: input.overrides,
      });
    }
  }
  return paneBox;
}

// --- sizing ---------------------------------------------------------------

function resolveSizeMode(node: LayoutNode): SizeMode {
  const size = node.size;
  if (typeof size === "number") return "fixed";
  if (size === "fill") return "fill";
  return "fit";
}

/**
 * Explicit per-node minimum (without layout/global fallbacks): pipe minSize,
 * pane minWidth/minHeight (+ its header on y). Used when trait minLength is
 * null so code-requested sizes are respected without a legacy floor.
 */
function nodeOwnMin(node: LayoutNode, axis: Axis, options: LayoutOptions): number {
  if (node.kind === "pipe" || node.kind === "stack") return node.minSize ?? 0;
  if (axis === "y") return Math.max(0, (node.minHeight ?? 0) + options.headerSize);
  return Math.max(0, node.minWidth ?? 0);
}

/**
 * Resolve a child's cross-axis extent (perpendicular to its parent's flow).
 * Defaults: horizontal parent → `100cqmin` of the parent visible box (full
 * height in landscape, min-dimension in portrait); vertical parent → `fill`
 * (full width). Explicit values override; numeric/cq tokens let individual
 * root children resize their height without wrapping in a nested pipe.
 */
function resolveNodeCrossExtent(
  doc: LayoutDoc,
  node: LayoutNode,
  parentAxis: Axis,
  parentVisible: Rect,
  options: LayoutOptions,
  measurement: Measurement,
  overrides: GeometryOverrides,
): number {
  const crossAxis: Axis = parentAxis === "x" ? "y" : "x";
  const parentCross = crossAxis === "x" ? parentVisible.width : parentVisible.height;
  const forced = overrides.crossSizes?.[node.id];
  const min = Math.min(minExtent(node, crossAxis, options), parentCross);
  if (typeof forced === "number" && Number.isFinite(forced)) {
    return Math.max(0, forced);
  }
  const raw = node.crossSize;
  let value: number;
  if (raw === undefined) {
    value =
      parentAxis === "x"
        ? resolveMaxLengthPx(DEFAULT_CROSS_SIZE, parentCross, options, parentVisible)
        : parentCross;
  } else if (typeof raw === "number") {
    value = raw;
  } else if (raw === "fill") {
    value = parentCross;
  } else if (raw === "fit") {
    value = intrinsicExtent(doc, node, crossAxis, options, measurement);
  } else {
    value = resolveMaxLengthPx(raw, parentCross, options, parentVisible);
  }
  return Math.min(parentCross, Math.max(min, Math.max(0, value)));
}

/** Extent a node needs along `axis` when it is `"fit"`. */
export function intrinsicExtent(
  doc: LayoutDoc,
  node: LayoutNode,
  axis: Axis,
  options: LayoutOptions,
  measurement: Measurement = {},
): number {
  if (node.kind === "pane") return paneIntrinsic(node, axis, options, measurement);
  if (node.kind === "stack") return stackIntrinsic(doc, node, axis, options, measurement);
  return pipeIntrinsic(doc, node, axis, options, measurement);
}

function stackIntrinsic(
  doc: LayoutDoc,
  stack: StackNode,
  axis: Axis,
  options: LayoutOptions,
  measurement: Measurement,
): number {
  let extent = 0;
  for (const item of stack.items) {
    const child = doc.nodes[item.nodeId];
    if (!child) continue;
    extent = Math.max(extent, intrinsicExtent(doc, child, axis, options, measurement));
  }
  return Math.max(stack.minSize ?? options.minPipeSize, extent);
}

function paneIntrinsic(
  pane: Extract<LayoutNode, { kind: "pane" }>,
  axis: Axis,
  options: LayoutOptions,
  measurement: Measurement,
): number {
  const measured = measurement.panes?.[pane.id];
  if (axis === "y") {
    const content = measured?.height ?? pane.minHeight ?? options.defaultPaneExtent;
    return Math.max(options.minPaneHeight, content + options.headerSize);
  }
  const content = measured?.width ?? pane.minWidth ?? options.defaultPaneExtent;
  return Math.max(options.minPaneWidth, content);
}

function pipeIntrinsic(
  doc: LayoutDoc,
  pipe: Pipe,
  axis: Axis,
  options: LayoutOptions,
  measurement: Measurement,
): number {
  const traits = resolvePipeTraits(doc, pipe.id);
  let extent = 0;
  let gap = 0;
  if (traits.flow === "tabs") {
    const layer = doc.layers.find((item) => isAncestor(doc, item.rootId, pipe.id));
    const activeId = activeChildOfPipe(doc, pipe, layer?.id ?? "");
    const child = activeId ? doc.nodes[activeId] : undefined;
    extent = child ? intrinsicExtent(doc, child, axis, options, measurement) : 0;
  } else {
    let count = 0;
    for (const childId of pipe.children) {
      const child = doc.nodes[childId];
      if (!child) continue;
      if (pipe.flowAxis === axis) {
        extent += intrinsicExtent(doc, child, axis, options, measurement);
        count += 1;
      } else {
        extent = Math.max(extent, intrinsicExtent(doc, child, axis, options, measurement));
      }
    }
    if (pipe.flowAxis === axis && count > 1) {
      gap = resolveGapPx(traits.gap, options, extent);
      extent += gap * (count - 1);
    }
  }
  // A group strip eats space on its edge; window layer roots always show one.
  const ownerLayer = doc.layers.find((layer) => layer.rootId === pipe.id);
  const isRoot = Boolean(ownerLayer);
  const hasStrip =
    pipeHasStrip(pipe, isRoot, traits.singleTabsBar) ||
    (isRoot && Boolean(ownerLayer?.window));
  if (
    hasStrip &&
    stripConsumesAxis(resolvePipeTraits(doc, pipe.id).stripPosition, axis)
  ) {
    extent += options.headerSize;
  }
  extent += options.scrollPadding * 2;
  return Math.max(pipe.minSize ?? options.minPipeSize, extent);
}

function minExtent(node: LayoutNode, axis: Axis, options: LayoutOptions): number {
  if (node.kind === "pipe" || node.kind === "stack") return node.minSize ?? options.minPipeSize;
  if (axis === "y") return Math.max(options.minPaneHeight, (node.minHeight ?? 0) + options.headerSize);
  return Math.max(options.minPaneWidth, node.minWidth ?? 0);
}

/**
 * Pure runtime plan for the pipe-settings "Expand" action: temporarily enlarge a
 * non-root pipe to 100% of every ancestor's usable flow extent, and recursively
 * make every node inside that pipe fill its parent's usable extent too.
 *
 * For every edge on `root → target` and every edge inside `target`'s subtree,
 * the child receives a forced size equal to the parent's flow-axis inner
 * extent (width for x-flow, height minus strip for y-flow). Cross-axis always
 * fills by construction, so each pipe's strip is subtracted exactly once per
 * level. Sibling branches outside the target path keep their normal sizes, and
 * the document is never mutated — geometry consumes the returned overrides via
 * `computeGeometry(doc, options, measurement, { sizes })`.
 */
export function planPipeExpandOverrides(
  doc: LayoutDoc,
  targetId: NodeId,
  optionsInput: Partial<LayoutOptions> = {},
): GeometryOverrides {
  const target = doc.nodes[targetId];
  if (!target || target.kind !== "pipe") return {};
  const path = pathOf(doc, targetId);
  if (path.length < 2) return {}; // root pipe has no parent to expand into
  const root = doc.nodes[path[0]!];
  if (!root || root.kind !== "pipe") return {};
  // Only expand pipes that actually belong to a layer root chain.
  const rootLayer = doc.layers.find((layer) => layer.rootId === root.id);
  if (!rootLayer) return {};
  const options = defaultLayoutOptions(optionsInput);
  const header = options.headerSize;
  const sizes: Record<NodeId, number> = {};
  const crossSizes: Record<NodeId, number> = {};
  const rootFrame = canvasFrameForLayer(
    rootLayer,
    options.viewportWidth,
    options.viewportHeight,
  );
  const rootBox = {
    width: Math.max(0, rootFrame.width - options.padding * 2),
    height: Math.max(0, rootFrame.height - options.padding * 2),
  };
  type BoxRecord = {
    box: { width: number; height: number };
    side: StripPosition;
    hasStrip: boolean;
  };
  const innerDims = (record: BoxRecord): { width: number; height: number } => {
    const { inner } = pipeStripGeometry(
      { x: 0, y: 0, width: record.box.width, height: record.box.height },
      record.side,
      record.hasStrip,
      header,
      options.scrollPadding,
    );
    return { width: inner.width, height: inner.height };
  };
  const rootTraits = resolvePipeTraits(doc, root.id);
  const rootRecord: BoxRecord = {
    box: rootBox,
    side: rootTraits.stripPosition,
    hasStrip:
      pipeHasStrip(root, true, rootTraits.singleTabsBar) ||
      Boolean(rootLayer?.window),
  };
  // Walk root → target, forcing each path child to fill its parent's inner flow.
  let parent = root;
  const boxes = new Map<NodeId, BoxRecord>();
  boxes.set(root.id, rootRecord);
  for (let index = 1; index < path.length; index += 1) {
    const parentRecord = boxes.get(parent.id) ?? rootRecord;
    const inner = innerDims(parentRecord);
    const extent = parent.flowAxis === "x" ? inner.width : inner.height;
    const childId = path[index]!;
    sizes[childId] = extent;
    crossSizes[childId] = parent.flowAxis === "x" ? inner.height : inner.width;
    const childBox =
      parent.flowAxis === "x"
        ? { width: extent, height: inner.height }
        : { width: inner.width, height: extent };
    const child = doc.nodes[childId];
    if (!child) return {};
    if (child.kind === "pipe") {
      const childTraits = resolvePipeTraits(doc, child.id);
      const record: BoxRecord = {
        box: childBox,
        side: childTraits.stripPosition,
        hasStrip: pipeHasStrip(child, false, childTraits.singleTabsBar),
      };
      boxes.set(childId, record);
      parent = child;
    }
  }
  const targetRecord = boxes.get(targetId);
  if (!targetRecord) return { sizes, crossSizes };

  // Recurse inside the target: every descendant edge fills its own parent.
  type Visit = { pipe: Pipe; record: BoxRecord; seen: Set<NodeId> };
  const stack: Visit[] = [
    { pipe: target as Pipe, record: targetRecord, seen: new Set([targetId]) },
  ];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const inner = innerDims(current.record);
    const extent = current.pipe.flowAxis === "x" ? inner.width : inner.height;
    for (const childId of current.pipe.children) {
      if (current.seen.has(childId)) continue;
      const child = doc.nodes[childId];
      if (!child) continue;
      sizes[childId] = extent;
      crossSizes[childId] = current.pipe.flowAxis === "x" ? inner.height : inner.width;
      if (child.kind === "pipe") {
        const childBox =
          current.pipe.flowAxis === "x"
            ? { width: extent, height: inner.height }
            : { width: inner.width, height: extent };
        const childTraits = resolvePipeTraits(doc, child.id);
        stack.push({
          pipe: child,
          record: {
            box: childBox,
            side: childTraits.stripPosition,
            hasStrip: pipeHasStrip(child, false, childTraits.singleTabsBar),
          },
          seen: new Set([...current.seen, childId]),
        });
      }
    }
  }
  return { sizes, crossSizes };
}

/** Extent a node currently occupies along its parent's flow axis. */
export function nodeExtent(geometry: LayoutGeometry, nodeId: NodeId): number | null {
  const box = geometry.byId.get(nodeId);
  if (!box) return null;
  const parent = box.parentId ? geometry.byId.get(box.parentId) : null;
  if (!parent || parent.flowAxis === null) return null;
  return parent.flowAxis === "x" ? box.width : box.height;
}

// --- interaction helpers --------------------------------------------------

/**
 * Insertion index for a pointer inside a pipe's content track.
 * `offset` is the position along the pipe's flow axis, relative to the content
 * track origin (i.e. already corrected for the pipe's scroll offset).
 */
export function dropIndexInPipe(
  geometry: LayoutGeometry,
  pipeId: NodeId,
  offset: number,
  excludeId?: NodeId,
): number {
  const pipe = geometry.byId.get(pipeId);
  if (!pipe || pipe.flowAxis === null) return 0;
  const axis = pipe.flowAxis;
  const boxes = pipe.childIds
    .map((childId) => geometry.byId.get(childId))
    .filter((child): child is NodeBox => child !== undefined && child.id !== excludeId);
  for (let index = 0; index < boxes.length; index += 1) {
    const child = boxes[index]!;
    const start = axis === "x" ? child.x - pipe.inner.x : child.y - pipe.inner.y;
    const extent = axis === "x" ? child.width : child.height;
    if (offset < start + extent / 2) return index;
  }
  return boxes.length;
}

/** Offset of a pane's slot inside an ancestor pipe's content track. */
export function slotOffsetInPipe(
  geometry: LayoutGeometry,
  pipeId: NodeId,
  nodeId: NodeId,
): number | null {
  const pipe = geometry.byId.get(pipeId);
  const node = geometry.byId.get(nodeId);
  if (!pipe || !node || pipe.flowAxis === null) return null;
  return pipe.flowAxis === "x" ? node.x - pipe.inner.x : node.y - pipe.inner.y;
}

export interface ScrollStep {
  pipeId: NodeId;
  left: number;
  top: number;
}

/**
 * Scroll offsets needed to reveal any node (`paneId` or a pipe branch), from
 * the outermost layer root to the innermost pipe. Offsets are absolute
 * targets, not deltas. `center` aligns the node's center with each ancestor
 * pipe's visible inner box, which composes naturally for nested pipes: each
 * ancestor has its own native scroller, so no special nested-camera math is
 * needed.
 */
export function scrollPlanForNode(
  geometry: LayoutGeometry,
  nodeId: NodeId,
  align: "start" | "nearest" | "center" = "nearest",
  current: Record<NodeId, { left: number; top: number }> = {},
): ScrollStep[] {
  const target = geometry.byId.get(nodeId);
  if (!target) return [];
  const steps: ScrollStep[] = [];
  let child = target;
  while (child.parentId) {
    const parent = geometry.byId.get(child.parentId);
    if (!parent) break;
    if (parent.flowAxis === null) {
      if (parent.kind === "stack" || parent.kind === "pane") {
        child = parent;
        continue;
      }
      break;
    }
    const axis = parent.flowAxis;
    const inner = axis === "x" ? parent.inner.width : parent.inner.height;
    const content = axis === "x" ? parent.contentWidth : parent.contentHeight;
    const max = Math.max(0, content - inner);
    const offset = axis === "x" ? child.x - parent.inner.x : child.y - parent.inner.y;
    const extent = axis === "x" ? child.width : child.height;
    const currentOffset = axis === "x" ? (current[parent.id]?.left ?? 0) : (current[parent.id]?.top ?? 0);
    let next = currentOffset;
    if (align === "start") next = offset - geometry.options.padding;
    else if (align === "center") next = offset + extent / 2 - inner / 2;
    else {
      const visibleStart = currentOffset;
      const visibleEnd = currentOffset + inner;
      if (offset < visibleStart) next = offset;
      else if (offset + extent > visibleEnd) next = offset + extent - inner;
    }
    next = Math.max(0, Math.min(max, next));
    if (axis === "x") steps.unshift({ pipeId: parent.id, left: next, top: current[parent.id]?.top ?? 0 });
    else steps.unshift({ pipeId: parent.id, left: current[parent.id]?.left ?? 0, top: next });
    child = parent;
  }
  return steps;
}

/** Every pane box of a layer, in visual order. */
export function layerPaneBoxes(geometry: LayoutGeometry, layerId: LayerId): NodeBox[] {
  return geometry.layerById.get(layerId)?.panes ?? [];
}

/** Layer under the active one, or `null`. */
export function layerBelow(doc: LayoutDoc, layerId: LayerId): LayerId | null {
  const index = doc.layers.findIndex((layer) => layer.id === layerId);
  return index > 0 ? (doc.layers[index - 1]?.id ?? null) : null;
}

export function layerAbove(doc: LayoutDoc, layerId: LayerId): LayerId | null {
  const index = doc.layers.findIndex((layer) => layer.id === layerId);
  return index >= 0 && index < doc.layers.length - 1 ? (doc.layers[index + 1]?.id ?? null) : null;
}

export function activeLayerGeometry(doc: LayoutDoc, geometry: LayoutGeometry): LayerGeometry | null {
  const layer = getLayer(doc, doc.activeLayerId);
  if (!layer) return geometry.layers.at(-1) ?? null;
  return geometry.layerById.get(layer.id) ?? null;
}

/** Size value a pipe actually received along its parent's flow axis. */
export function pipeSizeOf(doc: LayoutDoc, pipeId: NodeId): Size | undefined {
  const node = getNode(doc, pipeId);
  return node?.kind === "pipe" ? node.size : undefined;
}
