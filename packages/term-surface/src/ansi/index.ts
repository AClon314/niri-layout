/**
 * Pure ANSI frame serializer + protocol constants + input parser re-exports.
 * No streams or runtime globals touched here.
 */
import type { TermFrame, TermRgb, TermStyle, TermStyledRun } from "../types.ts";
import { rgbToAnsi256 } from "../color.ts";

export interface FrameToAnsiOptions {
  /** Use 24-bit color sequences when true; 256-color fallback otherwise. */
  truecolor?: boolean;
  /** Emit only `frame.dirtyRows` (all rows when absent). */
  diffOnly?: boolean;
  /** Wrap output in synchronized-update markers (default true). */
  syncUpdate?: boolean;
}

export const ANSI_ENTER_ALT_SCREEN = "\u001b[?1049h";
export const ANSI_LEAVE_ALT_SCREEN = "\u001b[?1049l";
export const ANSI_CLEAR_SCREEN = "\u001b[2J\u001b[H";
export const ANSI_ENABLE_MOUSE_SGR = "\u001b[?1000h\u001b[?1002h\u001b[?1003h\u001b[?1006h";
export const ANSI_DISABLE_MOUSE_SGR = "\u001b[?1006l\u001b[?1003l\u001b[?1002l\u001b[?1000l";
/** Button-motion-only mouse tracking (lower multiplexer noise). */
export const ANSI_ENABLE_MOUSE_BUTTON_MOTION = "\u001b[?1000h\u001b[?1002h\u001b[?1006h";
export const ANSI_DISABLE_MOUSE_BUTTON_MOTION = "\u001b[?1006l\u001b[?1002l\u001b[?1000l";

export const ANSI_BEGIN_SYNC_OUTPUT = "\u001b[?2026h";
export const ANSI_END_SYNC_OUTPUT = "\u001b[?2026l";

export const ANSI_ENABLE_KITTY_KEYBOARD = "\u001b[>7u";
export const ANSI_DISABLE_KITTY_KEYBOARD = "\u001b[<u";
export const ANSI_QUERY_KITTY_KEYBOARD = "\u001b[?u";

/** XTSMGRAPHICS query for the Sixel color register count. */
export const ANSI_QUERY_SIXEL_COLORS = "\u001b[?2;1;0S";

export const ANSI_ENABLE_MODIFY_OTHER_KEYS = "\u001b[>4;2m";
export const ANSI_DISABLE_MODIFY_OTHER_KEYS = "\u001b[>4;0m";

export const ANSI_ENABLE_BRACKETED_PASTE = "\u001b[?2004h";
export const ANSI_DISABLE_BRACKETED_PASTE = "\u001b[?2004l";
export const ANSI_ENABLE_FOCUS_EVENTS = "\u001b[?1004h";
export const ANSI_DISABLE_FOCUS_EVENTS = "\u001b[?1004l";

interface SgrState {
  fg: TermRgb | undefined;
  bg: TermRgb | undefined;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  reverse: boolean;
  strikethrough: boolean;
  url: string | undefined;
}

function emptyState(): SgrState {
  return {
    fg: undefined,
    bg: undefined,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    reverse: false,
    strikethrough: false,
    url: undefined,
  };
}

function rgbEqual(a: TermRgb | undefined, b: TermRgb | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function fgCode(rgb: TermRgb, truecolor: boolean): string {
  if (truecolor) return `38;2;${rgb[0]};${rgb[1]};${rgb[2]}`;
  return `38;5;${rgbToAnsi256(rgb)}`;
}

function bgCode(rgb: TermRgb, truecolor: boolean): string {
  if (truecolor) return `48;2;${rgb[0]};${rgb[1]};${rgb[2]}`;
  return `48;5;${rgbToAnsi256(rgb)}`;
}

/** Compute minimal SGR parameter codes turning `cur` into `next`. */
function sgrCodes(cur: SgrState, next: TermStyledRun, truecolor: boolean): string[] {
  const codes: string[] = [];
  const nextBold = Boolean(next.bold);
  const nextDim = Boolean(next.dim);
  // bold/dim share SGR 22 (normal intensity), so handle them together.
  if ((cur.bold && !nextBold) || (cur.dim && !nextDim)) {
    codes.push("22");
    if (nextBold) codes.push("1");
    if (nextDim) codes.push("2");
  } else {
    if (nextBold && !cur.bold) codes.push("1");
    if (nextDim && !cur.dim) codes.push("2");
  }
  const toggle = (
    current: boolean,
    wanted: boolean,
    onCode: string,
    offCode: string,
  ): void => {
    if (wanted && !current) codes.push(onCode);
    else if (!wanted && current) codes.push(offCode);
  };
  toggle(cur.italic, Boolean(next.italic), "3", "23");
  toggle(cur.underline, Boolean(next.underline), "4", "24");
  toggle(cur.reverse, Boolean(next.reverse), "7", "27");
  toggle(cur.strikethrough, Boolean(next.strikethrough), "9", "29");
  if (!rgbEqual(cur.fg, next.fg)) {
    if (next.fg) codes.push(fgCode(next.fg, truecolor));
    else codes.push("39");
  }
  if (!rgbEqual(cur.bg, next.bg)) {
    if (next.bg) codes.push(bgCode(next.bg, truecolor));
    else codes.push("49");
  }
  return codes;
}

function updateState(cur: SgrState, next: TermStyledRun): void {
  cur.fg = next.fg;
  cur.bg = next.bg;
  cur.bold = Boolean(next.bold);
  cur.dim = Boolean(next.dim);
  cur.italic = Boolean(next.italic);
  cur.underline = Boolean(next.underline);
  cur.reverse = Boolean(next.reverse);
  cur.strikethrough = Boolean(next.strikethrough);
  cur.url = next.url !== undefined && next.url.length > 0 ? next.url : undefined;
}

function osc8(url: string | undefined): string {
  if (url === undefined) return "\u001b]8;;\u001b\\";
  return `\u001b]8;;${url}\u001b\\`;
}

/** Serialize a structured frame to ANSI escape sequences. Pure function. */
export function frameToAnsi(frame: TermFrame, options: FrameToAnsiOptions = {}): string {
  const truecolor = options.truecolor === true;
  const diffOnly = options.diffOnly === true;
  const syncUpdate = options.syncUpdate !== false;
  const out: string[] = [];
  if (syncUpdate) out.push(ANSI_BEGIN_SYNC_OUTPUT);
  out.push("\u001b[0m");
  const state = emptyState();

  const totalRows = Math.min(frame.rows, frame.lines.length);
  let rowIndices: number[];
  if (diffOnly && frame.dirtyRows) {
    const seen = new Set<number>();
    rowIndices = [];
    for (const row of frame.dirtyRows) {
      if (!Number.isInteger(row) || row < 0 || row >= totalRows || seen.has(row)) continue;
      seen.add(row);
      rowIndices.push(row);
    }
    rowIndices.sort((a, b) => a - b);
  } else {
    rowIndices = [];
    for (let row = 0; row < totalRows; row += 1) rowIndices.push(row);
  }

  for (const rowIndex of rowIndices) {
    const runs = frame.lines[rowIndex] ?? [];
    out.push(`\u001b[${rowIndex + 1};1H`);
    for (const run of runs) {
      if (run.text.length === 0) continue;
      const nextUrl = run.url !== undefined && run.url.length > 0 ? run.url : undefined;
      if (state.url !== nextUrl) {
        if (state.url !== undefined) out.push(osc8(undefined));
        if (nextUrl !== undefined) out.push(osc8(nextUrl));
        state.url = nextUrl;
      }
      const codes = sgrCodes(state, run, truecolor);
      if (codes.length > 0) out.push(`\u001b[${codes.join(";")}m`);
      out.push(run.text);
      updateState(state, run);
    }
  }

  if (frame.cursor) {
    if (frame.cursor.visible) {
      out.push("\u001b[?25h");
      const col = Math.max(0, Math.floor(frame.cursor.col));
      const row = Math.max(0, Math.floor(frame.cursor.row));
      out.push(`\u001b[${row + 1};${col + 1}H`);
    } else {
      out.push("\u001b[?25l");
    }
  }
  out.push("\u001b[0m");
  if (state.url !== undefined) out.push(osc8(undefined));
  if (syncUpdate) out.push(ANSI_END_SYNC_OUTPUT);
  return out.join("");
}

export {
  createAnsiInputParser,
  parseAnsiInput,
  type AnsiInputParser,
} from "../input/index.ts";

export type { TermStyle };
