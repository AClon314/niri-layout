#!/usr/bin/env bun
/**
 * Terminal adapter for `@niri-layout/core` — v3 model (layers → pipes → panes).
 *
 * Why this file exists: it is the proof that the core is headless. It imports
 * *only* `@niri-layout/core`, maps the boxes from `computeGeometry()` onto
 * character cells (1 cell = 1 px, `gap: 1`, `headerSize: 1`, no padding) and
 * drives the document with the same commands the DOM layer emits for a pointer
 * drag or a splitter resize.
 *
 * In v3 a `Pipe` is a tab group and a scroll tunnel at once: its children are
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
  defaultLayoutOptions,
  getNode,
  getPipe,
  isAncestor,
  moveCommandFor,
  movePipeCommandFor,
  neighborPane,
  nodeExtent,
  parentOf,
  resizeCommandFor,
  scrollPlanForPane,
  type Direction,
  type LayerGeometry,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutOptions,
  type Measurement,
  type MeasurementMap,
  type NodeBox,
  type NodeId,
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

function termOptions(cols: number, viewportRows: number): LayoutOptions {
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
function termGeometry(doc: LayoutDoc, cols: number, rows: number): LayoutGeometry {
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
 * The base layer, one of each v3 concept:
 * - `root` is a horizontal pipe of vertical groups (`| Files | Editor | Tools | Notes |`),
 * - `p-files` scrolls and overflows (the last pane is clipped), with a strip,
 * - `p-editor` uses `flow: "tabs"` (only the active tab is visible),
 * - `p-tools` holds `"fit"` panes (sized by content) at sparse explicit sizes,
 * - `p-notes` is a horizontal group with two nested groups (`g-edit`, `g-prev`)
 *   whose strips render inside its own strip — nested pipes render own strips.
 */
function seedDoc(): LayoutDoc {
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
function interactiveSeed(): LayoutDoc {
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

function paintFrame(doc: LayoutDoc, geometry: LayoutGeometry, spec: FrameSpec): string {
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
    const isActive = index === activeIndex;
    const context: PaintContext = {
      doc,
      geometry,
      layer: layerGeometry,
      activePaneId: layer.activePaneId,
      isActive,
      opaque: isActive,
      scroll: revealScroll(geometry, layer.activePaneId),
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
  " hjkl/arrows focus · HJKL move pane · [ ] move pipe · +/- resize · f flow · r rename · 1-9 layer · u/U undo · q quit";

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
  const flow = getPipe(context.doc, box.id)?.flow ?? "scroll";
  const stripRows = Math.round(box.stripHeight);
  // Children live in the box minus its bottom strip; the strip stays put when children scroll.
  const innerRect: Rect = stripRows > 0 ? { ...rect, y1: rect.y1 - stripRows } : rect;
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
    if (stripRows > 0) paintStrip(canvas, context, box, rect, styles);
  });
}

/**
 * Bottom strip (non-root pipe with >1 child, or the horizontal root pipe): `[LABEL] chip chip +`.
 * The active child (the one whose subtree holds the layer's active pane) is
 * bracketed and inverted; labels use the group colour token; overflow truncates
 * with `…`.
 */
function paintStrip(
  canvas: Canvas,
  context: PaintContext,
  box: NodeBox,
  rect: Rect,
  styles: StyleSet,
): void {
  const stripRows = Math.round(box.stripHeight);
  if (stripRows <= 0) return;
  const y = rect.y1;
  const x0 = rect.x0;
  const x1 = rect.x1;
  if (x1 < x0) return;
  if (context.opaque) canvas.fill({ x0, y0: y, x1, y1: y }, "none");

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

  let x = x0;
  for (const token of tokens) {
    const sep = x > x0 ? 1 : 0;
    const room = x1 - x + 1 - sep;
    if (room <= 0) {
      // Tokens remain but there is no cell left: mark the cut in the last cell.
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
      const shown = truncate(token.text, room);
      canvas.text(x, y, shown, token.style, room);
      break;
    }
  }
}

function chipName(doc: LayoutDoc, id: NodeId): string {
  const node = getNode(doc, id);
  if (!node) return id;
  if (node.kind === "pane") return node.title ?? node.id;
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
  canvas.text(rect.x0 + 2, rect.y0, header, focused ? styles.activeTitle : styles.title, Math.max(0, rectWidth(rect) - 3));
  if (rectHeight(rect) >= 2) {
    const badge = `${Math.max(0, rectWidth(rect) - 2)}×${Math.max(0, rectHeight(rect) - 2)}`;
    canvas.text(rect.x1 - badge.length - 1, rect.y1, badge, styles.body, badge.length);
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
    "1. seed · v3 pipes carry strips [LABEL] chip chip + · p-files scrolls · p-editor flow:tabs · p-tools fit panes · p-notes nested groups",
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

const ARROW_DIRECTIONS: Record<string, Direction> = {
  "\u001b[A": "up",
  "\u001b[B": "down",
  "\u001b[C": "right",
  "\u001b[D": "left",
};

const FOCUS_KEYS: Record<string, Direction> = { h: "left", j: "down", k: "up", l: "right" };
const MOVE_KEYS: Record<string, Direction> = { H: "left", J: "down", K: "up", L: "right" };
const RENAME_COLORS = ["blue", "green", "amber", "pink", "teal", "purple"] as const;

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
  const command = resizeCommandFor(doc, paneId, delta);
  if (!command || command.type !== "resize-node") return command;
  const node = getNode(doc, command.nodeId);
  if (!node) return command;
  const base = typeof node.size === "number" ? node.size : nodeExtent(geometry, command.nodeId);
  if (base === null) return command;
  return { type: "resize-node", nodeId: command.nodeId, size: Math.round(base + delta) };
}

function interactive(): void {
  const out = process.stdout;
  const input = process.stdin;
  const history = createHistory(interactiveSeed(), { bounds: CELL_BOUNDS, recordFocus: false });
  const isTty = out.isTTY === true;
  let note = "ready — h j k l focus · HJKL move · [ ] pipe · +/- resize · f flow · r rename · 1-9 layer";
  let closed = false;
  let renameCounter = 0;

  const size = (): { cols: number; rows: number } => terminalSize();

  const geometryNow = (): LayoutGeometry => {
    const { cols, rows } = size();
    return termGeometry(history.doc, cols, rows);
  };

  const redraw = (): void => {
    const { cols, rows } = size();
    const frame = paintFrame(history.doc, geometryNow(), { cols, rows, caption: note, help: true });
    out.write(`${isTty ? "\u001b[H\u001b[2J" : ""}${frame}\n`);
  };

  const quit = (): void => {
    if (closed) return;
    closed = true;
    if (input.isTTY === true && typeof input.setRawMode === "function") input.setRawMode(false);
    input.pause();
    out.write("\u001b[?25h\n");
    process.exit(0);
  };

  const apply = (command: LayoutCommand | null, label: string): void => {
    if (!command) {
      note = `no-op: ${label}`;
      return;
    }
    note = history.apply(command) ? label : `not applied: ${label}`;
  };

  const handleKey = (key: string): void => {
    const doc = history.doc;
    const geometry = geometryNow();
    const active = activeLayer(doc)?.activePaneId ?? null;

    if (key === "q" || key === "\u0003") {
      quit();
      return;
    }

    const focusDirection = ARROW_DIRECTIONS[key] ?? FOCUS_KEYS[key];
    const moveDirection = MOVE_KEYS[key];

    if (key === "u") {
      note = history.undo() ? "undo" : "nothing to undo";
    } else if (key === "U") {
      note = history.redo() ? "redo" : "nothing to redo";
    } else if (/^[1-9]$/.test(key)) {
      const index = Number(key) - 1;
      const layer = doc.layers[index];
      if (layer) {
        const changed = history.apply({ type: "focus-layer", layerId: layer.id });
        note = changed ? `layer ${index + 1}/${doc.layers.length} · ${layer.id}` : `already on layer ${layer.id}`;
      } else {
        note = `no layer ${key}`;
      }
    } else if (focusDirection) {
      if (!active) {
        note = "no active pane";
      } else {
        const next = neighborPane(geometry, active, focusDirection);
        if (next) {
          history.apply({ type: "focus-pane", paneId: next });
          note = `focus ${next} (${focusDirection})`;
        } else {
          note = `edge: no pane ${focusDirection} of ${active}`;
        }
      }
    } else if (moveDirection) {
      if (active) apply(moveCommandFor(doc, active, moveDirection), `move-pane ${moveDirection}`);
      else note = "no active pane";
    } else if (key === "[" || key === "]") {
      const pipe = active ? movablePipe(doc, active) : null;
      if (pipe) apply(movePipeCommandFor(doc, pipe.id, key === "[" ? "left" : "right"), `move-pipe ${pipe.id}`);
      else note = "no movable pipe here";
    } else if (key === "+" || key === "=" || key === "-" || key === "_") {
      const delta = key === "+" || key === "=" ? 2 : -2;
      if (active) {
        apply(resizeStep(doc, geometry, active, delta), `resize-node ${delta > 0 ? "+2" : "-2"} cells`);
      } else {
        note = "no active pane";
      }
    } else if (key === "f") {
      const pipe = active ? nearestPipe(doc, active) : null;
      if (pipe) {
        const flow = pipe.flow === "tabs" ? "scroll" : "tabs";
        apply({ type: "set-pipe-flow", pipeId: pipe.id, flow }, `set-pipe-flow ${pipe.id} → ${flow}`);
      } else {
        note = "no pipe for the active pane";
      }
    } else if (key === "r") {
      const pipe = active ? nearestPipe(doc, active) : null;
      if (pipe) {
        renameCounter += 1;
        const label = `group-${renameCounter}`;
        const color = RENAME_COLORS[(renameCounter - 1) % RENAME_COLORS.length]!;
        apply(
          { type: "set-pipe-meta", pipeId: pipe.id, label, color },
          `set-pipe-meta ${pipe.id} → ${label}/${color}`,
        );
      } else {
        note = "no pipe for the active pane";
      }
    }
  };

  /** One data chunk may hold several keystrokes; an escape sequence is one key. */
  const onData = (chunk: Buffer): void => {
    const text = chunk.toString("utf8");
    for (let index = 0; index < text.length; index += 1) {
      if (text[index] === "\u001b") {
        handleKey(text.slice(index));
        break;
      }
      handleKey(text[index]!);
      if (closed) return;
    }
    redraw();
  };

  if (isTty) out.write("\u001b[?25l");
  redraw();
  if (input.isTTY === true && typeof input.setRawMode === "function") input.setRawMode(true);
  input.resume();
  input.on("data", onData);
  // No TTY (piped input): make sure a closed pipe still ends the process.
  input.on("end", quit);
  out.on("resize", redraw);
}

// --- entry point ---------------------------------------------------------

const argv = new Set(process.argv.slice(2));
const wantsInteractive = argv.has("--interactive") || (process.stdin.isTTY === true && !argv.has("--script"));

if (wantsInteractive) interactive();
else scripted();
