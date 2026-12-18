import { setTranslate } from "./dom.ts";

/** Remove layout identity attributes from a cloned whole-DOM drag preview. */
export function stripCloneIdentity(root: HTMLElement): void {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
  for (const item of elements) {
    item.removeAttribute("data-node-id");
    item.removeAttribute("data-pane-id");
    item.removeAttribute("data-layer-id");
    item.removeAttribute("data-pipe-id");
    item.removeAttribute("data-child-id");
    item.removeAttribute("id");
    item.removeAttribute("tabindex");
    item.setAttribute("aria-hidden", "true");
    item.removeAttribute("role");
  }
}

export interface DragGhostOptions {
  doc: Document;
  sourceEl: HTMLElement | null;
  label: string;
  mode: "label" | "element";
  pointerX: number;
  pointerY: number;
  theme?: string | undefined;
  density?: string | undefined;
  splitters?: string | undefined;
}

export interface DragGhostResult {
  ghost: HTMLElement;
  offsetX: number;
  offsetY: number;
}

/** Create and append a themed drag ghost to `doc.body` (never clipped by the root). */
export function createDragGhost(options: DragGhostOptions): DragGhostResult {
  const { doc, sourceEl, label, mode, pointerX, pointerY } = options;
  const useElement = mode === "element" && sourceEl;
  if (!useElement) {
    const ghost = doc.createElement("div");
    ghost.className = "nl-drag-ghost";
    ghost.textContent = label;
    if (options.theme) ghost.dataset.theme = options.theme;
    if (options.density) ghost.dataset.density = options.density;
    setTranslate(ghost, pointerX - 24, pointerY - 16);
    doc.body.appendChild(ghost);
    return { ghost, offsetX: 24, offsetY: 16 };
  }
  const source = sourceEl!;
  const rect = source.getBoundingClientRect();
  const ghost = doc.createElement("div");
  ghost.className = "nl-drag-ghost is-element nl-root";
  if (options.theme) ghost.dataset.theme = options.theme;
  if (options.density) ghost.dataset.density = options.density;
  if (options.splitters) ghost.dataset.splitters = options.splitters;
  const clone = source.cloneNode(true) as HTMLElement;
  stripCloneIdentity(clone);
  clone.removeAttribute("aria-hidden");
  clone.removeAttribute("aria-current");
  clone.classList.remove("is-active", "is-drag-source", "is-drop-target");
  clone.style.transform = "none";
  clone.style.left = "0";
  clone.style.top = "0";
  clone.style.position = "relative";
  clone.style.width = `${rect.width}px`;
  clone.style.height = `${rect.height}px`;
  clone.style.margin = "0";
  ghost.appendChild(clone);
  setTranslate(ghost, pointerX - Math.max(0, Math.min(rect.width, pointerX - rect.left)), pointerY - Math.max(0, Math.min(rect.height, pointerY - rect.top)));
  doc.body.appendChild(ghost);
  return {
    ghost,
    offsetX: Math.max(0, Math.min(rect.width, pointerX - rect.left)),
    offsetY: Math.max(0, Math.min(rect.height, pointerY - rect.top)),
  };
}

export function positionDragGhost(
  ghost: HTMLElement | null,
  offsetX: number,
  offsetY: number,
  x: number,
  y: number,
): void {
  if (!ghost) return;
  setTranslate(ghost, x - offsetX, y - offsetY);
}
