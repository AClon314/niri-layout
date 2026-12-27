/**
 * OKLCH → sRGB conversion and built-in terminal themes.
 *
 * Pure math only (no CSS engine / DOM): colors are derived from the same OKLCH
 * seed tokens as `@niri-layout/dom` so terminal output matches the DOM theme
 * palettes across day / night / warm.
 */

export type TuiRgb = readonly [number, number, number];

export interface TuiStyle {
  fg?: TuiRgb;
  bg?: TuiRgb;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  reverse?: boolean;
  strikethrough?: boolean;
  url?: string;
}

export type TuiThemeName = "day" | "night" | "warm";
export type TuiDensityName = "compact" | "default" | "touch";

export interface TuiTheme {
  readonly name: TuiThemeName;
  readonly bg: TuiRgb;
  readonly surface: TuiRgb;
  readonly paneBg: TuiRgb;
  readonly paneBgActive: TuiRgb;
  /** Subtle surface used for every pane title bar (inactive). */
  readonly paneHeaderBg: TuiRgb;
  /** Subtle surface used for the active pane title bar. */
  readonly paneHeaderBgActive: TuiRgb;
  readonly fg: TuiRgb;
  readonly muted: TuiRgb;
  readonly border: TuiRgb;
  readonly borderActive: TuiRgb;
  readonly accent: TuiRgb;
  readonly exclusive: TuiRgb;
  readonly stripBg: TuiRgb;
  readonly tabBg: TuiRgb;
  readonly tabActiveBg: TuiRgb;
  readonly tabActiveFg: TuiRgb;
  readonly danger: TuiRgb;
  readonly warn: TuiRgb;
  readonly ok: TuiRgb;
  readonly shadow: TuiRgb;
  readonly groupL: number;
  readonly groupC: number;
  readonly overlayBg: TuiRgb;
  readonly overlayBorder: TuiRgb;
}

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
export function oklchToRgb(l: number, c: number, hDeg: number): TuiRgb {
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
 * ignored) and core `autoPipeIdentity` colors shaped
 * `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) H)`.
 */
export function parseOklchColor(
  css: string,
  fallbackL = 0.57,
  fallbackC = 0.15,
): TuiRgb | null {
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

/** Clamp and convert a numeric t into [0, 1]. */
function clampMix(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, Math.max(0, t));
}

/** Blend two sRGB colors: `t = 0` returns `a`, `t = 1` returns `b`. */
export function mixRgb(a: TuiRgb, b: TuiRgb, t: number): TuiRgb {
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
export function rgbToAnsi256(rgb: TuiRgb): number {
  const [r, g, b] = rgb;
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  const toCube = (value: number): number => Math.round((value / 255) * 5);
  return 16 + 36 * toCube(r) + 6 * toCube(g) + toCube(b);
}

interface ThemeSeed {
  bg: [number, number, number];
  fg: [number, number, number];
  surface: [number, number, number];
  paneBg: [number, number, number];
  border: [number, number, number];
  stripBg: [number, number, number];
  muted: [number, number, number];
  tabBg: [number, number, number];
  accent: [number, number, number];
  exclusive: [number, number, number];
  groupL: number;
  groupC: number;
  tabActiveMix: number;
  paneActiveMix: number;
  borderActiveMix: number;
}

const DAY_SEED: ThemeSeed = {
  bg: [1, 0, 0],
  fg: [0.1776, 0, 0],
  surface: [1, 0, 0],
  paneBg: [1, 0, 0],
  border: [0.8328, 0, 0],
  stripBg: [0.9702, 0, 0],
  muted: [0.3867, 0, 0],
  tabBg: [0.9491, 0, 0],
  accent: [0.1776, 0, 0],
  exclusive: [0.55, 0.2, 305],
  groupL: 0.57,
  groupC: 0.15,
  tabActiveMix: 0.04,
  paneActiveMix: 0.04,
  borderActiveMix: 1,
};

const NIGHT_SEED: ThemeSeed = {
  bg: [0, 0, 0],
  fg: [0.9687, 0.0051, 247.88],
  surface: [0, 0, 0],
  paneBg: [0, 0, 0],
  border: [0.2686, 0, 0],
  stripBg: [0.1149, 0, 0],
  muted: [0.7634, 0.0199, 255.56],
  tabBg: [0.1344, 0, 0],
  accent: [0.7478, 0.1357, 248.99],
  exclusive: [0.76, 0.16, 305],
  groupL: 0.76,
  groupC: 0.145,
  tabActiveMix: 0.26,
  paneActiveMix: 0.18,
  borderActiveMix: 0.7,
};

const WARM_SEED: ThemeSeed = {
  bg: [0.947, 0.0278, 88.75],
  fg: [0.3246, 0.0302, 85.53],
  surface: [0.9563, 0.0265, 87.85],
  paneBg: [0.971, 0.0196, 87.51],
  border: [0.8373, 0.0489, 85.77],
  stripBg: [0.9293, 0.0348, 88.78],
  muted: [0.528, 0.0428, 81.18],
  tabBg: [0.9129, 0.0397, 86.06],
  accent: [0.5516, 0.1068, 68.89],
  exclusive: [0.52, 0.16, 305],
  groupL: 0.57,
  groupC: 0.125,
  tabActiveMix: 0.13,
  paneActiveMix: 0.13,
  borderActiveMix: 0.72,
};

function buildTheme(name: TuiThemeName, seed: ThemeSeed): TuiTheme {
  const seedRgb = (value: [number, number, number]): TuiRgb =>
    oklchToRgb(value[0], value[1], value[2]);
  const bg = seedRgb(seed.bg);
  const fg = seedRgb(seed.fg);
  const accent = seedRgb(seed.accent);
  const border = seedRgb(seed.border);
  const paneBg = seedRgb(seed.paneBg);
  const tabBg = seedRgb(seed.tabBg);
  const stripBg = seedRgb(seed.stripBg);
  const dark = name === "night";
  const danger = oklchToRgb(dark ? 0.68 : 0.56, 0.2, 25);
  const warn = oklchToRgb(dark ? 0.8 : 0.66, 0.15, 78);
  const ok = oklchToRgb(dark ? 0.74 : 0.56, 0.15, 148);
  const shadow: TuiRgb = dark ? [0, 0, 0] : mixRgb(bg, fg, 0.18);
  // Header bars use a subtle tinted surface distinct from the pane body,
  // derived purely from the seeded OKLCH tokens (no raw color literals).
  const paneHeaderBg = mixRgb(paneBg, fg, dark ? 0.1 : 0.06);
  const paneHeaderBgActive = mixRgb(paneHeaderBg, accent, seed.paneActiveMix);
  return {
    name,
    bg,
    surface: seedRgb(seed.surface),
    paneBg,
    paneBgActive: mixRgb(paneBg, accent, seed.paneActiveMix),
    paneHeaderBg,
    paneHeaderBgActive,
    fg,
    muted: seedRgb(seed.muted),
    border,
    borderActive: mixRgb(border, accent, seed.borderActiveMix),
    accent,
    exclusive: seedRgb(seed.exclusive),
    stripBg,
    tabBg,
    tabActiveBg: mixRgb(tabBg, accent, seed.tabActiveMix),
    tabActiveFg: fg,
    danger,
    warn,
    ok,
    shadow,
    groupL: seed.groupL,
    groupC: seed.groupC,
    overlayBg: dark ? mixRgb(bg, fg, 0.06) : mixRgb(bg, fg, 0.04),
    overlayBorder: mixRgb(border, accent, 0.35),
  };
}

const THEME_CACHE: Record<TuiThemeName, TuiTheme> = {
  day: buildTheme("day", DAY_SEED),
  night: buildTheme("night", NIGHT_SEED),
  warm: buildTheme("warm", WARM_SEED),
};

/** Resolve `auto` to night on dark systems and day otherwise. */
export function resolveTuiTheme(name: TuiThemeName | "auto", systemDark = false): TuiTheme {
  const resolved: TuiThemeName =
    name === "auto" ? (systemDark ? "night" : "day") : name;
  return THEME_CACHE[resolved] ?? THEME_CACHE.day;
}

const NAMED_COLOR_HUES: Readonly<Record<string, number>> = {
  red: 20,
  orange: 50,
  yellow: 95,
  amber: 75,
  green: 140,
  teal: 185,
  cyan: 195,
  blue: 250,
  indigo: 275,
  violet: 300,
  purple: 315,
  pink: 345,
  magenta: 325,
  gray: 0,
  grey: 0,
};

/**
 * Resolve a pipe color token to RGB: OKLCH CSS strings (including core's
 * `autoPipeIdentity` var-based form) are converted math-purely; legacy color
 * names fall back to theme lightness/chroma at a matching hue; anything else
 * resolves to the theme accent.
 */
export function resolvePipeAccentRgb(colorCss: string | undefined, theme: TuiTheme): TuiRgb {
  if (typeof colorCss === "string") {
    const trimmed = colorCss.trim();
    if (trimmed.length > 0) {
      // Core's autoPipeIdentity emits `oklch(var(--_nl-group-l, 0.57)
      // var(--_nl-group-c, 0.15) H)`; the DOM overrides those variables with
      // the active theme's group L/C, so resolve them to the theme values.
      const themed = trimmed
        .replace(/var\(\s*--_nl-group-l\s*(?:,[^)]*)?\)/g, String(theme.groupL))
        .replace(/var\(\s*--_nl-group-c\s*(?:,[^)]*)?\)/g, String(theme.groupC));
      const parsed = parseOklchColor(themed, theme.groupL, theme.groupC);
      if (parsed) return parsed;
      const hue = NAMED_COLOR_HUES[trimmed.toLowerCase()];
      if (hue !== undefined) {
        const chroma = hue === 0 ? 0 : theme.groupC * 0.85;
        return oklchToRgb(theme.groupL, chroma, hue);
      }
    }
  }
  return theme.accent;
}
