/**
 * Deterministic, theme-adaptive pipe colours and colour-name identities.
 *
 * A generated pipe colour carries only an OKLCH hue seeded from the immutable
 * pipe id; lightness/chroma come from theme CSS custom properties. The matching
 * pipeName is a color word resolved by the host/i18n catalog. Collisions inside
 * the same parent pipe walk through the whole color vocabulary, then fall back
 * to numeric suffixes (`红1`, `红2`, …).
 */
import type { LayoutDoc, NodeId } from "./doc.ts";

export const PIPE_HUE_COLOR_KEYS = [
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "purple",
] as const;
export type PipeHueColorKey = (typeof PIPE_HUE_COLOR_KEYS)[number];

/** Hue bands in OKLCH degrees (start inclusive, end exclusive; red wraps). */
const HUE_BANDS: ReadonlyArray<{ key: PipeHueColorKey; start: number; end: number }> = [
  { key: "red", start: 345, end: 30 },
  { key: "orange", start: 30, end: 60 },
  { key: "yellow", start: 60, end: 105 },
  { key: "green", start: 105, end: 165 },
  { key: "cyan", start: 165, end: 210 },
  { key: "blue", start: 210, end: 270 },
  { key: "purple", start: 270, end: 345 },
];

function fnv1a(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function normalizeHue(hue: number): number {
  return ((hue % 360) + 360) % 360;
}

/** Stable OKLCH hue [0, 360) seeded from `pipe.id` (one decimal precision). */
export function pipeHueFromId(id: string): number {
  return Math.round((fnv1a(id) % 3600) / 10);
}

function bandIndexForHue(hue: number): number {
  const normalized = normalizeHue(hue);
  const index = HUE_BANDS.findIndex((band) =>
    band.start < band.end
      ? normalized >= band.start && normalized < band.end
      : normalized >= band.start || normalized < band.end,
  );
  return index >= 0 ? index : HUE_BANDS.length - 1;
}

/** Color-name key corresponding to an OKLCH hue. */
export function pipeHueColorKey(hue: number): PipeHueColorKey {
  return HUE_BANDS[bandIndexForHue(hue)]!.key;
}

/** CSS color value: hue from the pipe id, lightness/chroma from theme tokens. */
export function pipeHueColor(hue: number): string {
  const value = Math.round(normalizeHue(hue) * 10) / 10;
  return `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) ${value})`;
}

function hueInsideBand(index: number, id: string, attempt: number): number {
  const band = HUE_BANDS[index]!;
  const span = band.start < band.end ? band.end - band.start : 360 - band.start + band.end;
  const offset = fnv1a(`${id}:${attempt}`) % span;
  return normalizeHue(band.start + offset);
}

export interface PipeIdentityOptions {
  id: string;
  /** Existing child-pipe pipeNames in the target parent pipe. */
  takenLabels?: Iterable<string>;
  /** Localized color names indexed by PIPE_HUE_COLOR_KEYS order. */
  colorNames?: readonly string[];
}

export interface PipeIdentity {
  label: string;
  color: string;
  hue: number;
  colorKey: PipeHueColorKey;
}

/** Direct child-pipe labels of a parent pipe (collision scope for new pipes). */
export function siblingPipeLabels(
  doc: LayoutDoc,
  parentId: NodeId,
  excludeId?: NodeId,
): string[] {
  const parent = doc.nodes[parentId];
  if (!parent || parent.kind !== "pipe") return [];
  const labels: string[] = [];
  for (const childId of parent.children) {
    if (childId === excludeId) continue;
    const child = doc.nodes[childId];
    if (child?.kind === "pipe" && child.label) labels.push(child.label);
  }
  return labels;
}

/**
 * Derive a new pipe's color + pipeName deterministically from its id.
 * Tries the whole color vocabulary starting at the id's hue band on collision;
 * if every color word is taken in the parent pipe, appends 1, 2, 3, … to the
 * initial color word.
 */
export function autoPipeIdentity(options: PipeIdentityOptions): PipeIdentity {
  const { id } = options;
  const taken = new Set(options.takenLabels ?? []);
  const names = options.colorNames;
  const nameFor = (index: number): string =>
    names?.[index] && names[index]!.length > 0
      ? names[index]!
      : PIPE_HUE_COLOR_KEYS[index]!;
  const baseHue = pipeHueFromId(id);
  const initialIndex = bandIndexForHue(baseHue);
  for (let attempt = 0; attempt < PIPE_HUE_COLOR_KEYS.length; attempt += 1) {
    const index = (initialIndex + attempt) % PIPE_HUE_COLOR_KEYS.length;
    const hue = attempt === 0 ? baseHue : hueInsideBand(index, id, attempt);
    const label = nameFor(index);
    if (!taken.has(label)) {
      return {
        label,
        color: pipeHueColor(hue),
        hue,
        colorKey: PIPE_HUE_COLOR_KEYS[index]!,
      };
    }
  }
  const baseName = nameFor(initialIndex);
  let suffix = 1;
  while (taken.has(`${baseName}${suffix}`)) suffix += 1;
  return {
    label: `${baseName}${suffix}`,
    color: pipeHueColor(baseHue),
    hue: baseHue,
    colorKey: PIPE_HUE_COLOR_KEYS[initialIndex]!,
  };
}
