/**
 * Base stylesheet for the layout renderer (layers → pipes → panes).
 *
 * Injected once per document by `mountLayout`, or shipped yourself from the
 * exported `LAYOUT_STYLES` string. Everything visual is driven by custom
 * properties:
 *
 * ```
 * --layout-gap --layout-padding --layout-radius --layout-transition
 * --layout-font-family --layout-font-size --layout-font-size-sm --layout-font-size-xs
 * --layout-control-size --layout-edge-hit-size --layout-ui-gap
 * --layout-camera-duration --layout-camera-easing
 * --layout-header-size --layout-bg --layout-layer-bg --layout-pipe-bg
 * --layout-pane-bg --layout-pane-border --layout-pane-header-bg
 * --layout-pane-header-fg --layout-accent --layout-tab-bg --layout-tab-active
 * --layout-min-pane-width --layout-min-pane-height --layout-min-pipe-size
 * --layout-max-pipe-size --layout-default-pane-extent --layout-collapsed-width
 *
 * One unified radius token for every layout surface/control: --layout-radius.
 * --layout-settings-tab-active-bg
 * ```
 */
export {
  DENSITY_NAMES,
  STAGE_NIGHT_THEME,
  STAGE_STYLES,
  STAGE_WARM_THEME,
  THEME_NAMES,
  ensureStageStyles,
  resolveDensity,
  resolveTheme,
  type DensityMode,
  type DensityName,
  type StyleOptions,
  type ThemeMode,
  type ThemeName,
} from "@addonrpc/layer-layout/styles";
import type { StyleOptions } from "@addonrpc/layer-layout/styles";

const NIGHT_THEME = `
  color-scheme: dark;
  --layout-bg: oklch(0 0 0);
  --layout-fg: oklch(0.9687 0.0051 247.88);
  --layout-layer-bg: transparent;
  --layout-pipe-bg: oklch(0 0 0);
  --layout-pane-bg: oklch(0 0 0);
  --layout-pane-border: oklch(0.2686 0 0);
  --layout-pane-header-bg: oklch(0.1149 0 0);
  --layout-pane-header-fg: oklch(0.7634 0.0199 255.56);
  --layout-tab-bg: oklch(0.1344 0 0);
  --layout-accent: oklch(0.7478 0.1357 248.99);
  --layout-exclusive-color: oklch(0.76 0.16 305);
  --_nl-tab-active-mix: 26%;
  --_nl-settings-active-mix: 26%;
  --_nl-splitter-mix: 22%;
  --_nl-splitter-active-mix: 70%;
  --_nl-resize-border-mix: 72%;
  --_nl-group-l: 0.76;
  --_nl-group-c: 0.145;
  --layout-window-shadow: 0 12px 36px color-mix(in oklab, oklch(0 0 0) 62%, transparent), 0 2px 8px color-mix(in oklab, oklch(0 0 0) 45%, transparent);
`;

const WARM_THEME = `
  color-scheme: light;
  --layout-bg: oklch(0.947 0.0278 88.75);
  --layout-fg: oklch(0.3246 0.0302 85.53);
  --layout-layer-bg: transparent;
  --layout-pipe-bg: oklch(0.9563 0.0265 87.85);
  --layout-pane-bg: oklch(0.971 0.0196 87.51);
  --layout-pane-border: oklch(0.8373 0.0489 85.77);
  --layout-pane-header-bg: oklch(0.9293 0.0348 88.78);
  --layout-pane-header-fg: oklch(0.528 0.0428 81.18);
  --layout-tab-bg: oklch(0.9129 0.0397 86.06);
  --layout-accent: oklch(0.5516 0.1068 68.89);
  --layout-exclusive-color: oklch(0.52 0.16 305);
  --_nl-tab-active-mix: 13%;
  --_nl-settings-active-mix: 25%;
  --_nl-splitter-mix: 24%;
  --_nl-splitter-active-mix: 70%;
  --_nl-resize-border-mix: 72%;
  --_nl-group-l: 0.57;
  --_nl-group-c: 0.125;
`;

/**
 * Read-only document / print projection: flatten the interactive niri canvas
 * back into ordinary document flow (no clones, no second renderer). Shared by
 * runtime `data-nl-presentation="document"` and `@media print`.
 */
function presentationProjectionCss(root: string, mode: "screen" | "print"): string {
  const isPrint = mode === "print";
  const strips = isPrint
    ? `${root} .nl-pipe-strip { display: none !important; }`
    : `${root} .nl-pipe:not(.is-root) > .nl-pipe-strip { display: none !important; }
${root} .nl-pipe.is-root > .nl-pipe-strip {
  display: flex !important;
  position: sticky !important;
  top: 0 !important;
  inset: auto !important;
  order: 0 !important;
  z-index: 20 !important;
  width: auto !important;
  height: auto !important;
  min-height: calc(var(--layout-header-size) - 2px) !important;
  max-height: none !important;
  flex-direction: row !important;
  align-items: center !important;
  overflow: hidden !important;
  border: 0 !important;
  border-bottom: 1px solid var(--layout-pane-border) !important;
  border-radius: 0 !important;
  background: var(--layout-pane-header-bg) !important;
  box-shadow: none !important;
  pointer-events: none !important;
  transition: none !important;
}
${root} .nl-pipe.is-root > .nl-pipe-strip > .nl-pipe-strip-tabs { overflow: hidden !important; }`;
  return `
${root} {
  position: static !important;
  inset: auto !important;
  display: block !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: var(--layout-bg) !important;
  color: var(--layout-fg) !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  box-shadow: none !important;
  isolation: auto !important;
  z-index: auto !important;
  ${isPrint ? "" : "pointer-events: none !important;"}
}
${root} > .nl-background,
${root} > .nl-live-region,
${root} .nl-splitter,
${root} .nl-pipe-settings,
${root} .nl-settings-panel,
${root} .nl-settings-detector,
${root} .nl-drop-indicator,
${root} .nl-drop-line,
${root} .nl-dnd-shield,
${root} .nl-mod-shield,
${root} .nl-popout-hint,
${root} .nl-pipe-strip-add,
${root} .nl-window-resize,
${root} .nl-pane-header-actions,
${root} .nl-pane-header-tail,
${root} .nl-pane-resize-crosshair,
${root} .nl-pane-title-slot {
  display: none !important;
}
${root} .nl-canvas,
${root} .nl-layer,
${root} .nl-layer.is-active {
  pointer-events: none !important;
}
${root} .nl-canvas {
  display: block !important;
  position: static !important;
  inset: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
  will-change: auto !important;
}
${root} .nl-layer {
  display: none !important;
  position: static !important;
  inset: auto !important;
  left: auto !important;
  top: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  overflow: visible !important;
  background: transparent !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
  z-index: auto !important;
  opacity: 1 !important;
  visibility: visible !important;
}
${root} .nl-layer[data-layer-window="true"],
${root} .nl-layer.is-window {
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  overflow: visible !important;
  contain: none !important;
  cursor: auto !important;
}
${root} .nl-layer.is-active:not([data-layer-hidden="true"]):not([data-layer-minimized="true"]) {
  display: block !important;
}
${root} .nl-layer[data-layer-hidden="true"],
${root} .nl-layer[data-layer-minimized="true"] {
  display: none !important;
}
${root} .nl-stack,
${root} .nl-stack-item {
  position: static !important;
  inset: auto !important;
  left: auto !important;
  top: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
  z-index: auto !important;
  pointer-events: none !important;
}
${root} .nl-stack-item.is-layer-hidden,
${root} .nl-stack-item[data-layer-hidden="true"],
${root} .nl-stack-item.is-layer-minimized,
${root} .nl-stack-item[data-layer-minimized="true"] {
  display: none !important;
}
${root} .nl-layer-track {
  display: block !important;
  position: static !important;
  inset: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
}
${root} .nl-pipe {
  position: static !important;
  inset: auto !important;
  display: block !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  outline: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
  will-change: auto !important;
  break-inside: auto !important;
  page-break-inside: auto !important;
}
${root} .nl-pipe.is-root {
  display: flex !important;
  flex-direction: column !important;
}
${strips}
${root} .nl-pipe-body {
  position: static !important;
  display: block !important;
  flex: none !important;
  order: 1 !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
}
${root} .nl-pipe-track {
  display: block !important;
  position: static !important;
  inset: auto !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
}
${root} .nl-pane {
  position: static !important;
  inset: auto !important;
  display: flex !important;
  flex-direction: column !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-width: none !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  border-radius: 0 !important;
  background: transparent !important;
  box-shadow: none !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
  will-change: auto !important;
  z-index: auto !important;
  opacity: 1 !important;
  break-inside: auto !important;
  page-break-inside: auto !important;
}
${root} .nl-pane.is-active {
  border: 0 !important;
  box-shadow: none !important;
}
${root} .nl-pane.is-active::before,
${root} .nl-pane.is-edge-target::after,
${root} .nl-pipe.is-edge-target::after {
  display: none !important;
  content: none !important;
}
${root} .nl-pane-header {
  position: static !important;
  display: flex !important;
  flex-direction: row !important;
  order: 0 !important;
  flex: 0 0 auto !important;
  width: auto !important;
  height: auto !important;
  min-height: 0 !important;
  max-height: none !important;
  margin: 0 !important;
  padding: var(--layout-ui-gap) 0 !important;
  border: 0 !important;
  border-bottom: 1px solid var(--layout-pane-border) !important;
  border-radius: 0 !important;
  background: transparent !important;
  color: var(--layout-pane-header-fg) !important;
  box-shadow: none !important;
  overflow: visible !important;
  cursor: auto !important;
  touch-action: auto !important;
  user-select: text !important;
  white-space: normal !important;
  break-after: avoid !important;
  break-inside: avoid !important;
  page-break-after: avoid !important;
  page-break-inside: avoid !important;
}
${root} .nl-pane-title {
  color: inherit !important;
  writing-mode: horizontal-tb !important;
  text-orientation: mixed !important;
  overflow: visible !important;
  white-space: normal !important;
}
${root} .nl-pane-title-text {
  display: inline !important;
  overflow: visible !important;
  white-space: normal !important;
  text-overflow: clip !important;
}
${root} .nl-pane-header-actions {
  flex-direction: row !important;
}
${root} .nl-pane-body {
  position: static !important;
  display: block !important;
  order: 1 !important;
  flex: none !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
}
${root} .nl-pane-content {
  position: static !important;
  display: block !important;
  width: auto !important;
  height: auto !important;
  min-width: 0 !important;
  min-height: 0 !important;
  max-height: none !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  contain: none !important;
  transform: none !important;
  transition: none !important;
}
`;
}

export const LAYOUT_STYLES = `
/* Low-specificity variable block: a host rule on .nl-root loaded before mount
   still overrides defaults, while density/theme selectors keep their higher
   specificity. */
:where(.nl-root, .nl-drag-ghost, .nl-drop-hint) {
  /* Density = one knob that fans out into typography + spacing + controls.
     Each public variable can still be overridden independently. */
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
  --layout-scroll-padding: 4px;
  --layout-header-size: var(--_nl-density-header);
  --layout-control-size: var(--_nl-density-control);
  /* Splitter/edge drag hit-box thickness, derived from density by calc so
     compact/default/touch scale automatically. */
  --layout-edge-hit-size: calc(var(--layout-control-size) * 0.8);
  --layout-radius: 10px;
  --layout-transition: 150ms;
  --layout-camera-duration: 180ms;
  --layout-camera-easing: cubic-bezier(.2, .8, .2, 1);
  --layout-min-pane-width: 120px;
  --layout-min-pane-height: 96px;
  --layout-min-pipe-size: 160px;
  --layout-max-pipe-size: 2400px;
  --layout-default-pane-extent: 160px;
  --layout-collapsed-width: 44px;

  /* Optional visible splitter bars. Default 0: edges are invisible hit-boxes
     and the pane border highlight below provides the affordance. Set
     data-splitters="visible" on .nl-root (or mount option
     showSplitters: true) to show them, or override the variables directly. */
  --layout-splitter-opacity: 0;
  --layout-active-border-width: 3px;

  /* Theme tier 1: three themes only override semantic seed colors below.
     Day = ink-screen pure white (default/light). */
  color-scheme: light;
  --layout-bg: oklch(1 0 0);
  --layout-fg: oklch(0.1776 0 0);
  --layout-layer-bg: transparent;
  --layout-pipe-bg: oklch(1 0 0);
  --layout-pane-bg: oklch(1 0 0);
  --layout-pane-border: oklch(0.8328 0 0);
  --layout-pane-header-bg: oklch(0.9702 0 0);
  --layout-pane-header-fg: oklch(0.3867 0 0);
  --layout-tab-bg: oklch(0.9491 0 0);
  --layout-accent: oklch(0.1776 0 0);
  --layout-exclusive-color: oklch(0.55 0.2 305);

  /* Theme tier 2: derived tokens are computed once from those seeds (or from
     host overrides of the public seeds) in the same OKLab family. */
  --_nl-tab-active-mix: 4%;
  --_nl-settings-active-mix: 9%;
  --_nl-splitter-mix: 22%;
  --_nl-splitter-active-mix: 100%;
  --_nl-resize-border-mix: 100%;
  --_nl-group-l: 0.57;
  --_nl-group-c: 0.15;
  --layout-tab-active: color-mix(in oklab, var(--layout-accent) var(--_nl-tab-active-mix), var(--layout-tab-bg));
  --layout-settings-tab-active-bg: color-mix(in oklab, var(--layout-accent) var(--_nl-settings-active-mix), var(--layout-tab-bg));
  --layout-splitter-color: color-mix(in oklab, var(--layout-accent) var(--_nl-splitter-mix), transparent);
  --layout-splitter-active-color: color-mix(in oklab, var(--layout-accent) var(--_nl-splitter-active-mix), transparent);
  --layout-resize-border-color: color-mix(in oklab, var(--layout-accent) var(--_nl-resize-border-mix), var(--layout-pane-border));
  --layout-window-shadow: 0 10px 30px color-mix(in oklab, var(--layout-fg) 18%, transparent), 0 2px 6px color-mix(in oklab, var(--layout-fg) 12%, transparent);
}
.nl-root {
  position: relative;
  overflow: hidden;
  /* Root is never a scroller (all pipes scroll in their own bodies); clip
     defects from transformed hidden layers so the page/layout cannot pan. */
  overflow: clip;
  border-radius: var(--layout-radius);
  background: var(--layout-bg);
  color: var(--layout-fg);
  isolation: isolate;
}
.nl-root[data-density="compact"],
.nl-drag-ghost[data-density="compact"],
.nl-drop-hint[data-density="compact"] {
  --_nl-density-font: 11px;
  --_nl-density-font-sm: 10px;
  --_nl-density-font-xs: 9px;
  --_nl-density-space: 4px;
  --_nl-density-gap: 6px;
  --_nl-density-padding: 6px;
  --_nl-density-header: 28px;
  --_nl-density-control: 26px;
}
.nl-root[data-density="touch"],
.nl-drag-ghost[data-density="touch"],
.nl-drop-hint[data-density="touch"] {
  --_nl-density-font: 14px;
  --_nl-density-font-sm: 13px;
  --_nl-density-font-xs: 12px;
  --_nl-density-space: 8px;
  --_nl-density-gap: 12px;
  --_nl-density-padding: 12px;
  --_nl-density-header: 46px;
  --_nl-density-control: 44px;
}
.nl-root[data-theme="night"],
.nl-drag-ghost[data-theme="night"],
.nl-drop-hint[data-theme="night"] {${NIGHT_THEME}}
.nl-root[data-theme="warm"],
.nl-drag-ghost[data-theme="warm"],
.nl-drop-hint[data-theme="warm"] {${WARM_THEME}}
@media (prefers-color-scheme: dark) {
  .nl-root:not([data-theme]),
  .nl-drag-ghost:not([data-theme]),
  .nl-drop-hint:not([data-theme]) {${NIGHT_THEME}}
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
.nl-root[data-splitters="visible"] { --layout-splitter-opacity: .55; }

/* Full-page mode: the root becomes a fixed top-layer popover frame covering
   the browser viewport, escaping ancestor overflow/transform/contain. Popover
   UA defaults (margin/border/padding/background/color/overflow) are reset to
   the host theme; internal layout scrolling still happens in pipe bodies. */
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

/* Host-owned background surface (wallpaper) beneath every niri layer. */
.nl-root .nl-background {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

/* World-space stage: layers sit at their LayerGeometry frame (left/top/world,
   viewport size) and the runtime camera translates the whole stage. */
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
.nl-root .nl-layer { overflow: hidden; }
.nl-root .nl-layer:not(.is-active) { pointer-events: none; }
.nl-root .nl-layer.is-active { pointer-events: auto; }
.nl-root .nl-layer[data-layer-pointer-events="none"] { pointer-events: none !important; }
/* Hidden layers stay mounted for state/scroll retention but are visually
   hidden, inert, pointer-transparent and hidden from accessibility. */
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
  top: 0;
  left: 0;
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
  top: 0;
  left: 0;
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
  overflow: hidden;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-pane-bg);
  box-shadow: var(--layout-window-shadow);
  contain: layout;
}

/* --- lightweight stack stage surfaces (mountStage compatibility) -------- */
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
.nl-root .nl-custom-node {
  position: absolute;
  inset: 0;
  box-sizing: border-box;
  pointer-events: auto;
}
.nl-root .nl-custom-node-body {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}
.nl-root .nl-layer:not(.is-active) .nl-custom-node,
.nl-root .nl-layer[data-layer-pointer-events="none"] .nl-custom-node,
.nl-root .nl-layer[data-layer-minimized="true"] .nl-custom-node {
  pointer-events: none !important;
}
.nl-root .nl-stage-overlay {
  position: absolute;
  inset: 0;
  z-index: 2147483646;
  overflow: visible;
  pointer-events: none;
}
.nl-root .nl-stage-overlay > * {
  pointer-events: auto;
}

/* --- window layers (first-class floating window frame) ------------------ */
.nl-root .nl-layer.is-window,
.nl-root .nl-layer[data-layer-window="true"] {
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
/* Minimized windows keep their DOM (like hidden layers) but are not shown or
   reachable; minimized is distinct from the layer visible flag. */
.nl-root .nl-layer[data-layer-minimized="true"] {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
/* Resize handles stay mounted inside every layer; only normal window layers
   display them (maximized/minimized/non-window layers hide them). */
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
/* The root strip doubles as the window drag bar; tab chips/buttons keep their
   own cursor and pointer handling. */
.nl-root .nl-layer[data-layer-window="true"] .nl-pipe.is-root > .nl-pipe-strip {
  cursor: grab;
  touch-action: none;
}
.nl-root[data-window-drag="true"],
.nl-root[data-window-drag="true"] * {
  cursor: grabbing !important;
  user-select: none !important;
}

/* --- modifier gesture feedback (selection/depth/drag/relative resize) --- */
.nl-root .nl-mod-shield {
  position: absolute;
  inset: 0;
  z-index: 40;
  background: transparent;
  pointer-events: auto;
}
/* Keep the embedded settings panel above the modifier shield so its own
   controls remain usable and never start a modifier gesture. */
.nl-root[data-mod-active="true"] .nl-pipe-settings {
  position: relative;
  z-index: 60;
}
.nl-root[data-mod-active="true"] .nl-pane.is-mod-target,
.nl-root[data-mod-active="true"] .nl-pipe.is-mod-target {
  outline: 2px solid var(--layout-accent);
  outline-offset: -2px;
  box-shadow: inset 0 0 0 2px color-mix(in oklab, var(--layout-accent) 22%, transparent);
}
.nl-root[data-canvas-panning="true"],
.nl-root[data-canvas-panning="true"] * {
  cursor: grabbing !important;
}
.nl-root[data-elements-moving="true"],
.nl-root[data-elements-moving="true"] * {
  cursor: grabbing !important;
}

/* --- pipes -------------------------------------------------------------- */

.nl-root .nl-pipe,
.nl-root .nl-pane {
  box-sizing: border-box;
}

.nl-root .nl-pipe {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--layout-radius);
  background: var(--layout-pipe-bg);
  transform: translate3d(0, 0, 0);
  transition: transform var(--layout-transition) var(--layout-camera-easing), background 120ms ease;
  /* layout containment, not paint: splitters live in the gap */
  contain: layout;
  overscroll-behavior: contain;
}
/* The root pipe scrolls through its layer, not itself. */
.nl-root .nl-pipe.is-root { overflow: visible; background: transparent; border-radius: var(--layout-radius); contain: none; }
/* Drop targets never paint a full-body wash: the edge insertion line, pane X
   zones and pointer-anchored hint communicate the resolved drop action without
   looking like selection or group tint. The is-drop-target class stays as a
   stable semantic hook (plus data-drop-target-kind) for hosts and automation. */
.nl-root .nl-pipe.is-expanded { outline: 2px dashed color-mix(in oklab, var(--layout-accent) 55%, transparent); outline-offset: -2px; }

.nl-root .is-tab-hidden { display: none !important; }
.nl-root .nl-pipe-body {
  order: 1;
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  overflow: hidden;
}
.nl-root .nl-pipe-body[data-flow="x"] { overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; }
.nl-root .nl-pipe-body[data-flow="y"] { overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; }
.nl-root .nl-pipe-track { position: relative; }

/* Tab-group strip: name button · scrolling chip track · pinned "+" button. */
.nl-root .nl-pipe-strip {
  order: 2;
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  gap: 0;
  height: var(--layout-header-size);
  padding: 0;
  background: var(--layout-pane-header-bg);
  border-top: 1px solid var(--layout-pane-border);
  border-radius: 0 0 var(--layout-radius) var(--layout-radius);
  overflow: hidden;
  user-select: none;
  touch-action: none;
}
.nl-root .nl-pipe-strip.is-drop-target { box-shadow: inset 0 0 0 1px var(--layout-accent); }
/* Configurable strip edges: top/bottom are horizontal bars; left/right are
   vertical rails. stripPosition is independent of flowAxis. */
.nl-root .nl-pipe[data-strip-position="top"] > .nl-pipe-strip {
  order: 1;
  border-top: 0;
  border-bottom: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius) var(--layout-radius) 0 0;
}
.nl-root .nl-pipe[data-strip-position="top"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="top"] > .nl-pipe-settings { order: 2; }
.nl-root .nl-pipe[data-strip-position="left"],
.nl-root .nl-pipe[data-strip-position="right"] { flex-direction: row; }
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-strip,
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-strip {
  width: var(--layout-header-size);
  height: auto;
  flex-direction: column;
  border-top: 0;
  border-radius: var(--layout-radius) 0 0 var(--layout-radius);
}
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-strip {
  order: 1;
  border-right: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-strip {
  order: 2;
  border-left: 1px solid var(--layout-pane-border);
  border-radius: 0 var(--layout-radius) var(--layout-radius) 0;
}
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-settings { order: 2; }
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-settings { order: 1; }
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-strip-tabs,
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-strip-tabs { flex-direction: column; }
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-tabs,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-tabs {
  flex-direction: column;
  align-items: stretch;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: 3px 2px 4px;
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-label,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-label {
  position: sticky;
  top: 0;
  left: auto;
  width: 100%;
  max-width: none;
  min-width: 0;
  height: auto;
  min-height: 24px;
  padding: 6px 2px;
  border-bottom: 0;
  border-left: 2px solid transparent;
  border-radius: var(--layout-radius);
  justify-content: flex-start;
  align-items: center;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  letter-spacing: .03em;
  box-shadow: 0 4px 8px -6px oklch(0 0 0 / 0.55);
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-label.is-active,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-label.is-active {
  border-left-color: var(--nl-group-color, var(--layout-accent));
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-tab,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-tab {
  width: 100%;
  max-width: none;
  min-width: 0;
  height: auto;
  min-height: 24px;
  padding: 6px 2px;
  justify-content: flex-start;
  align-items: center;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  border-bottom: 0;
  border-left: 2px solid transparent;
  border-radius: var(--layout-radius);
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-tab.is-active,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-tab.is-active {
  border-left-color: var(--nl-group-color, var(--layout-accent));
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-add,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-add {
  width: 100%;
  min-width: 0;
  height: calc(var(--layout-control-size) + 8px);
  border-left: 0;
  border-top: 1px solid var(--layout-pane-border);
  box-shadow: none;
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add {
  box-shadow: 0 -8px 10px -7px oklch(0 0 0 / 0.55);
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-drop-line,
.nl-root .nl-pipe[data-strip-position="right"] .nl-drop-line {
  top: 0;
  bottom: auto;
  left: 2px;
  right: 1px;
  width: auto;
  height: 2px;
}

.nl-root .nl-pipe-strip-label {
  appearance: none;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: var(--layout-radius) var(--layout-radius) 0 0;
  background: var(--layout-tab-bg);
  flex: 0 0 auto;
  position: sticky;
  left: 0;
  z-index: 3;
  height: 100%;
  display: inline-flex;
  align-items: center;
  max-width: 132px;
  min-width: 52px;
  padding: 0 calc(var(--layout-ui-gap) + 4px);
  font: 600 var(--layout-font-size-xs)/1.35 var(--layout-font-family);
  letter-spacing: .03em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  color: var(--nl-group-color, var(--layout-accent));
  opacity: .9;
  touch-action: none;
  transition: background 120ms ease, opacity 120ms ease, box-shadow 120ms ease;
}
.nl-root .nl-pipe-strip-label:hover {
  opacity: 1;
  background: var(--layout-tab-bg);
}
.nl-root .nl-pipe-strip-label.is-active {
  opacity: 1;
  background: var(--layout-tab-active);
  border-bottom-color: var(--nl-group-color, var(--layout-accent));
  box-shadow: 4px 0 8px -6px oklch(0 0 0 / 0.55);
}
/* The settings tab floats above scrolling chips, so its active pill must be
   opaque (otherwise underlying labels bleed through). */
.nl-root .nl-pipe-strip-label.is-settings-tab.is-active {
  background: var(--layout-settings-tab-active-bg);
}
.nl-root .nl-pipe-strip-label:focus-visible {
  outline: 2px solid var(--layout-accent);
  outline-offset: -2px;
}
.nl-root .nl-pipe-strip-tabs {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: stretch;
  gap: calc(var(--layout-ui-gap) / 3);
  padding: 3px 4px 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;
  overscroll-behavior-x: contain;
  touch-action: none;
}
.nl-root .nl-pipe-strip-tabs::-webkit-scrollbar { display: none; }
.nl-root .nl-pipe-strip-tab {
  appearance: none;
  border: 0;
  background: var(--layout-tab-bg);
  color: inherit;
  flex: 0 0 auto;
  height: 100%;
  max-width: 156px;
  min-width: 46px;
  padding: 0 calc(var(--layout-ui-gap) + 4px);
  display: inline-flex;
  align-items: center;
  border-radius: var(--layout-radius) var(--layout-radius) 0 0;
  border-bottom: 2px solid transparent;
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  letter-spacing: .03em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  opacity: .64;
  touch-action: none;
  transition: background 120ms ease, opacity 120ms ease, color 120ms ease;
}
.nl-root .nl-pipe-strip-tab > :not(.nl-pipe-strip-tab-text) { min-width: 0; max-width: 100%; }
.nl-root .nl-pipe-strip-tab-content {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}
.nl-root .nl-pipe-strip-tab-content > * { min-width: 0; max-width: 100%; }
.nl-root .nl-pipe-strip-tab-text {
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.nl-root .nl-pipe-strip-tab:hover { opacity: .95; }
.nl-root .nl-pipe-strip-tab.is-active {
  opacity: 1;
  color: var(--layout-pane-header-fg, inherit);
  border-bottom-color: var(--nl-group-color, var(--layout-accent));
  background: var(--layout-tab-active);
}
.nl-root .nl-pipe-strip-tab.is-drag-source { opacity: .32; }
.nl-root .nl-pipe-strip-add {
  appearance: none;
  border: 0;
  border-left: 1px solid var(--layout-pane-border);
  background: var(--layout-pane-header-bg);
  color: inherit;
  opacity: .72;
  width: calc(var(--layout-control-size) + 8px);
  min-width: calc(var(--layout-control-size) + 8px);
  height: 100%;
  flex: 0 0 auto;
  cursor: pointer;
  position: relative;
  z-index: 2;
  font: 500 calc(var(--layout-font-size) + 4px)/1.15 var(--layout-font-family);
  box-shadow: none;
  touch-action: manipulation;
  transition: opacity 120ms ease, color 120ms ease, background 120ms ease;
}
.nl-root .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add {
  box-shadow: -8px 0 10px -7px oklch(0 0 0 / 0.55);
}
.nl-root .nl-pipe-strip-add:hover,
.nl-root .nl-pipe-strip-add:focus-visible {
  opacity: 1;
  color: var(--layout-accent);
  background: var(--layout-tab-bg);
  outline: none;
}
/* --- global single tabs bar: Chrome/Firefox-like nested pipe groups ------ */
.nl-root .nl-pipe-strip-tabs.nl-single-tabs-track {
  gap: 6px;
  align-items: stretch;
}
.nl-root .nl-single-tab-group {
  /* Fallback group color is an OKLCH hue derived from the stable pipe.id
     seed; explicit Pipe.color overrides --nl-group-color inline. */
  --nl-group-color: oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) var(--nl-group-hue, 250));
  flex: 0 0 auto;
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
  padding: 0 4px 0 3px;
  border-bottom: 2px solid var(--nl-group-color, var(--layout-accent));
  border-radius: calc(var(--layout-radius) * .8) calc(var(--layout-radius) * .8) 2px 2px;
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 7%, transparent);
}
.nl-root .nl-single-tab-group-members {
  position: relative;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: stretch;
  gap: 2px;
  min-width: 0;
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-single-tab-group,
.nl-root .nl-pipe[data-strip-position="right"] .nl-single-tab-group,
.nl-root .nl-pipe[data-strip-position="left"] .nl-single-tab-group-members,
.nl-root .nl-pipe[data-strip-position="right"] .nl-single-tab-group-members {
  flex-direction: column;
  align-items: stretch;
}
.nl-root .nl-single-tab-group-header {
  appearance: none;
  flex: 0 0 auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: calc(100% - 6px);
  min-height: calc(var(--layout-control-size) - 10px);
  max-width: 184px;
  min-width: 0;
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  border: 1px solid color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 58%, var(--layout-pane-border));
  border-radius: 999px;
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 24%, var(--layout-tab-bg));
  color: var(--layout-fg, inherit);
  font: 600 var(--layout-font-size-xs)/1.35 var(--layout-font-family);
  letter-spacing: .02em;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  opacity: 1;
  touch-action: manipulation;
  transition: background 120ms ease, border-color 120ms ease, box-shadow 120ms ease;
}
.nl-root .nl-single-tab-group-header:hover {
  opacity: 1;
  border-color: var(--nl-group-color, var(--layout-accent));
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 32%, var(--layout-tab-bg));
}
.nl-root .nl-single-tab-group.is-active-path > .nl-single-tab-group-header {
  border-color: var(--nl-group-color, var(--layout-accent));
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 70%, transparent);
}
.nl-root .nl-single-tab-group-header:focus-visible {
  outline: 2px solid var(--layout-accent);
  outline-offset: -2px;
}
.nl-root .nl-single-tab-group-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--nl-group-color, var(--layout-accent));
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 45%, var(--layout-pane-border));
}
.nl-root .nl-single-tab-group-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.35;
  pointer-events: none;
}
.nl-root .nl-single-tab-group-count {
  flex: 0 0 auto;
  min-width: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 18%, transparent);
  font-size: var(--layout-font-size-xs);
  font-weight: 500;
  line-height: 1.35;
  text-align: center;
  opacity: .82;
  pointer-events: none;
}
.nl-root .nl-single-tab-group-chevron {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1em;
  height: 1em;
  font-size: calc(var(--layout-font-size-xs) * 1.25);
  line-height: 1;
  pointer-events: none;
  transition: transform 120ms ease;
}
.nl-root .nl-single-tab-group[data-collapsed="true"] > .nl-single-tab-group-header .nl-single-tab-group-chevron {
  transform: rotate(-90deg);
}
@keyframes nl-single-tab-expand {
  from { opacity: .55; transform: translateY(-2px) scaleX(.97); }
  to { opacity: 1; transform: none; }
}
@keyframes nl-single-tab-collapse {
  from { opacity: .65; transform: scaleX(.97); }
  to { opacity: 1; transform: none; }
}
@keyframes nl-single-tab-chevron-down {
  from { transform: rotate(90deg); }
  to { transform: rotate(0deg); }
}
@keyframes nl-single-tab-chevron-up {
  from { transform: rotate(0deg); }
  to { transform: rotate(-90deg); }
}
.nl-root .nl-single-tab-group[data-single-tab-animate="expand"] > .nl-single-tab-group-members {
  transform-origin: left center;
  animation: nl-single-tab-expand 150ms var(--layout-camera-easing, ease-out);
}
.nl-root .nl-single-tab-group[data-single-tab-animate="collapse"] > .nl-single-tab-proxy {
  animation: nl-single-tab-collapse 140ms var(--layout-camera-easing, ease-out);
}
.nl-root .nl-single-tab-group[data-single-tab-animate="expand"] > .nl-single-tab-group-header .nl-single-tab-group-chevron {
  animation: nl-single-tab-chevron-down 140ms var(--layout-camera-easing, ease-out);
}
.nl-root .nl-single-tab-group[data-single-tab-animate="collapse"] > .nl-single-tab-group-header .nl-single-tab-group-chevron {
  animation: nl-single-tab-chevron-up 140ms var(--layout-camera-easing, ease-out);
}
.nl-root .nl-single-tab-group .nl-pipe-strip-tab:not(.nl-single-tab-group-header) {
  align-self: center;
  height: calc(100% - 4px);
  max-width: 144px;
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  border-radius: calc(var(--layout-radius) * .55);
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 8%, var(--layout-tab-bg));
  font-size: var(--layout-font-size-xs);
  opacity: .78;
}
.nl-root .nl-single-tab-group .nl-pipe-strip-tab:not(.nl-single-tab-group-header):hover {
  opacity: 1;
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 16%, var(--layout-tab-bg));
}
.nl-root .nl-single-tab-group .nl-pipe-strip-tab:not(.nl-single-tab-group-header).is-active {
  opacity: 1;
  color: var(--layout-fg, inherit);
  font-weight: 600;
  border-bottom-color: var(--nl-group-color, var(--layout-accent));
  background: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 22%, var(--layout-tab-active));
}
.nl-root .nl-single-tab-group .nl-single-tab-proxy {
  border-style: dashed;
  border-color: color-mix(in oklab, var(--nl-group-color, var(--layout-accent)) 55%, var(--layout-pane-border));
}
.nl-root .nl-single-tab-leaf.is-active {
  opacity: 1;
  color: var(--layout-pane-header-fg, inherit);
  border-bottom-color: var(--layout-accent);
  background: var(--layout-tab-active);
}
@media (forced-colors: active) {
  .nl-root .nl-drop-indicator,
  .nl-root .nl-drop-indicator::before,
  .nl-root .nl-drop-indicator::after,
  .nl-root .nl-drop-line,
  .nl-root .nl-pipe-strip.is-drop-target {
    forced-color-adjust: none;
    background: Highlight;
    border-color: Highlight;
    box-shadow: 0 0 0 1px CanvasText;
  }
  .nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone,
  .nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part {
    forced-color-adjust: none;
    background: Highlight;
  }
  .nl-root .nl-drop-hint,
  .nl-root .nl-popout-hint {
    forced-color-adjust: none;
    border: 2px solid Highlight;
  }
  .nl-root .nl-pipe-strip-tab.is-active,
  .nl-root .nl-single-tab-group-header {
    border-bottom-color: Highlight;
    border-color: CanvasText;
  }
  .nl-root .nl-pipe-strip-tab:focus-visible,
  .nl-root .nl-single-tab-group-header:focus-visible {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}

/* Insertion line shown while dragging a chip over a strip. */
.nl-root .nl-drop-line {
  position: absolute;
  top: 2px;
  bottom: 1px;
  left: 0;
  width: 2px;
  border-radius: var(--layout-radius);
  background: var(--layout-accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--layout-accent) 22%, transparent);
  pointer-events: none;
  z-index: 4;
  transition: transform 80ms ease-out;
}

/* --- panes -------------------------------------------------------------- */

.nl-root .nl-pane {
  position: absolute;
  top: 0;
  left: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--layout-radius);
  background: var(--layout-pane-bg);
  /* Draw the 1px frame as an inset shadow, not a layout border: core geometry
     reserves the full pane height for content + header and does not include
     border thickness. An actual border eats 2px vertically and clips fit panes. */
  border: 0 solid var(--layout-pane-border);
  box-shadow: inset 0 0 0 1px var(--layout-pane-border);
  transform: translate3d(0, 0, 0);
  transition: transform var(--layout-transition) var(--layout-camera-easing),
    border-color var(--layout-transition) var(--layout-camera-easing),
    box-shadow var(--layout-transition) var(--layout-camera-easing);
  will-change: transform;
}
.nl-root .nl-pane:focus-visible { outline: 2px solid var(--layout-accent); outline-offset: -2px; }
/* Active pane: niri-style thick solid accent border around the pane (no
   corner mark, no separate amber hue). Keep the 1px inset frame + outer ring. */
.nl-root .nl-pane.is-active {
  border-color: var(--layout-accent);
  box-shadow: 0 0 0 var(--layout-active-border-width, 3px) var(--layout-accent);
  z-index: 2;
}
/* Paint the inner active frame above pane children (title bar included) so the
   header never covers the active border; the outer ring stays on the pane. */
.nl-root .nl-pane.is-active::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 5;
  pointer-events: none;
  box-sizing: border-box;
  border: 1px solid var(--layout-accent);
  border-radius: var(--layout-radius);
  transition: border-color var(--layout-transition) var(--layout-camera-easing);
}
/* Runtime exclusive input: active pane border uses the dedicated configurable
   token, transitioning smoothly when CSS motion is enabled. */
.nl-root[data-input-exclusive="true"] .nl-pane.is-active {
  border-color: var(--layout-exclusive-color);
  box-shadow: 0 0 0 var(--layout-active-border-width, 3px) var(--layout-exclusive-color);
}
.nl-root[data-input-exclusive="true"] .nl-pane.is-active::before {
  border-color: var(--layout-exclusive-color);
}
.nl-root .nl-pane.is-active:focus-visible { outline: 0; }
/* Edge hover / drag highlight overlays (inside the parent pipe track):
   - resize pair: peer node gets dashed rounded bbox; active side is its solid
     active border (or a solid pipe bbox when the active pane lives in a pipe);
   - extend when active pane is elsewhere: gradient dashed overlay fading in
     toward the active side (0–50% transparent → visible at 50% opacity). */
/* Edge hover / drag highlight (CSS-only on the real node, so it follows
   scroll, resize previews, expand/fill and transitions):
   - peer / resize side: rounded dashed outline;
   - active/adjust side: same rounded dashed primitive with a directional
     mask fading from transparent 0–50% to visible at the active side. */
.nl-root .nl-pane.is-edge-target::after,
.nl-root .nl-pipe.is-edge-target::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 6;
  box-sizing: border-box;
  pointer-events: none;
  border: 2px dashed var(--layout-resize-border-color);
  border-radius: var(--layout-radius);
  opacity: .82;
}
.nl-root .nl-pane.is-edge-target.is-edge-fade::after,
.nl-root .nl-pipe.is-edge-target.is-edge-fade::after {
  border-color: color-mix(in oklab, var(--layout-accent) 72%, transparent);
  opacity: .5;
}
.nl-root .nl-pane.is-edge-target[data-edge-dir="right"]::after,
.nl-root .nl-pipe.is-edge-target[data-edge-dir="right"]::after {
  -webkit-mask-image: linear-gradient(to right, transparent 0 50%, oklch(0 0 0) 100%);
  mask-image: linear-gradient(to right, transparent 0 50%, oklch(0 0 0) 100%);
}
.nl-root .nl-pane.is-edge-target[data-edge-dir="left"]::after,
.nl-root .nl-pipe.is-edge-target[data-edge-dir="left"]::after {
  -webkit-mask-image: linear-gradient(to left, transparent 0 50%, oklch(0 0 0) 100%);
  mask-image: linear-gradient(to left, transparent 0 50%, oklch(0 0 0) 100%);
}
.nl-root .nl-pane.is-edge-target[data-edge-dir="down"]::after,
.nl-root .nl-pipe.is-edge-target[data-edge-dir="down"]::after {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0 50%, oklch(0 0 0) 100%);
  mask-image: linear-gradient(to bottom, transparent 0 50%, oklch(0 0 0) 100%);
}
.nl-root .nl-pane.is-edge-target[data-edge-dir="up"]::after,
.nl-root .nl-pipe.is-edge-target[data-edge-dir="up"]::after {
  -webkit-mask-image: linear-gradient(to top, transparent 0 50%, oklch(0 0 0) 100%);
  mask-image: linear-gradient(to top, transparent 0 50%, oklch(0 0 0) 100%);
}

/* Connected resizePair bbox: the two adjacent nodes join into one outer
   rounded dashed frame. Each pseudo extends half the shared gap toward the
   other and drops the shared border, keeping vertical/horizontal sides
   continuous without JS geometry overlays. */
.nl-root[data-edge-mode="split"][data-edge-axis="y"] .nl-pane.is-edge-pair[data-edge-side="trailing"]::after,
.nl-root[data-edge-mode="split"][data-edge-axis="y"] .nl-pipe.is-edge-pair[data-edge-side="trailing"]::after {
  inset: 0 0 calc(var(--_nl-edge-pair-gap, 0px) / -2) 0;
  border-width: 2px 2px 0 2px;
  border-radius: var(--layout-radius) var(--layout-radius) 0 0;
}
.nl-root[data-edge-mode="split"][data-edge-axis="y"] .nl-pane.is-edge-pair[data-edge-side="leading"]::after,
.nl-root[data-edge-mode="split"][data-edge-axis="y"] .nl-pipe.is-edge-pair[data-edge-side="leading"]::after {
  inset: calc(var(--_nl-edge-pair-gap, 0px) / -2) 0 0 0;
  border-width: 0 2px 2px 2px;
  border-radius: 0 0 var(--layout-radius) var(--layout-radius);
}
.nl-root[data-edge-mode="split"][data-edge-axis="x"] .nl-pane.is-edge-pair[data-edge-side="trailing"]::after,
.nl-root[data-edge-mode="split"][data-edge-axis="x"] .nl-pipe.is-edge-pair[data-edge-side="trailing"]::after {
  inset: 0 calc(var(--_nl-edge-pair-gap, 0px) / -2) 0 0;
  border-width: 2px 0 2px 2px;
  border-radius: var(--layout-radius) 0 0 var(--layout-radius);
}
.nl-root[data-edge-mode="split"][data-edge-axis="x"] .nl-pane.is-edge-pair[data-edge-side="leading"]::after,
.nl-root[data-edge-mode="split"][data-edge-axis="x"] .nl-pipe.is-edge-pair[data-edge-side="leading"]::after {
  inset: 0 0 0 calc(var(--_nl-edge-pair-gap, 0px) / -2);
  border-width: 2px 2px 2px 0;
  border-radius: 0 var(--layout-radius) var(--layout-radius) 0;
}

.nl-root .nl-pane-body {
  order: 1;
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  overflow: hidden;
}
.nl-root .nl-pane-content { min-height: 0; position: relative; }

/* Pane titles are bottom aligned: the header is the last flex item. */
.nl-root .nl-pane-header {
  order: 2;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--layout-ui-gap);
  height: var(--layout-header-size);
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--layout-pane-header-fg);
  background: var(--layout-pane-header-bg);
  border-top: 1px solid var(--layout-pane-border);
  cursor: grab;
  user-select: none;
  touch-action: none;
  container-type: inline-size;
  container-name: nl-pane-header;
}
.nl-root .nl-pane-title {
  order: 1;
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .75);
  overflow: hidden;
  white-space: nowrap;
  text-transform: none;
  /* Named inline-size container: host controls mounted in a custom title can
     respond with @container queries (e.g. the shell toolbar drops its select
     and switches to icon buttons before Run/Clear could be clipped). */
  container-type: inline-size;
  container-name: nl-pane-title;
}
.nl-root .nl-pane-title-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* Dedicated host slot: renderPaneTitle / titleSlot children live here instead
   of mixing with the default text. It is a drag handle (data-drag-handle) and
   takes the full title row whenever it has content; interactive descendants
   still opt out of drags via isInteractiveTarget / [data-no-drag]. */
.nl-root .nl-pane-title-slot {
  display: none;
  flex: 1 1 0;
  align-items: center;
  justify-content: flex-end;
  gap: calc(var(--layout-ui-gap) * .75);
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
}
.nl-root .nl-pane-title-slot:not(:empty) { display: flex; }
.nl-root .nl-pane-title:has(> .nl-pane-title-slot:not(:empty)) > .nl-pane-title-text,
.nl-root .nl-pane-title[data-custom-title="true"] > .nl-pane-title-text {
  display: none;
}
.nl-root .nl-pane-title-slot > * { min-width: 0; }
.nl-root .nl-pane.is-active .nl-pane-title { color: var(--layout-accent); }
/* Keep the size tail left of the action slot so a host-supplied close
   button (renderPaneActions) sits at the bottom-right corner. */
.nl-root .nl-pane-header-actions {
  order: 3;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}
.nl-root .nl-pane-header-actions:empty { display: none; }
.nl-root .nl-pane-header-actions > button,
.nl-root .nl-pane-header-actions > a {
  min-height: calc(var(--layout-control-size) - 8px);
  padding: 0 8px;
  border-radius: var(--layout-radius);
  border: 1px solid var(--layout-pane-border);
  background: var(--layout-pane-bg);
  color: var(--layout-pane-header-fg);
  font: inherit;
  cursor: pointer;
}
.nl-root .nl-pane.is-drag-source { opacity: .4; }
.nl-root .nl-pane-header-tail {
  order: 2;
  margin-left: auto;
  display: none;
  align-items: center;
  gap: var(--layout-ui-gap);
  font-size: var(--layout-font-size-xs);
  opacity: .55;
  font-variant-numeric: tabular-nums;
}

/* In-pane resize crosshair + live dimension pills (replaces header-tail text). */
.nl-root .nl-pane-resize-crosshair {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 4;
  display: none;
  overflow: hidden;
}
.nl-root.is-resizing .nl-pane-resize-crosshair { display: block; }
.nl-root .nl-resize-axis-x {
  position: absolute;
  left: 6px;
  right: 6px;
  top: 50%;
  height: 1px;
  box-sizing: border-box;
  transform: translateY(-50%);
  border-top: 1px dashed color-mix(in oklab, var(--layout-accent) 68%, transparent);
}
.nl-root .nl-resize-axis-x::before,
.nl-root .nl-resize-axis-x::after {
  content: "";
  position: absolute;
  top: -4px;
  width: 1px;
  height: 8px;
  background: color-mix(in oklab, var(--layout-accent) 68%, transparent);
}
.nl-root .nl-resize-axis-x::before { left: 0; }
.nl-root .nl-resize-axis-x::after { right: 0; }
.nl-root .nl-resize-axis-y {
  position: absolute;
  left: 50%;
  top: 6px;
  bottom: 6px;
  width: 1px;
  box-sizing: border-box;
  transform: translateX(-50%);
  border-left: 1px dashed color-mix(in oklab, var(--layout-accent) 68%, transparent);
}
.nl-root .nl-resize-axis-y::before,
.nl-root .nl-resize-axis-y::after {
  content: "";
  position: absolute;
  left: -4px;
  width: 8px;
  height: 1px;
  background: color-mix(in oklab, var(--layout-accent) 68%, transparent);
}
.nl-root .nl-resize-axis-y::before { top: 0; }
.nl-root .nl-resize-axis-y::after { bottom: 0; }
.nl-root .nl-resize-axis-x > .nl-resize-dim {
  position: absolute;
  left: 25%;
  top: -12px;
  transform: translate(-50%, -50%);
}
.nl-root .nl-resize-axis-y > .nl-resize-dim {
  position: absolute;
  top: 28%;
  left: 10px;
  transform: translateY(-50%);
}
.nl-root .nl-resize-dim {
  display: inline-block;
  font: 600 var(--layout-font-size-xs)/1.2 var(--layout-font-family);
  font-variant-numeric: tabular-nums;
  padding: 2px 6px;
  border-radius: 999px;
  background: color-mix(in oklab, var(--layout-pane-bg) 90%, transparent);
  border: 1px solid color-mix(in oklab, var(--layout-accent) 55%, var(--layout-pane-border));
  color: var(--layout-fg);
  white-space: nowrap;
}
.nl-root .nl-resize-crosshair-center {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 9px;
  height: 9px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 1px solid color-mix(in oklab, var(--layout-accent) 72%, transparent);
  background: color-mix(in oklab, var(--layout-accent) 18%, transparent);
}
/* Pane title bars follow the active layer root pipe's tab strip edge. */
.nl-root[data-root-strip-position="bottom"] .nl-pane { flex-direction: column; }
.nl-root[data-root-strip-position="bottom"] .nl-pane-body { order: 1; }
.nl-root[data-root-strip-position="bottom"] .nl-pane-header {
  order: 2;
  border-top: 1px solid var(--layout-pane-border);
  border-bottom: 0;
}
.nl-root[data-root-strip-position="top"] .nl-pane { flex-direction: column; }
.nl-root[data-root-strip-position="top"] .nl-pane-body { order: 2; }
.nl-root[data-root-strip-position="top"] .nl-pane-header {
  order: 1;
  border-top: 0;
  border-bottom: 1px solid var(--layout-pane-border);
}
.nl-root[data-root-strip-position="left"] .nl-pane,
.nl-root[data-root-strip-position="right"] .nl-pane {
  flex-direction: row;
}
.nl-root[data-root-strip-position="left"] .nl-pane-body { order: 2; }
.nl-root[data-root-strip-position="right"] .nl-pane-body { order: 1; }
.nl-root[data-root-strip-position="left"] .nl-pane-header,
.nl-root[data-root-strip-position="right"] .nl-pane-header {
  width: var(--layout-header-size);
  height: auto;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: calc(var(--layout-ui-gap) * .6);
  padding: calc(var(--layout-ui-gap) + 2px) 0;
  border-top: 0;
  border-bottom: 0;
  container-type: normal;
  container-name: none;
}
.nl-root[data-root-strip-position="left"] .nl-pane-header {
  order: 1;
  border-right: 1px solid var(--layout-pane-border);
}
.nl-root[data-root-strip-position="right"] .nl-pane-header {
  order: 2;
  border-left: 1px solid var(--layout-pane-border);
}
.nl-root[data-root-strip-position="left"] .nl-pane-title,
.nl-root[data-root-strip-position="right"] .nl-pane-title {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  min-height: 0;
  justify-content: flex-start;
  writing-mode: vertical-rl;
  text-orientation: mixed;
}
.nl-root[data-root-strip-position="left"] .nl-pane-header-actions,
.nl-root[data-root-strip-position="right"] .nl-pane-header-actions {
  flex-direction: column;
}
.nl-root[data-root-strip-position="left"] .nl-pane-header-tail,
.nl-root[data-root-strip-position="right"] .nl-pane-header-tail {
  margin-left: 0;
}

/* --- resize handles ----------------------------------------------------- */

.nl-root .nl-splitter {
  position: absolute;
  z-index: 3;
  touch-action: none;
}
.nl-root .nl-splitter[data-axis="x"] {
  width: var(--layout-edge-hit-size);
  cursor: col-resize;
}
.nl-root .nl-splitter[data-axis="y"] {
  height: var(--layout-edge-hit-size);
  cursor: row-resize;
}
/* Trailing edges have no neighbour on the far side, so their hit-box sits
   only half-depth inside the last child (same inward reach as interior edges). */
.nl-root .nl-splitter[data-trailing="true"][data-axis="x"] {
  width: calc(var(--layout-edge-hit-size) / 2);
}
.nl-root .nl-splitter[data-trailing="true"][data-axis="y"] {
  height: calc(var(--layout-edge-hit-size) / 2);
}
/* Cross-axis edge (bottom of x-flow children / right of y-flow children): a
   slimmer band centered on the boundary so it sits over the title bar without
   swallowing header clicks/buttons. */
.nl-root .nl-splitter[data-resize-field="crossSize"][data-axis="x"] {
  width: calc(var(--layout-edge-hit-size) * .5);
}
.nl-root .nl-splitter[data-resize-field="crossSize"][data-axis="y"] {
  height: calc(var(--layout-edge-hit-size) * .5);
}
.nl-root .nl-splitter::after {
  content: "";
  position: absolute;
  border-radius: var(--layout-radius);
  pointer-events: none;
  background: var(--layout-splitter-color);
  opacity: var(--layout-splitter-opacity);
  transition: opacity 120ms ease, background 120ms ease;
}
/* Keep the opt-in visual bar thin/centered even though the hit-box grows. */
.nl-root .nl-splitter[data-axis="x"]::after {
  top: 12%;
  bottom: 12%;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
}
.nl-root .nl-splitter[data-axis="y"]::after {
  left: 12%;
  right: 12%;
  top: 50%;
  height: 2px;
  transform: translateY(-50%);
}
/* Resize mode: both neighbours change; accent bar marks the mode when shown. */
.nl-root .nl-splitter[data-resize-mode="split"]::after {
  background: color-mix(in oklab, var(--layout-accent) 55%, transparent);
}
.nl-root .nl-splitter.is-resizing::after,
.nl-root .nl-splitter:hover::after {
  background: var(--layout-splitter-active-color);
}
.nl-root[data-splitters="visible"] .nl-pipe:hover .nl-splitter::after { opacity: .85; }
.nl-root[data-splitters="visible"] .nl-splitter.is-resizing::after,
.nl-root[data-splitters="visible"] .nl-splitter:hover::after { opacity: 1; }

/* Diagonal corner drag cursor: JS marks the corner under a mouse hover; the
   modifier overrides explicit child cursors (splitter/header/buttons) while
   the pointer is in a pane/pipe corner hit zone. */
.nl-root[data-corner-cursor="nwse"],
.nl-root[data-corner-cursor="nwse"] * { cursor: nwse-resize !important; }
.nl-root[data-corner-cursor="nesw"],
.nl-root[data-corner-cursor="nesw"] * { cursor: nesw-resize !important; }

/* --- pipe settings tab --------------------------------------------------- */

.nl-root .nl-pipe.is-settings-open > .nl-pipe-body { display: none; }
.nl-root .nl-pipe-strip.is-settings-open .nl-pipe-strip-tab.is-active {
  color: inherit;
  background: var(--layout-tab-bg);
  border-bottom-color: transparent;
  opacity: .64;
}
.nl-root .nl-pipe.is-settings-open { justify-content: flex-end; }
/* Left strips anchor the settings panel on the left; right/top/bottom keep the
   panel packed against its strip. */
.nl-root .nl-pipe.is-settings-open[data-strip-position="left"] { justify-content: flex-start; }
.nl-root .nl-pipe-settings {
  order: 1;
  flex: 0 1 auto;
  min-width: 0;
  min-height: 0;
  max-height: calc(100% - var(--layout-header-size));
  margin-top: auto;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--layout-pane-bg);
  color: inherit;
  font: 500 var(--layout-font-size)/1.45 var(--layout-font-family);
  touch-action: pan-y;
}
/* Settings content is an embedded stage pipe wrapping a centered inner
   vertical (flowAxis: "y") tabs pipe whose sections are protected runtime panes
   sized to fit their content. The inner pipe defaults to 50% width so long
   text stays readable on wide screens, stays centered, and can be resized via
   its left/right edge handles (double-click resets to 50%). */
.nl-root .nl-pipe.nl-pipe-settings-embed {
  position: relative;
  inset: auto;
  top: auto;
  left: auto;
  flex: 0 1 auto;
  width: 100%;
  height: auto;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  transform: none;
  contain: none;
  overflow: hidden;
  border-radius: 0;
  background: transparent;
  display: flex;
  flex-direction: column;
}
.nl-root .nl-pipe-settings-embed > .nl-pipe-body {
  flex: 0 1 auto;
  min-height: 0;
  overflow: hidden;
  background: transparent;
  display: flex;
  justify-content: center;
}
.nl-root .nl-pipe-settings-embed > .nl-pipe-body > .nl-pipe-track {
  width: 100%;
  min-height: 0;
  margin: 0;
  display: flex;
  justify-content: center;
}
.nl-root .nl-settings-inner-wrap {
  position: relative;
  flex: 0 1 auto;
  width: var(--nl-settings-width, 720px);
  min-width: 0;
  max-width: 100%;
  min-height: 0;
  max-height: 100%;
  display: flex;
  justify-content: center;
}
/* Real nested LayoutDoc mount used by the protected settings pipe. */
.nl-root .nl-settings-mount {
  position: relative;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  min-height: 0;
  overflow: hidden;
  display: block;
  background: transparent;
  outline: none;
  isolation: isolate;
}
.nl-root .nl-settings-mount > .nl-background,
.nl-root .nl-settings-mount > .nl-live-region { display: none; }
.nl-root .nl-settings-mount > .nl-canvas {
  position: absolute;
  inset: 0;
  overflow: visible;
  pointer-events: none;
  transform: none !important;
}
.nl-root .nl-settings-mount .nl-settings-layer {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: transparent;
  pointer-events: auto;
}
/* Nested settings panes are positioned by real geometry; never animate
   measurement/splitter/reorder transforms (tests and readability need stable
   coordinates within the same frame). */
.nl-root .nl-settings-mount,
.nl-root .nl-settings-mount .nl-canvas,
.nl-root .nl-settings-mount .nl-settings-layer,
.nl-root .nl-settings-mount .nl-layer,
.nl-root .nl-settings-mount .nl-pipe,
.nl-root .nl-settings-mount .nl-pane,
.nl-root .nl-settings-mount .nl-splitter {
  transition: none !important;
  animation: none !important;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe {
  position: relative;
  inset: auto;
  top: auto;
  left: auto;
  max-height: 100%;
  min-width: 0;
  min-height: 0;
  contain: none;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-pane-bg);
}
.nl-root .nl-pipe-settings-pipe > .nl-pipe-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  background: var(--layout-pane-bg);
}
.nl-root .nl-pipe-settings-pipe > .nl-pipe-body > .nl-pipe-track {
  min-height: 0;
  box-sizing: border-box;
}
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip {
  flex: 0 0 auto;
  border-radius: 0 0 var(--layout-radius) var(--layout-radius);
}
/* Settings tabs follow the configured pipe's stripPosition (top/left/right,
   not just bottom). The embedded pipe always stacks its content vertically;
   only the tab strip edge moves. */
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="top"] > .nl-pipe-strip {
  order: 1;
  border-top: 0;
  border-bottom: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius) var(--layout-radius) 0 0;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="top"] > .nl-pipe-body {
  order: 2;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"],
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] {
  flex-direction: row;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-strip,
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-strip {
  width: var(--layout-header-size);
  height: auto;
  flex-direction: column;
  border-top: 0;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-strip {
  order: 1;
  border-right: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius) 0 0 var(--layout-radius);
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-strip {
  order: 2;
  border-left: 1px solid var(--layout-pane-border);
  border-radius: 0 var(--layout-radius) var(--layout-radius) 0;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-body,
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-body {
  min-width: 0;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-body {
  order: 2;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-body {
  order: 1;
}
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-strip > .nl-settings-reset-all,
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="left"] > .nl-pipe-strip > .nl-settings-root-link,
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-strip > .nl-settings-reset-all,
.nl-root .nl-pipe.nl-pipe-settings-pipe[data-strip-position="right"] > .nl-pipe-strip > .nl-settings-root-link {
  align-self: stretch;
  width: auto;
  height: auto;
  min-height: calc(var(--layout-control-size) - 8px);
  margin: 4px 2px 4px;
  padding: 6px 2px;
  writing-mode: vertical-rl;
  text-orientation: mixed;
}
.nl-root .nl-settings-width-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: var(--layout-edge-hit-size);
  z-index: 5;
  cursor: col-resize;
  touch-action: none;
}
.nl-root .nl-settings-width-handle[data-settings-width-handle="left"] {
  left: calc(var(--layout-edge-hit-size) / -2);
}
.nl-root .nl-settings-width-handle[data-settings-width-handle="right"] {
  right: calc(var(--layout-edge-hit-size) / -2);
}
.nl-root .nl-settings-width-handle::after {
  content: "";
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 50%;
  width: 2px;
  transform: translateX(-50%);
  border-radius: var(--layout-radius);
  background: var(--layout-splitter-color);
  opacity: var(--layout-splitter-opacity, 0);
  transition: opacity 120ms ease, background 120ms ease;
}
.nl-root .nl-settings-width-handle:hover::after,
.nl-root .nl-settings-width-handle.is-resizing::after {
  opacity: 1;
  background: var(--layout-splitter-active-color);
}
.nl-root .nl-pipe-settings-embed.is-settings-width-resizing { user-select: none; cursor: col-resize; }
.nl-root .nl-settings-pane {
  min-height: 0;
  overflow: visible;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}
.nl-root .nl-settings-pane > .nl-pane-body {
  flex: 0 0 auto;
  overflow: visible;
}
/* Explicitly resized settings pane: its own body scrolls inside the fixed
   height; the outer settings pipe body also scrolls the stack. */
.nl-root .nl-settings-pane[data-settings-resized="true"] { overflow: hidden; }
.nl-root .nl-settings-pane[data-settings-resized="true"] > .nl-pane-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
}
.nl-root .nl-settings-pane > .nl-pane-header {
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.nl-root .nl-pipe-settings-embed.is-settings-reordering { user-select: none; cursor: grabbing; }
.nl-root .nl-settings-pane > .nl-pane-header .nl-pane-title { color: inherit; }
.nl-root .nl-settings-pane.is-settings-focus > .nl-pane-header .nl-pane-title { color: var(--layout-accent); }
/* Reorder drop markers use native box-shadow (no JS geometry). */
.nl-root .nl-settings-pane[data-settings-drop="before"] { box-shadow: inset 0 2px 0 var(--layout-accent); }
.nl-root .nl-settings-pane[data-settings-drop="after"] { box-shadow: inset 0 -2px 0 var(--layout-accent); }
.nl-root .nl-settings-pane.is-settings-drag-source,
.nl-root .nl-settings-embed-tab.is-settings-drag-source { opacity: .32; }
.nl-root .nl-splitter.nl-settings-splitter {
  cursor: row-resize;
  touch-action: none;
}
.nl-root .nl-settings-splitter::after {
  content: "";
  position: absolute;
  left: 12%;
  right: 12%;
  top: 50%;
  height: 2px;
  transform: translateY(-50%);
  border-radius: var(--layout-radius);
  background: var(--layout-splitter-color);
  opacity: var(--layout-splitter-opacity, 0);
  transition: opacity 120ms ease, background 120ms ease;
}
.nl-root .nl-settings-splitter:hover::after,
.nl-root .nl-settings-splitter.is-resizing::after {
  opacity: 1;
  background: var(--layout-splitter-active-color);
}
.nl-root .nl-settings-pane .nl-pane-content { overflow: visible; min-height: 0; }
.nl-root .nl-settings-pane .nl-pipe-settings-panel {
  display: flex;
  flex-direction: column;
  gap: var(--layout-ui-gap);
  min-height: 0;
  box-sizing: border-box;
  padding: var(--layout-padding);
  font: 500 var(--layout-font-size)/1.45 var(--layout-font-family);
}
.nl-root .nl-pipe-settings-preferences {
  display: flex;
  flex-direction: column;
  gap: var(--layout-ui-gap);
  min-width: 0;
}
.nl-root .nl-settings-embed-tab { cursor: pointer; }
/* Non-root settings jump-to-root button: compact outline button matching the
   JS shell Clear button (no UA link blue/underline even before CSS loads). */
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-reset-all,
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link {
  appearance: none;
  flex: 0 0 auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: calc(var(--layout-control-size) - 8px);
  margin: 0 4px 0 auto;
  padding: 0 7px;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: var(--layout-fg);
  font: 500 var(--layout-font-size-xs)/1 var(--layout-font-family);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition: border-color 120ms ease;
}
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-reset-all:hover,
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link:hover {
  border-color: var(--layout-accent);
}
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-reset-all:focus-visible,
.nl-root .nl-pipe-settings-pipe > .nl-pipe-strip > .nl-settings-root-link:focus-visible {
  outline: 2px solid var(--layout-accent);
  outline-offset: 1px;
}
.nl-root .nl-pipe-settings-form {
  display: flex;
  flex-direction: column;
  gap: calc(var(--layout-ui-gap) * .8);
  min-width: 0;
}
.nl-root .nl-pipe-settings-field {
  display: flex;
  flex-direction: column;
  gap: calc(var(--layout-ui-gap) * .6);
  min-width: 0;
  font-size: var(--layout-font-size);
}
.nl-root .nl-pipe-settings-field-label {
  opacity: .7;
  font-weight: 500;
  line-height: 1.35;
}.nl-root .nl-pipe-settings-field-label {
  opacity: .7;
  font-weight: 500;
  line-height: 1.35;
}
.nl-root .nl-pipe-settings-radio-group {
  display: flex;
  flex-wrap: wrap;
  gap: calc(var(--layout-ui-gap) * .65);
  min-width: 0;
}
.nl-root .nl-pipe-settings-pane-types {
  flex-direction: column;
  align-items: flex-start;
}
.nl-root .nl-pipe-settings-pane-types > .nl-pipe-settings-radio-row {
  flex-wrap: wrap;
  max-width: 100%;
}
.nl-root .nl-pipe-settings-radio-row {
  display: flex;
  flex-wrap: wrap;
  gap: calc(var(--layout-ui-gap) * .65);
  min-width: 0;
}
.nl-root .nl-pipe-settings-check-field {
  flex-direction: row;
  flex-wrap: wrap;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .65);
}
.nl-root .nl-pipe-settings-check-row {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .55);
  min-height: var(--layout-control-size);
  min-width: 0;
  cursor: pointer;
  user-select: none;
}
.nl-root .nl-pipe-settings-check-row .nl-pipe-settings-field-label {
  opacity: .85;
}
.nl-root .nl-pipe-settings-reset-trait {
  appearance: none;
  flex: 0 0 auto;
  min-height: calc(var(--layout-control-size) * .75);
  padding: 0 calc(var(--layout-ui-gap) * .8);
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  font: 500 var(--layout-font-size-xs)/1.35 var(--layout-font-family);
  cursor: pointer;
  white-space: nowrap;
}
.nl-root .nl-pipe-settings-reset-trait:hover,
.nl-root .nl-pipe-settings-reset-trait:focus-visible {
  border-color: color-mix(in oklab, var(--layout-accent) 55%, var(--layout-pane-border));
  background: var(--layout-tab-active);
  outline: none;
}
.nl-root .nl-pipe-settings-radio {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .55);
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 4px);
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  font: 500 var(--layout-font-size)/1.35 var(--layout-font-family);
  cursor: pointer;
  user-select: none;
  transition: border-color 120ms ease, background 120ms ease;
}
.nl-root .nl-pipe-settings-radio:hover {
  border-color: color-mix(in oklab, var(--layout-accent) 55%, var(--layout-pane-border));
  background: var(--layout-tab-active);
}
.nl-root .nl-pipe-settings-radio:has(.nl-pipe-settings-radio-input:checked) {
  border-color: var(--layout-accent);
  background: color-mix(in oklab, var(--layout-accent) 14%, var(--layout-tab-bg));
  color: var(--layout-accent);
}
.nl-root .nl-pipe-settings-radio:has(.nl-pipe-settings-radio-input:focus-visible) {
  outline: 2px solid var(--layout-accent);
  outline-offset: 1px;
}
.nl-root .nl-pipe-settings-radio-input {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--layout-accent);
  cursor: pointer;
}
.nl-root .nl-pipe-settings-radio-text {
  white-space: nowrap;
  line-height: 1.35;
}
.nl-root .nl-pipe-settings-field-row {
  display: flex;
  align-items: stretch;
  gap: calc(var(--layout-ui-gap) * .6);
  min-width: 0;
}
.nl-root .nl-pipe-settings-field-row .nl-pipe-settings-field-control {
  flex: 0 0 96px;
  width: 96px;
}
.nl-root .nl-settings-detector {
  appearance: none;
  flex: 1 1 auto;
  min-width: 0;
  min-height: var(--layout-control-size);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 1px;
  padding: 2px calc(var(--layout-ui-gap) + 4px);
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  text-align: left;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  transition: border-color 120ms ease, background 120ms ease;
}
.nl-root .nl-settings-detector:hover,
.nl-root .nl-settings-detector:focus-visible {
  outline: none;
  border-color: color-mix(in oklab, var(--layout-accent) 60%, var(--layout-pane-border));
}
.nl-root .nl-settings-detector.is-recorded {
  border-color: var(--layout-accent);
  background: color-mix(in oklab, var(--layout-accent) 12%, var(--layout-tab-bg));
}
.nl-root .nl-settings-detector-label {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-root .nl-settings-detector-meta {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: .62;
  font-size: var(--layout-font-size-xs);
  font-weight: 400;
}
.nl-root .nl-pipe-settings-field-control {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  font: 500 var(--layout-font-size)/1.35 var(--layout-font-family);
}
.nl-root .nl-pipe-settings-field-control:focus-visible {
  outline: none;
  border-color: var(--layout-accent);
  box-shadow: 0 0 0 1px var(--layout-accent);
}
.nl-root .nl-pipe-settings-field[data-fill-inactive="true"] .nl-pipe-settings-field-label,
.nl-root .nl-pipe-settings-field[data-fill-inactive="true"] .nl-pipe-settings-field-control {
  opacity: .55;
}
.nl-root .nl-pipe-settings-fill-none[aria-pressed="true"] {
  border-color: var(--layout-accent);
  box-shadow: inset 0 0 0 1px var(--layout-accent);
}
.nl-root .nl-pipe-settings-fill-none {
  white-space: nowrap;
}
.nl-root .nl-pipe-settings-equalize-row {
  flex-direction: row;
  align-items: center;
}
.nl-root .nl-pipe-settings-note {
  margin: 0;
  font-size: var(--layout-font-size-xs);
  line-height: 1.45;
  opacity: .65;
}
.nl-root .nl-pipe-settings-select {
  appearance: auto;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  font: 500 var(--layout-font-size)/1.35 var(--layout-font-family);
  cursor: pointer;
}
.nl-root .nl-pipe-settings-select:hover,
.nl-root .nl-pipe-settings-select:focus-visible {
  border-color: color-mix(in oklab, var(--layout-accent) 60%, var(--layout-pane-border));
  background: var(--layout-tab-active);
  outline: none;
}
.nl-root .nl-pipe-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.nl-root .nl-pipe-settings-title-wrap { display: flex; align-items: baseline; gap: var(--layout-ui-gap); min-width: 0; }
.nl-root .nl-pipe-settings-title {
  font-size: var(--layout-font-size);
  letter-spacing: .02em;
  color: var(--nl-group-color, var(--layout-accent));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-root .nl-pipe-settings-count { opacity: .55; font-size: var(--layout-font-size-xs); white-space: nowrap; }
.nl-root .nl-pipe-settings-head-actions { display: flex; flex-wrap: wrap; gap: calc(var(--layout-ui-gap) * .65); }
.nl-root .nl-pipe-settings-actions {
  display: flex;
  flex-wrap: wrap;
  gap: calc(var(--layout-ui-gap) * .65);
  padding-bottom: calc(var(--layout-ui-gap) * .8);
  border-bottom: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe-settings-actions .nl-pipe-settings-btn {
  font-size: var(--layout-font-size-sm);
  letter-spacing: .02em;
}
.nl-root .nl-pipe-settings-btn,
.nl-root .nl-pipe-settings-focus,
.nl-root .nl-pipe-settings-close {
  appearance: none;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 4px);
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.nl-root .nl-pipe-settings-btn:hover:not(:disabled),
.nl-root .nl-pipe-settings-focus:hover,
.nl-root .nl-pipe-settings-close:hover {
  border-color: color-mix(in oklab, var(--layout-accent) 60%, var(--layout-pane-border));
  background: var(--layout-tab-active);
}
.nl-root .nl-pipe-settings-btn[aria-pressed="true"] {
  border-color: var(--layout-accent);
  background: color-mix(in oklab, var(--layout-accent) 14%, var(--layout-tab-bg));
}
.nl-root .nl-pipe-settings-btn:disabled { opacity: .35; cursor: default; }
.nl-root .nl-pipe-settings-list {
  display: flex;
  flex-direction: column;
  gap: calc(var(--layout-ui-gap) * .5);
  min-height: 0;
  overflow: visible;
}
.nl-root .nl-pipe-settings-row {
  display: flex;
  align-items: center;
  min-height: var(--layout-control-size);
  gap: var(--layout-ui-gap);
  padding: 0 calc(var(--layout-ui-gap) * .75);
  border-radius: var(--layout-radius);
  background: color-mix(in oklab, currentColor 4%, transparent);
  border: 1px solid transparent;
}
.nl-root .nl-pipe-settings-row.is-active {
  border-color: color-mix(in oklab, var(--layout-accent) 45%, transparent);
  background: color-mix(in oklab, var(--layout-accent) 10%, transparent);
}
.nl-root .nl-pipe-settings-row.is-active {
  border-color: color-mix(in oklab, var(--layout-accent) 45%, transparent);
  background: color-mix(in oklab, var(--layout-accent) 10%, transparent);
}
.nl-root .nl-pipe-settings-tree-row {
  padding-left: calc(
    calc(var(--layout-ui-gap) * .75) +
    var(--_nl-settings-tree-depth, 0) * calc(var(--layout-ui-gap) + 8px)
  );
}
.nl-root .nl-pipe-settings-tree-row.is-active-path {
  border-left-color: color-mix(in oklab, var(--layout-accent) 60%, transparent);
}
.nl-root .nl-pipe-settings-tree-toggle,
.nl-root .nl-pipe-settings-open-pipe {
  appearance: none;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--layout-control-size);
  min-width: var(--layout-control-size);
  height: var(--layout-control-size);
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--layout-radius);
  background: transparent;
  color: inherit;
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  cursor: pointer;
}
.nl-root .nl-pipe-settings-open-pipe {
  width: auto;
  min-width: calc(var(--layout-control-size) + 2px);
  padding: 0 4px;
}
.nl-root .nl-icon-gear {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  font-size: calc(var(--layout-font-size) * 1.35);
  min-width: 15px;
  min-height: 15px;
  line-height: 1;
  font-style: normal;
  overflow: visible;
  pointer-events: none;
}
.nl-root .nl-pipe-settings-tree-toggle {
  font: 700 calc(var(--layout-font-size) * 1.55)/1 var(--layout-font-family);
  line-height: 1;
}
.nl-root .nl-pipe-settings-tree-toggle:hover,
.nl-root .nl-pipe-settings-open-pipe:hover {
  border-color: color-mix(in oklab, var(--layout-accent) 60%, var(--layout-pane-border));
  background: var(--layout-tab-active);
}
.nl-root .nl-pipe-settings-tree-spacer {
  flex: 0 0 var(--layout-control-size);
  width: var(--layout-control-size);
}
.nl-root .nl-pipe-settings-check { flex: 0 0 auto; margin: 0; accent-color: var(--layout-accent); }
.nl-root .nl-pipe-settings-badge {
  flex: 0 0 auto;
  padding: 1px 4px;
  border-radius: var(--layout-radius);
  border: 1px solid var(--layout-pane-border);
  font-size: var(--layout-font-size-xs);
  letter-spacing: .04em;
  text-transform: uppercase;
  opacity: .65;
}
.nl-root .nl-pipe-settings-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-root .nl-pipe-settings-close {
  min-width: var(--layout-control-size);
  padding: 0;
  font-size: var(--layout-font-size);
  line-height: 1;
}
.nl-root .nl-pipe-settings-empty { opacity: .55; padding: calc(var(--layout-ui-gap) + 4px) 4px; }
.nl-root .nl-pipe-settings-badge.is-hidden-prefix {
  border-style: dashed;
  opacity: .72;
}
.nl-root .nl-pipe-settings-badge.is-protected {
  border-color: color-mix(in oklab, var(--layout-accent) 45%, var(--layout-pane-border));
  opacity: .8;
}
.nl-root .nl-pipe-settings-tree-row.is-hidden-prefix {
  opacity: .82;
}
.nl-root .nl-pipe-settings-show-hidden {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  user-select: none;
  font-size: var(--layout-font-size-sm);
}
.nl-root .nl-pipe-settings-show-hidden input {
  margin: 0;
  accent-color: var(--layout-accent);
}
.nl-root .nl-pipe-settings-close:disabled,
.nl-root .nl-pipe-settings-focus:disabled {
  opacity: .35;
  cursor: not-allowed;
}
.nl-root .nl-pipe-settings-foot {
  display: flex;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .8);
  flex-wrap: wrap;
  padding-top: calc(var(--layout-ui-gap) * .5);
  border-top: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe-settings-select-all {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
  opacity: .75;
  cursor: pointer;
}
.nl-root .nl-pipe-settings-select-all input { accent-color: var(--layout-accent); margin: 0; }
.nl-root .nl-settings-tree-search-row {
  display: flex;
  align-items: center;
  gap: var(--layout-ui-gap);
  min-width: 0;
}
.nl-root .nl-settings-tree-search { flex: 1 1 auto; min-width: 0; }
.nl-root .nl-pipe-settings-tree-status {
  font-size: var(--layout-font-size-xs);
  opacity: .65;
  line-height: 1.4;
}
.nl-root .nl-settings-tree-more,
.nl-root .nl-settings-layers-more {
  align-self: flex-start;
}
.nl-root .nl-settings-layers-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--layout-ui-gap);
  min-width: 0;
}
.nl-root .nl-settings-layers-search {
  flex: 1 1 160px;
  min-width: 0;
  width: auto;
}
.nl-root .nl-settings-layers-controls {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 3px;
  margin-left: auto;
  flex: 0 0 auto;
}
.nl-root .nl-settings-layers-mini {
  min-width: calc(var(--layout-control-size) - 10px);
  min-height: calc(var(--layout-control-size) - 10px);
  padding: 0 5px;
  font-size: var(--layout-font-size-xs);
  line-height: 1;
}
.nl-root .nl-settings-layers-opacity {
  font-size: var(--layout-font-size-xs);
  font-variant-numeric: tabular-nums;
  opacity: .75;
  min-width: 3.2ch;
  text-align: center;
}

/* --- fill overlays (full niri / web fill / screen) --------------------- */

.nl-root.is-fill-active {
  /* Lift the layout's stacking context so Web fill can cover host chrome. */
  z-index: 1000;
  background: var(--layout-bg);
}
/* Neutralize only the ancestors of the target so a fixed target can escape
   their transforms/clipping. Descendants of the target stay normal, so the
   target keeps its own overflow clipping and scrollbars (no bleed). */
.nl-root.is-fill-active .is-fill-ancestor {
  transform: none !important;
  contain: none !important;
  overflow: visible !important;
  filter: none !important;
  perspective: none !important;
  /* A transformed/will-change canvas would otherwise become the containing
     block for the fixed fill target, doubling its viewport offset. */
  will-change: auto !important;
}
.nl-root.is-fill-active .nl-layer * { visibility: hidden; }
.nl-root.is-fill-active .is-fill-target,
.nl-root.is-fill-active .is-fill-target * { visibility: visible; }
.nl-root.is-fill-active .is-fill-target {
  position: fixed !important;
  will-change: auto !important;
  inset: auto !important;
  left: var(--nl-fill-left, 0px) !important;
  top: var(--nl-fill-top, 0px) !important;
  width: var(--nl-fill-width, 100vw) !important;
  height: var(--nl-fill-height, 100vh) !important;
  max-width: none !important;
  max-height: none !important;
  box-sizing: border-box !important;
  margin: 0 !important;
  transform: none !important;
  contain: none !important;
  overflow: hidden !important;
  filter: none !important;
  perspective: none !important;
  z-index: 1000 !important;
  border-radius: var(--layout-radius) !important;
  box-shadow: none !important;
  transition: none !important;
}

/* --- gesture overlays --------------------------------------------------- */

.nl-root .nl-dnd-shield {
  position: absolute;
  inset: 0;
  z-index: 1000;
  background: transparent;
  pointer-events: auto;
}
.nl-root.is-native-dragging .nl-pipe,
.nl-root.is-native-dragging .nl-pane,
.nl-root.is-native-dragging .nl-pane::before { transition: none !important; }

.nl-root.is-dragging,
.nl-root.is-dragging * { user-select: none !important; cursor: grabbing !important; }
.nl-root.is-detaching { cursor: alias; }
.nl-root.is-resizing,
.nl-root.is-resizing * { user-select: none !important; }
.nl-root.is-resizing .nl-pipe,
.nl-root.is-resizing .nl-pane,
.nl-root.is-resizing .nl-pane::before,
.nl-root.is-dragging .nl-pipe,
.nl-root.is-dragging .nl-pane,
.nl-root.is-dragging .nl-pane::before { transition: none !important; }
/* Camera motion off: no scroll tween and no transform transitions. */
.nl-root[data-camera-motion="off"] .nl-pipe,
.nl-root[data-camera-motion="off"] .nl-pane,
.nl-root[data-camera-motion="off"] .nl-pane::before,
.nl-root[data-camera-motion="off"] .nl-layer,
.nl-root[data-camera-motion="off"] .nl-drop-indicator,
.nl-root[data-camera-motion="off"] .nl-drop-line { transition: none !important; }
.nl-root[data-camera-motion="off"] .nl-single-tab-group-members,
.nl-root[data-camera-motion="off"] .nl-single-tab-proxy,
.nl-root[data-camera-motion="off"] .nl-single-tab-group-chevron,
.nl-root[data-camera-motion="off"] .nl-popout-hint { animation: none !important; transition: none !important; }

.nl-root .nl-drop-indicator {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 5;
  border-radius: 999px;
  background: var(--layout-accent);
  box-shadow:
    0 0 0 1px var(--layout-pane-bg, transparent),
    0 0 0 4px color-mix(in oklab, var(--layout-accent) 26%, transparent);
  pointer-events: none;
  transition: transform 80ms ease-out;
}
.nl-root .nl-drop-indicator[data-axis="x"] { width: 4px; }
.nl-root .nl-drop-indicator[data-axis="y"] { height: 4px; }
/* End caps make the edge line read as an insertion marker (not a scrollbar). */
.nl-root .nl-drop-indicator:not(.is-pane-zone)::before,
.nl-root .nl-drop-indicator:not(.is-pane-zone)::after {
  content: "";
  position: absolute;
  background: var(--layout-accent);
  border-radius: 999px;
}
.nl-root .nl-drop-indicator[data-axis="x"]:not(.is-pane-zone)::before,
.nl-root .nl-drop-indicator[data-axis="x"]:not(.is-pane-zone)::after {
  left: -2px;
  width: 8px;
  height: 3px;
}
.nl-root .nl-drop-indicator[data-axis="x"]:not(.is-pane-zone)::before { top: 0; }
.nl-root .nl-drop-indicator[data-axis="x"]:not(.is-pane-zone)::after { bottom: 0; }
.nl-root .nl-drop-indicator[data-axis="y"]:not(.is-pane-zone)::before,
.nl-root .nl-drop-indicator[data-axis="y"]:not(.is-pane-zone)::after {
  top: -2px;
  width: 3px;
  height: 8px;
}
.nl-root .nl-drop-indicator[data-axis="y"]:not(.is-pane-zone)::before { left: 0; }
.nl-root .nl-drop-indicator[data-axis="y"]:not(.is-pane-zone)::after { right: 0; }

/* Pane drag zone: highlight follows whether inner and outer actions match.
   - data-highlight="wedge": inner diamond and outer X same direction both
     resolve to the same action (usually new nested pipe on a mismatched axis),
     so the whole corresponding X wedge highlights (<| triangle for right).
   - data-highlight="kite": they differ (inner new pipe vs outer reorder/join on
     the parent axis), so only the inner diamond's hovered kite highlights; the
     outer X uses the existing pipe edge insertion line and stays hidden here.
   X diagonal dividers and inactive wedges are always hidden. All highlights
   use the primary accent token (no green/purple drop tokens). */
.nl-root .nl-drop-indicator.is-pane-zone {
  background: transparent;
  box-shadow: none;
  border-radius: var(--layout-radius);
  overflow: hidden;
  pointer-events: none;
  transition: none;
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone {
  position: absolute;
  inset: 0;
  display: none;
  opacity: 0;
  pointer-events: none;
  background: color-mix(in oklab, var(--layout-accent) 36%, transparent);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone.is-top {
  clip-path: polygon(0 0, 100% 0, 50% 50%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone.is-right {
  clip-path: polygon(100% 0, 100% 100%, 50% 50%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone.is-bottom {
  clip-path: polygon(100% 100%, 0 100%, 50% 50%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone.is-left {
  clip-path: polygon(0 100%, 0 0, 50% 50%);
}
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="wedge"][data-direction="top"] .nl-pane-drop-zone.is-top,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="wedge"][data-direction="right"] .nl-pane-drop-zone.is-right,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="wedge"][data-direction="bottom"] .nl-pane-drop-zone.is-bottom,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="wedge"][data-direction="left"] .nl-pane-drop-zone.is-left {
  display: block;
  opacity: 1;
}
/* Inner diamond (~75% width/height, ~28% area), split into four directional
   kite segments. In kite mode only the hovered segment highlights; in wedge
   mode all four stay as a faint guide under the full X wedge highlight. */
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond {
  position: absolute;
  inset: 12.5%;
  clip-path: polygon(50% 0, 100% 50%, 50% 100%, 0 50%);
  pointer-events: none;
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part {
  position: absolute;
  inset: 0;
  background: color-mix(in oklab, var(--layout-accent) 14%, transparent);
  opacity: .25;
  transition: opacity 70ms ease-out, background 70ms ease-out;
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part.is-top {
  clip-path: polygon(50% 50%, 75% 25%, 50% 0, 25% 25%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part.is-right {
  clip-path: polygon(50% 50%, 75% 75%, 100% 50%, 75% 25%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part.is-bottom {
  clip-path: polygon(50% 50%, 25% 75%, 50% 100%, 75% 75%);
}
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part.is-left {
  clip-path: polygon(50% 50%, 25% 25%, 0 50%, 25% 75%);
}
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="kite"][data-direction="top"] .nl-pane-drop-diamond-part.is-top,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="kite"][data-direction="right"] .nl-pane-drop-diamond-part.is-right,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="kite"][data-direction="bottom"] .nl-pane-drop-diamond-part.is-bottom,
.nl-root .nl-drop-indicator.is-pane-zone[data-highlight="kite"][data-direction="left"] .nl-pane-drop-diamond-part.is-left {
  opacity: 1;
  background: color-mix(in oklab, var(--layout-accent) 36%, transparent);
}

/* Operation badge attached to the dragged ghost (body-level, like ghost). */
.nl-drop-hint {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 10000;
  pointer-events: none;
  padding: 4px 8px;
  border-radius: var(--layout-radius);
  border: 1px solid color-mix(in oklab, var(--layout-accent, oklch(0.1776 0 0)) 55%, transparent);
  background: var(--layout-tab-active, oklch(0.9158 0 0));
  color: var(--layout-fg, oklch(0.1776 0 0));
  font: 500 10px/1.25 var(--layout-font-family, ui-monospace, "SF Mono", Menlo, Consolas, monospace);
  white-space: nowrap;
  box-shadow: 0 6px 18px -8px color-mix(in oklab, var(--layout-fg, oklch(0.1776 0 0)) 35%, transparent);
}

/* Ghost lives on <body>, but pointer copies the active root's --layout-*
   variables/theme/density onto it so the preview matches the current theme. */
.nl-drag-ghost {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 9999;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 6px;
  width: max-content;
  max-width: 260px;
  height: 32px;
  padding: 0 12px;
  border-radius: var(--layout-radius, 10px);
  border: 1px solid color-mix(in oklab, var(--layout-accent, oklch(0.1776 0 0)) 70%, transparent);
  background: var(--layout-tab-active, oklch(0.9158 0 0));
  color: var(--layout-fg, oklch(0.1776 0 0));
  font: 500 var(--layout-font-size-sm, 11px)/1.3 var(--layout-font-family, ui-monospace, Menlo, monospace);
  text-transform: uppercase;
  letter-spacing: .04em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  box-shadow: 0 8px 24px -8px color-mix(in oklab, var(--layout-fg, oklch(0.1776 0 0)) 35%, transparent);
  opacity: .95;
}
.nl-drag-ghost.is-element {
  display: block;
  width: auto;
  max-width: none;
  height: auto;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-transform: none;
  letter-spacing: normal;
  white-space: normal;
  overflow: visible;
  opacity: .78;
  box-shadow: none;
  filter: drop-shadow(0 14px 26px oklch(0 0 0 / 0.32));
  isolation: auto;
}
.nl-drag-ghost.is-element > .nl-pane,
.nl-drag-ghost.is-element > .nl-pipe {
  box-shadow: 0 14px 32px oklch(0 0 0 / 0.32);
  pointer-events: none;
}
.nl-drag-ghost.is-detach {
  border-style: dashed;
  border-color: var(--layout-accent, oklch(0.1776 0 0));
  background: color-mix(in oklab, var(--layout-accent, oklch(0.1776 0 0)) 18%, var(--layout-tab-active, oklch(0.9158 0 0)));
  color: var(--layout-fg, oklch(0.1776 0 0));
}

/* Built-in drag-out pop-out cue rendered inside the layout when dragging a
   pane/pipe outside the root and dragOutPopout is not "none". */
.nl-root .nl-popout-hint {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 60;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 2px solid var(--layout-accent);
  border-radius: var(--layout-radius);
  background: color-mix(in oklab, var(--layout-accent) 16%, var(--layout-pane-bg));
  color: var(--layout-fg);
  box-shadow:
    0 14px 36px -14px oklch(0 0 0 / 0.55),
    0 0 0 4px color-mix(in oklab, var(--layout-accent) 24%, transparent);
  font: 600 var(--layout-font-size) / 1.35 var(--layout-font-family);
  letter-spacing: 0.02em;
  white-space: nowrap;
  pointer-events: none;
  animation: nl-popout-hint-in 140ms ease-out;
}
.nl-root .nl-popout-hint-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(var(--layout-control-size) - 10px);
  height: calc(var(--layout-control-size) - 10px);
  border-radius: 50%;
  background: var(--layout-accent);
  color: var(--layout-pane-bg);
  font-size: var(--layout-font-size-sm);
  line-height: 1;
}
.nl-root .nl-popout-hint-kind {
  padding: 2px 6px;
  border: 1px solid color-mix(in oklab, var(--layout-accent) 55%, var(--layout-pane-border));
  border-radius: var(--layout-radius);
  color: color-mix(in oklab, var(--layout-fg) 75%, var(--layout-accent));
  font-size: var(--layout-font-size-xs);
  font-weight: 500;
  opacity: .9;
}
@keyframes nl-popout-hint-in {
  from { opacity: 0; transform: translate(-50%, -46%) scale(.96); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}

/* --- document / print projection --------------------------------------- */

${presentationProjectionCss(".nl-root[data-nl-presentation=\"document\"]", "screen")}

@media print {
${presentationProjectionCss(".nl-root", "print")}
  .nl-drag-ghost,
  .nl-drop-hint {
    display: none !important;
  }
  /* Printed documents always use the light/day layout tokens, even when the
     interactive workspace is in night or warm theme. */
  .nl-root,
  .nl-root[data-theme] {
    color-scheme: light;
    --layout-bg: oklch(1 0 0);
    --layout-fg: oklch(0.1776 0 0);
    --layout-layer-bg: transparent;
    --layout-pipe-bg: oklch(1 0 0);
    --layout-pane-bg: oklch(1 0 0);
    --layout-pane-border: oklch(0.8328 0 0);
    --layout-pane-header-bg: oklch(0.9702 0 0);
    --layout-pane-header-fg: oklch(0.3867 0 0);
    --layout-tab-bg: oklch(0.9491 0 0);
    --layout-accent: oklch(0.1776 0 0);
    --layout-exclusive-color: oklch(0.55 0.2 305);
    --_nl-tab-active-mix: 4%;
    --_nl-settings-active-mix: 9%;
    --_nl-splitter-mix: 22%;
    --_nl-splitter-active-mix: 100%;
    --_nl-resize-border-mix: 100%;
    --_nl-group-l: 0.57;
    --_nl-group-c: 0.15;
    --layout-window-shadow: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .nl-root .nl-layer,
  .nl-root .nl-pipe,
  .nl-root .nl-pane,
  .nl-root .nl-pane::before,
  .nl-root .nl-popout-hint,
  .nl-root .nl-drop-indicator,
  .nl-root .nl-drop-line,
  .nl-root .nl-pipe-strip-tab,
  .nl-root .nl-pipe-strip-add,
  .nl-root .nl-single-tab-group-chevron,
  .nl-root .nl-single-tab-group-members,
  .nl-root .nl-single-tab-proxy,
  .nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-zone,
  .nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-diamond-part {
    transition: none !important;
    animation: none !important;
  }
}
`;

const STYLE_ID = "niri-layout-base-styles";
const STAGE_STYLE_ID = "niri-layout-stage-styles";

/** Remove the lightweight stage stylesheet once full styles are installed. */
function removeStageStyles(doc: Document): void {
  const stage = doc.getElementById(STAGE_STYLE_ID);
  if (!stage) return;
  if (typeof stage.remove === "function") {
    stage.remove();
    return;
  }
  stage.parentNode?.removeChild(stage);
}

/**
 * Inject the base stylesheet once. Safe to call from multiple mounts.
 *
 * Hosts with a strict CSP can either pass a nonce, or ship `LAYOUT_STYLES`
 * through their own stylesheet and mount with `injectStyles: false`.
 */
export function ensureStyles(doc: Document = document, options: StyleOptions = {}): void {
  removeStageStyles(doc);
  const existing = doc.getElementById(STYLE_ID);
  if (existing) {
    if (options.nonce && existing.getAttribute("nonce") !== options.nonce) {
      existing.setAttribute("nonce", options.nonce);
    }
    return;
  }
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  if (options.nonce) style.setAttribute("nonce", options.nonce);
  style.textContent = LAYOUT_STYLES;
  doc.head.appendChild(style);
}
