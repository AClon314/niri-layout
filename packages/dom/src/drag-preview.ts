/**
 * Backend-agnostic drag preview business logic shared by the pointer and
 * native HTML5 DnD backends.
 *
 * Building the `.nl-drag-ghost` DOM, cloning/scrubbing element previews,
 * resolving source elements and root tokens, and updating detach visuals all
 * live here so both backends produce identical previews. Presenters own the
 * backend-specific lifecycle (pointer follows the cursor; native snapshots via
 * `DataTransfer.setDragImage` and removes the transient DOM next task).
 */
import type { NodeId } from "@niri-layout/core";
import type { LayoutI18n } from "./i18n.ts";
import type { DragSourceInfo, InteractionHost } from "./dnd/types.ts";
import { setTranslate } from "./dom.ts";

export type DragPreviewMode = "label" | "element";

export interface DragPreviewTokens {
  theme?: string;
  density?: string;
  splitters?: string;
}

export interface DragPreviewGeometry {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  sourceRect: { left: number; top: number; width: number; height: number } | null;
}

export interface DragPreviewScene extends DragPreviewTokens {
  doc: Document;
  sourceEl: HTMLElement | null;
  label: string;
  mode: DragPreviewMode;
  isPipe: boolean;
  nodeId: NodeId;
  /** Pointer position used for element offset calculation; never written as translate here. */
  pointerX?: number;
  pointerY?: number;
}

export interface BuiltDragPreview {
  element: HTMLElement;
  mode: "label" | "element";
  geometry: DragPreviewGeometry;
}

export interface DragPreviewHandle {
  readonly element: HTMLElement;
  readonly offsetX: number;
  readonly offsetY: number;
  /** Idempotent cleanup (removes DOM and clears any pending timers). */
  destroy(): void;
}

export interface PointerDragPreviewHandle extends DragPreviewHandle {
  position(clientX: number, clientY: number): void;
  setDetach(detach: boolean, popout?: "pip" | "window" | "tab" | null): void;
}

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

/** Snapshot the current root appearance tokens (theme/density/splitters). */
export function snapshotDragPreviewTokens(root: HTMLElement): DragPreviewTokens {
  const tokens: DragPreviewTokens = {};
  if (root.dataset.theme) tokens.theme = root.dataset.theme;
  if (root.dataset.density) tokens.density = root.dataset.density;
  if (root.dataset.splitters) tokens.splitters = root.dataset.splitters;
  return tokens;
}

/** Shared source-element resolution for pointer and native previews. */
export function resolveDragPreviewSourceElement(
  host: InteractionHost,
  source: DragSourceInfo,
  grabEl: HTMLElement,
): HTMLElement {
  if (source.source === "pane") {
    return host.getPaneElement(source.nodeId) ?? host.getNodeElement(source.nodeId) ?? grabEl;
  }
  return host.getNodeElement(source.nodeId) ?? grabEl;
}

/** Build a complete preview scene from a drag source and the host root. */
export function createDragPreviewScene(input: {
  doc: Document;
  host: InteractionHost;
  source: DragSourceInfo;
  grabEl: HTMLElement;
  mode: DragPreviewMode;
  pointerX: number;
  pointerY: number;
}): DragPreviewScene {
  const tokens = snapshotDragPreviewTokens(input.host.root);
  return {
    doc: input.doc,
    sourceEl: resolveDragPreviewSourceElement(input.host, input.source, input.grabEl),
    label: input.source.label,
    mode: input.mode,
    isPipe: input.source.isPipe,
    nodeId: input.source.nodeId,
    ...tokens,
    pointerX: input.pointerX,
    pointerY: input.pointerY,
  };
}

function applyPreviewTokens(element: HTMLElement, scene: DragPreviewScene, elementMode: boolean): void {
  if (scene.theme) element.dataset.theme = scene.theme;
  if (scene.density) element.dataset.density = scene.density;
  if (elementMode && scene.splitters) element.dataset.splitters = scene.splitters;
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Build the shared `.nl-drag-ghost` DOM without appending or positioning it.
 * Pointer positions the returned element explicitly; native can snapshot it at
 * a visible viewport origin.
 */
export function buildDragPreview(scene: DragPreviewScene): BuiltDragPreview {
  const { doc, sourceEl, label, mode } = scene;
  const useElement = mode === "element" && sourceEl !== null;
  if (!useElement) {
    const element = doc.createElement("div");
    element.className = "nl-drag-ghost";
    element.textContent = label;
    element.style.pointerEvents = "none";
    applyPreviewTokens(element, scene, false);
    return {
      element,
      mode: "label",
      geometry: {
        offsetX: 24,
        offsetY: 16,
        width: 0,
        height: 0,
        sourceRect: null,
      },
    };
  }

  const source = sourceEl!;
  const rect = source.getBoundingClientRect();
  const element = doc.createElement("div");
  element.className = "nl-drag-ghost is-element nl-root";
  element.style.pointerEvents = "none";
  applyPreviewTokens(element, scene, true);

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
  element.appendChild(clone);

  const pointerX = finiteOr(scene.pointerX, 0);
  const pointerY = finiteOr(scene.pointerY, 0);
  const offsetX = Math.max(0, Math.min(rect.width, pointerX - rect.left));
  const offsetY = Math.max(0, Math.min(rect.height, pointerY - rect.top));
  return {
    element,
    mode: "element",
    geometry: {
      offsetX,
      offsetY,
      width: rect.width,
      height: rect.height,
      sourceRect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      },
    },
  };
}

/** Apply shared detach visuals (`.is-detach`, label copy; element mode class only). */
export function applyDragPreviewDetach(
  element: HTMLElement,
  scene: Pick<DragPreviewScene, "label" | "isPipe">,
  detach: boolean,
  popout: "pip" | "window" | "tab" | null,
  t: LayoutI18n["t"],
): void {
  element.classList.toggle("is-detach", detach);
  if (element.classList.contains("is-element")) return;
  const detachLabel = popout
    ? `${t("dom.drop.popout")} · ${t(`dom.drop.popoutKinds.${popout}`)}`
    : t(scene.isPipe ? "dom.drop.detachPipe" : "dom.drop.detachPane");
  element.textContent = detach ? `${scene.label} · ${detachLabel}` : scene.label;
}

/** Pointer presenter: append to body, follow client coordinates, update detach. */
export function createPointerDragPreview(
  scene: DragPreviewScene,
  t: LayoutI18n["t"],
): PointerDragPreviewHandle {
  const built = buildDragPreview(scene);
  const { element, geometry } = built;
  const position = (clientX: number, clientY: number): void => {
    setTranslate(element, clientX - geometry.offsetX, clientY - geometry.offsetY);
  };
  position(finiteOr(scene.pointerX, 0), finiteOr(scene.pointerY, 0));
  scene.doc.body.appendChild(element);
  let destroyed = false;
  return {
    element,
    offsetX: geometry.offsetX,
    offsetY: geometry.offsetY,
    position,
    setDetach(detach, popout = null) {
      if (destroyed) return;
      applyDragPreviewDetach(element, scene, detach, popout, t);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      element.remove();
    },
  };
}

export interface NativeDragPreviewHandle extends DragPreviewHandle {}

/**
 * Native presenter: append a visible snapshot element, ask the browser's
 * `DataTransfer` to capture it, then remove the transient node next task.
 * `setDragImage` failures (synthetic DataTransfer/unsupported hosts) degrade
 * silently and never break payload transport.
 */
export function presentNativeDragPreview(
  scene: DragPreviewScene,
  dataTransfer: DataTransfer,
): NativeDragPreviewHandle | null {
  const built = buildDragPreview(scene);
  const { element, geometry } = built;
  // Keep the snapshot element in the visible viewport at the origin; CSS owns
  // its fixed styling and the builder intentionally does not write pointer
  // translates.
  setTranslate(element, 0, 0);
  scene.doc.body.appendChild(element);
  try {
    if (typeof dataTransfer.setDragImage === "function") {
      dataTransfer.setDragImage(element, geometry.offsetX, geometry.offsetY);
    }
  } catch {
    // Synthetic/support-limited DataTransfer: carry on with payload transport.
  }

  const win = scene.doc.defaultView ?? (typeof window !== "undefined" ? window : null);
  let destroyed = false;
  let timer: number | null = null;
  const cleanup = (): void => {
    if (destroyed) return;
    destroyed = true;
    if (timer !== null) {
      if (win && typeof win.clearTimeout === "function") win.clearTimeout(timer);
      else if (typeof clearTimeout === "function") clearTimeout(timer);
      timer = null;
    }
    element.remove();
  };

  if (win && typeof win.setTimeout === "function") {
    timer = win.setTimeout(cleanup, 0);
  } else if (typeof setTimeout === "function") {
    timer = setTimeout(cleanup, 0) as unknown as number;
  } else {
    cleanup();
  }
  return {
    element,
    offsetX: geometry.offsetX,
    offsetY: geometry.offsetY,
    destroy: cleanup,
  };
}
