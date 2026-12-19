/**
 * Stylesheet for the optional floating-window DOM controller.
 *
 * Token-driven: when mounted inside `.nl-root` it inherits the active theme,
 * density and custom `--layout-*` variables. Optional `setTheme` / `setDensity`
 * attributes override local `--_nlf-*` values for standalone hosts. All author
 * colors are OKLCH/OKLab (theme overrides only change seeds and mixes).
 */
export const FLOATING_STYLE_ID = "nl-floating-styles";

export const FLOATING_STYLES = `
:where(.nl-floating-root) {
  --_nlf-font: var(--layout-font-size, 12px);
  --_nlf-font-sm: var(--layout-font-size-sm, 11px);
  --_nlf-control: var(--layout-control-size, 32px);
  --_nlf-header: var(--layout-header-size, 34px);
  --_nlf-padding: var(--layout-padding, 8px);
  --_nlf-ui-gap: var(--layout-ui-gap, 6px);
  --_nlf-radius: var(--layout-radius, 10px);
  --_nlf-fg: var(--layout-fg, oklch(0.1776 0 0));
  --_nlf-pane-bg: var(--layout-pane-bg, oklch(1 0 0));
  --_nlf-pane-border: var(--layout-pane-border, oklch(0.8328 0 0));
  --_nlf-header-bg: var(--layout-pane-header-bg, oklch(0.9702 0 0));
  --_nlf-header-fg: var(--layout-pane-header-fg, oklch(0.3867 0 0));
  --_nlf-accent: var(--layout-accent, oklch(0.1776 0 0));
  --_nlf-shadow-color: var(--layout-floating-shadow, oklch(0 0 0 / 0.32));
  --_nlf-resize-hit: max(8px, calc(var(--_nlf-control) * 0.3));
  --_nlf-resize-corner: max(12px, calc(var(--_nlf-control) * 0.4));
}
.nl-floating-root[data-floating-theme="day"] {
  --_nlf-fg: oklch(0.1776 0 0);
  --_nlf-pane-bg: oklch(1 0 0);
  --_nlf-pane-border: oklch(0.8328 0 0);
  --_nlf-header-bg: oklch(0.9702 0 0);
  --_nlf-header-fg: oklch(0.3867 0 0);
  --_nlf-accent: oklch(0.1776 0 0);
  --_nlf-shadow-color: oklch(0 0 0 / 0.26);
}
.nl-floating-root[data-floating-theme="night"] {
  --_nlf-fg: oklch(0.9687 0.0051 247.88);
  --_nlf-pane-bg: oklch(0 0 0);
  --_nlf-pane-border: oklch(0.2686 0 0);
  --_nlf-header-bg: oklch(0.1149 0 0);
  --_nlf-header-fg: oklch(0.7634 0.0199 255.56);
  --_nlf-accent: oklch(0.7478 0.1357 248.99);
  --_nlf-shadow-color: oklch(0 0 0 / 0.55);
}
.nl-floating-root[data-floating-theme="warm"] {
  --_nlf-fg: oklch(0.3246 0.0302 85.53);
  --_nlf-pane-bg: oklch(0.971 0.0196 87.51);
  --_nlf-pane-border: oklch(0.8373 0.0489 85.77);
  --_nlf-header-bg: oklch(0.9293 0.0348 88.78);
  --_nlf-header-fg: oklch(0.528 0.0428 81.18);
  --_nlf-accent: oklch(0.5516 0.1068 68.89);
  --_nlf-shadow-color: oklch(0.3 0.03 80 / 0.28);
}
.nl-floating-root[data-floating-density="compact"] {
  --_nlf-font: 11px;
  --_nlf-font-sm: 10px;
  --_nlf-control: 26px;
  --_nlf-header: 28px;
  --_nlf-padding: 6px;
  --_nlf-ui-gap: 4px;
}
.nl-floating-root[data-floating-density="default"] {
  --_nlf-font: 12px;
  --_nlf-font-sm: 11px;
  --_nlf-control: 32px;
  --_nlf-header: 34px;
  --_nlf-padding: 8px;
  --_nlf-ui-gap: 6px;
}
.nl-floating-root[data-floating-density="touch"] {
  --_nlf-font: 14px;
  --_nlf-font-sm: 12px;
  --_nlf-control: 44px;
  --_nlf-header: 46px;
  --_nlf-padding: 10px;
  --_nlf-ui-gap: 8px;
}
.nl-floating-root[hidden] {
  display: none !important;
}
.nl-floating-root {
  position: absolute;
  inset: 0;
  z-index: 1000;
  isolation: isolate;
  pointer-events: none;
  font-family: var(--layout-font-family, ui-monospace, Menlo, monospace);
  font-size: var(--_nlf-font);
  color: var(--_nlf-fg);
  color-scheme: light;
}
.nl-floating-root[data-floating-theme="night"] {
  color-scheme: dark;
}
.nl-floating-window {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  box-sizing: border-box;
  pointer-events: auto;
  background: var(--_nlf-pane-bg);
  color: var(--_nlf-fg);
  border: 1px solid var(--_nlf-pane-border);
  border-radius: var(--_nlf-radius);
  box-shadow: 0 14px 34px -14px var(--_nlf-shadow-color);
  will-change: transform, width, height;
}
.nl-floating-window[hidden] {
  display: none !important;
}
.nl-floating-window[data-floating-active="true"] {
  border-color: var(--_nlf-accent);
  box-shadow:
    0 0 0 2px var(--_nlf-accent),
    0 16px 38px -14px var(--_nlf-shadow-color);
}
.nl-floating-title {
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  gap: var(--_nlf-ui-gap);
  height: var(--_nlf-header);
  box-sizing: border-box;
  padding-left: var(--_nlf-padding);
  background: var(--_nlf-header-bg);
  color: var(--_nlf-header-fg);
  border-bottom: 1px solid var(--_nlf-pane-border);
  font-size: var(--_nlf-font-sm);
  line-height: 1.35;
  user-select: none;
  touch-action: none;
  cursor: grab;
}
.nl-floating-window[data-floating-draggable="false"] .nl-floating-title,
.nl-floating-window[data-floating-window-state="maximized"] .nl-floating-title {
  cursor: default;
}
.nl-floating-root[data-floating-gesture="drag"] .nl-floating-window[data-floating-window-state="normal"] .nl-floating-title {
  cursor: grabbing;
}
.nl-floating-title:focus-visible {
  outline: 2px solid var(--_nlf-accent);
  outline-offset: -2px;
}
.nl-floating-title-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nl-floating-actions {
  position: relative;
  z-index: 7;
  flex: 0 0 auto;
  display: flex;
  align-items: stretch;
  align-self: stretch;
  gap: 2px;
  padding-right: 2px;
}
.nl-floating-action {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  inline-size: var(--_nlf-control);
  block-size: 100%;
  padding: 0;
  border: 0;
  border-radius: calc(var(--_nlf-radius) * 0.45);
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--_nlf-font);
  line-height: 1;
  cursor: pointer;
}
.nl-floating-action:hover {
  background: color-mix(in oklab, var(--_nlf-accent) 14%, transparent);
}
.nl-floating-action:focus-visible {
  outline: 2px solid var(--_nlf-accent);
  outline-offset: -2px;
}
.nl-floating-body {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: var(--_nlf-pane-bg);
  color: var(--_nlf-fg);
  font-size: var(--_nlf-font);
}
.nl-floating-body > .nl-root {
  position: absolute;
  inset: 0;
  border-radius: 0;
  background: var(--_nlf-pane-bg);
}
.nl-floating-resize {
  position: absolute;
  z-index: 4;
  touch-action: none;
}
.nl-floating-window[data-floating-resizable="false"] .nl-floating-resize,
.nl-floating-window[data-floating-window-state="maximized"] .nl-floating-resize,
.nl-floating-window[data-floating-window-state="minimized"] .nl-floating-resize {
  display: none;
}
.nl-floating-resize[data-floating-resize="n"] {
  top: 0;
  left: var(--_nlf-resize-corner);
  right: var(--_nlf-resize-corner);
  height: var(--_nlf-resize-hit);
  cursor: ns-resize;
}
.nl-floating-resize[data-floating-resize="s"] {
  bottom: 0;
  left: var(--_nlf-resize-corner);
  right: var(--_nlf-resize-corner);
  height: var(--_nlf-resize-hit);
  cursor: ns-resize;
}
.nl-floating-resize[data-floating-resize="w"] {
  left: 0;
  top: var(--_nlf-resize-corner);
  bottom: var(--_nlf-resize-corner);
  width: var(--_nlf-resize-hit);
  cursor: ew-resize;
}
.nl-floating-resize[data-floating-resize="e"] {
  right: 0;
  top: var(--_nlf-resize-corner);
  bottom: var(--_nlf-resize-corner);
  width: var(--_nlf-resize-hit);
  cursor: ew-resize;
}
.nl-floating-resize[data-floating-resize="nw"],
.nl-floating-resize[data-floating-resize="ne"],
.nl-floating-resize[data-floating-resize="sw"],
.nl-floating-resize[data-floating-resize="se"] {
  z-index: 6;
  width: var(--_nlf-resize-corner);
  height: var(--_nlf-resize-corner);
}
.nl-floating-resize[data-floating-resize="nw"] {
  top: 0;
  left: 0;
  cursor: nwse-resize;
}
.nl-floating-resize[data-floating-resize="ne"] {
  top: 0;
  right: 0;
  cursor: nesw-resize;
}
.nl-floating-resize[data-floating-resize="sw"] {
  bottom: 0;
  left: 0;
  cursor: nesw-resize;
}
.nl-floating-resize[data-floating-resize="se"] {
  bottom: 0;
  right: 0;
  cursor: nwse-resize;
}
.nl-floating-snap-preview {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 99999;
  box-sizing: border-box;
  border: 2px dashed var(--_nlf-accent);
  border-radius: var(--_nlf-radius);
  background: color-mix(in oklab, var(--_nlf-accent) 10%, transparent);
  pointer-events: none;
}
.nl-floating-snap-preview[hidden] {
  display: none !important;
}
.nl-floating-dock {
  position: absolute;
  left: 50%;
  bottom: var(--_nlf-padding);
  z-index: 100000;
  display: flex;
  align-items: center;
  gap: var(--_nlf-ui-gap);
  box-sizing: border-box;
  max-width: calc(100% - 2 * var(--_nlf-padding));
  padding: var(--_nlf-ui-gap);
  overflow: auto;
  pointer-events: auto;
  background: var(--_nlf-header-bg);
  color: var(--_nlf-fg);
  border: 1px solid var(--_nlf-pane-border);
  border-radius: var(--_nlf-radius);
  box-shadow: 0 12px 30px -12px var(--_nlf-shadow-color);
  transform: translateX(-50%);
}
.nl-floating-dock[hidden] {
  display: none !important;
}
.nl-floating-dock-btn {
  appearance: none;
  flex: 0 0 auto;
  box-sizing: border-box;
  min-height: max(24px, calc(var(--_nlf-control) - 6px));
  max-width: 220px;
  padding: 0 calc(var(--_nlf-padding) * 0.75);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 1px solid var(--_nlf-pane-border);
  border-radius: calc(var(--_nlf-radius) * 0.5);
  background: var(--_nlf-pane-bg);
  color: var(--_nlf-fg);
  font: inherit;
  font-size: var(--_nlf-font-sm);
  line-height: 1.35;
  cursor: pointer;
}
.nl-floating-dock-btn:hover {
  border-color: var(--_nlf-accent);
}
.nl-floating-dock-btn:focus-visible {
  outline: 2px solid var(--_nlf-accent);
  outline-offset: 1px;
}
`;

export interface EnsureFloatingStylesOptions {
  /** Optional CSP nonce for the injected `<style>` element. */
  nonce?: string;
  /** Target document (defaults to global document). */
  document?: Document;
}

/** Inject the floating stylesheet once per document; returns the style tag. */
export function ensureFloatingStyles(
  options: EnsureFloatingStylesOptions = {},
): HTMLStyleElement | null {
  const doc = options.document ?? (typeof document === "undefined" ? undefined : document);
  if (!doc) return null;
  const existing = doc.getElementById(FLOATING_STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = doc.createElement("style");
  style.id = FLOATING_STYLE_ID;
  style.dataset.nlFloatingStyles = "true";
  if (options.nonce) style.nonce = options.nonce;
  style.textContent = FLOATING_STYLES;
  (doc.head ?? doc.documentElement).appendChild(style);
  return style;
}
