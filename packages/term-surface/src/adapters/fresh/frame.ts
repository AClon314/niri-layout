/**
 * `TuiFrame` → Fresh virtual-buffer `TextPropertyEntry[]` conversion plus a
 * pure-JS UTF-8 byte offset → terminal display column helper.
 *
 * Zero Node/browser globals: all UTF-8 arithmetic is plain JavaScript so the
 * module runs in QuickJS.
 */
import { charDisplayWidth } from "../../width.ts";
import { mixRgb } from "../../color.ts";
import type { TermFrame, TermRgb, TermStyledRun } from "../../types.ts";
import type { FreshOverlayOptions, FreshRgb, FreshTextPropertyEntry } from "./types.ts";

type TuiFrame = TermFrame;
type TuiRgb = TermRgb;
type TuiStyledRun = TermStyledRun;

const DIM_GRAY: TuiRgb = [128, 128, 128];
const DEFAULT_FG: TuiRgb = [220, 220, 220];

function rgbTuple(rgb: TuiRgb | undefined): FreshRgb | undefined {
  if (!rgb) return undefined;
  return [rgb[0], rgb[1], rgb[2]] as const;
}

function dimFg(fg: FreshRgb | undefined, bg: FreshRgb | undefined): FreshRgb {
  // Fresh overlay styles have no `dim` flag: softly pull the foreground toward
  // the cell background (or a neutral gray when no background is known).
  if (fg) {
    const target: TuiRgb = bg ?? DIM_GRAY;
    const mixed = mixRgb(fg, target, 0.5);
    return [mixed[0], mixed[1], mixed[2]] as const;
  }
  const mixed = mixRgb(DEFAULT_FG, bg ?? DIM_GRAY, 0.5);
  return [mixed[0], mixed[1], mixed[2]] as const;
}

function styleFromRun(run: TuiStyledRun): FreshOverlayOptions | undefined {
  let fg = rgbTuple(run.fg);
  const bg = rgbTuple(run.bg);
  if (run.dim) fg = dimFg(fg, bg);

  const style: FreshOverlayOptions = {};
  if (fg) style.fg = fg;
  if (bg) style.bg = bg;
  if (run.bold) style.bold = true;
  if (run.italic) style.italic = true;
  if (run.underline) style.underline = true;
  if (run.strikethrough) style.strikethrough = true;
  if (run.reverse) style.reversed = true;
  if (typeof run.url === "string" && run.url.length > 0) style.url = run.url;

  return Object.keys(style).length > 0 ? style : undefined;
}

/** Result of converting a `TuiFrame` into Fresh virtual-buffer content. */
export interface FreshFrameConversion {
  entries: FreshTextPropertyEntry[];
  lineTexts: string[];
}

/**
 * Convert a rendered `TuiFrame` into Fresh `TextPropertyEntry[]`.
 *
 * Each row's runs become styled entries followed by an explicit `"\n"` entry
 * (Fresh concatenates entries verbatim and does not insert newlines).
 * `lineTexts` mirrors the exact plain text of each row.
 */
export function tuiFrameToFreshEntries(frame: TuiFrame): FreshFrameConversion {
  const entries: FreshTextPropertyEntry[] = [];
  const lineTexts: string[] = [];
  const rowCount = frame.rows > 0 ? frame.rows : frame.lines.length;

  for (let y = 0; y < rowCount; y += 1) {
    const runs = frame.lines[y] ?? [];
    let lineText = "";
    for (const run of runs) {
      if (run.text.length === 0) continue;
      lineText += run.text;
      const style = styleFromRun(run);
      if (style) entries.push({ text: run.text, style });
      else entries.push({ text: run.text });
    }
    lineTexts.push(lineText);
    entries.push({ text: "\n" });
  }

  return { entries, lineTexts };
}

/**
 * Convert a UTF-8 byte offset within a line into its terminal display column.
 *
 * Walks Unicode code points, adding their UTF-8 encoded byte length (1–4) and
 * summing `charDisplayWidth`. Offsets inside a multi-byte code point round down
 * to the column before that code point; out-of-range offsets clamp to the
 * line's total display width.
 */
export function utf8ByteOffsetToDisplayCol(lineText: string, byteOffset: number): number {
  if (!Number.isFinite(byteOffset)) return 0;
  const target = Math.floor(byteOffset);
  if (target <= 0) return 0;

  let bytes = 0;
  let col = 0;
  for (const ch of lineText) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const byteSize = cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    if (bytes + byteSize > target) break;
    bytes += byteSize;
    col += charDisplayWidth(cp);
  }
  return col;
}
