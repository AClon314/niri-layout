/**
 * Demo document (v0.1.0 model) + deterministic mock "code graph workbench" content.
 *
 * Nothing here talks to the layout core beyond `createLayout`: the seed layout,
 * generated panes and the per-pane body markup are plain data / markup. Every
 * generator is a pure function of the pane id + title, so a pane renders
 * identically after a reorder, a resize, an undo or a reload.
 *
 * Sizing note: pane bodies are *intrinsic* height (no `height: 100%`), because
 * `size: "fit"` panes are measured by the DOM renderer. A body that fills its
 * parent would make measurement circular.
 */
import {
  DEFAULT_NEW_PANE_TYPE,
  LAYOUT_VERSION,
  createLayout,
  resolvePipeTraits,
  type CommandBounds,
  type LayerStyle,
  type LayoutDoc,
  type NodeId,
  type Pane,
} from "@niri-layout/core";
import { blenderPaneBodyHtml } from "./blenderScenario.ts";

/** localStorage key; bumped with the schema version so older payloads are never reused. */
export const STORAGE_KEY = `niri-layout-demo/v${LAYOUT_VERSION}`;

/** Shared command bounds (mirrors the CSS `--layout-*-size` variables). */
export const DEMO_BOUNDS: Partial<CommandBounds> = {
  minPipeSize: 200,
  defaultPipeSize: 420,
};

export const SHELL_EDITOR_STORAGE_KEY = "niri-layout-demo/shellEditor";
export type ShellEditorMode = "auto" | "plain";
export function loadShellEditorMode(): ShellEditorMode {
  try {
    return window.localStorage.getItem(SHELL_EDITOR_STORAGE_KEY) === "plain" ? "plain" : "auto";
  } catch {
    return "auto";
  }
}
export function saveShellEditorMode(mode: ShellEditorMode): void {
  try {
    window.localStorage.setItem(SHELL_EDITOR_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

export const LAYER_WORKBENCH = "workbench";
export const LAYER_OVERLAY = "overlay";

/**
 * Host-owned overlay layer styles. The layer is part of the doc, so "hidden"
 * is a style, not a mount option: it survives reload and is one undo step.
 */
export const OVERLAY_LAYER_BASE: LayerStyle = {
  background: "rgba(6, 9, 14, 0.66)",
  backdropFilter: "blur(7px)",
};

export const OVERLAY_HIDDEN: LayerStyle = {
  ...OVERLAY_LAYER_BASE,
  opacity: "0",
  transform: "translateY(12px)",
  pointerEvents: "none",
};

export const OVERLAY_SHOWN: LayerStyle = {
  ...OVERLAY_LAYER_BASE,
  opacity: "1",
  transform: "none",
  pointerEvents: "auto",
};

// --- seed -----------------------------------------------------------------

/**
 * The seed workbench: one base layer whose root is an x-flow pipe holding
 * columns that demonstrate the v0.1.0 model (a pipe is both tab group and scroll
 * tunnel; several groups in one visual column are nested pipes).
 */
export function seedDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: LAYER_WORKBENCH,
    layers: [
      {
        id: LAYER_WORKBENCH,
        activePaneId: "graph",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            // 1. default scroll mode: fit panes stack vertically; the strip
            //    can switch this pipe to flow:"tabs" to show only the active tab.
            {
              kind: "pipe",
              id: "pipe-graph",
              flowAxis: "y",
              size: 360,
              children: [
                { kind: "pane", id: "graph", title: "graph · call graph", paneType: "graph", size: "fill" },
                { kind: "pane", id: "symbols", title: "list · symbols", paneType: "list", size: "fill" },
              ],
            },
            // 2. scroll pipe with size:"fit" panes (they only take what they need).
            {
              kind: "pipe",
              id: "pipe-source",
              flowAxis: "y",
              size: 430,
              children: [
                { kind: "pane", id: "source", title: "code · resolver.ts", paneType: "code" },
                { kind: "pane", id: "diagnostics", title: "diag · problems", paneType: "diag" },
                { kind: "pane", id: "imports", title: "list · imports", paneType: "list" },
              ],
            },
            // 3. right-hand column: an unlabelled y-pipe holding two labelled
            //    groups (nested pipes). Both groups stay visible and lay out
            //    together; each has its own bottom strip.
            {
              kind: "pipe",
              id: "pipe-column",
              flowAxis: "y",
              size: 460,
              children: [
                {
                  kind: "pipe",
                  id: "editors",
                  flowAxis: "y",
                  size: "fill",
                  label: "Editors",
                  color: "#4aa8ff",
                  children: [
                    { kind: "pane", id: "editor-inspect", title: "code · inspect", paneType: "code" },
                    { kind: "pane", id: "editor-model", title: "code · model", paneType: "code" },
                    { kind: "pane", id: "editor-tests", title: "code · tests", paneType: "code" },
                  ],
                },
                {
                  kind: "pipe",
                  id: "docs",
                  flowAxis: "y",
                  size: "fill",
                  label: "Docs",
                  color: "#5eead4",
                  children: [
                    { kind: "pane", id: "doc-readme", title: "code · README", paneType: "code" },
                    { kind: "pane", id: "doc-changelog", title: "log · changelog", paneType: "log" },
                  ],
                },
              ],
            },
            // 4. tall fit panes → the pipe itself scrolls.
            {
              kind: "pipe",
              id: "pipe-notes",
              flowAxis: "y",
              size: 340,
              children: [
                { kind: "pane", id: "timeline", title: "log · session timeline", paneType: "log", minHeight: 260 },
                { kind: "pane", id: "notes", title: "list · notes", paneType: "list" },
              ],
            },
            // 5. numeric size on the pipe → a fixed-width rail.
            {
              kind: "pipe",
              id: "pipe-rail",
              flowAxis: "y",
              size: 240,
              children: [{ kind: "pane", id: "outline", title: "list · outline", paneType: "list" }],
            },
          ],
        },
      },
      // Second layer on top of the z stack, hidden by style until toggled or
      // popped out. Two panes give the pop-out surfaces something to focus.
      {
        id: LAYER_OVERLAY,
        activePaneId: "palette",
        style: { ...OVERLAY_HIDDEN },
        root: {
          kind: "pipe",
          id: "overlay-root",
          flowAxis: "y",
          children: [
            { kind: "pane", id: "palette", title: "palette · command palette", paneType: "palette", size: "fill" },
            { kind: "pane", id: "recent", title: "list · recent commands", paneType: "list", size: "fill" },
          ],
        },
      },
    ],
  });
}

/** Doc used by "Clear": two layers, no panes. */
export function emptySeedDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: LAYER_WORKBENCH,
    layers: [
      { id: LAYER_WORKBENCH, root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } },
      {
        id: LAYER_OVERLAY,
        style: { ...OVERLAY_HIDDEN },
        root: { kind: "pipe", id: "overlay-root", flowAxis: "y", children: [] },
      },
    ],
  });
}

// --- deterministic randomness ---------------------------------------------

/** FNV-1a, 32 bit. Stable across sessions so content never shuffles. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** mulberry32 */
export function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: readonly T[], rand: () => number): T {
  const index = Math.min(items.length - 1, Math.floor(rand() * items.length));
  return items[index] ?? items[0]!;
}

function shuffled<T>(items: readonly T[], rand: () => number): T[] {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rand() * (index + 1));
    const a = out[index];
    const b = out[other];
    if (a === undefined || b === undefined) continue;
    out[index] = b;
    out[other] = a;
  }
  return out;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

export function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => map[character] ?? character);
}

// --- pane identity --------------------------------------------------------

export type PaneKind =
  | "graph"
  | "code"
  | "list"
  | "diag"
  | "log"
  | "viewport"
  | "outliner"
  | "properties"
  | "timeline"
  | "toolbar"
  | "iframe"
  | "palette"
  | "history"
  | "shell"
  | "blank";

export const KINDS: readonly PaneKind[] = [
  "graph",
  "code",
  "list",
  "diag",
  "log",
  "viewport",
  "properties",
  "timeline",
  "iframe",
  "blank",
];

/** Library-provided generic pane kinds; shown in the first settings row and toolbar select. */
export const BUILTIN_PANE_KINDS: readonly PaneKind[] = ["shell", "blank"];

/** Single source of truth for launchable demo pane kinds (builtins first, then host-injected). */
export const ALL_PANE_KINDS: readonly PaneKind[] = [
  ...BUILTIN_PANE_KINDS,
  "graph",
  "code",
  "list",
  "diag",
  "log",
  "viewport",
  "outliner",
  "properties",
  "timeline",
  "toolbar",
  "iframe",
  "palette",
  "history",
];

const KIND_SET: ReadonlySet<string> = new Set<string>(ALL_PANE_KINDS);

/**
 * Resolve the inherited `newPaneType` trait of a pipe to a concrete demo
 * pane kind. Single source of truth for empty-space click, toolbar add,
 * strip/settings "+", JS shell `niri.pane.add()`/`pipe.add()`, pop-out windows
 * and TUI pane creation. Defaults to JS shell (`"shell"`); an unknown host
 * type falls back to the default kind.
 */
export function resolveNewPaneKind(doc: LayoutDoc, pipeId: NodeId): PaneKind {
  const raw = resolvePipeTraits(doc, pipeId).newPaneType;
  if (raw && KIND_SET.has(raw)) return raw as PaneKind;
  return KIND_SET.has(DEFAULT_NEW_PANE_TYPE) ? (DEFAULT_NEW_PANE_TYPE as PaneKind) : "shell";
}

/** Host predicate for exclusive panes (iframe embeds own raw input). */
export function isExclusivePane(pane: Pane): boolean {
  return paneKindOf(pane) === "iframe";
}

/** Settings `newPaneType` choices with labels following the host locale. */
export function paneTypeChoices(
  translate: (key: string, fallback: string) => string,
): Array<{ id: string; label: string; builtin: boolean }> {
  const builtin = new Set<string>(BUILTIN_PANE_KINDS);
  return ALL_PANE_KINDS.map((kind) => ({
    id: kind,
    label: translate(`demo.panes.kinds.${kind}.label`, kind),
    builtin: builtin.has(kind),
  }));
}

/** Titles are `"<kind> · <slug>"`; the prefix survives persistence. */
const SEPARATOR = "·";

/** Explicit host pane type wins; never infer the implementation from title text. */
export function paneKindOf(pane: { id: string; paneType?: string }): PaneKind {
  const explicit = pane.paneType;
  if (explicit && KIND_SET.has(explicit)) return explicit as PaneKind;
  return KINDS[hashString(pane.id) % KINDS.length] ?? "list";
}

export function paneDetailOf(pane: { id: string; title?: string }): string {
  const parts = (pane.title ?? "").split(SEPARATOR);
  if (parts.length < 2) return pane.id;
  return parts.slice(1).join(SEPARATOR).trim() || pane.id;
}

const SLUGS: Record<PaneKind, readonly string[]> = {
  graph: ["call graph", "import web", "type hierarchy", "render tree", "focus ring"],
  code: ["resolver.ts", "geometry.ts", "mount.ts", "commands.ts", "history.ts", "walker.ts"],
  list: ["symbols", "exports", "outline", "imports", "notes", "invariants"],
  diag: ["problems", "type errors", "lint", "unused exports"],
  log: ["session timeline", "pointer trace", "render pass", "scroll trace"],
  viewport: ["user perspective", "front orthographic"],
  outliner: ["scene collection", "view layer"],
  properties: ["object transform", "render settings"],
  timeline: ["frame 1 / 250", "playback"],
  toolbar: ["tools", "active tool"],
  iframe: ["live preview", "embedded docs"],
  palette: ["command palette", "focus mode"],
  history: ["operations", "undo stack"],
  shell: ["js shell", "eval console"],
  blank: ["canvas", "empty", "scratch"],
};

let paneSeq = 0;

/** Build a fresh pane whose id does not collide with anything already known. */
export function makePane(kind: PaneKind, taken: (id: string) => boolean = () => false): Pane {
  for (;;) {
    paneSeq += 1;
    const id = `${kind}-${paneSeq}`;
    if (taken(id)) continue;
    const slug = pick(SLUGS[kind], makeRng(hashString(id)));
    return { kind: "pane", id, title: `${kind} ${SEPARATOR} ${slug}`, paneType: kind };
  }
}

/** A brand-new pane, cycling through the kinds (toolbar "Pane +"). */
export function nextPane(seq: number, taken: (id: string) => boolean = () => false): Pane {
  return makePane(KINDS[seq % KINDS.length] ?? "list", taken);
}

// --- graph ----------------------------------------------------------------

interface GraphNode {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  accent: boolean;
}

interface GraphEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strong: boolean;
}

interface GraphSketch {
  nodes: GraphNode[];
  edges: GraphEdge[];
  depth: number;
}

const GRAPH_LABELS = [
  "parse",
  "resolve",
  "scope",
  "layout",
  "emit",
  "apply",
  "commit",
  "frame",
  "cursor",
  "paint",
  "focus",
  "queue",
  "store",
  "diff",
  "link",
  "render",
] as const;

function graphSketch(seed: string): GraphSketch {
  const rand = makeRng(hashString(seed));
  const cols = 4;
  const rows = 3;
  const slots: Array<{ x: number; y: number }> = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      slots.push({ x: 16 + col * 96, y: 14 + row * 78 });
    }
  }
  const ordered = shuffled(slots, rand);
  const count = 8 + Math.floor(rand() * 4);
  const nodes: GraphNode[] = ordered.slice(0, count).map((slot, index) => ({
    x: round1(slot.x + (rand() - 0.5) * 12),
    y: round1(slot.y + (rand() - 0.5) * 10),
    w: 78,
    h: 26,
    label: GRAPH_LABELS[(index + Math.floor(rand() * GRAPH_LABELS.length)) % GRAPH_LABELS.length]!,
    accent: rand() > 0.72,
  }));

  const edges: GraphEdge[] = [];
  for (let index = 1; index < nodes.length; index += 1) {
    const node = nodes[index]!;
    const parent = nodes[Math.floor(rand() * index)]!;
    const forward = parent.x + parent.w <= node.x;
    edges.push({
      x1: forward ? parent.x + parent.w : parent.x + parent.w / 2,
      y1: round1(parent.y + parent.h / 2),
      x2: forward ? node.x : node.x + node.w / 2,
      y2: round1(node.y + node.h / 2),
      strong: rand() > 0.5,
    });
  }
  for (let index = 0; index < 2 + Math.floor(rand() * 3); index += 1) {
    const from = nodes[Math.floor(rand() * nodes.length)]!;
    const to = nodes[Math.floor(rand() * nodes.length)]!;
    if (from === to) continue;
    edges.push({
      x1: round1(from.x + from.w / 2),
      y1: round1(from.y + from.h / 2),
      x2: round1(to.x + to.w / 2),
      y2: round1(to.y + to.h / 2),
      strong: false,
    });
  }
  const depth = nodes.reduce((max, node) => Math.max(max, Math.round(node.y / 78) + 1), 1);
  return { nodes, edges, depth };
}

function graphHtml(seed: string, pane: Pane): string {
  const sketch = graphSketch(seed);
  const parts: string[] = [];
  for (const edge of sketch.edges) {
    const bend = Math.max(18, Math.abs(edge.x2 - edge.x1) * 0.45);
    parts.push(
      `<path class="edge${edge.strong ? " is-strong" : ""}" d="M ${edge.x1} ${edge.y1} C ${round1(edge.x1 + bend)} ${edge.y1}, ${round1(edge.x2 - bend)} ${edge.y2}, ${edge.x2} ${edge.y2}" />`,
    );
  }
  for (const node of sketch.nodes) {
    parts.push(
      `<g class="node${node.accent ? " is-accent" : ""}">` +
        `<rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="6" />` +
        `<text x="${round1(node.x + node.w / 2)}" y="${round1(node.y + 16.5)}" text-anchor="middle">${escapeHtml(node.label)}</text>` +
        "</g>",
    );
  }
  return (
    `<div class="demo demo-graph" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="demo-head"><span class="tag">call graph</span><span>${sketch.nodes.length} nodes · ${sketch.edges.length} edges · depth ${sketch.depth}</span></div>` +
    `<div class="graph-canvas">` +
    `<svg viewBox="0 0 380 250" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Mock call graph">${parts.join("")}</svg>` +
    "</div>" +
    `<div class="demo-foot"><span>hover a node to inspect</span><span class="mono">${escapeHtml(pane.id)}</span></div>` +
    "</div>"
  );
}

// --- code -----------------------------------------------------------------

type CodeTokenKind = "kw" | "fn" | "str" | "num" | "type" | "com" | "punct" | "id";

interface CodeToken {
  text: string;
  kind: CodeTokenKind;
}

interface CodeLine {
  indent: number;
  tokens: CodeToken[];
}

function codeSketch(seed: string, pane: Pane): { file: string; lines: CodeLine[] } {
  const rand = makeRng(hashString(seed));
  const detail = paneDetailOf(pane);
  // Prefer the pane title as the file name so tabs read like real editors.
  const file = /\.\w+$/.test(detail)
    ? detail
    : `${detail.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "file"}.ts`;
  const fn = pick(["resolveCallSite", "projectGeometry", "walkExports", "diffSymbols", "paintActive"], rand);
  const field = pick(["nodes", "edges", "activePaneId", "scrollLeft", "flowAxis"], rand);
  const constant = 2 + Math.floor(rand() * 40);
  const token = (text: string, kind: CodeTokenKind): CodeToken => ({ text, kind });
  const line = (indent: number, ...tokens: CodeToken[]): CodeLine => ({ indent, tokens });

  const lines: CodeLine[] = [
    line(0, token(`// ${file} — mock graph material`, "com")),
    line(0, token("import", "kw"), token(" { ", "punct"), token("getNode", "id"), token(", ", "punct"), token("parentOf", "id"), token(" } ", "punct"), token("from", "kw"), token(' "@niri-layout/core"', "str"), token(";", "punct")),
    line(0),
    line(0, token("export", "kw"), token(" function ", "kw"), token(fn, "fn"), token("(doc: ", "punct"), token("LayoutDoc", "type"), token(", id: ", "punct"), token("NodeId", "type"), token(") {", "punct")),
    line(1, token("const", "kw"), token(" node ", "id"), token("= ", "punct"), token("getNode", "fn"), token("(doc, id);", "punct")),
    line(1, token("if", "kw"), token(" (!node) ", "punct"), token("return", "kw"), token(" null;", "punct")),
    line(1),
    line(1, token("// pipes own a flow axis; panes only own a title", "com")),
    line(1, token("const", "kw"), token(" parent ", "id"), token("= ", "punct"), token("parentOf", "fn"), token("(doc, id);", "punct")),
    line(1, token("const", "kw"), token(" pipe ", "id"), token("= ", "punct"), token("getPipe", "fn"), token("(doc, parent);", "punct")),
    line(1, token("const", "kw"), token(` ${field} `, "id"), token("= ", "punct"), token("pipe?.flowAxis ", "id"), token("=== ", "punct"), token('"y" ', "str"), token("? ", "punct"), token(`${constant} `, "num"), token(": ", "punct"), token(`${constant * 3};`, "num")),
    line(1),
    line(1, token("return", "kw"), token(" {", "punct")),
    line(2, token("id: ", "id"), token("node.id", "id"), token(",", "punct")),
    line(2, token("title: ", "id"), token("node.", "id"), token("title", "id"), token(" ?? ", "punct"), token('"untitled"', "str"), token(",", "punct")),
    line(2, token("size: ", "id"), token("node.", "id"), token("size", "id"), token(" ?? ", "punct"), token('"fit"', "str"), token(",", "punct")),
    line(1, token("};", "punct")),
    line(0, token("}", "punct")),
    line(0),
    line(0, token("// measured at ", "com"), token(`${constant * 3}`, "num"), token(" px, re-measured on resize", "com")),
  ];
  return { file, lines };
}

function codeHtml(seed: string, pane: Pane): string {
  const { file, lines } = codeSketch(seed, pane);
  const body = lines
    .map((line, index) => {
      const tokens = line.tokens
        .map((token) => `<span class="t-${token.kind}">${escapeHtml(token.text)}</span>`)
        .join("");
      const indent = line.indent ? ` style="padding-left:${line.indent * 1.4}em"` : "";
      return `<div class="code-line"${indent}><span class="code-num">${index + 1}</span><span class="code-text">${tokens}</span></div>`;
    })
    .join("");
  return (
    `<div class="demo demo-code" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="demo-head"><span class="tag">ts</span><span>${escapeHtml(file)}</span><span>${lines.length} lines</span></div>` +
    `<div class="code">${body}</div>` +
    `<div class="demo-foot"><span>mock source</span><span class="mono">${escapeHtml(pane.id)}</span></div>` +
    "</div>"
  );
}

// --- list (symbols / imports / notes / outline) ---------------------------

interface ListRow {
  name: string;
  meta: string;
  value: string;
  accent: boolean;
}

const LIST_NAMES = [
  "resolveCallSite",
  "projectGeometry",
  "walkExports",
  "LayoutDoc",
  "applyCommand",
  "createHistory",
  "nodeExtent",
  "scrollPlanForNode",
  "pipeHasStrip",
  "layerRootPipe",
  "set-pipe-meta",
  "dropIndexInPipe",
  "PaneMeasurement",
  "Pipe.flowAxis",
  "Pipe.label",
  "Layer.style",
  "focusCommandFor",
  "movePipeCommandFor",
] as const;

function listSketch(seed: string, detail: string): ListRow[] {
  const rand = makeRng(hashString(seed));
  const names = shuffled(LIST_NAMES, rand);
  const count = 9 + Math.floor(rand() * 6);
  const rows: ListRow[] = [];
  for (let index = 0; index < count; index += 1) {
    rows.push({
      name: names[index] ?? `${detail} ${index + 1}`,
      meta: pick(["core", "dom", "demo", "e2e", "docs"], rand),
      value: pick(["fn", "type", "const", "class", "iface"], rand),
      accent: rand() > 0.68,
    });
  }
  return rows;
}

function listHtml(seed: string, pane: Pane): string {
  const detail = paneDetailOf(pane);
  const rows = listSketch(seed, detail);
  const body = rows
    .map(
      (row) =>
        `<div class="list-row${row.accent ? " is-accent" : ""}">` +
        `<span class="list-dot"></span>` +
        `<span class="list-name">${escapeHtml(row.name)}</span>` +
        `<span class="list-meta">${escapeHtml(row.meta)}</span>` +
        `<span class="list-value">${escapeHtml(row.value)}</span>` +
        "</div>",
    )
    .join("");
  return (
    `<div class="demo demo-list" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="demo-head"><span class="tag">${escapeHtml(detail)}</span><span>${rows.length} rows</span></div>` +
    `<div class="list">${body}</div>` +
    `<div class="demo-foot"><span>deterministic from pane id</span><span class="mono">${escapeHtml(pane.id)}</span></div>` +
    "</div>"
  );
}

// --- diagnostics ----------------------------------------------------------

type Severity = "error" | "warn" | "info";

const DIAG_MESSAGES: readonly { severity: Severity; text: string }[] = [
  { severity: "error", text: "Type 'Pane' is not assignable to type 'Pipe'" },
  { severity: "warn", text: "Unused local 'before' (declared but never read)" },
  { severity: "info", text: "Prefer `size: \"fit\"` for content-sized panes" },
  { severity: "warn", text: "This pipe is in tabs mode: only the active tab is visible" },
  { severity: "error", text: "Property 'columns' does not exist on type 'LayoutDoc'" },
  { severity: "info", text: "`focus-pane` is excluded from the undo stack" },
  { severity: "warn", text: "Group 'docs' has a single pane" },
];

function diagHtml(seed: string, pane: Pane): string {
  const rand = makeRng(hashString(seed));
  const count = 3 + Math.floor(rand() * 4);
  const rows: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const entry = pick(DIAG_MESSAGES, rand);
    const file = pick(SLUGS.code, rand);
    const line = 4 + Math.floor(rand() * 120);
    rows.push(
      `<div class="diag-row sev-${entry.severity}">` +
        `<span class="diag-sev">${entry.severity}</span>` +
        `<span class="diag-text">${escapeHtml(entry.text)}</span>` +
        `<span class="diag-loc">${escapeHtml(file)}:${line}</span>` +
        "</div>",
    );
  }
  return (
    `<div class="demo demo-diag" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="demo-head"><span class="tag">problems</span><span>${rows.length} findings</span></div>` +
    `<div class="diag">${rows.join("")}</div>` +
    `<div class="demo-foot"><span>mock diagnostics</span><span class="mono">${escapeHtml(pane.id)}</span></div>` +
    "</div>"
  );
}

// --- timeline / log -------------------------------------------------------

type LogLevel = "info" | "ok" | "warn" | "err" | "dbg";

const LOG_MESSAGES: readonly { level: LogLevel; text: string }[] = [
  { level: "dbg", text: "rAF batch flush · 3 invalidations coalesced" },
  { level: "info", text: "pointerdown · header=pane graph button=0 primary" },
  { level: "ok", text: "drag committed · move-pane → pipe-source #1" },
  { level: "info", text: "resize preview · pipe-graph 360px → 404px" },
  { level: "warn", text: "auto-scroll clamped at maxScrollLeft" },
  { level: "dbg", text: "ResizeObserver batch · 2 entries" },
  { level: "ok", text: "doc persisted · 1.9 kB" },
  { level: "info", text: "focus-pane · source (keyboard)" },
  { level: "err", text: "pointercancel · gesture rolled back" },
  { level: "ok", text: "undo · set-pipe-flow pipe-graph tabs" },
  { level: "info", text: "focus-pane · doc-readme (group docs)" },
  { level: "dbg", text: "styles injected once · niri-layout-base-styles" },
];

function formatClock(seconds: number): string {
  const whole = Math.floor(seconds);
  const millis = Math.round((seconds - whole) * 1000);
  const hh = Math.floor(whole / 3600) % 24;
  const mm = Math.floor((whole % 3600) / 60);
  const ss = whole % 60;
  const pad = (value: number, size = 2): string => value.toString().padStart(size, "0");
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}.${pad(millis, 3)}`;
}

function logHtml(seed: string, pane: Pane): string {
  const rand = makeRng(hashString(seed));
  const count = 14 + Math.floor(rand() * 8);
  let clock = 9 * 3600 + 12 * 60 + 4;
  const rows: string[] = [];
  for (let index = 0; index < count; index += 1) {
    clock += 0.4 + rand() * 4.2;
    const entry = pick(LOG_MESSAGES, rand);
    rows.push(
      `<div class="log-line"><span class="log-time">${formatClock(clock)}</span>` +
        `<span class="log-level lv-${entry.level}">${entry.level}</span>` +
        `<span class="log-text">${escapeHtml(entry.text)}</span></div>`,
    );
  }
  return (
    `<div class="demo demo-log" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="demo-head"><span class="tag">session</span><span>${count} events</span></div>` +
    `<div class="log">${rows.join("")}</div>` +
    `<div class="demo-foot"><span>mock trace</span><span class="mono">${escapeHtml(pane.id)}</span></div>` +
    "</div>"
  );
}

// --- overlay palette ------------------------------------------------------

const PALETTE_COMMANDS: readonly { key: string; label: string; hint: string }[] = [
  { key: "1", label: "Go to symbol…", hint: "18 symbols" },
  { key: "2", label: "Show call graph", hint: "focus pane" },
  { key: "3", label: "Toggle pipe flow", hint: "set-pipe-flow" },
  { key: "4", label: "Cycle group meta", hint: "set-pipe-meta" },
  { key: "5", label: "Pop out layer", hint: "openSurface" },
  { key: "6", label: "Copy layout JSON", hint: "serialize" },
];

function paletteHtml(pane: Pane): string {
  const rows = PALETTE_COMMANDS.map(
    (row) =>
      `<div class="pal-row"><span class="pal-key">${escapeHtml(row.key)}</span>` +
      `<span class="pal-label">${escapeHtml(row.label)}</span>` +
      `<span class="pal-hint">${escapeHtml(row.hint)}</span></div>`,
  ).join("");
  return (
    `<div class="demo demo-palette" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="pal-card" role="group" aria-label="Command palette">` +
    `<div class="pal-input"><span class="pal-caret"></span><span class="pal-placeholder">Type a command or symbol…</span><kbd>esc</kbd></div>` +
    `<div class="pal-rows">${rows}</div>` +
    `<div class="pal-foot"><span>overlay layer · host-owned style</span><span>opacity 1 · transform none</span></div>` +
    "</div>" +
    "</div>"
  );
}

// --- iframe (embedded web content) ----------------------------------------

function iframeSource(pane: Pane): { src?: string; srcdoc?: string } {
  const detail = paneDetailOf(pane).trim();
  if (/^https?:\/\//i.test(detail)) return { src: detail };
  const mock = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;background:#0b1117;color:#dbe4f3;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}strong{color:#4aa8ff;font-size:15px}small{color:#8da0b8}</style></head><body><strong>iframe · ${escapeHtml(detail || "embedded content")}</strong><small>${escapeHtml(pane.id)} · local srcdoc mock</small><small>Add a URL to the pane title for real embedding.</small></body></html>`;
  return { srcdoc: mock };
}

export interface IframePreset {
  label: string;
  url: string;
}

/** Embed-friendly presets (sites without frame-blocking headers). GitHub's
 * repository page itself sends X-Frame-Options: DENY, so the Pages demo is
 * the embeddable niri-layout URL; both are listed for convenience. */
export const IFRAME_PRESETS: readonly IframePreset[] = [
  { label: "Three.js — FPS game demo", url: "https://threejs.org/examples/games_fps.html" },
  { label: "Three.js — Animation keyframes", url: "https://threejs.org/examples/webgl_animation_keyframes.html" },
  { label: "Three.js — Ocean shaders", url: "https://threejs.org/examples/webgl_shaders_ocean.html" },
  { label: "niri-layout — GitHub Pages demo", url: "https://aclon314.github.io/niri-layout/" },
  { label: "niri-layout — GitHub repo (external only)", url: "https://github.com/AClon314/niri-layout" },
  { label: "OpenStreetMap embed", url: "https://www.openstreetmap.org/export/embed.html?bbox=-0.1%2C51.5%2C-0.09%2C51.51&layer=mapnik" },
  { label: "Example.com", url: "https://example.com/" },
];

/** Validate the iframe address bar value (empty restores the local mock). */
export function parseIframeAddress(raw: string): { ok: true; url: string } | { ok: false; message: string } {
  const value = raw.trim();
  if (!value) return { ok: true, url: "" };
  try {
    const parsed = new URL(value);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return { ok: true, url: value };
  } catch {
    // fall through
  }
  return { ok: false, message: "Enter an http(s) URL or leave empty for the local mock" };
}

function iframeHtml(pane: Pane): string {
  const { src, srcdoc } = iframeSource(pane);
  const attrs = src
    ? `src="${escapeHtml(src)}" sandbox="allow-scripts allow-forms allow-popups allow-pointer-lock allow-presentation"`
    : `srcdoc="${escapeHtml(srcdoc ?? "")}" sandbox="allow-same-origin"`;
  return (
    `<div class="demo demo-iframe" data-pane="${escapeHtml(pane.id)}">` +
    `<iframe class="demo-iframe-frame" title="${escapeHtml(pane.title ?? pane.id)}" loading="lazy" referrerpolicy="no-referrer" ${attrs}></iframe>` +
    `</div>`
  );
}

/**
 * Progressively customize the pane title bar for an iframe: address field
 * (+ preset datalist) and reload button live in the header/title slot; the
 * body is only the web frame. Content listens to the custom events on the
 * pane root so title/content stay independent modules. TUI ignores this hook
 * and keeps rendering `pane.title` from the core doc.
 */
export function renderIframeTitle(pane: Pane, slot: HTMLElement, hostEl?: HTMLElement): () => void {
  const doc = slot.ownerDocument;
  const { src } = iframeSource(pane);
  const wrap = doc.createElement("span");
  wrap.className = "demo-iframe-title";
  const source = doc.createElement("span");
  source.className = "tag demo-iframe-source";
  source.textContent = src ? "external url" : "local mock";
  const listId = `iframe-presets-${pane.id}`;
  const input = doc.createElement("input");
  input.className = "demo-iframe-url";
  input.type = "url";
  input.setAttribute("list", listId);
  input.value = src ?? "";
  input.placeholder = "mock · paste a URL or pick a preset";
  input.spellcheck = false;
  input.setAttribute("aria-label", "Iframe address");
  const reload = doc.createElement("button");
  reload.type = "button";
  reload.className = "demo-iframe-reload";
  reload.title = "Reload iframe";
  reload.setAttribute("aria-label", "Reload iframe");
  reload.textContent = "↻";
  const list = doc.createElement("datalist");
  list.id = listId;
  for (const preset of IFRAME_PRESETS) {
    const option = doc.createElement("option");
    option.value = preset.url;
    option.label = preset.label;
    list.appendChild(option);
  }
  wrap.append(source, input, reload, list);
  slot.appendChild(wrap);
  const host = hostEl ?? slot.closest<HTMLElement>(".nl-pane") ?? slot;
  const applyAddress = (): void => {
    const parsed = parseIframeAddress(input.value);
    if (!parsed.ok) {
      input.setCustomValidity(parsed.message);
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    host.dispatchEvent(new CustomEvent("nl-iframe-address", { detail: parsed.url }));
  };
  const onChange = (): void => applyAddress();
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    applyAddress();
  };
  const onReload = (): void => {
    host.dispatchEvent(new CustomEvent("nl-iframe-reload"));
  };
  input.addEventListener("change", onChange);
  input.addEventListener("keydown", onKeyDown);
  reload.addEventListener("click", onReload);
  return () => {
    input.removeEventListener("change", onChange);
    input.removeEventListener("keydown", onKeyDown);
    reload.removeEventListener("click", onReload);
  };
}

// --- dispatcher -----------------------------------------------------------

/**
 * Full body markup for a pane. Pure: same pane → same markup, which is what
 * makes content survive reorder / resize (`renderPane` runs once per element).
 */
export function paneBodyHtml(pane: Pane): string {
  const seed = pane.title ? `${pane.id}|${pane.title}` : pane.id;
  switch (paneKindOf(pane)) {
    case "graph":
      return graphHtml(seed, pane);
    case "code":
      return codeHtml(seed, pane);
    case "diag":
      return diagHtml(seed, pane);
    case "log":
      return logHtml(seed, pane);
    case "palette":
      return paletteHtml(pane);
    case "history":
      return `<div class="demo demo-history" data-pane="${escapeHtml(pane.id)}"><div class="demo-head"><span class="tag">history</span><span>live in the demo shell</span></div><div class="demo-foot"><span>operation log</span><span class="mono">${escapeHtml(pane.id)}</span></div></div>`;
    case "shell":
      return `<div class="demo demo-shell" data-pane="${escapeHtml(pane.id)}"><div class="demo-head"><span class="tag">js</span><span>live in the demo shell</span></div><div class="demo-foot"><span>eval console</span><span class="mono">${escapeHtml(pane.id)}</span></div></div>`;
    case "viewport":
    case "outliner":
    case "properties":
    case "timeline":
    case "toolbar":
      return blenderPaneBodyHtml(pane) ?? "";
    case "iframe":
      return iframeHtml(pane);
    case "blank":
      // Deliberately empty: a distraction-free canvas for screenshots/layout work.
      return "";
    case "list":
    default:
      return listHtml(seed, pane);
  }
}

/**
 * Shared pane-content renderer for the main app, the pop-out page and PiP.
 * Mount options expect `(pane, slot) => void | cleanup`; the body is
 * deterministic. Iframe panes wire their address bar/reload button and return
 * a cleanup that blanks and removes the iframe on pane close.
 */
export function renderPaneContent(
  pane: Pane,
  slot: HTMLElement,
  hostEl?: HTMLElement,
): void | (() => void) {
  slot.innerHTML = paneBodyHtml(pane);
  const root = slot.querySelector<HTMLElement>(".demo-iframe");
  if (!root) return;
  const frame = root.querySelector<HTMLIFrameElement>(".demo-iframe-frame");
  if (!frame) return;
  const host = hostEl ?? slot.closest<HTMLElement>(".nl-pane") ?? slot;
  const initial = iframeSource(pane);
  const mockSrcdoc = initial.srcdoc ?? "";
  const setSourceLabel = (text: string): void => {
    const label = host.querySelector<HTMLElement>(".demo-iframe-source");
    if (label) label.textContent = text;
  };
  const applyUrl = (raw: string): void => {
    const parsed = parseIframeAddress(raw);
    if (!parsed.ok) return;
    if (!parsed.url) {
      frame.removeAttribute("src");
      frame.setAttribute("srcdoc", mockSrcdoc);
      frame.setAttribute("sandbox", "allow-same-origin");
      setSourceLabel("local mock");
      return;
    }
    frame.removeAttribute("srcdoc");
    frame.setAttribute("src", parsed.url);
    frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-pointer-lock allow-presentation");
    setSourceLabel("external url");
  };
  const onAddress = (event: Event): void => {
    applyUrl((event as CustomEvent<string>).detail ?? "");
  };
  const onReloadFrame = (): void => {
    if (frame.hasAttribute("srcdoc")) {
      const doc = frame.getAttribute("srcdoc") ?? "";
      frame.removeAttribute("srcdoc");
      frame.setAttribute("srcdoc", doc);
    } else {
      const src = frame.getAttribute("src") ?? "";
      frame.setAttribute("src", "about:blank");
      if (src) frame.setAttribute("src", src);
    }
  };
  host.addEventListener("nl-iframe-address", onAddress);
  host.addEventListener("nl-iframe-reload", onReloadFrame);
  return () => {
    host.removeEventListener("nl-iframe-address", onAddress);
    host.removeEventListener("nl-iframe-reload", onReloadFrame);
    // Release the browsing context / subresources promptly on pane close.
    frame.removeAttribute("srcdoc");
    frame.setAttribute("src", "about:blank");
    frame.remove();
  };
}
