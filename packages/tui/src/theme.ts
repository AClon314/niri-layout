/**
 * Built-in terminal themes for niri-layout. Pure OKLCH -> sRGB color math is
 * re-exported from the upstream `term-surface` package.
 */
import { mixRgb, oklchToRgb, parseOklchColor, type TuiRgb } from "term-surface";
export {
  mixRgb,
  oklchToRgb,
  parseOklchColor,
  rgbToAnsi256,
  type TuiRgb,
  type TuiStyle,
} from "term-surface";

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
