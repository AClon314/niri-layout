#!/usr/bin/env bun
/**
 * Terminal adapter for `@niri-layout/core` — v0.1.0 model (layers → pipes → panes).
 *
 * Why this file exists: it is the proof that the core is headless. It imports
 * *only* `@niri-layout/core`, maps the boxes from `computeGeometry()` onto
 * character cells (1 cell = 1 px, `gap: 1`, `headerSize: 1`, no padding) and
 * drives the document with the same commands the DOM layer emits for a pointer
 * drag or a splitter resize.
 *
 * In v0.1.0 a `Pipe` is a tab group and a scroll tunnel at once: its children are
 * the group's members, a non-root pipe with >1 child, and the horizontal root pipe
 * renders a one-row **strip** at the bottom of its box (`[LABEL] chip chip +`).
 *
 * Usage:
 *   bun run packages/demo/src/term.ts                  # scripted frames (piped is fine)
 *   bun run packages/demo/src/term.ts --interactive    # live TUI (raw mode when a TTY)
 *   COLUMNS=110 LINES=30 bun run packages/demo/src/term.ts
 *
 * Interactive keys:
 *   h j k l / arrows   focus the neighbouring pane          (neighborPane)
 *   H J K L            move the pane across pipes           (moveCommandFor)
 *   [ ]                move the owning pipe one slot        (movePipeCommandFor)
 *   + -                resize the owning slot               (resize-node)
 *   f                  toggle pipe flow  scroll ⇄ tabs      (set-pipe-flow)
 *   r                  rename + recolour the active pipe    (set-pipe-meta)
 *   1..9               switch the active layer               (focus-layer)
 *   u / U              undo / redo
 *   q / Ctrl-C         quit
 */
import {
  activeLayer,
  applyCommand,
  computeGeometry,
  createHistory,
  createLayout,
  createPane,
  createPipe,
  defaultLayoutOptions,
  describeCommand,
  findNodePosition,
  getLayer,
  getNode,
  getPipe,
  isAncestor,
  moveCommandFor,
  movePipeCommandFor,
  neighborPane,
  nextId,
  nextPipeLabel,
  nodeExtent,
  parentOf,
  resizeCommandFor,
  resolvePipeTraits,
  scrollPlanForPane,
  type Direction,
  type LayerGeometry,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutOptions,
  type Measurement,
  type MeasurementMap,
  type NodeBox,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
} from "@niri-layout/core";

// --- cells and styles ----------------------------------------------------

const RESET = "\u001b[0m";

type CellStyle =
  | "none"
  | "frame"
  | "title"
  | "body"
  | "tab"
  | "tabOn"
  | "dim"
  | "active"
  | "activeTitle"
  | "hud"
  | "help"
  | "label"
  | "c0"
  | "c1"
  | "c2"
  | "c3"
  | "c4"
  | "c5";

/** SGR prefixes, one per semantic cell style. `dim` is used for inactive layers. */
const STYLES: Record<CellStyle, string> = {
  none: "",
  frame: "\u001b[38;5;244m",
  title: "\u001b[38;5;252m",
  body: "\u001b[38;5;238m",
  tab: "\u001b[38;5;246m",
  tabOn: "\u001b[1;48;5;238;38;5;230m",
  dim: "\u001b[38;5;238m",
  active: "\u001b[38;5;45m",
  activeTitle: "\u001b[1;38;5;45m",
  hud: "\u001b[38;5;110m",
  help: "\u001b[38;5;243m",
  label: "\u001b[38;5;250m",
  c0: "\u001b[38;5;44m",
  c1: "\u001b[38;5;75m",
  c2: "\u001b[38;5;78m",
  c3: "\u001b[38;5;214m",
  c4: "\u001b[38;5;212m",
  c5: "\u001b[38;5;141m",
};

/** Colour tokens (`pipe.color`) → ANSI palette styles. */
const COLOR_STYLES: Record<string, CellStyle> = {
  teal: "c0",
  cyan: "c0",
  blue: "c1",
  green: "c2",
  amber: "c3",
  orange: "c3",
  yellow: "c3",
  pink: "c4",
  magenta: "c4",
  purple: "c5",
  violet: "c5",
  red: "c5",
};

function colorStyle(color: string | undefined): CellStyle {
  if (!color) return "label";
  const known = COLOR_STYLES[color.toLowerCase()];
  if (known) return known;
  let hash = 0x811c9dc5;
  for (const ch of color) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return `c${hash % 6}` as CellStyle;
}

interface Cell {
  ch: string;
  style: CellStyle;
}

/** Inclusive cell rectangle. */
interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Clip = Rect;

class Canvas {
  readonly width: number;
  readonly height: number;
  private readonly cells: Cell[][];
  private clip: Clip | null = null;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.cells = Array.from({ length: this.height }, () =>
      Array.from({ length: this.width }, () => ({ ch: " ", style: "none" }) as Cell),
    );
  }

  /** Run `draw` with an extra (intersected) clip rectangle. */
  withClip(next: Clip, draw: () => void): void {
    const previous = this.clip;
    this.clip = previous ? intersectRect(previous, next) : next;
    try {
      draw();
    } finally {
      this.clip = previous;
    }
  }

  put(x: number, y: number, ch: string, style: CellStyle): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const clip = this.clip;
    if (clip && (x < clip.x0 || x > clip.x1 || y < clip.y0 || y > clip.y1)) return;
    const row = this.cells[y];
    const cell = row?.[x];
    if (!cell) return;
    cell.ch = ch;
    cell.style = style;
  }

  fill(rect: Rect, style: CellStyle): void {
    for (let y = rect.y0; y <= rect.y1; y += 1) {
      for (let x = rect.x0; x <= rect.x1; x += 1) this.put(x, y, " ", style);
    }
  }

  text(x: number, y: number, text: string, style: CellStyle, maxWidth = Number.POSITIVE_INFINITY): void {
    let offset = 0;
    for (const ch of text) {
      if (offset >= maxWidth) return;
      this.put(x + offset, y, ch, style);
      offset += 1;
    }
  }

  toString(): string {
    const lines: string[] = [];
    for (const row of this.cells) {
      let line = "";
      let style: CellStyle = "none";
      for (const cell of row) {
        if (cell.style !== style) {
          line += RESET + STYLES[cell.style];
          style = cell.style;
        }
        line += cell.ch;
      }
      lines.push(line + RESET);
    }
    return lines.join("\n");
  }
}

function intersectRect(a: Rect, b: Rect): Rect {
  return {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x1 >= b.x0 && a.x0 <= b.x1 && a.y1 >= b.y0 && a.y0 <= b.y1;
}

function isEmptyRect(rect: Rect): boolean {
  return rect.x1 < rect.x0 || rect.y1 < rect.y0;
}

function rectWidth(rect: Rect): number {
  return Math.max(0, rect.x1 - rect.x0 + 1);
}

function rectHeight(rect: Rect): number {
  return Math.max(0, rect.y1 - rect.y0 + 1);
}

function truncate(text: string, max: number): string {
  if (max <= 0) return "";
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

// --- geometry units ------------------------------------------------------

/**
 * Character-cell units: one cell is one "px", so `gap: 1` is a one-cell gutter,
 * `headerSize: 1` is a single title / strip row and `minPaneHeight: 3` is a
 * frame plus one body row. Panes/pipe sizes in the seed document are cells.
 */
const CELL_OPTIONS: Partial<LayoutOptions> = {
  gap: 1,
  padding: 0,
  headerSize: 1,
  minPaneWidth: 6,
  minPaneHeight: 3,
  defaultPaneExtent: 6,
  minPipeSize: 4,
  maxPipeSize: 400,
};

/** Command bounds in cells; the core default (`120..2400`) is pixel sized. */
const CELL_BOUNDS = { minPipeSize: 4, maxPipeSize: 400, defaultPipeSize: 24 } as const;

export function termOptions(cols: number, viewportRows: number): LayoutOptions {
  return defaultLayoutOptions({
    ...CELL_OPTIONS,
    viewportWidth: Math.max(24, Math.floor(cols)),
    viewportHeight: Math.max(6, Math.floor(viewportRows)),
  });
}

/**
 * Synthesized content heights a real adapter would get from its panes
 * (`Measurement`). `"fit"` panes size themselves from these, which is what
 * makes a `scroll` pipe overflow; `tabs` mode shows only the active tab.
 */
const CONTENT_HEIGHTS: Record<PaneId, number> = {
  "p-lint": 4,
  "p-log": 10,
  "p-perf": 6,
  "p-diff": 4,
};

function contentHeight(paneId: PaneId, title: string | undefined): number {
  const known = CONTENT_HEIGHTS[paneId];
  if (known !== undefined) return known;
  let hash = 0x811c9dc5;
  for (const ch of title ?? paneId) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return 3 + (hash % 7);
}

function termMeasurement(doc: LayoutDoc): Measurement {
  const panes: MeasurementMap = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    if (node.kind !== "pane") continue;
    panes[id] = { width: 20, height: contentHeight(id, node.title) };
  }
  return { panes };
}

/** Geometry of every layer, in cells, with the adapter's measurements applied. */
export function termGeometry(doc: LayoutDoc, cols: number, rows: number): LayoutGeometry {
  return computeGeometry(doc, termOptions(cols, rows - 3), termMeasurement(doc));
}

function terminalSize(): { cols: number; rows: number } {
  // A real terminal wins; `COLUMNS`/`LINES` make piped runs (`COLUMNS=110 bun run …`) reproducible.
  const envCols = Number(process.env["COLUMNS"]);
  const envRows = Number(process.env["LINES"]);
  const cols = process.stdout.columns || (envCols > 0 ? envCols : 110);
  const rows = process.stdout.rows || (envRows > 0 ? envRows : 32);
  return { cols: Math.max(40, Math.floor(cols)), rows: Math.max(12, Math.floor(rows)) };
}

// --- seed documents ------------------------------------------------------

const BASE_LAYER = "workbench";
const OVERLAY_LAYER = "overlay";

/**
 * The base layer, one of each v0.1.0 concept:
 * - `root` is a horizontal pipe of vertical groups (`| Files | Editor | Tools | Notes |`),
 * - `p-files` scrolls and overflows (the last pane is clipped), with a strip,
 * - `p-editor` uses `flow: "tabs"` (only the active tab is visible),
 * - `p-tools` holds `"fit"` panes (sized by content) at sparse explicit sizes,
 * - `p-notes` is a horizontal group with two nested groups (`g-edit`, `g-prev`)
 *   whose strips render inside its own strip — nested pipes render own strips.
 */
export function seedDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: BASE_LAYER,
    layers: [
      {
        id: BASE_LAYER,
        activePaneId: "p-main",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "p-files",
              flowAxis: "y",
              size: 23,
              minSize: 8,
              label: "Files",
              color: "blue",
              children: [
                { kind: "pane", id: "p-symbols", title: "symbols", size: 9 },
                { kind: "pane", id: "p-outline", title: "outline", size: 7 },
                { kind: "pane", id: "p-problems", title: "problems", size: 7 },
                { kind: "pane", id: "p-history", title: "history", size: 7 },
              ],
            },
            {
              kind: "pipe",
              id: "p-editor",
              flowAxis: "y",
              size: 34,
              flow: "tabs",
              label: "Editor",
              color: "green",
              children: [
                { kind: "pane", id: "p-main", title: "source" },
                { kind: "pane", id: "p-diff", title: "diff" },
              ],
            },
            {
              kind: "pipe",
              id: "p-tools",
              flowAxis: "y",
              size: 26,
              label: "Tools",
              color: "amber",
              children: [
                { kind: "pane", id: "p-lint", title: "lint" },
                { kind: "pane", id: "p-log", title: "log" },
                { kind: "pane", id: "p-perf", title: "perf" },
              ],
            },
            {
              kind: "pipe",
              id: "p-notes",
              flowAxis: "x",
              size: 23,
              label: "Notes",
              color: "pink",
              children: [
                {
                  kind: "pipe",
                  id: "g-edit",
                  flowAxis: "y",
                  size: "fill",
                  label: "Edit",
                  color: "teal",
                  children: [
                    { kind: "pane", id: "p-notes-md", title: "notes.md" },
                    { kind: "pane", id: "p-todo", title: "todo.md" },
                  ],
                },
                {
                  kind: "pipe",
                  id: "g-prev",
                  flowAxis: "y",
                  size: "fill",
                  label: "Preview",
                  color: "purple",
                  children: [{ kind: "pane", id: "p-graph", title: "graph.svg" }],
                },
              ],
            },
          ],
        },
      },
    ],
  });
}

/**
 * `insert-layer` payload for the overlay: a horizontal strip of three fill
 * panes across the top of the viewport, so the dimmed base stays visible
 * underneath (that is what a z stack looks like in a terminal).
 */
function overlayCommand(): LayoutCommand | null {
  const built = createLayout({
    layers: [
      {
        id: OVERLAY_LAYER,
        root: {
          kind: "pipe",
          id: "ov-root",
          flowAxis: "y",
          children: [
            {
              kind: "pipe",
              id: "ov-strip",
              flowAxis: "x",
              size: 7,
              label: "Palette",
              color: "teal",
              children: [
                { kind: "pane", id: "ov-cmd", title: "command palette", size: "fill" },
                { kind: "pane", id: "ov-peek", title: "preview", size: "fill" },
                { kind: "pane", id: "ov-help", title: "help", size: "fill" },
              ],
            },
          ],
        },
      },
    ],
  });
  const layer = built.layers[0];
  if (!layer) return null;
  return {
    type: "insert-layer",
    layer: {
      id: OVERLAY_LAYER,
      rootId: layer.rootId,
      activePaneId: layer.activePaneId,
      style: { opacity: "0.95" },
    },
    nodes: built.nodes,
  };
}

/**
 * Interactive start state: the base layer plus the overlay on top of it, with
 * the base still focused so `1..9` has something to switch to.
 */
export function interactiveSeed(): LayoutDoc {
  const base = seedDoc();
  const command = overlayCommand();
  if (!command) return base;
  const withOverlay = applyCommand(base, command);
  return applyCommand(withOverlay, { type: "focus-layer", layerId: BASE_LAYER });
}

// --- runtime scroll ------------------------------------------------------

interface ScrollOffset {
  left: number;
  top: number;
}

/** Pipe scroll offsets: runtime-only adapter state, never part of the document. */
type ScrollState = Record<NodeId, ScrollOffset>;

const NO_SCROLL: ScrollState = {};

/** Scroll offsets that reveal `paneId` (outermost pipe first, absolute targets). */
function revealScroll(geometry: LayoutGeometry, paneId: PaneId | null): ScrollState {
  if (!paneId || !geometry.byId.has(paneId)) return NO_SCROLL;
  const steps = scrollPlanForPane(geometry, paneId, "nearest", {});
  if (steps.length === 0) return NO_SCROLL;
  const next: ScrollState = {};
  for (const step of steps) next[step.pipeId] = { left: Math.round(step.left), top: Math.round(step.top) };
  return next;
}

// --- painting ------------------------------------------------------------

/** Row 0 is the HUD; layer content starts on row 1 (caption + help close the frame). */
const CONTENT_TOP = 1;

interface StyleSet {
  frame: CellStyle;
  title: CellStyle;
  body: CellStyle;
  tab: CellStyle;
  tabOn: CellStyle;
  active: CellStyle;
  activeTitle: CellStyle;
}

const LIVE_STYLES: StyleSet = {
  frame: "frame",
  title: "title",
  body: "body",
  tab: "tab",
  tabOn: "tabOn",
  active: "active",
  activeTitle: "activeTitle",
};

/** Inactive layers are one flat dim colour: no accent, no highlight. */
const DIM_STYLES: StyleSet = {
  frame: "dim",
  title: "dim",
  body: "dim",
  tab: "dim",
  tabOn: "dim",
  active: "dim",
  activeTitle: "dim",
};

interface PaintContext {
  doc: LayoutDoc;
  geometry: LayoutGeometry;
  layer: LayerGeometry;
  /** Focus of this layer (per-layer, unlike `doc.activeLayerId`). */
  activePaneId: PaneId | null;
  isActive: boolean;
  /** The active layer paints opaque panes; layers behind/above do not. */
  opaque: boolean;
  scroll: ScrollState;
}

interface FrameSpec {
  cols: number;
  rows: number;
  caption: string;
  help: boolean;
}

function paintFrame(
  doc: LayoutDoc,
  geometry: LayoutGeometry,
  spec: FrameSpec,
  scrollByLayer?: Map<LayerId, ScrollState>,
): string {
  const cols = Math.max(24, Math.round(spec.cols));
  const rows = Math.max(9, Math.round(spec.rows));
  const canvas = new Canvas(cols, rows);
  const viewportRows = Math.max(1, Math.round(geometry.options.viewportHeight));
  const viewport: Clip = { x0: 0, y0: CONTENT_TOP, x1: cols - 1, y1: CONTENT_TOP + viewportRows - 1 };

  canvas.text(0, 0, truncate(hudLine(doc), cols), "hud");

  // Bottom → top, exactly the z order of `doc.layers`.
  const activeIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
  doc.layers.forEach((layer, index) => {
    const layerGeometry = geometry.layerById.get(layer.id);
    if (!layerGeometry) return;
    // Hosts hide layers with style.opacity === "0"; detached layers live in a
    // pop-out surface and are not painted in the main TUI either.
    if (layer.detached || layer.style?.opacity === "0") return;
    const isActive = index === activeIndex;
    const context: PaintContext = {
      doc,
      geometry,
      layer: layerGeometry,
      activePaneId: layer.activePaneId,
      isActive,
      opaque: isActive,
      scroll: scrollByLayer?.get(layer.id) ?? revealScroll(geometry, layer.activePaneId),
    };
    canvas.withClip(viewport, () => {
      if (isActive || index < activeIndex) {
        paintNode(canvas, context, layerGeometry.root, 0, CONTENT_TOP, viewport);
        // Layers behind the active one are readable but dimmed.
        if (!isActive) paintInactiveHint(canvas, context, viewport);
      } else {
        // Layers above it are only a ghost outline: painting their panes would
        // scribble over the live content underneath.
        paintGhostLayer(canvas, context, viewport);
      }
    });
  });

  canvas.text(0, CONTENT_TOP + viewportRows, truncate(` ${spec.caption}`, cols), "title");
  if (spec.help) canvas.text(0, CONTENT_TOP + viewportRows + 1, truncate(HELP_LINE, cols), "help");
  return canvas.toString();
}

const HELP_LINE =
  " Alt+HJKL focus · Alt+Shift+HJKL move pane · Alt+-/= resize · Alt+Shift+W flow · Alt+R meta · Alt+S strip · Alt+? help · Alt+Q close · q quit";

function hudLine(doc: LayoutDoc): string {
  const layerIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
  const layer = doc.layers[layerIndex];
  const nodes = Object.values(doc.nodes);
  const panes = nodes.filter((node) => node.kind === "pane").length;
  const pipes = nodes.filter((node) => node.kind === "pipe").length;
  return [
    " niri-layout · term ",
    `panes ${panes}`,
    `pipes ${pipes}`,
    `layers ${doc.layers.length}`,
    `active ${layer?.activePaneId ?? "-"}`,
    `layer ${layerIndex + 1}/${doc.layers.length} · ${layer?.id ?? "-"}`,
  ].join(" │ ");
}

/** Translate an absolute layer-space rect into screen cell coordinates. */
function screenRect(
  rect: { x: number; y: number; width: number; height: number },
  offX: number,
  offY: number,
): Rect {
  return {
    x0: Math.round(rect.x) + offX,
    y0: Math.round(rect.y) + offY,
    x1: Math.round(rect.x + rect.width) - 1 + offX,
    y1: Math.round(rect.y + rect.height) - 1 + offY,
  };
}

/** Box coordinates are content-space; `offX/offY` carry the pipe scroll offsets. */
function rectOf(box: NodeBox, offX: number, offY: number): Rect {
  return {
    x0: Math.round(box.x) + offX,
    y0: Math.round(box.y) + offY,
    x1: Math.round(box.x + box.width) - 1 + offX,
    y1: Math.round(box.y + box.height) - 1 + offY,
  };
}

function styleSet(context: PaintContext): StyleSet {
  return context.isActive ? LIVE_STYLES : DIM_STYLES;
}

function paintNode(
  canvas: Canvas,
  context: PaintContext,
  box: NodeBox,
  offX: number,
  offY: number,
  clip: Clip,
): void {
  const rect = rectOf(box, offX, offY);
  if (isEmptyRect(rect) || !overlaps(rect, clip)) return; // clipped by the pipe's scroll
  if (box.kind === "pipe") paintPipe(canvas, context, box, rect, offX, offY, clip);
  else paintPane(canvas, context, box, rect);
}

function paintPipe(
  canvas: Canvas,
  context: PaintContext,
  box: NodeBox,
  rect: Rect,
  offX: number,
  offY: number,
  clip: Clip,
): void {
  const styles = styleSet(context);
  const visible = intersectRect(rect, clip);
  if (isEmptyRect(visible)) return;
  const scroll = context.scroll[box.id];
  const sx = scroll?.left ?? 0;
  const sy = scroll?.top ?? 0;
  const flow = box.flowMode ?? resolvePipeTraits(context.doc, box.id).flow;
  const innerRect = screenRect(box.inner, offX, offY);
  const stripRect = box.stripRect ? screenRect(box.stripRect, offX, offY) : null;
  const contentVisible = intersectRect(innerRect, clip);

  canvas.withClip(visible, () => {
    if (!isEmptyRect(contentVisible)) {
      canvas.withClip(contentVisible, () => {
        paintSplitters(canvas, box, contentVisible, flow, styles.frame, offX - sx, offY - sy);
        let clippedChildren = 0;
        for (const child of box.children) {
          if (child.hidden) continue;
          const childRect = rectOf(child, offX - sx, offY - sy);
          if (!overlaps(childRect, contentVisible)) {
            clippedChildren += 1;
            continue;
          }
          paintNode(canvas, context, child, offX - sx, offY - sy, contentVisible);
        }
        paintOverflowMarker(canvas, box, contentVisible, clippedChildren, styles.frame);
      });
    }
    if (stripRect && box.stripPosition) {
      const stripVisible = intersectRect(stripRect, visible);
      if (!isEmptyRect(stripVisible)) {
        canvas.withClip(stripVisible, () =>
          paintStrip(canvas, context, box, stripRect, box.stripPosition!, styles),
        );
      }
    }
  });
}

/**
 * Group strip (non-root pipe with >1 child, or horizontal root pipe):
 * `[LABEL] chip chip +` along the resolved strip edge (bottom/top/left/right).
 */
function paintStrip(
  canvas: Canvas,
  context: PaintContext,
  box: NodeBox,
  rect: Rect,
  stripPosition: "bottom" | "top" | "left" | "right",
  styles: StyleSet,
): void {
  if (isEmptyRect(rect)) return;
  if (context.opaque) canvas.fill(rect, "none");
  const tokens: Array<{ text: string; style: CellStyle; plus?: boolean }> = [];
  if (box.label !== undefined) {
    const labelStyle = context.isActive
      ? box.color
        ? colorStyle(box.color)
        : "label"
      : "dim";
    tokens.push({ text: `[${box.label}]`, style: labelStyle });
  }
  const activePane = context.activePaneId;
  for (const child of box.children) {
    const active = activePane !== null && isAncestor(context.doc, child.id, activePane);
    tokens.push({
      text: active ? `[${chipName(context.doc, child.id)}]` : chipName(context.doc, child.id),
      style: active ? styles.tabOn : styles.tab,
    });
  }
  tokens.push({ text: "+", style: styles.tab, plus: true });

  if (stripPosition === "left" || stripPosition === "right") {
    const width = Math.max(1, rectWidth(rect));
    let y = rect.y0;
    for (const token of tokens) {
      if (y > rect.y1) break;
      const text = truncate(token.text, width);
      canvas.text(rect.x0, y, text, token.style, width);
      y += 1;
    }
    return;
  }

  const y = rect.y0;
  let x = rect.x0;
  const x1 = rect.x1;
  for (const token of tokens) {
    const sep = x > rect.x0 ? 1 : 0;
    const room = x1 - x + 1 - sep;
    if (room <= 0) {
      if (!token.plus) canvas.put(x1, y, "…", styles.tab);
      break;
    }
    if (token.plus) {
      if (room < token.text.length) break;
      x += sep;
      canvas.text(x, y, token.text, token.style, token.text.length);
      x += token.text.length;
      break;
    }
    if (sep) x += 1;
    if (token.text.length <= room) {
      canvas.text(x, y, token.text, token.style, room);
      x += token.text.length;
    } else {
      canvas.text(x, y, truncate(token.text, room), token.style, room);
      break;
    }
  }
}

function chipName(doc: LayoutDoc, id: NodeId, seen: Set<NodeId> = new Set()): string {
  const node = getNode(doc, id);
  if (!node) return id;
  if (node.kind === "pane") return node.title ?? node.id;
  if (node.kind === "pipe" && node.children.length === 1 && !seen.has(id)) {
    seen.add(id);
    const only = node.children[0];
    if (only) return chipName(doc, only, seen);
  }
  return node.label ?? node.id;
}

/**
 * Splitter hints in the single-cell gutter between siblings, plus the pipe's
 * flow axis: `↓` scrolls, `⇕` splits. This is the `| ↓ |` reading of the tree.
 */
function paintSplitters(
  canvas: Canvas,
  box: NodeBox,
  visible: Rect,
  flow: "scroll" | "tabs",
  style: CellStyle,
  offX: number,
  offY: number,
): void {
  const tabs = flow === "tabs";
  const glyph = tabs ? "▣" : box.flowAxis === "x" ? "→" : "↓";
  const horizontal = "─";
  const vertical = "│";
  const children = box.children.filter((child) => !child.hidden);
  for (let index = 1; index < children.length; index += 1) {
    const previous = children[index - 1];
    const next = children[index];
    if (!previous || !next) continue;
    if (box.flowAxis === "x") {
      const x = Math.floor((previous.x + previous.width + next.x) / 2) + offX;
      canvas.put(x, visible.y0, "┬", style);
      canvas.put(x, visible.y1, "┴", style);
      const middle = Math.floor((visible.y0 + visible.y1) / 2);
      for (let y = visible.y0 + 1; y < visible.y1; y += 1) {
        canvas.put(x, y, y === middle ? glyph : vertical, style);
      }
    } else {
      const y = Math.floor((previous.y + previous.height + next.y) / 2) + offY;
      canvas.put(visible.x0, y, "├", style);
      canvas.put(visible.x1, y, "┤", style);
      const middle = Math.floor((visible.x0 + visible.x1) / 2);
      for (let x = visible.x0 + 1; x < visible.x1; x += 1) {
        canvas.put(x, y, x === middle ? glyph : horizontal, style);
      }
    }
  }
}

/** `…` on the pipe's clip edge when more content exists outside it. */
function paintOverflowMarker(
  canvas: Canvas,
  box: NodeBox,
  visible: Rect,
  clippedChildren: number,
  style: CellStyle,
): void {
  const more = clippedChildren > 0 || (box.flowAxis === "x" ? box.overflowX : box.overflowY);
  if (!more) return;
  if (box.flowAxis === "x") canvas.put(visible.x1, Math.floor((visible.y0 + visible.y1) / 2), "…", style);
  else canvas.put(visible.x1 - 1, visible.y1, "…", style);
}

function paintPane(canvas: Canvas, context: PaintContext, box: NodeBox, rect: Rect): void {
  const node = getNode(context.doc, box.id);
  if (!node || node.kind !== "pane") return;
  const styles = styleSet(context);
  const focused = context.isActive && context.activePaneId === box.id;

  if (context.opaque) {
    canvas.fill({ x0: rect.x0 + 1, y0: rect.y0 + 1, x1: rect.x1 - 1, y1: rect.y1 - 1 }, "none");
  }
  drawBox(canvas, rect, focused ? styles.active : styles.frame);
  const title = node.title ?? node.id;
  const header = focused ? `▸ ${title} ` : ` ${title} `;
  const headerY = rect.y1;
  const badge = `${Math.max(0, rectWidth(rect) - 2)}×${Math.max(0, rectHeight(rect) - 2)}`;
  const badgeWidth = rectWidth(rect) >= badge.length + 6 ? badge.length + 1 : 0;
  canvas.text(
    rect.x0 + 2,
    headerY,
    header,
    focused ? styles.activeTitle : styles.title,
    Math.max(0, rectWidth(rect) - 3 - badgeWidth),
  );
  if (badgeWidth > 0) {
    canvas.text(rect.x1 - badge.length, headerY, badge, styles.body, badge.length);
  }
  if (rectHeight(rect) >= 4) {
    paintSparkline(
      canvas,
      box.id,
      { x0: rect.x0 + 2, y0: rect.y0 + 2, x1: rect.x1 - 2, y1: rect.y1 - 2 },
      focused ? styles.active : styles.body,
    );
  }
}

/** Layers above the active one: one dim ring + a label naming the layer. */
function paintGhostLayer(canvas: Canvas, context: PaintContext, clip: Clip): void {
  const index = context.doc.layers.findIndex((layer) => layer.id === context.layer.layerId);
  const ring = intersectRect(rectOf(context.layer.root, 0, CONTENT_TOP), clip);
  if (isEmptyRect(ring) || rectWidth(ring) < 6 || rectHeight(ring) < 3) return;
  drawBox(canvas, ring, "dim");
  const label = `${index + 1}/${context.doc.layers.length} · ${context.layer.layerId} · above (press ${index + 1})`;
  canvas.text(ring.x0 + 2, ring.y0, truncate(` ${label} `, Math.max(0, rectWidth(ring) - 4)), "dim");
}

function paintInactiveHint(canvas: Canvas, context: PaintContext, clip: Clip): void {
  const index = context.doc.layers.findIndex((layer) => layer.id === context.layer.layerId);
  const text = `⌁ layer ${index + 1}/${context.doc.layers.length} · ${context.layer.layerId} · dimmed (press ${index + 1})`;
  canvas.text(clip.x0 + 2, clip.y1, truncate(text, Math.max(0, rectWidth(clip) - 4)), "dim");
}

function drawBox(canvas: Canvas, rect: Rect, style: CellStyle): void {
  if (rect.x1 <= rect.x0 || rect.y1 <= rect.y0) return;
  canvas.put(rect.x0, rect.y0, "┌", style);
  canvas.put(rect.x1, rect.y0, "┐", style);
  canvas.put(rect.x0, rect.y1, "└", style);
  canvas.put(rect.x1, rect.y1, "┘", style);
  for (let x = rect.x0 + 1; x < rect.x1; x += 1) {
    canvas.put(x, rect.y0, "─", style);
    canvas.put(x, rect.y1, "─", style);
  }
  for (let y = rect.y0 + 1; y < rect.y1; y += 1) {
    canvas.put(rect.x0, y, "│", style);
    canvas.put(rect.x1, y, "│", style);
  }
}

/** Deterministic body texture: a pure function of the pane id. */
function paintSparkline(canvas: Canvas, seed: string, rect: Rect, style: CellStyle): void {
  if (isEmptyRect(rect)) return;
  const ramp = "▁▂▃▄▅▆▇█";
  let hash = 0x811c9dc5;
  for (const ch of seed) hash = Math.imul(hash ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  const rows = Math.min(3, rectHeight(rect));
  for (let row = 0; row < rows; row += 1) {
    for (let x = rect.x0; x <= rect.x1; x += 1) {
      hash = (Math.imul(hash, 1103515245) + 12345) >>> 0;
      canvas.put(x, rect.y0 + row, ramp[(hash >>> 16) % ramp.length]!, style);
    }
  }
}

// --- scripted demo -------------------------------------------------------

function scripted(): void {
  const { cols, rows } = terminalSize();
  const seed = seedDoc();
  // Scripted frames record focus too, so undoing everything must land back on
  // the seed document by reference. (The TUI below skips focus steps instead.)
  const history = createHistory(seed, { bounds: CELL_BOUNDS });
  const frames: string[] = [];

  const paint = (caption: string): void => {
    frames.push(
      paintFrame(history.doc, termGeometry(history.doc, cols, rows), {
        cols,
        rows,
        caption,
        help: true,
      }),
    );
  };

  paint(
    "1. seed · v0.1.0 pipes carry strips [LABEL] chip chip + · p-files scrolls · p-editor flow:tabs · p-tools fit panes · p-notes nested groups",
  );

  history.apply({ type: "focus-pane", paneId: "p-diff" });
  const moveAcrossPipes = moveCommandFor(history.doc, "p-diff", "right");
  if (moveAcrossPipes) history.apply(moveAcrossPipes);
  history.apply({ type: "focus-pane", paneId: "p-todo" });
  const moveAcrossGroups = moveCommandFor(history.doc, "p-todo", "right");
  if (moveAcrossGroups) history.apply(moveAcrossGroups);
  paint("2. focus + move-pane across pipes (p-diff → p-tools) and groups (p-todo → g-prev); active chips follow");

  const resize = resizeCommandFor(history.doc, "p-tools", -8);
  if (resize) history.apply(resize);
  paint("3. resize-node: p-tools narrows by 8 cells, bounds clamped in cells");

  history.apply({ type: "set-pipe-flow", pipeId: "p-tools", flow: "tabs" });
  paint("4. set-pipe-flow scroll→tabs on p-tools: only the active tab is visible, others are in the strip");

  history.apply({ type: "set-pipe-meta", pipeId: "p-tools", label: "Output", color: "purple" });
  paint("5. set-pipe-meta: p-tools renamed to [Output] and recoloured purple — its strip updates");

  const layerCommand = overlayCommand();
  if (layerCommand) history.apply(layerCommand);
  paint("6. z stack: overlay (active) above workbench (dimmed) — HUD shows layer 2/2 · overlay");

  let undos = 0;
  while (history.undo()) undos += 1;
  const exact = history.doc === seed;
  paint(`7. undo ×${undos} → the seed document, same reference: ${exact ? "yes" : "NO"}`);

  process.stdout.write(`${frames.join("\n\n")}\n`);
}

// --- interactive TUI -----------------------------------------------------

const GROUP_PRESETS = [
  { label: "Editors", color: "#4aa8ff" },
  { label: "Docs", color: "#5eead4" },
  { label: "Review", color: "#c39dff" },
  { label: "Scratch", color: "#f0b072" },
  { label: "Notes", color: "#8fd47a" },
] as const;

const STRIP_ORDER = ["bottom", "top", "left", "right"] as const;

/**
 * TUI key table (mirrors packages/demo/src/keymap.ts). Kept local so term.ts
 * continues to import only @niri-layout/core; parity tests assert it stays in
 * sync with the Web defaults.
 */
export const TERM_ACTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  "focus-left": ["Alt+H", "Alt+ArrowLeft"],
  "focus-right": ["Alt+L", "Alt+ArrowRight"],
  "focus-up": ["Alt+K", "Alt+ArrowUp"],
  "focus-down": ["Alt+J", "Alt+ArrowDown"],
  "move-pane-left": ["Alt+Shift+H", "Alt+Shift+ArrowLeft"],
  "move-pane-right": ["Alt+Shift+L", "Alt+Shift+ArrowRight"],
  "move-pane-up": ["Alt+Shift+K", "Alt+Shift+ArrowUp"],
  "move-pane-down": ["Alt+Shift+J", "Alt+Shift+ArrowDown"],
  "move-pipe-left": ["Alt+Control+H", "Alt+Control+ArrowLeft"],
  "move-pipe-right": ["Alt+Control+L", "Alt+Control+ArrowRight"],
  "resize-shrink": ["Alt+Minus"],
  "resize-grow": ["Alt+Equal", "Alt+Plus"],
  "add-pane": ["Alt+T"],
  "add-pipe": ["Alt+Shift+T"],
  "close-pane": ["Alt+Q"],
  "close-pipe": ["Alt+Shift+Q"],
  undo: ["Alt+Z"],
  redo: ["Alt+Shift+Z"],
  "pipe-flow": ["Alt+Shift+W"],
  "group-meta": ["Alt+R"],
  "strip-cycle": ["Alt+S"],
  "layer-prev": ["Alt+I"],
  "layer-next": ["Alt+U"],
  overlay: ["Alt+O"],
  layers: ["Alt+Shift+O"],
  help: ["Alt+?", "?"],
  shortcuts: ["Alt+/"],
};

const TERM_KEY_ACTIONS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TERM_ACTION_KEYS).flatMap(([action, keys]) =>
    keys.map((combo) => [combo, action] as const),
  ),
);

const DIRECTIONS: Record<string, Direction> = {
  left: "left",
  right: "right",
  up: "up",
  down: "down",
};

/** Canonicalize modifier order to match Web shortcut combos. */
function canonicalCombo(
  mods: { alt?: boolean; control?: boolean; shift?: boolean },
  key: string,
): string {
  const out: string[] = [];
  if (mods.alt) out.push("Alt");
  if (mods.control) out.push("Control");
  if (mods.shift) out.push("Shift");
  out.push(key);
  return out.join("+");
}

function arrowKeyName(final: string): string | null {
  switch (final) {
    case "A":
      return "ArrowUp";
    case "B":
      return "ArrowDown";
    case "C":
      return "ArrowRight";
    case "D":
      return "ArrowLeft";
    default:
      return null;
  }
}

/** Parse raw terminal input into canonical key combos (handles multi-key chunks, ESC/Alt and CSI arrows). */
export function parseTerminalInput(text: string): string[] {
  const out: string[] = [];
  let index = 0;
  while (index < text.length) {
    const ch = text[index]!;
    if (ch !== "\u001b") {
      if (ch === "\u0003") {
        out.push("Ctrl+C");
        index += 1;
        continue;
      }
      out.push(ch);
      index += 1;
      continue;
    }
    if (index + 1 >= text.length) {
      out.push("Escape");
      index += 1;
      continue;
    }
    const next = text[index + 1]!;
    if (next === "[") {
      let end = index + 2;
      while (end < text.length && !/[A-Za-z~]/.test(text[end]!)) end += 1;
      if (end >= text.length) {
        out.push("Escape");
        index += 1;
        continue;
      }
      const final = text[end]!;
      const body = text.slice(index + 2, end);
      const seq = text.slice(index, end + 1);
      index = end + 1;
      if (seq.startsWith("\u001b[<")) continue; // mouse report: ignore in pure key mode
      if (body.startsWith("1;")) {
        const mod = Number(body.slice(2));
        const key = arrowKeyName(final);
        if (key && Number.isFinite(mod) && mod >= 2) {
          const mask = mod - 1;
          out.push(
            canonicalCombo(
              { shift: (mask & 1) !== 0, alt: (mask & 2) !== 0, control: (mask & 4) !== 0 },
              key,
            ),
          );
          continue;
        }
      }
      const key = arrowKeyName(final);
      if (key) out.push(key);
      continue;
    }
    if (next === "O") {
      const final = text[index + 2];
      const key = final ? arrowKeyName(final) : null;
      if (key && final) {
        out.push(key);
        index += 3;
        continue;
      }
    }
    const char = next;
    index += 2;
    const code = char.charCodeAt(0);
    if (code >= 1 && code <= 26) {
      const key = String.fromCharCode(64 + code);
      out.push(canonicalCombo({ alt: true, control: true }, key));
      continue;
    }
    if (char === "-" || char === "_") {
      out.push("Alt+Minus");
      continue;
    }
    if (char === "=" || char === "+") {
      out.push("Alt+Equal");
      continue;
    }
    if (char === "?") {
      out.push("Alt+?");
      continue;
    }
    if (char === "/") {
      out.push("Alt+/");
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      const upper = char.toUpperCase();
      const shifted = char === upper;
      out.push(canonicalCombo({ alt: true, shift: shifted }, upper));
      continue;
    }
    out.push(`Alt+${char}`);
  }
  return out;
}

/** Nearest ancestor pipe of a node (the pane's own parent pipe first). */
function nearestPipe(doc: LayoutDoc, nodeId: NodeId): Pipe | null {
  let current: NodeId | null = nodeId;
  while (current) {
    const pipe = getPipe(doc, current);
    if (pipe) return pipe;
    current = parentOf(doc, current);
  }
  return null;
}

/** Nearest pipe that is a child of another pipe: the one `[`/`]` can move. */
function movablePipe(doc: LayoutDoc, nodeId: NodeId): Pipe | null {
  let current: NodeId | null = nodeId;
  while (current) {
    const pipe = getPipe(doc, current);
    if (pipe && parentOf(doc, pipe.id)) return pipe;
    current = parentOf(doc, current);
  }
  return null;
}

/**
 * Resize the slot owning the active pane. `resizeCommandFor` picks the target;
 * for `"fit"` / `"fill"` nodes we base the new size on the measured
 * `nodeExtent(geometry, id)` so a ±2 step means two cells, not the core's
 * pixel default of 420.
 */
function resizeStep(
  doc: LayoutDoc,
  geometry: LayoutGeometry,
  paneId: PaneId,
  delta: number,
): LayoutCommand | null {
  const command = resizeCommandFor(doc, paneId, delta, geometry);
  if (!command || command.type !== "resize-node") return command;
  const node = getNode(doc, command.nodeId);
  if (!node) return command;
  const base = typeof node.size === "number" ? node.size : nodeExtent(geometry, command.nodeId);
  if (base === null) return command;
  return { type: "resize-node", nodeId: command.nodeId, size: Math.round(base + delta) };
}

function rootBranchInsertIndex(doc: LayoutDoc, root: Pipe, active: PaneId | null): number {
  let cursor: NodeId | null = active;
  const guard = new Set<NodeId>();
  while (cursor && !guard.has(cursor)) {
    guard.add(cursor);
    const parent = parentOf(doc, cursor);
    if (!parent) break;
    if (parent === root.id) return root.children.indexOf(cursor) + 1;
    cursor = parent;
  }
  return root.children.length;
}

function helpScreen(cols: number, rows: number): string {
  const canvas = new Canvas(cols, rows);
  canvas.text(1, 0, " niri-layout · TUI help (Alt ≈ niri Mod/Super) ", "hud");
  const lines = [
    "Focus        Alt+H/J/K/L or Alt+Arrows",
    "Move pane    Alt+Shift+H/J/K/L (niri move window/column)",
    "Move pipe    Alt+Control+H/L  (fallback: [ and ])",
    "Resize       Alt+- / Alt+= (2 cells)",
    "Add pane     Alt+T            Add pipe  Alt+Shift+T",
    "Close pane   Alt+Q            Close pipe Alt+Shift+Q",
    "Undo / Redo  Alt+Z / Alt+Shift+Z",
    "Flow         Alt+Shift+W      Meta cycle Alt+R",
    "Strip edge   Alt+S (bottom→top→left→right)",
    "Layers       Alt+U / Alt+I switch · 1-9 direct · Alt+O overlay",
    "Layer panel  Alt+Shift+O      Help Alt+? (or /) · Esc closes",
    "Quit         q or Ctrl+C",
  ];
  lines.forEach((line, index) => {
    if (index + 2 < rows) canvas.text(1, index + 2, truncate(line, cols - 2), "title");
  });
  canvas.text(1, rows - 1, truncate(" Esc / Alt+? close help", cols), "help");
  return canvas.toString();
}

function layersScreen(doc: LayoutDoc, cols: number, rows: number): string {
  const canvas = new Canvas(cols, rows);
  canvas.text(1, 0, " niri-layout · layers (z stack, top ↓) ", "hud");
  const activeIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
  doc.layers.forEach((layer, index) => {
    if (index + 2 >= rows) return;
    const hidden = layer.style?.opacity === "0";
    const state = layer.detached
      ? "out"
      : index === activeIndex
        ? "active"
        : hidden
          ? "hidden"
          : "inert";
    const row = ` ${index + 1}. ${layer.id} · ${state} · activePane ${layer.activePaneId ?? "-"}`;
    canvas.text(1, index + 2, truncate(row, cols - 2), index === activeIndex ? "activeTitle" : "title");
  });
  canvas.text(
    1,
    rows - 1,
    truncate(" 1-9 focus layer · Alt+U/I switch · Esc closes", cols),
    "help",
  );
  return canvas.toString();
}

export type TermPanel = "help" | "layers" | null;

export interface TermSession {
  readonly history: ReturnType<typeof createHistory>;
  note: string;
  closed: boolean;
  panel: TermPanel;
  setSize(cols: number, rows: number): void;
  geometry(): LayoutGeometry;
  press(key: string): void;
  pressChunk(chunk: string): void;
  frame(): string;
}

export function createTermSession(
  initialDoc: LayoutDoc = interactiveSeed(),
  cols = 110,
  rows = 32,
): TermSession {
  const history = createHistory(initialDoc, { bounds: CELL_BOUNDS, recordFocus: false });
  let viewport = { cols: Math.max(40, cols), rows: Math.max(12, rows) };
  let note = "ready — Alt+HJKL focus · Alt+Shift+HJKL move · Alt+-/= resize · Alt+? help";
  const scrollByLayer = new Map<LayerId, ScrollState>();
  let panel: TermPanel = null;
  let closed = false;

  const geometryNow = (): LayoutGeometry =>
    termGeometry(history.doc, viewport.cols, viewport.rows);

  const revealActive = (align: "start" | "nearest" | "center" = "nearest"): void => {
    const doc = history.doc;
    const layer = activeLayer(doc);
    const active = layer?.activePaneId ?? null;
    if (!layer || !active) return;
    const geo = geometryNow();
    const current = scrollByLayer.get(layer.id) ?? {};
    const steps = scrollPlanForPane(geo, active, align, current);
    const next: ScrollState = { ...current };
    for (const step of steps) next[step.pipeId] = { left: step.left, top: step.top };
    scrollByLayer.set(layer.id, next);
  };

  const uniqueId = (prefix: string): string => {
    for (;;) {
      const id = nextId(prefix);
      if (!(id in history.doc.nodes)) return id;
    }
  };

  const applyOne = (command: LayoutCommand | null, label?: string): boolean => {
    if (!command) {
      note = `no-op: ${label ?? "command"}`;
      return false;
    }
    const text = label ?? describeCommand(command);
    const changed = history.apply(command, text);
    note = changed ? text : `not applied: ${text}`;
    return changed;
  };

  const applyBatch = (commands: readonly LayoutCommand[], label: string): boolean => {
    if (commands.length === 0) return false;
    const changed = history.applyBatch(commands, label);
    note = changed ? label : `not applied: ${label}`;
    return changed;
  };

  const activePaneOf = (doc: LayoutDoc): PaneId | null => activeLayer(doc)?.activePaneId ?? null;

  const addPane = (): void => {
    const doc = history.doc;
    const layer = activeLayer(doc);
    const root = layer ? getPipe(doc, layer.rootId) : null;
    if (!layer || !root) return;
    const active = layer.activePaneId;
    const owner = active ? nearestPipe(doc, active) : null;
    // Inherited newPaneType trait chooses the new pane kind (default shell).
    const traitPipeId = !owner || owner.id === root.id || !active ? root.id : owner.id;
    const paneType = resolvePipeTraits(doc, traitPipeId).newPaneType;
    const pane: Pane = createPane({
      id: uniqueId("p"),
      title: `${paneType} · term ${doc.layers.length}`,
      paneType,
    });
    if (!owner || owner.id === root.id || !active) {
      const position = active ? findNodePosition(doc, active) : null;
      const index =
        position && position.parentId === root.id ? position.index + 1 : root.children.length;
      const pipe = createPipe({
        id: uniqueId("pipe"),
        flowAxis: "y",
        label: nextPipeLabel(doc.nodes),
        color: "#4aa8ff",
        children: [pane.id],
      });
      if (
        applyBatch(
          [
            { type: "insert-pipe", pipe, parentId: root.id, index, panes: [pane] },
            { type: "focus-pane", paneId: pane.id },
          ],
          `insert-pipe ${pipe.id} (pane ${pane.id})`,
        )
      ) {
        revealActive("nearest");
      }
      return;
    }
    const position = active ? findNodePosition(doc, active) : null;
    const index = position ? position.index + 1 : undefined;
    if (
      applyBatch(
        [
          {
            type: "insert-pane",
            pane,
            parentId: owner.id,
            ...(index !== undefined ? { index } : {}),
          },
          { type: "focus-pane", paneId: pane.id },
        ],
        `insert-pane ${pane.id}`,
      )
    ) {
      revealActive("nearest");
    }
  };

  const addPipe = (): void => {
    const doc = history.doc;
    const layer = activeLayer(doc);
    const root = layer ? getPipe(doc, layer.rootId) : null;
    if (!layer || !root) return;
    const paneType = resolvePipeTraits(doc, root.id).newPaneType;
    const pane: Pane = createPane({
      id: uniqueId("p"),
      title: `${paneType} · term column`,
      paneType,
    });
    const pipe = createPipe({
      id: uniqueId("pipe"),
      flowAxis: "y",
      label: nextPipeLabel(doc.nodes),
      color: "#c39dff",
      children: [pane.id],
    });
    const index = rootBranchInsertIndex(doc, root, layer.activePaneId);
    if (
      applyBatch(
        [
          { type: "insert-pipe", pipe, parentId: root.id, index, panes: [pane] },
          { type: "focus-pane", paneId: pane.id },
        ],
        `insert-pipe ${pipe.id}`,
      )
    ) {
      revealActive("nearest");
    }
  };

  const closePane = (): void => {
    const active = activePaneOf(history.doc);
    if (!active) {
      note = "no active pane";
      return;
    }
    if (applyOne({ type: "remove-pane", paneId: active })) revealActive("nearest");
  };

  const closePipe = (): void => {
    const doc = history.doc;
    const active = activePaneOf(doc);
    const pipe = active ? nearestPipe(doc, active) : null;
    if (!pipe || !parentOf(doc, pipe.id)) {
      note = "no removable pipe (the active pane sits in the layer root)";
      return;
    }
    if (applyOne({ type: "remove-pipe", pipeId: pipe.id })) revealActive("nearest");
  };

  const toggleFlow = (): void => {
    const doc = history.doc;
    const active = activePaneOf(doc);
    const pipe = active ? nearestPipe(doc, active) : null;
    if (!pipe) {
      note = "no pipe for the active pane";
      return;
    }
    const current = resolvePipeTraits(doc, pipe.id).flow;
    const flow = current === "tabs" ? "scroll" : "tabs";
    applyOne({ type: "set-pipe-flow", pipeId: pipe.id, flow });
  };

  const cycleMeta = (): void => {
    const doc = history.doc;
    const active = activePaneOf(doc);
    const pipe = active ? nearestPipe(doc, active) : null;
    if (!pipe) {
      note = "no pipe for the active pane";
      return;
    }
    const current = GROUP_PRESETS.findIndex(
      (preset) => preset.label === pipe.label && preset.color === pipe.color,
    );
    const next = GROUP_PRESETS[(current + 1) % GROUP_PRESETS.length]!;
    applyOne({
      type: "set-pipe-meta",
      pipeId: pipe.id,
      label: next.label,
      color: next.color,
    });
  };

  const cycleStrip = (): void => {
    const doc = history.doc;
    const active = activePaneOf(doc);
    const pipe = active ? nearestPipe(doc, active) : null;
    if (!pipe) {
      note = "no pipe for the active pane";
      return;
    }
    const current = resolvePipeTraits(doc, pipe.id).stripPosition;
    const next = STRIP_ORDER[(STRIP_ORDER.indexOf(current) + 1) % STRIP_ORDER.length]!;
    applyOne({ type: "set-pipe-strip-position", pipeId: pipe.id, position: next });
  };

  const focusLayerByIndex = (index: number): void => {
    const doc = history.doc;
    const layer = doc.layers[index];
    if (!layer) {
      note = `no layer ${index + 1}`;
      return;
    }
    applyOne({ type: "focus-layer", layerId: layer.id }, `layer ${index + 1}/${doc.layers.length} · ${layer.id}`);
  };

  const focusRelativeLayer = (step: -1 | 1): void => {
    const doc = history.doc;
    const activeIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
    if (activeIndex < 0) return;
    for (let offset = 1; offset < doc.layers.length; offset += 1) {
      const layer = doc.layers[activeIndex + step * offset];
      if (!layer) break;
      if (layer.detached) continue;
      applyOne({ type: "focus-layer", layerId: layer.id }, `layer ${layer.id}`);
      return;
    }
    note = "no layer in that direction";
  };

  const toggleOverlay = (): void => {
    const doc = history.doc;
    const overlay = getLayer(doc, "overlay");
    if (!overlay) {
      note = "no overlay layer";
      return;
    }
    const hidden = (overlay.style?.opacity ?? "1") === "0";
    const nextStyle = { ...(overlay.style ?? {}), opacity: hidden ? "1" : "0" };
    const focusTarget = hidden
      ? "overlay"
      : (doc.layers.find((layer) => layer.id !== "overlay" && !layer.detached)?.id ??
        doc.activeLayerId);
    applyBatch(
      [
        { type: "set-layer-style", layerId: "overlay", style: nextStyle },
        { type: "focus-layer", layerId: focusTarget },
      ],
      hidden ? "overlay · show" : "overlay · hide",
    );
  };

  const press = (key: string): void => {
    const doc = history.doc;
    const active = activePaneOf(doc);
    const geometry = geometryNow();

    if (key === "q" || key === "Ctrl+C") {
      closed = true;
      return;
    }
    if (key === "Escape") {
      if (panel) {
        panel = null;
        note = "closed panel";
      } else {
        note = "ready";
      }
      return;
    }
    if (/^[1-9]$/.test(key)) {
      const index = Number(key) - 1;
      focusLayerByIndex(index);
      panel = null;
      return;
    }
    if (key === "?" || key === "Alt+?" || key === "Alt+/") {
      panel = panel === "help" ? null : "help";
      return;
    }
    if (key === "[" || key === "]") {
      const pipe = active ? movablePipe(doc, active) : null;
      if (pipe) {
        if (
          applyOne(movePipeCommandFor(doc, pipe.id, key === "[" ? "left" : "right")) &&
          active
        ) {
          revealActive("nearest");
        }
      } else {
        note = "no movable pipe here";
      }
      return;
    }

    const action = TERM_KEY_ACTIONS[key];
    if (!action) {
      note = `unbound: ${key}`;
      return;
    }

    if (action.startsWith("focus-")) {
      const direction = DIRECTIONS[action.slice("focus-".length)] ?? null;
      if (!active) {
        note = "no active pane";
        return;
      }
      if (!direction) return;
      const next = neighborPane(geometry, active, direction);
      if (!next) {
        note = `edge: no pane ${direction} of ${active}`;
        return;
      }
      history.apply({ type: "focus-pane", paneId: next }, `focus ${next} (${direction})`);
      note = `focus ${next} (${direction})`;
      revealActive("nearest");
      return;
    }
    if (action.startsWith("move-pane-")) {
      const direction = DIRECTIONS[action.slice("move-pane-".length)] ?? null;
      if (!active) {
        note = "no active pane";
        return;
      }
      if (!direction) return;
      if (applyOne(moveCommandFor(doc, active, direction), `move-pane ${direction}`)) {
        revealActive("nearest");
      }
      return;
    }
    if (action.startsWith("move-pipe-")) {
      const direction = DIRECTIONS[action.slice("move-pipe-".length)] ?? null;
      const pipe = active ? movablePipe(doc, active) : null;
      if (!pipe) {
        note = "no movable pipe here";
        return;
      }
      if (!direction) return;
      if (applyOne(movePipeCommandFor(doc, pipe.id, direction), `move-pipe ${pipe.id} ${direction}`)) {
        revealActive("nearest");
      }
      return;
    }
    if (action === "resize-shrink" || action === "resize-grow") {
      if (!active) {
        note = "no active pane";
        return;
      }
      const delta = action === "resize-grow" ? 2 : -2;
      applyOne(resizeStep(doc, geometry, active, delta), `resize-node ${delta > 0 ? "+2" : "-2"} cells`);
      return;
    }
    if (action === "undo") {
      note = history.undo() ? "undo" : "nothing to undo";
      revealActive("nearest");
      return;
    }
    if (action === "redo") {
      note = history.redo() ? "redo" : "nothing to redo";
      revealActive("nearest");
      return;
    }
    if (action === "pipe-flow") {
      toggleFlow();
      return;
    }
    if (action === "group-meta") {
      cycleMeta();
      return;
    }
    if (action === "strip-cycle") {
      cycleStrip();
      return;
    }
    if (action === "add-pane") {
      addPane();
      return;
    }
    if (action === "add-pipe") {
      addPipe();
      return;
    }
    if (action === "close-pane") {
      closePane();
      return;
    }
    if (action === "close-pipe") {
      closePipe();
      return;
    }
    if (action === "layer-prev") {
      focusRelativeLayer(-1);
      return;
    }
    if (action === "layer-next") {
      focusRelativeLayer(1);
      return;
    }
    if (action === "overlay") {
      toggleOverlay();
      return;
    }
    if (action === "layers") {
      panel = panel === "layers" ? null : "layers";
      return;
    }
    if (action === "help" || action === "shortcuts") {
      panel = panel === "help" ? null : "help";
      return;
    }
    note = `TUI action unavailable: ${action}`;
  };

  const pressChunk = (chunk: string): void => {
    for (const key of parseTerminalInput(chunk)) {
      press(key);
      if (closed) break;
    }
  };

  return {
    history,
    get note() {
      return note;
    },
    set note(value: string) {
      note = value;
    },
    get closed() {
      return closed;
    },
    get panel() {
      return panel;
    },
    set panel(value: TermPanel) {
      panel = value;
    },
    setSize(nextCols: number, nextRows: number) {
      viewport = { cols: Math.max(40, Math.floor(nextCols)), rows: Math.max(12, Math.floor(nextRows)) };
    },
    geometry: geometryNow,
    press,
    pressChunk,
    frame(): string {
      if (panel === "help") return helpScreen(viewport.cols, viewport.rows);
      if (panel === "layers") return layersScreen(history.doc, viewport.cols, viewport.rows);
      return paintFrame(
        history.doc,
        geometryNow(),
        {
          cols: viewport.cols,
          rows: viewport.rows,
          caption: note,
          help: true,
        },
        scrollByLayer,
      );
    },
  };
}

function interactive(): void {
  const out = process.stdout;
  const input = process.stdin;
  const isTty = out.isTTY === true;
  const size = terminalSize();
  const session = createTermSession(interactiveSeed(), size.cols, size.rows);
  let closed = false;
  let pendingEscape: ReturnType<typeof setTimeout> | null = null;

  const redraw = (): void => {
    const next = terminalSize();
    session.setSize(next.cols, next.rows);
    out.write(`${isTty ? "\u001b[H\u001b[2J" : ""}${session.frame()}\n`);
  };

  const quit = (): void => {
    if (closed) return;
    closed = true;
    if (pendingEscape !== null) clearTimeout(pendingEscape);
    if (input.isTTY === true && typeof input.setRawMode === "function") input.setRawMode(false);
    input.pause();
    out.write("\u001b[?25h\n");
    process.exit(0);
  };

  const onData = (chunk: Buffer): void => {
    const text = chunk.toString("utf8");
    if (pendingEscape !== null) {
      clearTimeout(pendingEscape);
      pendingEscape = null;
    }
    // A lone ESC byte waits briefly so Alt+key and CSI sequences can arrive
    // in the next chunk; complete chunks are processed in one go.
    if (text === "\u001b") {
      pendingEscape = setTimeout(() => {
        pendingEscape = null;
        session.press("Escape");
        if (session.closed) {
          quit();
          return;
        }
        redraw();
      }, 25);
      return;
    }
    session.pressChunk(text);
    if (session.closed) {
      quit();
      return;
    }
    redraw();
  };

  if (isTty) out.write("\u001b[?25l");
  redraw();
  if (input.isTTY === true && typeof input.setRawMode === "function") input.setRawMode(true);
  input.resume();
  input.on("data", onData);
  input.on("end", quit);
  out.on("resize", redraw);
}

// --- entry point ---------------------------------------------------------

if (import.meta.main) {
  const argv = new Set(process.argv.slice(2));
  const wantsInteractive =
    argv.has("--interactive") || (process.stdin.isTTY === true && !argv.has("--script"));
  if (wantsInteractive) interactive();
  else scripted();
}
