/**
 * Pure sRGB/OKLCH color math used by terminal styles and image encoders.
 * Zero runtime dependencies.
 */
import type { TermRgb } from "./types.ts";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function srgbGamma(linear: number): number {
  const x = clamp01(linear);
  if (x <= 0.0031308) return 12.92 * x;
  return 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

function channelByte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(srgbGamma(value) * 255)));
}

/** Convert an OKLCH color (`L` 0..1, `C`, hue in degrees) to sRGB 0..255. */
export function oklchToRgb(l: number, c: number, hDeg: number): TermRgb {
  const L = Number.isFinite(l) ? l : 0;
  const C = Number.isFinite(c) ? Math.max(0, c) : 0;
  const hue = Number.isFinite(hDeg) ? (hDeg * Math.PI) / 180 : 0;
  const a = C * Math.cos(hue);
  const b = C * Math.sin(hue);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;
  const linearR = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const linearG = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const linearB = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;
  return [channelByte(linearR), channelByte(linearG), channelByte(linearB)];
}

/** Split a CSS function argument list on top-level whitespace (parenthesis-aware). */
function splitTopLevelTokens(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let depth = 0;
  for (let index = 0; index < input.length; index += 1) {
    const ch = input[index]!;
    if (ch === "(") {
      depth += 1;
      current += ch;
      continue;
    }
    if (ch === ")") {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (depth === 0 && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

/** Extract the fallback value from `var(--name, fallback)` (or null). */
function varFallback(token: string): string | null {
  const trimmed = token.trim();
  if (!/^var\s*\(/i.test(trimmed) || !trimmed.endsWith(")")) return null;
  const inner = trimmed.slice(trimmed.indexOf("(") + 1, -1);
  let depth = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]!;
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      const fallback = inner.slice(index + 1).trim();
      return fallback.length > 0 ? fallback : null;
    }
  }
  return null;
}

function parseNumberToken(token: string): number | null {
  const trimmed = token.trim();
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)([a-z%]*)$/i.exec(trimmed);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  return value;
}

function parseLightness(token: string, fallback: number): number | null {
  const resolved = token.trim();
  const raw = resolved.toLowerCase().startsWith("var(") ? varFallback(resolved) : resolved;
  if (raw === null || raw === undefined) return clamp01(fallback);
  const value = parseNumberToken(raw);
  if (value === null) return null;
  if (raw.trim().endsWith("%")) return clamp01(value / 100);
  return clamp01(value);
}

function parseChroma(token: string, fallback: number): number | null {
  const resolved = token.trim();
  const raw = resolved.toLowerCase().startsWith("var(") ? varFallback(resolved) : resolved;
  if (raw === null || raw === undefined) return Math.max(0, fallback);
  const value = parseNumberToken(raw);
  if (value === null) return null;
  if (raw.trim().endsWith("%")) return Math.max(0, (value / 100) * 0.4);
  return Math.max(0, value);
}

function parseHue(token: string): number | null {
  const value = parseNumberToken(token.trim());
  if (value === null) return null;
  const lower = token.trim().toLowerCase();
  if (lower.endsWith("rad")) return (value * 180) / Math.PI;
  if (lower.endsWith("turn")) return value * 360;
  if (lower.endsWith("grad")) return value * 0.9;
  return value;
}

/**
 * Parse a CSS OKLCH color. Supports standard `oklch(L C H)` (optional alpha
 * ignored) and var-based forms like
 * `oklch(var(--group-l, 0.57) var(--group-c, 0.15) H)`.
 */
export function parseOklchColor(
  css: string,
  fallbackL = 0.57,
  fallbackC = 0.15,
): TermRgb | null {
  if (typeof css !== "string") return null;
  const trimmed = css.trim();
  const match = /^oklch\s*\(([\s\S]*)\)$/i.exec(trimmed);
  if (!match) return null;
  let body = match[1]!.trim();
  // Strip optional alpha part (outside nested parentheses).
  let depth = 0;
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index]!;
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "/" && depth === 0) {
      body = body.slice(0, index).trim();
      break;
    }
  }
  const tokens = splitTopLevelTokens(body);
  if (tokens.length < 3) return null;
  const l = parseLightness(tokens[0]!, fallbackL);
  const c = parseChroma(tokens[1]!, fallbackC);
  const h = parseHue(tokens[2]!);
  if (l === null || c === null || h === null) return null;
  return oklchToRgb(l, c, h);
}

function clampMix(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, Math.max(0, t));
}

/** Blend two sRGB colors: `t = 0` returns `a`, `t = 1` returns `b`. */
export function mixRgb(a: TermRgb, b: TermRgb, t: number): TermRgb {
  const amount = clampMix(t);
  const r = Math.round(a[0] + (b[0] - a[0]) * amount);
  const g = Math.round(a[1] + (b[1] - a[1]) * amount);
  const bl = Math.round(a[2] + (b[2] - a[2]) * amount);
  return [
    Math.min(255, Math.max(0, r)),
    Math.min(255, Math.max(0, g)),
    Math.min(255, Math.max(0, bl)),
  ];
}

/** Map an sRGB color to the xterm 256-color palette index (16..255). */
export function rgbToAnsi256(rgb: TermRgb): number {
  const [r, g, b] = rgb;
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const toCube = (value: number): number => Math.round((value / 255) * 5);
  return 16 + 36 * toCube(r) + 6 * toCube(g) + toCube(b);
}
