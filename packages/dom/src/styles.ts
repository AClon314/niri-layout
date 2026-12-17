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
 * --layout-control-size --layout-ui-gap
 * --layout-camera-duration --layout-camera-easing
 * --layout-header-size --layout-bg --layout-layer-bg --layout-pipe-bg
 * --layout-pane-bg --layout-pane-border --layout-pane-header-bg
 * --layout-pane-header-fg --layout-accent --layout-tab-bg --layout-tab-active
 * --layout-min-pane-width --layout-min-pane-height --layout-min-pipe-size
 * --layout-max-pipe-size --layout-collapsed-width
 *
 * Rounded-rectangle controls (all convenience aliases of --layout-radius):
 * --layout-root-radius --layout-pipe-radius --layout-pane-radius
 * --layout-strip-radius --layout-tab-radius --layout-control-radius
 * --layout-manager-row-radius --layout-fill-radius
 * --layout-manager-tab-active-bg
 * ```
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

const NIGHT_THEME = `
  color-scheme: dark;
  --layout-bg: #000000;
  --layout-fg: #f2f5f8;
  --layout-layer-bg: transparent;
  --layout-pipe-bg: #000000;
  --layout-pane-bg: #000000;
  --layout-pane-border: #262626;
  --layout-pane-header-bg: #050505;
  --layout-pane-header-fg: #aab3bf;
  --layout-tab-bg: #080808;
  --layout-tab-active: color-mix(in srgb, var(--layout-accent) 26%, #000000);
  --layout-manager-tab-active-bg: color-mix(in srgb, var(--layout-accent) 26%, #000000);
  --layout-accent: #63b3ff;
  --layout-splitter-color: color-mix(in srgb, currentColor 22%, transparent);
  --layout-splitter-active-color: color-mix(in srgb, var(--layout-accent) 70%, transparent);
  --layout-resize-border-color: color-mix(in srgb, var(--layout-accent) 72%, var(--layout-pane-border));
  --layout-resize-glow-color: color-mix(in srgb, var(--layout-accent) 24%, transparent);
  --layout-resize-edge-color: var(--layout-accent);
`;

const WARM_THEME = `
  color-scheme: light;
  --layout-bg: #f5edd9;
  --layout-fg: #3b3322;
  --layout-layer-bg: transparent;
  --layout-pipe-bg: #f8f0dd;
  --layout-pane-bg: #fbf5e7;
  --layout-pane-border: #d8c8a6;
  --layout-pane-header-bg: #f1e7ce;
  --layout-pane-header-fg: #78694f;
  --layout-tab-bg: #eee1c5;
  --layout-tab-active: #e6d0a4;
  --layout-manager-tab-active-bg: #ddc186;
  --layout-accent: #9a651f;
  --layout-splitter-color: color-mix(in srgb, #9a651f 24%, transparent);
  --layout-splitter-active-color: color-mix(in srgb, #9a651f 70%, transparent);
  --layout-resize-border-color: color-mix(in srgb, var(--layout-accent) 72%, var(--layout-pane-border));
  --layout-resize-glow-color: color-mix(in srgb, var(--layout-accent) 22%, transparent);
  --layout-resize-edge-color: var(--layout-accent);
`;

export const LAYOUT_STYLES = `
/* Low-specificity variable block: a host rule on .nl-root loaded before mount
   still overrides defaults, while density/theme selectors keep their higher
   specificity. */
:where(.nl-root) {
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
  --layout-radius: 10px;
  --layout-root-radius: 0px;
  --layout-pipe-radius: var(--layout-radius);
  --layout-pane-radius: var(--layout-radius);
  --layout-strip-radius: var(--layout-radius);
  --layout-tab-radius: 6px;
  --layout-control-radius: 5px;
  --layout-manager-row-radius: 6px;
  --layout-fill-radius: 0px;
  --layout-transition: 150ms;
  --layout-camera-duration: 180ms;
  --layout-camera-easing: cubic-bezier(.2, .8, .2, 1);
  --layout-min-pane-width: 120px;
  --layout-min-pane-height: 96px;
  --layout-min-pipe-size: 160px;
  --layout-max-pipe-size: 2400px;
  --layout-collapsed-width: 44px;

  /* Optional visible splitter bars. Default 0: edges are invisible hit-boxes
     and the pane border highlight below provides the affordance. Set
     data-splitters="visible" on .nl-root (or mount option
     showSplitters: true) to show them, or override the variables directly. */
  --layout-splitter-opacity: 0;
  --layout-active-border-width: 3px;
  --layout-resize-ring-size: 1px;
  --layout-resize-glow-size: 2px;
  --layout-resize-edge-size: 3px;

  /* Theme: day = ink-screen pure white (default/light). */
  color-scheme: light;
  --layout-bg: #ffffff;
  --layout-fg: #111111;
  --layout-layer-bg: transparent;
  --layout-pipe-bg: #ffffff;
  --layout-pane-bg: #ffffff;
  --layout-pane-border: #c8c8c8;
  --layout-pane-header-bg: #f5f5f5;
  --layout-pane-header-fg: #444444;
  --layout-tab-bg: #eeeeee;
  --layout-tab-active: #e3e3e3;
  --layout-manager-tab-active-bg: #d7d7d7;
  --layout-accent: #111111;
  --layout-splitter-color: color-mix(in srgb, #111111 22%, transparent);
  --layout-splitter-active-color: #111111;
  --layout-resize-border-color: #111111;
  --layout-resize-glow-color: color-mix(in srgb, #111111 18%, transparent);
  --layout-resize-edge-color: #111111;
}
.nl-root {
  position: relative;
  overflow: hidden;
  /* Root is never a scroller (all pipes scroll in their own bodies); clip
     defects from transformed hidden layers so the page/layout cannot pan. */
  overflow: clip;
  border-radius: var(--layout-root-radius);
  background: var(--layout-bg);
  color: var(--layout-fg);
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
.nl-root[data-theme="night"] {${NIGHT_THEME}}
.nl-root[data-theme="warm"] {${WARM_THEME}}
@media (prefers-color-scheme: dark) {
  .nl-root:not([data-theme]) {${NIGHT_THEME}}
}

.nl-root:focus-visible { outline: 2px solid var(--layout-accent); outline-offset: -2px; }
.nl-root[data-splitters="visible"] { --layout-splitter-opacity: .55; }

/* --- layers (z stack) --------------------------------------------------- */

.nl-root .nl-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--layout-layer-bg);
  transition: opacity var(--layout-transition) ease;
}
.nl-root .nl-layer { overflow: hidden; }
.nl-root .nl-layer:not(.is-active) { pointer-events: none; }
.nl-root .nl-layer-track { position: relative; min-width: 100%; min-height: 100%; }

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
  border-radius: var(--layout-pipe-radius);
  background: var(--layout-pipe-bg);
  transform: translate3d(0, 0, 0);
  transition: transform var(--layout-transition) var(--layout-camera-easing), background 120ms ease;
  /* layout containment, not paint: splitters live in the gap */
  contain: layout;
  overscroll-behavior: contain;
}
/* The root pipe scrolls through its layer, not itself. */
.nl-root .nl-pipe.is-root { overflow: visible; background: transparent; border-radius: 0; contain: none; }
/* Paint the drop tint on the scrolling body/viewport, not the outer pipe box
   (the outer box includes the strip and can exceed the scrollable area). */
.nl-root .nl-pipe.is-drop-target > .nl-pipe-body { background: color-mix(in srgb, var(--layout-accent) 9%, transparent); }
.nl-root .nl-pipe.is-expanded { outline: 2px dashed color-mix(in srgb, var(--layout-accent) 55%, transparent); outline-offset: -2px; }

.nl-root .is-tab-hidden { display: none !important; }
.nl-root .nl-pipe-body {
  order: 1;
  flex: 1 1 auto;
  min-height: 0;
  position: relative;
  overflow: hidden;
  transition: background 120ms ease;
}
.nl-root .nl-pipe-body[data-flow="x"] { overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; }
.nl-root .nl-pipe-body[data-flow="y"] { overflow-y: auto; overflow-x: hidden; scrollbar-width: thin; }
.nl-root .nl-pipe.is-root > .nl-pipe-body { scrollbar-gutter: stable; }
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
  border-radius: 0 0 var(--layout-strip-radius) var(--layout-strip-radius);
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
  border-radius: var(--layout-strip-radius) var(--layout-strip-radius) 0 0;
}
.nl-root .nl-pipe[data-strip-position="top"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="top"] > .nl-pipe-manager { order: 2; }
.nl-root .nl-pipe[data-strip-position="left"],
.nl-root .nl-pipe[data-strip-position="right"] { flex-direction: row; }
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-strip,
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-strip {
  width: var(--layout-header-size);
  height: auto;
  flex-direction: column;
  border-top: 0;
  border-radius: var(--layout-strip-radius) 0 0 var(--layout-strip-radius);
}
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-strip {
  order: 1;
  border-right: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-strip {
  order: 2;
  border-left: 1px solid var(--layout-pane-border);
  border-radius: 0 var(--layout-strip-radius) var(--layout-strip-radius) 0;
}
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="left"] > .nl-pipe-manager { order: 2; }
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-body,
.nl-root .nl-pipe[data-strip-position="right"] > .nl-pipe-manager { order: 1; }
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
  border-radius: var(--layout-tab-radius);
  justify-content: flex-start;
  align-items: center;
  writing-mode: vertical-rl;
  text-orientation: mixed;
  letter-spacing: .03em;
  box-shadow: 0 4px 8px -6px rgb(0 0 0 / .55);
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-label.is-active,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-label.is-active {
  border-left-color: var(--group-color, var(--layout-accent));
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
  border-radius: var(--layout-tab-radius);
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-tab.is-active,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-tab.is-active {
  border-left-color: var(--group-color, var(--layout-accent));
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip-add,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip-add {
  width: 100%;
  min-width: 0;
  height: var(--layout-control-size);
  border-left: 0;
  border-top: 1px solid var(--layout-pane-border);
  box-shadow: none;
}
.nl-root .nl-pipe[data-strip-position="left"] .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add,
.nl-root .nl-pipe[data-strip-position="right"] .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add {
  box-shadow: 0 -8px 10px -7px rgb(0 0 0 / .55);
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
  border-radius: var(--layout-tab-radius) var(--layout-tab-radius) 0 0;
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
  font: 600 var(--layout-font-size-xs)/1 var(--layout-font-family);
  letter-spacing: .03em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  color: var(--group-color, var(--layout-accent));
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
  border-bottom-color: var(--group-color, var(--layout-accent));
  box-shadow: 4px 0 8px -6px rgb(0 0 0 / .55);
}
/* The manager tab floats above scrolling chips, so its active pill must be
   opaque (otherwise underlying labels bleed through). */
.nl-root .nl-pipe-strip-label.is-manager-tab.is-active {
  background: var(--layout-manager-tab-active-bg);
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
  border-radius: var(--layout-tab-radius) var(--layout-tab-radius) 0 0;
  border-bottom: 2px solid transparent;
  font: 500 var(--layout-font-size-sm)/1 var(--layout-font-family);
  letter-spacing: .03em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  opacity: .64;
  touch-action: none;
  transition: background 120ms ease, opacity 120ms ease, color 120ms ease;
}
.nl-root .nl-pipe-strip-tab-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.nl-root .nl-pipe-strip-tab:hover { opacity: .95; }
.nl-root .nl-pipe-strip-tab.is-active {
  opacity: 1;
  color: var(--layout-pane-header-fg, inherit);
  border-bottom-color: var(--group-color, var(--layout-accent));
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
  width: var(--layout-control-size);
  min-width: var(--layout-control-size);
  height: 100%;
  flex: 0 0 auto;
  cursor: pointer;
  position: relative;
  z-index: 2;
  font: 600 var(--layout-font-size)/1 var(--layout-font-family);
  box-shadow: none;
  touch-action: manipulation;
  transition: opacity 120ms ease, color 120ms ease, background 120ms ease;
}
.nl-root .nl-pipe-strip[data-tabs-overflow="true"] > .nl-pipe-strip-add {
  box-shadow: -8px 0 10px -7px rgb(0 0 0 / .55);
}
.nl-root .nl-pipe-strip-add:hover,
.nl-root .nl-pipe-strip-add:focus-visible {
  opacity: 1;
  color: var(--layout-accent);
  background: var(--layout-tab-bg);
  outline: none;
}
/* Insertion line shown while dragging a chip over a strip. */
.nl-root .nl-drop-line {
  position: absolute;
  top: 2px;
  bottom: 1px;
  left: 0;
  width: 2px;
  border-radius: 2px;
  background: var(--layout-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--layout-accent) 22%, transparent);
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
  border-radius: var(--layout-pane-radius);
  background: var(--layout-pane-bg);
  border: 1px solid var(--layout-pane-border);
  transform: translate3d(0, 0, 0);
  transition: transform var(--layout-transition) var(--layout-camera-easing),
    border-color 120ms ease, box-shadow 120ms ease;
  will-change: transform;
}
.nl-root .nl-pane:focus-visible { outline: 2px solid var(--layout-accent); outline-offset: -2px; }
/* Active pane: niri-style thick solid accent border around the pane (no
   corner mark, no separate amber hue). */
.nl-root .nl-pane.is-active {
  border-color: var(--layout-accent);
  box-shadow: 0 0 0 var(--layout-active-border-width, 3px) var(--layout-accent);
  z-index: 2;
}
.nl-root .nl-pane.is-active:focus-visible { outline: 0; }
/* Edge hover / drag highlight overlays (inside the parent pipe track):
   - resize pair: peer node gets dashed rounded bbox; active side is its solid
     active border (or a solid pipe bbox when the active pane lives in a pipe);
   - extend when active pane is elsewhere: gradient dashed overlay fading in
     toward the active side (0–50% transparent → 33% at the edge). */
.nl-root .nl-resize-bbox {
  position: absolute;
  box-sizing: border-box;
  z-index: 4;
  pointer-events: none;
  border: 2px solid var(--layout-resize-border-color);
  border-radius: var(--layout-pane-radius);
  background: color-mix(in srgb, var(--layout-resize-border-color) 4%, transparent);
}
.nl-root .nl-resize-bbox.is-peer {
  border-style: dashed;
  background: transparent;
  opacity: .85;
}
.nl-root .nl-resize-bbox.is-active {
  border-style: solid;
  background: transparent;
}
.nl-root .nl-resize-fade {
  --_nl-fade-color: var(--layout-accent);
  position: absolute;
  z-index: 4;
  pointer-events: none;
  color: var(--_nl-fade-color);
}
.nl-root .nl-resize-fade .nl-fade-line {
  position: absolute;
  opacity: .33;
}
.nl-root .nl-resize-fade .nl-fade-line.is-top,
.nl-root .nl-resize-fade .nl-fade-line.is-bottom {
  left: 0;
  right: 0;
  height: 2px;
  background: repeating-linear-gradient(to right, currentColor 0 6px, transparent 6px 12px);
}
.nl-root .nl-resize-fade .nl-fade-line.is-left,
.nl-root .nl-resize-fade .nl-fade-line.is-right {
  top: 0;
  bottom: 0;
  width: 2px;
  background: repeating-linear-gradient(to bottom, currentColor 0 6px, transparent 6px 12px);
}
.nl-root .nl-resize-fade .nl-fade-line.is-top { top: 0; }
.nl-root .nl-resize-fade .nl-fade-line.is-bottom { bottom: 0; }
.nl-root .nl-resize-fade .nl-fade-line.is-left { left: 0; }
.nl-root .nl-resize-fade .nl-fade-line.is-right { right: 0; }
.nl-root .nl-resize-fade[data-dir="right"] .nl-fade-line.is-left { opacity: 0; }
.nl-root .nl-resize-fade[data-dir="right"] .nl-fade-line.is-top,
.nl-root .nl-resize-fade[data-dir="right"] .nl-fade-line.is-bottom {
  -webkit-mask-image: linear-gradient(to right, transparent 0, transparent 50%, #000 100%);
  mask-image: linear-gradient(to right, transparent 0, transparent 50%, #000 100%);
}
.nl-root .nl-resize-fade[data-dir="left"] .nl-fade-line.is-right { opacity: 0; }
.nl-root .nl-resize-fade[data-dir="left"] .nl-fade-line.is-top,
.nl-root .nl-resize-fade[data-dir="left"] .nl-fade-line.is-bottom {
  -webkit-mask-image: linear-gradient(to left, transparent 0, transparent 50%, #000 100%);
  mask-image: linear-gradient(to left, transparent 0, transparent 50%, #000 100%);
}
.nl-root .nl-resize-fade[data-dir="down"] .nl-fade-line.is-top { opacity: 0; }
.nl-root .nl-resize-fade[data-dir="down"] .nl-fade-line.is-left,
.nl-root .nl-resize-fade[data-dir="down"] .nl-fade-line.is-right {
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, transparent 50%, #000 100%);
  mask-image: linear-gradient(to bottom, transparent 0, transparent 50%, #000 100%);
}
.nl-root .nl-resize-fade[data-dir="up"] .nl-fade-line.is-bottom { opacity: 0; }
.nl-root .nl-resize-fade[data-dir="up"] .nl-fade-line.is-left,
.nl-root .nl-resize-fade[data-dir="up"] .nl-fade-line.is-right {
  -webkit-mask-image: linear-gradient(to top, transparent 0, transparent 50%, #000 100%);
  mask-image: linear-gradient(to top, transparent 0, transparent 50%, #000 100%);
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
  font: 500 var(--layout-font-size-sm)/1.2 var(--layout-font-family);
  text-transform: uppercase;
  letter-spacing: .04em;
  color: var(--layout-pane-header-fg);
  background: var(--layout-pane-header-bg);
  border-top: 1px solid var(--layout-pane-border);
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.nl-root .nl-pane-title { order: 1; flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: none; }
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
  border-radius: var(--layout-control-radius);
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
  display: flex;
  align-items: center;
  gap: var(--layout-ui-gap);
  font-size: var(--layout-font-size-xs);
  opacity: .55;
  font-variant-numeric: tabular-nums;
}

/* --- resize handles ----------------------------------------------------- */

.nl-root .nl-splitter {
  position: absolute;
  z-index: 3;
  touch-action: none;
}
.nl-root .nl-splitter[data-axis="x"] {
  top: 0;
  bottom: 0;
  right: -6px;
  width: 12px;
  cursor: col-resize;
}
.nl-root .nl-splitter[data-axis="y"] {
  left: 0;
  right: 0;
  bottom: -6px;
  height: 12px;
  cursor: row-resize;
}
.nl-root .nl-splitter::after {
  content: "";
  position: absolute;
  border-radius: 2px;
  pointer-events: none;
  background: var(--layout-splitter-color);
  opacity: var(--layout-splitter-opacity);
  transition: opacity 120ms ease, background 120ms ease;
}
.nl-root .nl-splitter[data-axis="x"]::after { inset: 12% 2px; }
.nl-root .nl-splitter[data-axis="y"]::after { inset: 2px 12%; }
/* Resize mode: both neighbours change; accent bar marks the mode when shown. */
.nl-root .nl-splitter[data-resize-mode="resize"]::after {
  background: color-mix(in srgb, var(--layout-accent) 55%, transparent);
}
.nl-root .nl-splitter.is-edge-armed::after,
.nl-root .nl-splitter.is-resizing::after,
.nl-root .nl-splitter:hover::after {
  background: var(--layout-splitter-active-color);
}
.nl-root .nl-splitter.is-edge-armed::after { opacity: 1; }
.nl-root[data-splitters="visible"] .nl-pipe:hover .nl-splitter::after { opacity: .85; }
.nl-root[data-splitters="visible"] .nl-splitter.is-resizing::after,
.nl-root[data-splitters="visible"] .nl-splitter:hover::after { opacity: 1; }

/* --- pipe manager tab --------------------------------------------------- */

.nl-root .nl-pipe.is-manager-open > .nl-pipe-body { display: none; }
.nl-root .nl-pipe-strip.is-manager-open .nl-pipe-strip-tab.is-active {
  color: inherit;
  background: var(--layout-tab-bg);
  border-bottom-color: transparent;
  opacity: .64;
}
.nl-root .nl-pipe-manager {
  order: 1;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--layout-pane-bg);
  color: inherit;
  font: 500 var(--layout-font-size-sm)/1.35 var(--layout-font-family);
  touch-action: pan-y;
}
/* Manager content is an embedded vertical (flowAxis: "y") tabs pipe: body
   hosts one manager section, the strip switches tabs / keys / import JSON. */
.nl-root .nl-pipe.nl-pipe-manager-embed {
  position: relative;
  inset: auto;
  top: auto;
  left: auto;
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  transform: none;
  contain: none;
  overflow: hidden;
  border-radius: 0;
  background: transparent;
}
.nl-root .nl-pipe-manager-embed > .nl-pipe-body {
  flex: 1 1 auto;
  min-height: 0;
  overscroll-behavior: contain;
  background: var(--layout-pane-bg);
}
.nl-root .nl-pipe-manager-embed > .nl-pipe-body > .nl-pipe-track {
  min-height: 100%;
  box-sizing: border-box;
  margin: var(--layout-scroll-padding, 4px);
}
.nl-root .nl-pipe-manager-panel {
  display: flex;
  flex-direction: column;
  gap: calc(var(--layout-ui-gap) * .8);
  min-height: 100%;
  box-sizing: border-box;
  padding: calc(var(--layout-ui-gap) + 2px);
}
.nl-root .nl-pipe-manager-embed > .nl-pipe-strip {
  flex: 0 0 auto;
}
.nl-root .nl-manager-embed-tab { cursor: pointer; }
.nl-root .nl-pipe-manager-select {
  appearance: auto;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-control-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 2px);
  font: 500 var(--layout-font-size-sm)/1.2 var(--layout-font-family);
  cursor: pointer;
}
.nl-root .nl-pipe-manager-select:hover,
.nl-root .nl-pipe-manager-select:focus-visible {
  border-color: color-mix(in srgb, var(--layout-accent) 60%, var(--layout-pane-border));
  background: var(--layout-tab-active);
  outline: none;
}
.nl-root .nl-pipe-manager-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.nl-root .nl-pipe-manager-title-wrap { display: flex; align-items: baseline; gap: var(--layout-ui-gap); min-width: 0; }
.nl-root .nl-pipe-manager-title {
  font-size: var(--layout-font-size);
  letter-spacing: .02em;
  color: var(--group-color, var(--layout-accent));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-root .nl-pipe-manager-count { opacity: .55; font-size: var(--layout-font-size-xs); white-space: nowrap; }
.nl-root .nl-pipe-manager-head-actions { display: flex; flex-wrap: wrap; gap: calc(var(--layout-ui-gap) * .65); }
.nl-root .nl-pipe-manager-actions {
  display: flex;
  flex-wrap: wrap;
  gap: calc(var(--layout-ui-gap) * .65);
  padding-bottom: calc(var(--layout-ui-gap) * .8);
  border-bottom: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe-manager-actions .nl-pipe-manager-btn {
  font-size: var(--layout-font-size-sm);
  letter-spacing: .02em;
}
.nl-root .nl-pipe-manager-btn,
.nl-root .nl-pipe-manager-focus,
.nl-root .nl-pipe-manager-close {
  appearance: none;
  border: 1px solid var(--layout-pane-border);
  border-radius: var(--layout-control-radius);
  background: var(--layout-tab-bg);
  color: inherit;
  min-height: var(--layout-control-size);
  padding: 0 calc(var(--layout-ui-gap) + 4px);
  font: 500 var(--layout-font-size-sm)/1.2 var(--layout-font-family);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.nl-root .nl-pipe-manager-btn:hover:not(:disabled),
.nl-root .nl-pipe-manager-focus:hover,
.nl-root .nl-pipe-manager-close:hover {
  border-color: color-mix(in srgb, var(--layout-accent) 60%, var(--layout-pane-border));
  background: var(--layout-tab-active);
}
.nl-root .nl-pipe-manager-btn:disabled { opacity: .35; cursor: default; }
.nl-root .nl-pipe-manager-list {
  display: flex;
  flex-direction: column;
  gap: calc(var(--layout-ui-gap) * .5);
  min-height: 0;
}
.nl-root .nl-pipe-manager-row {
  display: flex;
  align-items: center;
  min-height: var(--layout-control-size);
  gap: var(--layout-ui-gap);
  padding: 0 calc(var(--layout-ui-gap) * .75);
  border-radius: var(--layout-manager-row-radius);
  background: color-mix(in srgb, currentColor 4%, transparent);
  border: 1px solid transparent;
}
.nl-root .nl-pipe-manager-row.is-active {
  border-color: color-mix(in srgb, var(--layout-accent) 45%, transparent);
  background: color-mix(in srgb, var(--layout-accent) 10%, transparent);
}
.nl-root .nl-pipe-manager-check { flex: 0 0 auto; margin: 0; accent-color: var(--layout-accent); }
.nl-root .nl-pipe-manager-badge {
  flex: 0 0 auto;
  padding: 1px 4px;
  border-radius: 4px;
  border: 1px solid var(--layout-pane-border);
  font-size: var(--layout-font-size-xs);
  letter-spacing: .04em;
  text-transform: uppercase;
  opacity: .65;
}
.nl-root .nl-pipe-manager-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-root .nl-pipe-manager-close {
  min-width: var(--layout-control-size);
  padding: 0;
  font-size: var(--layout-font-size);
  line-height: 1;
}
.nl-root .nl-pipe-manager-empty { opacity: .55; padding: calc(var(--layout-ui-gap) + 4px) 4px; }
.nl-root .nl-pipe-manager-foot {
  display: flex;
  align-items: center;
  gap: calc(var(--layout-ui-gap) * .8);
  flex-wrap: wrap;
  padding-top: calc(var(--layout-ui-gap) * .5);
  border-top: 1px solid var(--layout-pane-border);
}
.nl-root .nl-pipe-manager-select-all {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-right: auto;
  opacity: .75;
  cursor: pointer;
}
.nl-root .nl-pipe-manager-select-all input { accent-color: var(--layout-accent); margin: 0; }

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
}
.nl-root.is-fill-active .nl-layer * { visibility: hidden; }
.nl-root.is-fill-active .is-fill-target,
.nl-root.is-fill-active .is-fill-target * { visibility: visible; }
.nl-root.is-fill-active .is-fill-target {
  position: fixed !important;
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
  border-radius: var(--layout-fill-radius) !important;
  box-shadow: none !important;
  transition: none !important;
}

/* --- gesture overlays --------------------------------------------------- */

.nl-root.is-dragging,
.nl-root.is-dragging * { user-select: none !important; cursor: grabbing !important; }
.nl-root.is-detaching { cursor: alias; }
.nl-root.is-resizing,
.nl-root.is-resizing * { user-select: none !important; }
/* Camera motion off: no scroll tween and no transform transitions. */
.nl-root[data-camera-motion="off"] .nl-pipe,
.nl-root[data-camera-motion="off"] .nl-pane,
.nl-root[data-camera-motion="off"] .nl-layer,
.nl-root[data-camera-motion="off"] .nl-drop-indicator,
.nl-root[data-camera-motion="off"] .nl-drop-line { transition: none !important; }

.nl-root .nl-drop-indicator {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 5;
  border-radius: 2px;
  background: var(--layout-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--layout-accent) 22%, transparent);
  pointer-events: none;
  transition: transform 80ms ease-out;
}
.nl-root .nl-drop-indicator[data-axis="x"] { width: 3px; }
.nl-root .nl-drop-indicator[data-axis="y"] { height: 3px; }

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
  border-radius: var(--layout-pane-radius, 8px);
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
  background: color-mix(in srgb, var(--layout-accent) 36%, transparent);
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
.nl-root .nl-drop-indicator.is-pane-zone .nl-pane-drop-x {
  display: none;
  opacity: 0;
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
  background: color-mix(in srgb, var(--layout-accent) 14%, transparent);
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
  background: color-mix(in srgb, var(--layout-accent) 36%, transparent);
}

/* Operation badge attached to the dragged ghost (body-level, like ghost). */
.nl-drop-hint {
  position: fixed;
  top: 0;
  left: 0;
  z-index: 10000;
  pointer-events: none;
  --_nl-hint-color: #4aa8ff;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--_nl-hint-color) 55%, transparent);
  background: color-mix(in srgb, var(--_nl-hint-color) 18%, #0b1117);
  color: #eaf5ff;
  font: 500 10px/1.2 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  white-space: nowrap;
  box-shadow: 0 6px 18px -8px rgb(0 0 0 / .55);
}

/* Ghost lives on <body>: styles must not depend on .nl-root variables. */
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
  border-radius: var(--layout-ghost-radius, 8px);
  border: 1px solid #4aa8ff;
  border-color: color-mix(in srgb, var(--layout-accent, #4aa8ff) 70%, transparent);
  background: #16222e;
  background: color-mix(in srgb, var(--layout-accent, #4aa8ff) 22%, #0b1117);
  color: #eaf5ff;
  font: 500 12px/1 ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  text-transform: uppercase;
  letter-spacing: .04em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  box-shadow: 0 8px 24px -8px rgb(0 0 0 / .55);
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
  filter: drop-shadow(0 14px 26px rgb(0 0 0 / .32));
  isolation: auto;
}
.nl-drag-ghost.is-element > .nl-pane,
.nl-drag-ghost.is-element > .nl-pipe {
  box-shadow: 0 14px 32px rgb(0 0 0 / .32);
  pointer-events: none;
}
.nl-drag-ghost.is-chip {
  height: 30px;
  padding: 0 12px;
  border-radius: 6px 6px 4px 4px;
  font-size: 11px;
  text-transform: none;
  letter-spacing: .02em;
}
.nl-drag-ghost.is-chip.is-detach {
  border-style: dashed;
  border-color: #5eead4;
  background: color-mix(in srgb, #5eead4 18%, #0b1117);
}

@media (prefers-reduced-motion: reduce) {
  .nl-root .nl-layer,
  .nl-root .nl-pipe,
  .nl-root .nl-pane,
  .nl-root .nl-drop-indicator,
  .nl-root .nl-drop-line,
  .nl-root .nl-pipe-strip-tab,
  .nl-root .nl-pipe-strip-add { transition: none !important; }
}
`;

const STYLE_ID = "niri-layout-base-styles";

export interface StyleOptions {
  /** CSP nonce for `style-src` policies (VSCode webviews, strict apps). */
  nonce?: string;
}

/**
 * Inject the base stylesheet once. Safe to call from multiple mounts.
 *
 * Hosts with a strict CSP can either pass a nonce, or ship `LAYOUT_STYLES`
 * through their own stylesheet and mount with `injectStyles: false`.
 */
export function ensureStyles(doc: Document = document, options: StyleOptions = {}): void {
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
