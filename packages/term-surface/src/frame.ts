/**
 * Wide-character-aware 2D cell grid and style helpers.
 *
 * `CellGrid` owns cell storage (including width-2 continuation cells and clip
 * intersections); `toFrame()` coalesces equal-style runs per row, skips
 * continuation placeholders and diffs against a previous grid for dirty-row
 * terminal updates.
 */
import { charDisplayWidth, stringDisplayWidth } from "./width.ts";
import { mixRgb } from "./color.ts";
import type { TermFrame, TermRect, TermRgb, TermStyle, TermStyledRun } from "./types.ts";

function rgbEqual(a: TermRgb | undefined, b: TermRgb | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export function styleEqual(a: TermStyle | TermStyledRun, b: TermStyle | TermStyledRun): boolean {
  return (
    rgbEqual(a.fg, b.fg) &&
    rgbEqual(a.bg, b.bg) &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.dim) === Boolean(b.dim) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline) &&
    Boolean(a.reverse) === Boolean(b.reverse) &&
    Boolean(a.strikethrough) === Boolean(b.strikethrough) &&
    (a.url ?? "") === (b.url ?? "")
  );
}

/** Normalize a style to only defined/truthy properties (stable comparisons). */
export function normalizeStyle(input?: TermStyle | TermStyledRun): TermStyle {
  if (!input) return {};
  const out: TermStyle = {};
  if (input.fg) out.fg = input.fg;
  if (input.bg) out.bg = input.bg;
  if (input.bold) out.bold = true;
  if (input.dim) out.dim = true;
  if (input.italic) out.italic = true;
  if (input.underline) out.underline = true;
  if (input.reverse) out.reverse = true;
  if (input.strikethrough) out.strikethrough = true;
  if (input.url !== undefined && input.url.length > 0) out.url = input.url;
  return out;
}

/** Merge a base style with run overrides without mutating either. */
export function mergeStyles(base: TermStyle, overlay?: TermStyle | TermStyledRun): TermStyle {
  if (!overlay) return normalizeStyle(base);
  return normalizeStyle({
    ...base,
    ...(overlay.fg ? { fg: overlay.fg } : {}),
    ...(overlay.bg ? { bg: overlay.bg } : {}),
    ...(overlay.bold ? { bold: true } : {}),
    ...(overlay.dim ? { dim: true } : {}),
    ...(overlay.italic ? { italic: true } : {}),
    ...(overlay.underline ? { underline: true } : {}),
    ...(overlay.reverse ? { reverse: true } : {}),
    ...(overlay.strikethrough ? { strikethrough: true } : {}),
    ...(overlay.url !== undefined && overlay.url.length > 0 ? { url: overlay.url } : {}),
  });
}

const BOX_CHARS: Record<
  "single" | "double" | "rounded" | "heavy" | "ascii",
  { tl: string; tr: string; bl: string; br: string; h: string; v: string }
> = {
  single: { tl: "┌", tr: "┐", bl: "└", br: "┘", h: "─", v: "│" },
  double: { tl: "╔", tr: "╗", bl: "╚", br: "╝", h: "═", v: "║" },
  rounded: { tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│" },
  heavy: { tl: "┏", tr: "┓", bl: "┗", br: "┛", h: "━", v: "┃" },
  ascii: { tl: "+", tr: "+", bl: "+", br: "+", h: "-", v: "|" },
};

function intersectRect(a: TermRect, b: TermRect): TermRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

interface Cell {
  ch: string;
  /** 1 = normal, 2 = wide-glyph leading cell, 0 = continuation placeholder. */
  width: 0 | 1 | 2;
  style: TermStyle;
}

export class CellGrid {
  readonly cols: number;
  readonly rows: number;
  private cells: Cell[][];
  private clips: TermRect[] = [];

  constructor(cols: number, rows: number) {
    this.cols = Math.max(1, Math.floor(Number.isFinite(cols) ? cols : 1));
    this.rows = Math.max(1, Math.floor(Number.isFinite(rows) ? rows : 1));
    this.cells = [];
    for (let y = 0; y < this.rows; y += 1) {
      const row: Cell[] = [];
      for (let x = 0; x < this.cols; x += 1) {
        row.push({ ch: " ", width: 1, style: {} });
      }
      this.cells.push(row);
    }
  }

  /** Reset every cell to a blank space with the given style. */
  clear(style?: TermStyle): void {
    const normalized = normalizeStyle(style);
    for (let y = 0; y < this.rows; y += 1) {
      const row = this.cells[y]!;
      for (let x = 0; x < this.cols; x += 1) {
        row[x] = { ch: " ", width: 1, style: normalized };
      }
    }
  }

  /** Run `fn` with an additional clip rectangle intersected with the stack. */
  withClip(rect: TermRect, fn: () => void): void {
    const bounds: TermRect = { x: 0, y: 0, width: this.cols, height: this.rows };
    const base = this.clips.length > 0 ? this.clips[this.clips.length - 1]! : bounds;
    const next = intersectRect(intersectRect(base, rect), bounds);
    this.clips.push(next);
    try {
      fn();
    } finally {
      this.clips.pop();
    }
  }

  private activeClip(): TermRect {
    return (
      this.clips[this.clips.length - 1] ?? {
        x: 0,
        y: 0,
        width: this.cols,
        height: this.rows,
      }
    );
  }

  private cellAt(x: number, y: number): Cell | null {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return null;
    return this.cells[y]?.[x] ?? null;
  }

  private inClip(x: number, y: number): boolean {
    const clip = this.activeClip();
    return x >= clip.x && y >= clip.y && x < clip.x + clip.width && y < clip.y + clip.height;
  }

  private clearCellForWrite(x: number, y: number): void {
    const cell = this.cellAt(x, y);
    if (!cell) return;
    if (cell.width === 0) {
      const base = this.cellAt(x - 1, y);
      if (base && base.width === 2) {
        base.ch = " ";
        base.width = 1;
      }
    } else if (cell.width === 2) {
      const tail = this.cellAt(x + 1, y);
      if (tail && tail.width === 0) {
        tail.ch = " ";
        tail.width = 1;
      }
    }
    cell.ch = " ";
    cell.width = 1;
  }

  /**
   * Write a single grapheme/code point at `(x, y)`. Width-2 glyphs occupy a
   * leading cell plus a width-0 continuation cell; overwriting either half of
   * an existing wide glyph cleans up the orphaned half.
   */
  putChar(x: number, y: number, ch: string, style?: TermStyle): void {
    if (ch.length === 0) return;
    const cx = Math.round(x);
    const cy = Math.round(y);
    const cp = ch.codePointAt(0);
    if (cp === undefined) return;
    const width = charDisplayWidth(cp);
    const normalized = normalizeStyle(style);
    if (width === 0) {
      // Attach combining/zero-width marks to the adjacent base cell.
      for (const candidateX of [cx, cx - 1]) {
        const base = this.cellAt(candidateX, cy);
        if (base && base.width > 0 && this.inClip(candidateX, cy)) {
          base.ch += ch;
          return;
        }
      }
      return;
    }
    if (!this.inClip(cx, cy)) return;
    if (width === 2 && !this.inClip(cx + 1, cy)) return;
    this.clearCellForWrite(cx, cy);
    if (width === 2) this.clearCellForWrite(cx + 1, cy);
    const lead = this.cells[cy]![cx]!;
    lead.ch = String.fromCodePoint(cp);
    lead.width = width;
    lead.style = normalized;
    if (width === 2) {
      const tail = this.cells[cy]![cx + 1]!;
      tail.ch = "";
      tail.width = 0;
      tail.style = normalized;
    }
  }

  /** Fill a rectangle with a character (default space) and style. */
  fill(rect: TermRect, ch = " ", style?: TermStyle): void {
    const width = ch.length > 0 ? charDisplayWidth(ch.codePointAt(0) ?? 0x20) : 1;
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    for (let y = rect.y; y < bottom; y += 1) {
      if (y < 0 || y >= this.rows) continue;
      const row = this.cells[y]!;
      for (let x = rect.x; x < right; x += width === 2 ? 2 : 1) {
        if (x < 0 || x >= this.cols) continue;
        if (!this.inClip(x, y)) continue;
        // Blank clearing through putChar keeps wide-char invariants intact.
        this.putChar(x, y, ch.length > 0 ? ch : " ", style);
        if (width === 2 && x + 1 < right && x + 1 < this.cols && !this.inClip(x + 1, y)) {
          // Partial clip: avoid orphaned halves.
          row[x] = { ch: " ", width: 1, style: normalizeStyle(style) };
        }
      }
    }
  }

  /** Draw `str` starting at `(x, y)`, clipped to the current clip stack. */
  text(x: number, y: number, str: string, style?: TermStyle, maxCols?: number): void {
    const limit = maxCols === undefined ? Number.POSITIVE_INFINITY : Math.max(0, maxCols);
    if (limit <= 0 || str.length === 0) return;
    const startX = Math.round(x);
    const rowY = Math.round(y);
    let col = 0;
    let lastCol = -1;
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (cp === undefined) continue;
      const width = charDisplayWidth(cp);
      if (width === 0) {
        if (lastCol >= 0) this.putChar(startX + lastCol, rowY, ch, style);
        continue;
      }
      if (col + width > limit) break;
      this.putChar(startX + col, rowY, ch, style);
      lastCol = col;
      col += width;
    }
  }

  /** Draw pre-styled runs on one row, merging each run's style. */
  runs(x: number, y: number, runs: readonly TermStyledRun[], maxCols?: number): void {
    const limit = maxCols === undefined ? Number.POSITIVE_INFINITY : Math.max(0, maxCols);
    let col = 0;
    for (const run of runs) {
      if (col >= limit) break;
      const remaining = limit - col;
      const before = col;
      this.text(x + col, y, run.text, run, remaining);
      // Advance by the display width of the written portion.
      const available = Math.min(remaining, stringDisplayWidth(run.text));
      col = before + Math.max(0, available);
      if (available === 0 && run.text.length > 0) break;
    }
  }

  /** Draw a rectangular border (`rect` is the outer border bounds). */
  box(rect: TermRect, style?: TermStyle, kind: keyof typeof BOX_CHARS = "single"): void {
    const set = BOX_CHARS[kind] ?? BOX_CHARS.single;
    const { x, y, width, height } = rect;
    if (width <= 0 || height <= 0) return;
    const normalized = normalizeStyle(style);
    if (width === 1 && height === 1) {
      this.putChar(x, y, set.h, normalized);
      return;
    }
    if (width === 1) {
      for (let row = y; row < y + height; row += 1) this.putChar(x, row, set.v, normalized);
      return;
    }
    if (height === 1) {
      for (let col = x; col < x + width; col += 1) this.putChar(col, y, set.h, normalized);
      return;
    }
    const right = x + width - 1;
    const bottom = y + height - 1;
    this.putChar(x, y, set.tl, normalized);
    this.putChar(right, y, set.tr, normalized);
    this.putChar(x, bottom, set.bl, normalized);
    this.putChar(right, bottom, set.br, normalized);
    for (let col = x + 1; col < right; col += 1) {
      this.putChar(col, y, set.h, normalized);
      this.putChar(col, bottom, set.h, normalized);
    }
    for (let row = y + 1; row < bottom; row += 1) {
      this.putChar(x, row, set.v, normalized);
      this.putChar(right, row, set.v, normalized);
    }
  }

  /**
   * Blend fg/bg inside `rect` toward `backdropBg` by `opacity` (1 = unchanged,
   * 0 = fully faded to the backdrop).
   */
  applyOpacity(rect: TermRect, opacity: number, backdropBg: TermRgb): void {
    const amount = Number.isFinite(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
    if (amount >= 1) return;
    const clip = this.activeClip();
    const area = intersectRect(intersectRect(rect, clip), {
      x: 0,
      y: 0,
      width: this.cols,
      height: this.rows,
    });
    if (area.width <= 0 || area.height <= 0) return;
    for (let y = area.y; y < area.y + area.height; y += 1) {
      const row = this.cells[y]!;
      for (let x = area.x; x < area.x + area.width; x += 1) {
        const cell = row[x];
        if (!cell) continue;
        const fg = cell.style.fg ? mixRgb(backdropBg, cell.style.fg, amount) : undefined;
        const bg = cell.style.bg ? mixRgb(backdropBg, cell.style.bg, amount) : undefined;
        const next = normalizeStyle(cell.style);
        if (fg) next.fg = fg;
        else delete next.fg;
        if (bg) next.bg = bg;
        else delete next.bg;
        cell.style = next;
      }
    }
  }

  private cellEqual(a: Cell, b: Cell): boolean {
    return a.ch === b.ch && a.width === b.width && styleEqual(a.style, b.style);
  }

  private rowEqual(y: number, other: CellGrid): boolean {
    const a = this.cells[y];
    const b = other.cells[y];
    if (!a || !b || a.length !== b.length) return false;
    for (let x = 0; x < a.length; x += 1) {
      if (!this.cellEqual(a[x]!, b[x]!)) return false;
    }
    return true;
  }

  /** Coalesce equal-style cells into runs and compute dirty rows vs `prev`. */
  toFrame(prev?: CellGrid, cursor?: TermFrame["cursor"]): TermFrame {
    const lines: TermStyledRun[][] = [];
    for (let y = 0; y < this.rows; y += 1) {
      const row = this.cells[y]!;
      const runs: TermStyledRun[] = [];
      let currentText = "";
      let currentStyle: TermStyle | null = null;
      for (let x = 0; x < row.length; x += 1) {
        const cell = row[x]!;
        if (cell.width === 0) continue; // continuation cell shares the wide lead
        if (currentStyle !== null && styleEqual(currentStyle, cell.style)) {
          currentText += cell.ch;
        } else {
          if (currentStyle !== null) {
            runs.push({ text: currentText, ...currentStyle });
          }
          currentText = cell.ch;
          currentStyle = cell.style;
        }
      }
      if (currentStyle !== null) runs.push({ text: currentText, ...currentStyle });
      lines.push(runs);
    }
    const frame: TermFrame = {
      cols: this.cols,
      rows: this.rows,
      lines,
    };
    if (prev !== undefined) {
      const dirtyRows: number[] = [];
      if (prev.cols !== this.cols || prev.rows !== this.rows) {
        for (let y = 0; y < this.rows; y += 1) dirtyRows.push(y);
      } else {
        for (let y = 0; y < this.rows; y += 1) {
          if (!this.rowEqual(y, prev)) dirtyRows.push(y);
        }
      }
      frame.dirtyRows = dirtyRows;
    }
    if (cursor !== undefined) frame.cursor = cursor;
    return frame;
  }

  /** Plain text snapshot (one row per line, continuation cells omitted). */
  toPlainText(): string {
    const out: string[] = [];
    for (let y = 0; y < this.rows; y += 1) {
      const row = this.cells[y]!;
      let line = "";
      for (let x = 0; x < row.length; x += 1) {
        const cell = row[x]!;
        if (cell.width === 0) continue;
        line += cell.ch;
      }
      out.push(line);
    }
    return out.join("\n");
  }
}

/**
 * Blit a source grid into a target grid at `(dstX, dstY)` preserving styles,
 * clipped to `clip` (defaults to the source footprint; clip in target coords).
 */
export function blitGrid(
  target: CellGrid,
  source: CellGrid,
  dstX: number,
  dstY: number,
  clip?: TermRect,
): void {
  const x = Math.floor(Number.isFinite(dstX) ? dstX : 0);
  const y = Math.floor(Number.isFinite(dstY) ? dstY : 0);
  const clipRect: TermRect = clip ?? {
    x,
    y,
    width: source.cols,
    height: source.rows,
  };
  const frame = source.toFrame();
  target.withClip(clipRect, () => {
    for (let row = 0; row < frame.lines.length; row += 1) {
      const runs = frame.lines[row] ?? [];
      target.runs(x, y + row, runs, source.cols);
    }
  });
}
