/**
 * Stage stylesheet for the lightweight stack/layer renderer (`mountStage`).
 *
 * Contains only theme/density OKLCH tokens, `.nl-root`, full-page popover,
 * `.nl-background`, `.nl-canvas`, `.nl-layer`, `.nl-stack`/`.nl-stack-item`,
 * floating `.is-window` frames + `.nl-window-bar` + `.nl-window-resize`,
 * and basic `.nl-pane` surface styling — zero pipe, strip, splitter, tabs,
 * settings, or DnD rules.
 */
export const THEME_NAMES = ["night", "day", "warm"] as const;
export type ThemeName = (typeof THEME_NAMES)[number];
export type ThemeMode = "auto" | ThemeName;

/** Resolve `auto` between the night (dark) and day (light) themes. */
export function resolveTheme(mode: ThemeMode, win?: Pick<Window, "matchMedia">): ThemeName {
  if (mode !== "auto") return mode;
  const dark = win?.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  return dark ? "night" : "day";
}

export const DENSITY_NAMES = ["compact", "default", "touch"] as const;
export type DensityName = (typeof DENSITY_NAMES)[number];
export type DensityMode = "auto" | DensityName;

/** Resolve `auto` density: coarse primary pointers get the comfortable touch preset. */
export function resolveDensity(
  mode: DensityMode,
  win?: Pick<Window, "matchMedia">,
): DensityName {
  if (mode !== "auto") return mode;
  const coarse = win?.matchMedia?.("(pointer: coarse)").matches ?? false;
  return coarse ? "touch" : "default";
}

export interface StyleOptions {
  /** CSP nonce for `style-src` policies (VSCode webviews, strict apps). */
  nonce?: string;
}

export const STAGE_NIGHT_THEME = `
  color-scheme: dark;
  --layout-bg: oklch(0 0 0);
  --layout-fg: oklch(0.9687 0.0051 247.88);
  --layout-layer-bg: transparent;
  --layout-pane-bg: oklch(0 0 0);
  --layout-pane-border: oklch(0.2686 0 0);
  --layout-pane-header-bg: oklch(0.1149 0 0);
  --layout-pane-header-fg: oklch(0.7634 0.0199 255.56);
  --layout-accent: oklch(0.7478 0.1357 248.99);
  --layout-exclusive-color: oklch(0.76 0.16 305);
  --layout-window-shadow: 0 12px 36px color-mix(in oklab, oklch(0 0 0) 62%, transparent), 0 2px 8px color-mix(in oklab, oklch(0 0 0) 45%, transparent);
`;

export const STAGE_WARM_THEME = `
  color-scheme: light;
  --layout-bg: oklch(0.947 0.0278 88.75);
  --layout-fg: oklch(0.3246 0.0302 85.53);
  --layout-layer-bg: transparent;
  --layout-pane-bg: oklch(0.971 0.0196 87.51);
  --layout-pane-border: oklch(0.8373 0.0489 85.77);
  --layout-pane-header-bg: oklch(0.9293 0.0348 88.78);
  --layout-pane-header-fg: oklch(0.528 0.0428 81.18);
  --layout-accent: oklch(0.5516 0.1068 68.89);
  --layout-exclusive-color: oklch(0.52 0.16 305);
`;

export const STAGE_STYLES = `
:where(.nl-root) {
  --_nl-density-font: 12px;
  --_nl-density-font-sm: 11px;
  --_nl-density-font-xs: 10px;
  --_nl-density-space: 6px;
  --_nl-density-gap: 8px;
  --_nl-density-padding: 8px;
  --_nl-density-header: 34px;
  --_nl-density-control: 32px;
  --layout-font-family: ui-monospace, Menlo, monospace;
  --layout-font-size: var(--_nl-density-font);
  --layout-font-size-sm: var(--_nl-density-font-sm);
  --layout-font-size-xs: var(--_nl-density-font-xs);
  --layout-ui-gap: var(--_nl-density-space);
  --layout-gap: var(--_nl-density-gap);
  --layout-padding: var(--_nl-density-padding);
  --layout-header-size: var(--_nl-density-header);
  --layout-control-size: var(--_nl-density-control);
  --layout-radius: 10px;
  --layout-transition: 150ms;
  --layout-camera-duration: 180ms;
  --layout-camera-easing: cubic-bezier(.2, .8, .2, 1);
  --layout-active-border-width: 3px;

  color-scheme: light;
  --layout-bg: oklch(1 0 0);
  --layout-fg: oklch(0.1776 0 0);
  --layout-layer-bg: transparent;
  --layout-pane-bg: oklch(1 0 0);
  --layout-pane-border: oklch(0.8328 0 0);
  --layout-pane-header-bg: oklch(0.9702 0 0);
  --layout-pane-header-fg: oklch(0.3867 0 0);
  --layout-accent: oklch(0.1776 0 0);
  --layout-exclusive-color: oklch(0.55 0.2 305);
  --layout-window-shadow: 0 10px 30px color-mix(in oklab, var(--layout-fg) 18%, transparent), 0 2px 6px color-mix(in oklab, var(--layout-fg) 12%, transparent);
}

.nl-root {
  position: relative;
  overflow: hidden;
  overflow: clip;
  border-radius: var(--layout-radius);
  background: var(--layout-bg);
  color: var(--layout-fg);
  font-family: var(--layout-font-family);
  font-size: var(--layout-font-size);
  isolation: isolate;
}
.nl-root[data-density="compact"] {
  --_nl-density-font: 11px;
  --_nl-density-font-sm: 10px;
  --_nl-density-font-xs: 9px;
  --_nl-density-space: 4px;
  --_nl-density-gap: 6px;
  --_nl-density-padding: 6px;
  --_nl-density-header: 28px;
  --_nl-density-control: 26px;
}
.nl-root[data-density="touch"] {
  --_nl-density-font: 14px;
  --_nl-density-font-sm: 13px;
  --_nl-density-font-xs: 12px;
  --_nl-density-space: 8px;
  --_nl-density-gap: 12px;
  --_nl-density-padding: 12px;
  --_nl-density-header: 46px;
  --_nl-density-control: 44px;
}
.nl-root[data-theme="night"] {${STAGE_NIGHT_THEME}}
.nl-root[data-theme="warm"] {${STAGE_WARM_THEME}}
@media (prefers-color-scheme: dark) {
  .nl-root:not([data-theme]) {${STAGE_NIGHT_THEME}}
}

.nl-root .nl-live-region {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
  pointer-events: none;
}
.nl-root:focus-visible { outline: 2px solid var(--layout-accent); outline-offset: -2px; }

.nl-root[data-full-page="true"] {
  position: fixed;
  inset: 0;
  box-sizing: border-box;
  width: auto;
  height: auto;
  min-width: 0;
  min-height: 0;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: var(--layout-bg);
  color: var(--layout-fg);
  box-shadow: none;
  overflow: clip;
  z-index: 2147483647;
}
.nl-root[data-full-page="true"]:popover-open {
  position: fixed;
  inset: 0;
  box-sizing: border-box;
  width: auto;
  height: auto;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: var(--layout-bg);
  color: var(--layout-fg);
  overflow: clip;
}

/* --- layers (z stack) --------------------------------------------------- */
.nl-root .nl-background {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

.nl-root .nl-canvas {
  position: absolute;
  inset: 0;
  overflow: visible;
  pointer-events: none;
  will-change: transform;
}

.nl-root .nl-layer {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--layout-layer-bg);
  transition: opacity var(--layout-transition) ease;
}
.nl-root .nl-layer:not(.is-active) { pointer-events: none; }
.nl-root .nl-layer.is-active { pointer-events: auto; }
.nl-root .nl-layer[data-layer-pointer-events="none"] { pointer-events: none !important; }
.nl-root .nl-layer[data-layer-hidden="true"] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
.nl-root .nl-layer-track { position: relative; min-width: 100%; min-height: 100%; }
.nl-root .nl-layer.is-layer-group:not(.is-window) { overflow: visible; }

/* --- stack nodes (layer groups, nested stacks & pane overlays) ---------- */
.nl-root .nl-stack {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  pointer-events: none;
  overflow: visible;
}
.nl-root .nl-stack[data-stack-overlay="true"] {
  z-index: 2;
  pointer-events: none;
}
.nl-root .nl-stack-item {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  pointer-events: auto;
  transition: opacity var(--layout-transition) ease;
}
.nl-root .nl-layer:not(.is-active) .nl-stack-item,
.nl-root .nl-layer[data-layer-pointer-events="none"] .nl-stack-item,
.nl-root .nl-layer[data-layer-hidden="true"] .nl-stack-item,
.nl-root .nl-layer[data-layer-minimized="true"] .nl-stack-item {
  pointer-events: none !important;
}
.nl-root .nl-stack-item[data-layer-pointer-events="none"] {
  pointer-events: none !important;
}
.nl-root .nl-stack-item.is-layer-hidden,
.nl-root .nl-stack-item[data-layer-hidden="true"],
.nl-root .nl-stack-item.is-layer-minimized,
.nl-root .nl-stack-item[data-layer-minimized="true"] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
.nl-root .nl-stack-item.is-window,
.nl-root .nl-stack-item[data-layer-window="true"] {
  inset: auto;
  overflow: hidden;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-pane-bg);
  box-shadow: var(--layout-window-shadow);
  contain: layout;
}

/* --- window layers (first-class floating window frame) ------------------ */
.nl-root .nl-layer.is-window,
.nl-root .nl-layer[data-layer-window="true"] {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  overflow: hidden;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-pane-bg);
  box-shadow: var(--layout-window-shadow);
  contain: layout;
}
.nl-root .nl-layer.is-window.is-active,
.nl-root .nl-layer[data-layer-window="true"].is-active {
  border-color: var(--layout-accent);
  box-shadow: var(--layout-window-shadow), 0 0 0 var(--layout-active-border-width) color-mix(in oklab, var(--layout-accent) 72%, transparent);
}
.nl-root .nl-layer[data-layer-minimized="true"] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
.nl-root .nl-window-bar {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--layout-ui-gap);
  height: var(--layout-header-size);
  padding: 0 var(--layout-padding);
  background: var(--layout-pane-header-bg);
  color: var(--layout-pane-header-fg);
  border-bottom: 1px solid var(--layout-pane-border);
  font-size: var(--layout-font-size-sm);
  user-select: none;
  cursor: grab;
  touch-action: none;
}
.nl-root .nl-window-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.nl-root .nl-window-body {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.nl-root .nl-layer .nl-window-resize { display: none; }
.nl-root .nl-layer[data-layer-window="true"]:not([data-window-state="maximized"]):not([data-layer-minimized="true"]) .nl-window-resize {
  display: block;
  position: absolute;
  z-index: 6;
  touch-action: none;
}
.nl-root .nl-layer[data-layer-window="true"] .nl-window-resize[data-window-resize="e"] {
  top: 10px;
  bottom: 10px;
  right: 0;
  width: 8px;
  cursor: ew-resize;
}
.nl-root .nl-layer[data-layer-window="true"] .nl-window-resize[data-window-resize="s"] {
  left: 10px;
  right: 10px;
  bottom: 0;
  height: 8px;
  cursor: ns-resize;
}
.nl-root .nl-layer[data-layer-window="true"] .nl-window-resize[data-window-resize="se"] {
  right: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
}
.nl-root[data-window-drag="true"],
.nl-root[data-window-drag="true"] * {
  cursor: grabbing !important;
  user-select: none !important;
}
.nl-root[data-canvas-panning="true"],
.nl-root[data-canvas-panning="true"] * {
  cursor: grabbing !important;
}
.nl-root[data-elements-moving="true"],
.nl-root[data-elements-moving="true"] * {
  cursor: grabbing !important;
}

/* --- stage pane surface ------------------------------------------------- */
.nl-root .nl-stage-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  background: var(--layout-pane-bg);
  color: var(--layout-fg);
  overflow: hidden;
}
.nl-root .nl-stage-pane-body {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

@media (prefers-reduced-motion: reduce) {
  .nl-root .nl-layer,
  .nl-root .nl-stack-item {
    transition: none !important;
    animation: none !important;
  }
}
`;

const STAGE_STYLE_ID = "niri-layout-stage-styles";
const FULL_STYLE_ID = "niri-layout-base-styles";

/**
 * Inject the lightweight stage stylesheet once. Safe to call alongside
 * `ensureStyles` (no-ops if the full stylesheet is already installed).
 */
export function ensureStageStyles(doc: Document = document, options: StyleOptions = {}): void {
  if (doc.getElementById(FULL_STYLE_ID)) return;
  const existing = doc.getElementById(STAGE_STYLE_ID);
  if (existing) {
    if (options.nonce && existing.getAttribute("nonce") !== options.nonce) {
      existing.setAttribute("nonce", options.nonce);
    }
    return;
  }
  const style = doc.createElement("style");
  style.id = STAGE_STYLE_ID;
  if (options.nonce) style.setAttribute("nonce", options.nonce);
  style.textContent = STAGE_STYLES;
  doc.head.appendChild(style);
}
