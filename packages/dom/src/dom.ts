/** Tiny DOM helpers shared by the renderer. */

export interface ElOptions {
  className?: string;
  text?: string;
  attrs?: Record<string, string>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElOptions = {},
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) {
    for (const [name, value] of Object.entries(options.attrs)) node.setAttribute(name, value);
  }
  return node;
}

/** Resolve the scroll/stack axis of a strip edge (left/right = vertical). */
export function stripAxis(position: string | null | undefined): "x" | "y" {
  return position === "left" || position === "right" ? "y" : "x";
}

/** Write a translate3d transform without triggering layout reads. */
export function setTranslate(node: HTMLElement, x: number, y: number): void {
  node.style.transform = `translate3d(${round(x)}px, ${round(y)}px, 0)`;
}

export function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function px(value: number): string {
  return `${round(value)}px`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Read a numeric CSS custom property with a fallback. */
export function readVar(node: HTMLElement, name: string, fallback: number): number {
  const raw = getComputedStyle(node).getPropertyValue(name).trim();
  if (raw === "") return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

/** Read a string CSS custom property with a fallback. */
export function readCssString(node: HTMLElement, name: string, fallback: string): string {
  const raw = getComputedStyle(node).getPropertyValue(name).trim();
  return raw === "" ? fallback : raw;
}

/** Read a CSS time custom property (`180ms` or `0.18s`) as milliseconds. */
export function readTimeVar(node: HTMLElement, name: string, fallback: number): number {
  const raw = getComputedStyle(node).getPropertyValue(name).trim();
  if (raw === "") return fallback;
  const match = /^(-?[\d.]+)(ms|s)?$/i.exec(raw);
  if (!match) return fallback;
  const value = Number.parseFloat(match[1]!);
  if (!Number.isFinite(value)) return fallback;
  return match[2]?.toLowerCase() === "s" ? value * 1000 : value;
}

export function prefersReducedMotion(win: Window = window): boolean {
  return typeof win.matchMedia === "function" && win.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** True when the event target is a nested control that should keep its own keys/clicks. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, button, a[href], [contenteditable='true'], [data-no-drag]",
    ),
  );
}

/** Accept any valid CSS color (named/hex/oklch/var()/…); invalid tokens fall back to accent. */
export function validCssColor(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const css = typeof CSS !== "undefined" ? CSS : undefined;
  if (css && typeof css.supports === "function") {
    return css.supports("color", trimmed) ? trimmed : null;
  }
  return trimmed;
}
