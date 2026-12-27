/**
 * Rich mock pane content for the terminal demo. Pure rendering to styled
 * runs using the active TUI theme's OKLCH-derived colors; zero host globals.
 * Every line is fitted by display width so CJK labels stay aligned.
 */
import {
  stringDisplayWidth,
  truncateDisplay,
  type TuiPaneRenderContext,
  type TuiRgb,
  type TuiStyledRun,
  type TuiTheme,
} from "@niri-layout/tui";

interface Palette {
  fg: TuiRgb;
  muted: TuiRgb;
  accent: TuiRgb;
  border: TuiRgb;
  ok: TuiRgb;
  warn: TuiRgb;
  danger: TuiRgb;
  exclusive: TuiRgb;
  bg: TuiRgb;
}

function palette(theme: TuiTheme): Palette {
  return {
    fg: theme.fg,
    muted: theme.muted,
    accent: theme.accent,
    border: theme.border,
    ok: theme.ok,
    warn: theme.warn,
    danger: theme.danger,
    exclusive: theme.exclusive,
    bg: theme.bg,
  };
}

function run(
  text: string,
  fg: TuiRgb,
  extra: Partial<Omit<TuiStyledRun, "text" | "fg">> = {},
): TuiStyledRun {
  return { text, fg, ...extra };
}

function clipRuns(runs: readonly TuiStyledRun[], width: number): TuiStyledRun[] {
  let remaining = Math.max(0, Math.floor(width));
  const out: TuiStyledRun[] = [];
  for (const item of runs) {
    if (remaining <= 0) break;
    if (!item.text) continue;
    const full = stringDisplayWidth(item.text);
    if (full <= remaining) {
      out.push({ ...item });
      remaining -= full;
      continue;
    }
    const clipped = truncateDisplay(item.text, remaining, "…");
    if (clipped) out.push({ ...item, text: clipped });
    remaining = 0;
    break;
  }
  return out;
}

function fitLines(
  lines: readonly (readonly TuiStyledRun[])[],
  width: number,
  height: number,
): TuiStyledRun[][] {
  void height;
  const maxCols = Math.max(1, Math.floor(width));
  const out: TuiStyledRun[][] = [];
  // Keep all content lines so tall panes overflow and support internal
  // paneScrollOffsets scrolling; the renderer clips to the visible body.
  for (const line of lines) {
    out.push(clipRuns(line, maxCols));
  }
  return out;
}

function padDisplay(text: string, width: number): string {
  const w = stringDisplayWidth(text);
  return w >= width ? truncateDisplay(text, width, "…") : text + " ".repeat(width - w);
}

function repeatBar(count: number): string {
  return "█".repeat(Math.max(0, count));
}

function hashText(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function paneDetail(title: string | undefined, fallback: string): string {
  const parts = (title ?? "").split("·");
  if (parts.length < 2) return fallback;
  return parts.slice(1).join("·").trim() || fallback;
}

// --- code-graph panes -----------------------------------------------------

function graphLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  if (width >= 50 && height >= 12) {
    const box = (
      label: string,
      color: TuiRgb,
      bold: boolean,
    ): TuiStyledRun[][] => {
      const total = label.length + 4;
      const border = `${"─".repeat(total - 2)}`;
      const padding = " ".repeat(total - 4 - label.length);
      return [
        [run(`┌${border}┐`, colors.border)],
        [
          run("│ ", colors.border),
          run(label, color, bold ? { bold: true } : {}),
          run(`${padding} │`, colors.border),
        ],
        [run(`└${border}┘`, colors.border)],
      ];
    };
    const mainBox = box("main", colors.accent, true);
    const loadBox = box("loadLayout", colors.ok, true);
    const computeBox = box("computeGeometry", colors.warn, true);
    const renderBox = box("renderFrame", colors.accent, false);
    const indent = (runs: TuiStyledRun[], spaces: number): TuiStyledRun[] => [
      run(" ".repeat(spaces), colors.muted),
      ...runs,
    ];
    const combine = (
      left: TuiStyledRun[],
      leftPad: number,
      right: TuiStyledRun[],
    ): TuiStyledRun[] => [...indent(left, leftPad), run(" ", colors.muted), ...right];
    const leftOffset = 12;
    return [
      indent(mainBox[0]!, leftOffset),
      indent(mainBox[1]!, leftOffset),
      indent(mainBox[2]!, leftOffset),
      indent([run("▼", colors.muted)], leftOffset + 6),
      indent(loadBox[0]!, 8),
      indent(loadBox[1]!, 8),
      indent(loadBox[2]!, 8),
      indent([run("┌───┴────┐", colors.muted)], 8),
      indent([run("▼        ▼", colors.muted)], 8),
      combine(computeBox[0]!, 0, renderBox[0]!),
      combine(computeBox[1]!, 0, renderBox[1]!),
      combine(computeBox[2]!, 0, renderBox[2]!),
    ];
  }
  return [
    [run("main", colors.accent, { bold: true })],
    [run(" │", colors.muted)],
    [run(" ▼", colors.muted)],
    [run("loadLayout", colors.ok, { bold: true })],
    [run(" ├─▶ ", colors.muted), run("computeGeometry", colors.warn)],
    [run(" └─▶ ", colors.muted), run("renderFrame", colors.accent)],
  ];
}

const CODE_KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "function",
  "const",
  "let",
  "type",
  "return",
  "if",
  "else",
  "new",
  "true",
  "false",
  "void",
  "as",
  "in",
  "of",
]);

const CODE_SNIPPET: readonly string[] = [
  "// geometry → terminal cells",
  'import { computeGeometry, type LayoutDoc } from "@niri-layout/core";',
  "export function renderFrame(doc: LayoutDoc): TuiFrame {",
  "  const geometry = computeGeometry(doc, { gap: 8, headerSize: 34 });",
  "  const count = Object.keys(doc.nodes).length; // pane count",
  "  return { cols: 100, rows: 30, count, active: true };",
  "}",
];

function highlightCodeLine(
  lineText: string,
  lineNumber: number,
  numberWidth: number,
  colors: Palette,
): TuiStyledRun[] {
  const runs: TuiStyledRun[] = [
    run(`${String(lineNumber).padStart(numberWidth, " ")} `, colors.muted, { dim: true }),
  ];
  let plain = "";
  const flushPlain = (): void => {
    if (plain.length > 0) {
      runs.push(run(plain, colors.fg));
      plain = "";
    }
  };
  let index = 0;
  while (index < lineText.length) {
    const rest = lineText.slice(index);
    if (rest.startsWith("//")) {
      flushPlain();
      runs.push(run(rest, colors.muted, { italic: true }));
      break;
    }
    const ch = lineText[index] ?? "";
    if (ch === '"' || ch === "'" || ch === "`") {
      flushPlain();
      let end = index + 1;
      while (end < lineText.length) {
        const cur = lineText[end];
        if (cur === "\\") {
          end += 2;
          continue;
        }
        end += 1;
        if (cur === ch) break;
      }
      runs.push(run(lineText.slice(index, end), colors.ok));
      index = end;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      flushPlain();
      let end = index + 1;
      while (end < lineText.length && /[0-9.]/.test(lineText[end] ?? "")) end += 1;
      runs.push(run(lineText.slice(index, end), colors.warn));
      index = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = index + 1;
      while (end < lineText.length && /[A-Za-z0-9_$]/.test(lineText[end] ?? "")) end += 1;
      const word = lineText.slice(index, end);
      if (CODE_KEYWORDS.has(word)) {
        flushPlain();
        runs.push(run(word, colors.accent, { bold: true }));
      } else {
        plain += word;
      }
      index = end;
      continue;
    }
    plain += ch;
    index += 1;
  }
  flushPlain();
  return runs;
}

function codeLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void width;
  void height;
  const numberWidth = String(CODE_SNIPPET.length).length;
  return CODE_SNIPPET.map((lineText, index) =>
    highlightCodeLine(lineText, index + 1, numberWidth, colors),
  );
}

const LIST_ROWS: readonly { icon: string; label: string; active?: boolean }[] = [
  { icon: "◆", label: "resolveLayout", active: true },
  { icon: "▸", label: "computeGeometry" },
  { icon: "▸", label: "renderFrame" },
  { icon: "▸", label: "applyCommands" },
  { icon: "•", label: "geometry.ts" },
  { icon: "•", label: "mount.ts" },
  { icon: "•", label: "history.ts" },
  { icon: "•", label: "resolver.ts", active: true },
  { icon: "○", label: "index.ts" },
  { icon: "○", label: "types.ts" },
];

function listLines(
  width: number,
  height: number,
  colors: Palette,
  paneId: string,
): TuiStyledRun[][] {
  void paneId;
  const rows: TuiStyledRun[][] = [
    [
      run("OUTLINE", colors.muted, { bold: true }),
      run(` · ${LIST_ROWS.length} symbols`, colors.muted),
    ],
  ];
  for (const row of LIST_ROWS) {
    const marker = row.active ? "●" : row.icon;
    rows.push([
      run(`${marker} `, row.active ? colors.accent : colors.muted),
      run(
        padDisplay(row.label, Math.max(4, width - 16)),
        row.active ? colors.fg : colors.muted,
        row.active ? { bold: true } : {},
      ),
      row.active ? run(" active", colors.accent) : run(" ", colors.muted),
    ]);
  }
  void height;
  return rows;
}

const DIAG_ROWS: readonly { sev: "ERR" | "WARN" | "INFO"; text: string; loc: string }[] = [
  { sev: "ERR", text: "Type 'Pane' is not assignable to type 'Pipe'", loc: "geometry.ts:42" },
  { sev: "WARN", text: "Unused local 'before' declared but never read", loc: "commands.ts:118" },
  { sev: "INFO", text: "Prefer size: fit for content-sized panes", loc: "layoutDoc.ts:77" },
  { sev: "WARN", text: "Group 'Docs' has a single pane", loc: "seed.ts:31" },
  { sev: "ERR", text: "Property 'columns' does not exist on type 'LayoutDoc'", loc: "view.ts:9" },
  { sev: "INFO", text: "focus-pane is excluded from the undo stack", loc: "history.ts:64" },
];

function diagLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void width;
  void height;
  const rows: TuiStyledRun[][] = [
    [
      run("problems", colors.accent, { bold: true }),
      run(` · ${DIAG_ROWS.length} findings`, colors.muted),
    ],
  ];
  for (const row of DIAG_ROWS) {
    const color = row.sev === "ERR" ? colors.danger : row.sev === "WARN" ? colors.warn : colors.ok;
    const badge = `[${row.sev}]`.padEnd(7, " ");
    const locWidth = stringDisplayWidth(row.loc);
    const messageWidth = Math.max(4, width - badge.length - locWidth - 1);
    rows.push([
      run(badge, color, { bold: true }),
      run(truncateDisplay(row.text, messageWidth, "…"), colors.fg),
      run(" ", colors.muted),
      run(row.loc, colors.muted, { dim: true }),
    ]);
  }
  return rows;
}

const LOG_ROWS: readonly { time: string; level: string; text: string; tone: "info" | "ok" | "warn" | "err" | "dbg" }[] = [
  { time: "09:12:04.218", level: "dbg", text: "frame batch flush · 3 invalidations coalesced", tone: "dbg" },
  { time: "09:12:04.402", level: "info", text: "pointer down · header=pane graph", tone: "info" },
  { time: "09:12:04.611", level: "ok", text: "drag committed · move-pane → pipe-source #1", tone: "ok" },
  { time: "09:12:04.877", level: "info", text: "resize preview · pipe-graph 360 → 404", tone: "info" },
  { time: "09:12:05.103", level: "warn", text: "edge scroll clamped at maxScrollLeft", tone: "warn" },
  { time: "09:12:05.486", level: "dbg", text: "ResizeObserver batch · 2 entries", tone: "dbg" },
  { time: "09:12:05.921", level: "ok", text: "doc persisted · 1.9 kB", tone: "ok" },
  { time: "09:12:06.140", level: "info", text: "focus-pane · source (keyboard)", tone: "info" },
  { time: "09:12:06.502", level: "err", text: "pointercancel · gesture rolled back", tone: "err" },
  { time: "09:12:06.780", level: "ok", text: "undo · set-pipe-flow pipe-graph tabs", tone: "ok" },
];

function logLines(
  width: number,
  height: number,
  colors: Palette,
  paneId: string,
): TuiStyledRun[][] {
  void width;
  void height;
  const offset = hashText(paneId) % LOG_ROWS.length;
  const ordered = [...LOG_ROWS.slice(offset), ...LOG_ROWS.slice(0, offset)];
  const rows: TuiStyledRun[][] = [
    [
      run("session", colors.accent, { bold: true }),
      run(` · ${ordered.length} events`, colors.muted),
    ],
  ];
  for (const row of ordered) {
    const color =
      row.tone === "err"
        ? colors.danger
        : row.tone === "warn"
          ? colors.warn
          : row.tone === "ok"
            ? colors.ok
            : row.tone === "dbg"
              ? colors.muted
              : colors.accent;
    rows.push([
      run(`${row.time} `, colors.muted, { dim: true }),
      run(`${row.level.toUpperCase().padEnd(4, " ")} `, color, { bold: true }),
      run(row.text, colors.fg),
    ]);
  }
  return rows;
}

function paletteLines(
  width: number,
  height: number,
  colors: Palette,
  context: TuiPaneRenderContext,
): TuiStyledRun[][] {
  void width;
  void height;
  const theme = context.theme;
  const swatches: Array<[string, TuiRgb]> = [
    ["accent", theme.accent],
    ["ok", theme.ok],
    ["warn", theme.warn],
    ["danger", theme.danger],
    ["exclusive", theme.exclusive],
    ["border", theme.border],
    ["surface", theme.surface],
  ];
  const barWidth = Math.max(4, Math.min(24, Math.floor(width / 3)));
  const rows: TuiStyledRun[][] = [
    [
      run("OKLCH palette", colors.accent, { bold: true }),
      run(` · theme=${theme.name} · density=${context.density}`, colors.muted),
    ],
    [
      run("resolved from seeded OKLCH tokens", colors.muted, { dim: true }),
    ],
  ];
  for (const [name, color] of swatches) {
    rows.push([
      run(padDisplay(name, 10), colors.fg),
      run(repeatBar(barWidth), color),
      run("  ", colors.muted),
      run(theme.name, colors.muted, { dim: true }),
    ]);
  }
  rows.push([
    run("density ", colors.muted),
    run(context.density, colors.accent, { bold: true }),
    run(" · theme ", colors.muted),
    run(theme.name, colors.accent, { bold: true }),
  ]);
  return rows;
}

function blankLines(
  width: number,
  height: number,
  colors: Palette,
  context: TuiPaneRenderContext,
): TuiStyledRun[][] {
  const label = context.pane.title?.trim() || context.pane.id;
  return [
    [run("blank", colors.muted, { bold: true })],
    [run("· empty canvas ·", colors.border)],
    [
      run(`${label} · ${Math.round(width)}×${Math.round(height)} cells`, colors.muted, {
        dim: true,
      }),
    ],
  ];
}

function iframeLines(
  width: number,
  height: number,
  colors: Palette,
  context: TuiPaneRenderContext,
): TuiStyledRun[][] {
  void height;
  const pane = context.pane;
  const detail = paneDetail(pane.title, "");
  const url = /^https?:\/\//i.test(detail) ? detail : "https://example.com/preview";
  const inner = Math.max(8, Math.floor(width) - 4);
  const border = colors.border;
  const rows: TuiStyledRun[][] = [
    [run(`┌${"─".repeat(inner)}┐`, border)],
    [
      run("│ ", border),
      run(padDisplay("iframe fallback · terminal UI", inner - 2), colors.accent, { bold: true }),
      run(" │", border),
    ],
    [run(`├${"─".repeat(inner)}┤`, border)],
    [
      run("│ ", border),
      run(padDisplay(`title: ${pane.title ?? pane.id}`, inner - 2), colors.fg),
      run(" │", border),
    ],
    [
      run("│ ", border),
      run(padDisplay(`url:   ${url}`, inner - 2), colors.ok),
      run(" │", border),
    ],
    [
      run("│ ", border),
      run(padDisplay("embedded web content is unavailable here", inner - 2), colors.muted),
      run(" │", border),
    ],
    [
      run("│ ", border),
      run(padDisplay("rendering a static placeholder instead", inner - 2), colors.muted),
      run(" │", border),
    ],
    [run(`└${"─".repeat(inner)}┘`, border)],
  ];
  return rows;
}

// --- blender panes --------------------------------------------------------

const TOOL_ROWS: readonly { key: string; label: string; icon: string }[] = [
  { key: "S", label: "Select", icon: "▲" },
  { key: "G", label: "Move", icon: "✥" },
  { key: "R", label: "Rotate", icon: "↻" },
  { key: "K", label: "Scale", icon: "⤢" },
  { key: "C", label: "Cursor", icon: "◎" },
  { key: "N", label: "Annotate", icon: "✎" },
];

function toolbarLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void height;
  const rows: TuiStyledRun[][] = [];
  const compact = width < 14;
  if (!compact) {
    rows.push([run("TOOLS", colors.muted, { bold: true })]);
  }
  for (const tool of TOOL_ROWS) {
    const active = tool.label === "Select";
    if (compact) {
      rows.push([
        run(
          truncateDisplay(tool.label, Math.max(1, width), "…"),
          active ? colors.accent : colors.muted,
          active ? { bold: true } : {},
        ),
      ]);
    } else {
      rows.push([
        run(`${tool.icon} `, active ? colors.accent : colors.muted, active ? { bold: true } : {}),
        run(padDisplay(tool.label, 10), active ? colors.fg : colors.muted, active ? { bold: true } : {}),
        run(`[${tool.key}]`, active ? colors.accent : colors.muted),
      ]);
    }
  }
  return rows;
}

function viewportLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  const hud: TuiStyledRun[][] = [
    [
      run("Camera ", colors.muted),
      run("User Perspective", colors.accent, { bold: true }),
      run(" · Frame 001", colors.muted),
    ],
    [
      run("Mesh ", colors.muted),
      run("Cube", colors.fg, { bold: true }),
      run(" · 8 verts · 12 edges · 6 faces", colors.muted),
    ],
    [
      run("Axis ", colors.muted),
      run("X", colors.danger),
      run(" · ", colors.muted),
      run("Y", colors.ok),
      run(" · ", colors.muted),
      run("Z", colors.exclusive),
      run(" · Grid 1.0 m", colors.muted),
    ],
  ];
  if (width < 46 || height < 14) {
    return [
      [run("      ", colors.muted), run("Z", colors.danger, { bold: true })],
      [run("      ", colors.muted), run("▲", colors.danger)],
      [run("  ┌────◆────┐", colors.border)],
      [run("  │  ", colors.border), run("Cube", colors.fg, { bold: true }), run("   │", colors.border)],
      [run("  └────◆────┘", colors.border)],
      [
        run("X ─▶ ", colors.danger),
        run("Y ▲ ", colors.ok),
        run("Z ◆", colors.exclusive),
      ],
      ...hud,
    ];
  }
  const art: TuiStyledRun[][] = [
    [run("          ", colors.muted), run("Z", colors.danger, { bold: true })],
    [run("          ", colors.muted), run("▲", colors.danger)],
    [run("    ┌─────┼─────┐", colors.border)],
    [run("   ╱      │      ╲", colors.border)],
    [run("  ┌───────┼───────┐", colors.border)],
    [run("  │   ╲   │   ╱   │", colors.border)],
    [run("  │    ┌──◆──┐    │", colors.warn)],
    [run("  │    │ Cube │    │", colors.fg)],
    [run("  │    └──◆──┘    │", colors.warn)],
    [run("  └───────┼───────┘", colors.border)],
    [run("  Y ──────┼──────▶ ", colors.ok), run("X", colors.danger, { bold: true })],
  ];
  return [...art, ...hud];
}

function outlinerLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void width;
  void height;
  return [
    [run("Scene Collection", colors.accent, { bold: true })],
    [run("  ▾ Collection", colors.muted)],
    [
      run("    ● ", colors.ok),
      run("Camera", colors.fg),
      run(" · user perspective", colors.muted),
    ],
    [
      run("    ◆ ", colors.warn),
      run("Cube", colors.accent, { bold: true }),
      run(" · selected", colors.muted),
    ],
    [
      run("    ☀ ", colors.warn),
      run("Light", colors.fg),
      run(" · sun", colors.muted),
    ],
    [run("  ▸ World", colors.muted)],
    [run("  ▸ Render Layer", colors.muted)],
  ];
}

function propertiesLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void width;
  void height;
  const label = (text: string, value: string): TuiStyledRun[] => [
    run(padDisplay(text, 12), colors.muted),
    run(value, colors.fg),
  ];
  return [
    [run("Object · Cube", colors.accent, { bold: true })],
    [run("Transform", colors.muted, { bold: true })],
    label("Location", "X 0.00   Y 0.00   Z 0.00"),
    label("Rotation", "X 0°     Y 0°     Z 0°"),
    label("Scale", "X 1.00   Y 1.00   Z 1.00"),
    [run(" ", colors.muted)],
    [run("Material", colors.muted, { bold: true })],
    label("Base Color", "neutral gray · cyclical theme"),
    label("Metallic", "0.00"),
    label("Roughness", "0.50"),
    label("Emission", "0.00"),
  ];
}

function timelineLines(
  width: number,
  height: number,
  colors: Palette,
): TuiStyledRun[][] {
  void height;
  const span = Math.max(16, Math.min(84, Math.floor(width) - 4));
  const tickCount = Math.max(8, Math.floor(span / 2));
  const playhead = Math.max(2, Math.min(tickCount - 2, Math.floor(tickCount * 0.38)));
  const keyPositions = new Set<number>([
    1,
    3,
    Math.floor(tickCount * 0.7),
    tickCount - 2,
  ]);
  const markerRuns: TuiStyledRun[] = [run("├", colors.border)];
  let pending = "";
  let pendingColor: TuiRgb = colors.border;
  const pushPending = (): void => {
    if (pending.length > 0) {
      markerRuns.push(run(pending, pendingColor));
      pending = "";
    }
  };
  const append = (ch: string, color: TuiRgb, bold = false): void => {
    if (color !== pendingColor) {
      pushPending();
      pendingColor = color;
    }
    pending += ch;
    void bold;
  };
  for (let index = 0; index < tickCount; index += 1) {
    if (index === playhead) append("▲", colors.accent, true);
    else if (keyPositions.has(index)) append("◆", colors.warn, true);
    else if (index % 4 === 0) append("┬", colors.border);
    else append("─", colors.border);
  }
  pushPending();
  markerRuns.push(run("┤", colors.border));
  return [
    [
      run(" 1", colors.muted),
      run("    30", colors.muted),
      run("    60", colors.muted),
      run("    90", colors.muted),
      run("    250", colors.muted),
    ],
    markerRuns,
    [
      run("▲ frame 42", colors.accent, { bold: true }),
      run(" · ◆ 4 keyframes · 1–250 @ 24fps", colors.muted),
    ],
  ];
}

// --- main entry -----------------------------------------------------------

function fallbackLines(
  width: number,
  height: number,
  colors: Palette,
  context: TuiPaneRenderContext,
): TuiStyledRun[][] {
  const { pane } = context;
  return [
    [run(pane.title?.trim() || pane.id, colors.accent, { bold: true })],
    [run(`paneType: ${pane.paneType ?? "unknown"}`, colors.fg)],
    [run(`id: ${pane.id}`, colors.muted)],
    [run(`size: ${Math.round(width)}×${Math.round(height)} cells`, colors.muted)],
  ];
}

export function renderDemoPaneLines(
  context: TuiPaneRenderContext,
): TuiStyledRun[][] {
  const width = Math.max(1, Math.floor(context.width));
  const height = Math.max(1, Math.floor(context.height));
  const colors = palette(context.theme);
  const kind = context.pane.paneType ?? "";
  let lines: TuiStyledRun[][];
  switch (kind) {
    case "graph":
      lines = graphLines(width, height, colors);
      break;
    case "code":
      lines = codeLines(width, height, colors);
      break;
    case "list":
      lines = listLines(width, height, colors, context.pane.id);
      break;
    case "diag":
      lines = diagLines(width, height, colors);
      break;
    case "log":
      lines = logLines(width, height, colors, context.pane.id);
      break;
    case "palette":
      lines = paletteLines(width, height, colors, context);
      break;
    case "blank":
      lines = blankLines(width, height, colors, context);
      break;
    case "iframe":
      lines = iframeLines(width, height, colors, context);
      break;
    case "toolbar":
      lines = toolbarLines(width, height, colors);
      break;
    case "viewport":
      lines = viewportLines(width, height, colors);
      break;
    case "outliner":
      lines = outlinerLines(width, height, colors);
      break;
    case "properties":
      lines = propertiesLines(width, height, colors);
      break;
    case "timeline":
      lines = timelineLines(width, height, colors);
      break;
    default:
      lines = fallbackLines(width, height, colors, context);
      break;
  }
  return fitLines(lines, width, height);
}
