/**
 * Native DOM controller for `@niri-layout/floating`.
 *
 * Controlled mount: the host owns `FloatingDoc` and applies commands from
 * `onCommand`; the controller never mutates the doc or owns history. Window
 * content is host-rendered into each window body via `renderWindow` and keeps
 * its DOM/state while minimized or moved. All interactions use native Pointer
 * Events + pointer capture; drag/resize previews are coalesced in rAF and
 * commit a single `set-window-bounds` / `set-window-state` on pointerup.
 */
import {
  DEFAULT_WORK_AREA,
  clampFloatingRect,
  floatingWindowMinSize,
  getFloatingWindow,
  moveFloatingRect,
  resizeFloatingRect,
  resolveFloatingGeometry,
  resolveFloatingSnapTarget,
  type FloatingBox,
  type FloatingCommand,
  type FloatingDoc,
  type FloatingGeometry,
  type FloatingGeometryOptions,
  type FloatingRect,
  type FloatingResizeDirection,
  type FloatingSize,
  type FloatingSnapTarget,
  type FloatingWindow,
  type FloatingWindowId,
  type FloatingWorkArea,
} from "./index.ts";
import { floatingTranslator, type FloatingI18n } from "./i18n.ts";
import { ensureFloatingStyles } from "./styles.ts";

export type FloatingWindowRenderer = (
  windowId: FloatingWindowId,
  slot: HTMLElement,
  window: FloatingWindow,
) => void | (() => void);

export type FloatingTheme = "auto" | "day" | "night" | "warm";
export type FloatingDensity = "auto" | "compact" | "default" | "touch";

export interface FloatingMountOptions {
  /** Existing positioned host element; the overlay root is appended inside it. */
  root: HTMLElement;
  doc: FloatingDoc;
  renderWindow: FloatingWindowRenderer;
  onCommand: (command: FloatingCommand) => void;
  /** Resolve a work area per window (floating-root coordinates). */
  getWorkArea?: (window: FloatingWindow) => FloatingWorkArea;
  /** Named work areas selected by `window.workAreaId` (or static list). */
  workAreas?: readonly FloatingWorkArea[] | (() => readonly FloatingWorkArea[]);
  minWidth?: number;
  minHeight?: number;
  /** Show the minimized-window dock (default true). */
  minimizedDock?: boolean;
  /** Snap distance in px at work-area edges; 0 disables snapping (default 14). */
  snapThreshold?: number;
  i18n?: FloatingI18n;
  injectStyles?: boolean;
  styleNonce?: string;
  theme?: FloatingTheme;
  density?: FloatingDensity;
  onFocusChange?: (focusedId: FloatingWindowId | null) => void;
  /** Close button delegates to the host when provided (host should remove). */
  onRequestClose?: (window: FloatingWindow) => void;
  /** Optional pop-out action button in the titlebar. */
  onRequestPopout?: (window: FloatingWindow) => void;
  /** Optional dock-back action button in the titlebar. */
  onRequestDockBack?: (window: FloatingWindow) => void;
}

export interface FloatingHandle {
  readonly element: HTMLElement;
  readonly container: HTMLElement;
  readonly doc: FloatingDoc;
  update(doc: FloatingDoc): void;
  setI18n(i18n: FloatingI18n | undefined): void;
  setTheme(theme: FloatingTheme | null): void;
  setDensity(density: FloatingDensity | null): void;
  focusWindow(windowId: FloatingWindowId): void;
  blurWindow(): void;
  minimizeWindow(windowId: FloatingWindowId): void;
  restoreWindow(windowId: FloatingWindowId): void;
  toggleMaximize(windowId: FloatingWindowId): void;
  closeWindow(windowId: FloatingWindowId): void;
  getWindowElement(windowId: FloatingWindowId): HTMLElement | null;
  getWindowBody(windowId: FloatingWindowId): HTMLElement | null;
  destroy(): void;
}

const RESIZE_DIRECTIONS: readonly FloatingResizeDirection[] = [
  "n",
  "s",
  "e",
  "w",
  "ne",
  "nw",
  "se",
  "sw",
];

const DRAG_THRESHOLD = 4;

interface WindowRecord {
  id: FloatingWindowId;
  frame: HTMLElement;
  titlebar: HTMLElement;
  titleText: HTMLElement;
  actions: HTMLElement;
  body: HTMLElement;
  buttons: {
    minimize: HTMLButtonElement;
    maximize: HTMLButtonElement;
    close: HTMLButtonElement;
    popout?: HTMLButtonElement;
    dockBack?: HTMLButtonElement;
  };
  cleanup?: (() => void) | undefined;
}

interface GestureBase {
  kind: "drag" | "resize";
  pointerId: number;
  windowId: FloatingWindowId;
  frame: HTMLElement;
  grabEl: HTMLElement;
  startPointer: { x: number; y: number };
  startRect: FloatingRect;
  workArea: FloatingWorkArea;
  minSize: FloatingSize;
  overlayRect: DOMRect;
  moved: boolean;
  direction?: FloatingResizeDirection;
  latestRect: FloatingRect;
  latestSnap: FloatingSnapTarget | null;
}

let floatingInstanceSeq = 0;

function roundPx(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function px(value: number): string {
  return `${roundPx(value)}px`;
}

function translate(x: number, y: number): string {
  return `translate3d(${px(x)}, ${px(y)}, 0)`;
}

function setRectStyle(node: HTMLElement, rect: FloatingRect): void {
  node.style.transform = translate(rect.x, rect.y);
  node.style.width = px(rect.width);
  node.style.height = px(rect.height);
}

function isInteractiveElement(target: Element): boolean {
  return Boolean(
    target.closest(
      "input, textarea, select, button, a[href], [contenteditable='true'], .cm-content, [data-no-drag]",
    ),
  );
}

/** Mount the floating-window DOM controller. */
export function mountFloating(options: FloatingMountOptions): FloatingHandle {
  const host = options.root;
  const doc = host.ownerDocument;
  const win = doc.defaultView ?? window;
  const overlay = doc.createElement("div");
  overlay.className = "nl-floating-root";
  overlay.dataset.nlPart = "floating-root";
  overlay.setAttribute("role", "group");
  const instanceId = ++floatingInstanceSeq;

  let currentDoc = options.doc;
  let translator = floatingTranslator(options.i18n);
  let destroyed = false;
  let lastNotifiedFocus = currentDoc.focusedId;
  let lastGeometry: FloatingGeometry | null = null;
  let activeGesture: GestureBase | null = null;
  let previewFrame = 0;
  let dockSignature = "";
  let titleSeq = 0;
  const minimizeDock = options.minimizedDock !== false;
  const snapThreshold = options.snapThreshold ?? 14;

  const records = new Map<FloatingWindowId, WindowRecord>();

  if (options.injectStyles !== false) {
    ensureFloatingStyles({
      document: doc,
      ...(options.styleNonce !== undefined ? { nonce: options.styleNonce } : {}),
    });
  }

  const snapPreview = doc.createElement("div");
  snapPreview.className = "nl-floating-snap-preview";
  snapPreview.dataset.nlPart = "floating-snap-preview";
  snapPreview.setAttribute("aria-hidden", "true");
  snapPreview.hidden = true;

  const dockEl = doc.createElement("div");
  dockEl.className = "nl-floating-dock";
  dockEl.dataset.nlPart = "floating-dock";
  dockEl.setAttribute("role", "region");
  dockEl.hidden = true;

  overlay.append(snapPreview, dockEl);
  host.appendChild(overlay);

  // Keep all pointer/keyboard/wheel/focus traffic local to the floating
  // overlay so the layout root underneath never treats floating interactions
  // as niri gestures or shortcuts. The host focus arbiter handles focus state.
  const stopBubble = (event: Event): void => {
    event.stopPropagation();
  };
  const GUARDED_EVENTS = [
    "pointerdown",
    "pointerover",
    "pointerout",
    "click",
    "dblclick",
    "keydown",
    "wheel",
    "touchstart",
    "touchmove",
    "touchend",
    "touchcancel",
    "focusin",
    "focusout",
    "contextmenu",
  ] as const;
  for (const type of GUARDED_EVENTS) {
    overlay.addEventListener(type, stopBubble);
  }

  const i18nT = (key: string, params?: Record<string, string | number>): string =>
    translator(key, params);

  function emit(command: FloatingCommand): void {
    if (destroyed) return;
    options.onCommand(command);
  }

  function applyAppearance(): void {
    const theme = options.theme;
    if (theme === undefined || theme === "auto") delete overlay.dataset.floatingTheme;
    else overlay.dataset.floatingTheme = theme;
    const density = options.density;
    if (density === undefined || density === "auto") delete overlay.dataset.floatingDensity;
    else overlay.dataset.floatingDensity = density;
  }
  applyAppearance();
  overlay.setAttribute("aria-label", i18nT("floating.region"));

  function geometryOptions(): FloatingGeometryOptions {
    const out: FloatingGeometryOptions = {};
    if (options.getWorkArea) {
      out.getWorkArea = options.getWorkArea;
    } else if (options.workAreas) {
      const areas =
        typeof options.workAreas === "function" ? options.workAreas() : options.workAreas;
      if (areas.length > 0) out.workAreas = areas;
    }
    if (!out.getWorkArea && !out.workAreas) {
      const width =
        overlay.clientWidth > 0
          ? overlay.clientWidth
          : host.clientWidth > 0
            ? host.clientWidth
            : DEFAULT_WORK_AREA.width;
      const height =
        overlay.clientHeight > 0
          ? overlay.clientHeight
          : host.clientHeight > 0
            ? host.clientHeight
            : DEFAULT_WORK_AREA.height;
      out.workAreas = [{ id: "root", x: 0, y: 0, width, height }];
    }
    if (options.minWidth !== undefined) out.minWidth = options.minWidth;
    if (options.minHeight !== undefined) out.minHeight = options.minHeight;
    return out;
  }

  function geometryFor(window: FloatingWindow): {
    box: FloatingBox;
    workArea: FloatingWorkArea;
    minSize: FloatingSize;
  } {
    const geometry = lastGeometry;
    const box = geometry?.byId[window.id];
    if (box) return { box, workArea: box.workArea, minSize: box.minSize };
    const workArea = { ...DEFAULT_WORK_AREA };
    const minSize = floatingWindowMinSize(window, geometryOptions());
    return {
      box: {
        windowId: window.id,
        state: window.state ?? "normal",
        visible: window.state !== "minimized",
        focused: currentDoc.focusedId === window.id,
        z: 1,
        rect: clampFloatingRect(window.bounds, workArea, minSize),
        normalBounds: { ...window.bounds },
        workArea,
        minSize,
      },
      workArea,
      minSize,
    };
  }

  function setButtonLabel(
    button: HTMLButtonElement,
    label: string,
    text: string,
  ): void {
    button.title = label;
    button.setAttribute("aria-label", label);
    button.textContent = text;
  }

  function syncWindowChrome(record: WindowRecord, window: FloatingWindow): void {
    const title = window.title ?? i18nT("floating.defaultTitle");
    record.titleText.textContent = title;
    record.frame.setAttribute("aria-labelledby", record.titleText.id);
    const state = window.state ?? "normal";
    record.frame.dataset.floatingWindowState = state;
    record.frame.dataset.floatingResizable = window.resizable === false ? "false" : "true";
    record.frame.dataset.floatingDraggable = window.draggable === false ? "false" : "true";
    setButtonLabel(record.buttons.minimize, i18nT("floating.actions.minimize"), "—");
    if (state === "maximized") {
      setButtonLabel(record.buttons.maximize, i18nT("floating.actions.restore"), "❐");
    } else {
      setButtonLabel(record.buttons.maximize, i18nT("floating.actions.maximize"), "□");
    }
    record.buttons.minimize.disabled = state === "minimized";
    if (record.buttons.popout) {
      setButtonLabel(record.buttons.popout, i18nT("floating.actions.popout"), "↗");
    }
    if (record.buttons.dockBack) {
      setButtonLabel(record.buttons.dockBack, i18nT("floating.actions.dockBack"), "↩");
    }
    setButtonLabel(record.buttons.close, i18nT("floating.actions.close"), "×");
  }

  function createWindowRecord(window: FloatingWindow): WindowRecord {
    const frame = doc.createElement("section");
    frame.className = "nl-floating-window";
    frame.dataset.windowId = window.id;
    frame.dataset.nlPart = "floating-window";
    frame.dataset.floatingWindowId = window.id;
    frame.tabIndex = -1;
    frame.setAttribute("role", "dialog");
    frame.setAttribute("aria-modal", "false");

    const titlebar = doc.createElement("div");
    titlebar.className = "nl-floating-title";
    titlebar.dataset.floatingDragHandle = "true";
    titlebar.tabIndex = 0;

    const titleText = doc.createElement("span");
    titleText.className = "nl-floating-title-text";
    titleSeq += 1;
    titleText.id = `nl-floating-title-${instanceId}-${titleSeq}`;

    const actions = doc.createElement("span");
    actions.className = "nl-floating-actions";

    const makeButton = (action: string): HTMLButtonElement => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "nl-floating-action";
      button.dataset.floatingAction = action;
      actions.appendChild(button);
      return button;
    };
    const minimize = makeButton("minimize");
    const maximize = makeButton("maximize");
    const popout = options.onRequestPopout ? makeButton("popout") : undefined;
    const dockBack = options.onRequestDockBack ? makeButton("dockBack") : undefined;
    const close = makeButton("close");
    titlebar.append(titleText, actions);

    const body = doc.createElement("div");
    body.className = "nl-floating-body";
    body.dataset.nlPart = "floating-body";

    frame.append(titlebar, body);
    for (const direction of RESIZE_DIRECTIONS) {
      const handle = doc.createElement("div");
      handle.className = "nl-floating-resize";
      handle.dataset.floatingResize = direction;
      handle.dataset.nlPart = "floating-resize";
      handle.setAttribute("aria-hidden", "true");
      frame.appendChild(handle);
    }
    overlay.insertBefore(frame, snapPreview);

    const record: WindowRecord = {
      id: window.id,
      frame,
      titlebar,
      titleText,
      actions,
      body,
      buttons: {
        minimize,
        maximize,
        close,
        ...(popout ? { popout } : {}),
        ...(dockBack ? { dockBack } : {}),
      },
    };
    records.set(window.id, record);
    const cleanup = options.renderWindow(window.id, body, window);
    if (typeof cleanup === "function") record.cleanup = cleanup;
    syncWindowChrome(record, window);
    return record;
  }

  function removeRecord(record: WindowRecord): void {
    records.delete(record.id);
    try {
      record.cleanup?.();
    } finally {
      record.frame.remove();
    }
  }

  function reconcileWindows(): void {
    const present = new Set(currentDoc.windows.map((window) => window.id));
    for (const [id, record] of [...records]) {
      if (!present.has(id)) removeRecord(record);
    }
    for (const window of currentDoc.windows) {
      if (!records.has(window.id)) createWindowRecord(window);
    }
  }

  function syncDock(): void {
    const minimized = currentDoc.windows.filter((window) => window.state === "minimized");
    const signature = minimized
      .map((window) => `${window.id}\u0000${window.title ?? ""}`)
      .join("\u0001");
    if (!minimizeDock || minimized.length === 0) {
      dockEl.hidden = true;
      if (dockSignature !== "") {
        dockEl.replaceChildren();
        dockSignature = "";
      }
      return;
    }
    dockEl.hidden = false;
    if (signature === dockSignature) return;
    dockSignature = signature;
    dockEl.setAttribute("aria-label", i18nT("floating.dock.region"));
    const buttons = minimized.map((window) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.className = "nl-floating-dock-btn";
      button.dataset.floatingDockId = window.id;
      const title = window.title ?? i18nT("floating.defaultTitle");
      button.textContent = title;
      const label = i18nT("floating.dock.restore", { title });
      button.title = label;
      button.setAttribute("aria-label", label);
      return button;
    });
    dockEl.replaceChildren(...buttons);
  }

  function renderGeometry(): void {
    const geometry = resolveFloatingGeometry(currentDoc, geometryOptions());
    lastGeometry = geometry;
    for (const window of currentDoc.windows) {
      const record = records.get(window.id);
      const box = geometry.byId[window.id];
      if (!record || !box) continue;
      record.frame.hidden = !box.visible;
      record.frame.inert = !box.visible;
      if (box.visible) record.frame.removeAttribute("aria-hidden");
      else record.frame.setAttribute("aria-hidden", "true");
      record.frame.dataset.floatingActive = box.focused ? "true" : "false";
      record.frame.classList.toggle("is-active", box.focused);
      record.frame.style.zIndex = String(box.z);
      setRectStyle(record.frame, box.rect);
    }
    syncDock();
  }

  function refreshChrome(): void {
    overlay.setAttribute("aria-label", i18nT("floating.region"));
    dockSignature = "";
    for (const window of currentDoc.windows) {
      const record = records.get(window.id);
      if (record) syncWindowChrome(record, window);
    }
    syncDock();
  }

  function cancelPendingPreview(): void {
    if (previewFrame !== 0) {
      win.cancelAnimationFrame(previewFrame);
      previewFrame = 0;
    }
  }

  function hideSnapPreview(): void {
    snapPreview.hidden = true;
    delete snapPreview.dataset.zone;
  }

  function updatePreview(frame: HTMLElement, rect: FloatingRect, snap: FloatingSnapTarget | null): void {
    if (previewFrame !== 0) return;
    previewFrame = win.requestAnimationFrame(() => {
      previewFrame = 0;
      if (!activeGesture) return;
      setRectStyle(frame, rect);
      if (snap) {
        snapPreview.hidden = false;
        snapPreview.dataset.zone = snap.zone;
        setRectStyle(snapPreview, snap.rect);
      } else {
        hideSnapPreview();
      }
    });
  }

  function clearGestureState(): void {
    cancelPendingPreview();
    hideSnapPreview();
    delete overlay.dataset.floatingGesture;
    if (activeGesture) {
      const gesture = activeGesture;
      activeGesture = null;
      win.removeEventListener("pointermove", onGestureMove, true);
      win.removeEventListener("pointerup", onGestureUp, true);
      win.removeEventListener("pointercancel", onGestureCancel, true);
      win.removeEventListener("keydown", onGestureKeyDown, true);
      win.removeEventListener("blur", onGestureCancel);
      gesture.grabEl.removeEventListener("lostpointercapture", onGestureLostCapture as EventListener);
      try {
        if (gesture.grabEl.hasPointerCapture?.(gesture.pointerId)) {
          gesture.grabEl.releasePointerCapture(gesture.pointerId);
        }
      } catch {
        // Capture may already be gone.
      }
    }
  }

  function cancelGesture(): void {
    const gesture = activeGesture;
    if (!gesture) return;
    clearGestureState();
    renderGeometry();
  }

  function computeGestureRect(gesture: GestureBase, clientX: number, clientY: number): void {
    const dx = clientX - gesture.startPointer.x;
    const dy = clientY - gesture.startPointer.y;
    const distance = Math.hypot(dx, dy);
    if (!gesture.moved && distance < DRAG_THRESHOLD) return;
    gesture.moved = true;
    if (gesture.kind === "resize") {
      const direction = gesture.direction ?? "se";
      gesture.latestRect = resizeFloatingRect(
        gesture.startRect,
        direction,
        dx,
        dy,
        gesture.workArea,
        gesture.minSize,
      );
      gesture.latestSnap = null;
      return;
    }
    gesture.latestRect = moveFloatingRect(
      gesture.startRect,
      dx,
      dy,
      gesture.workArea,
      gesture.minSize,
    );
    const pointer = {
      x: clientX - gesture.overlayRect.left,
      y: clientY - gesture.overlayRect.top,
    };
    gesture.latestSnap =
      snapThreshold > 0
        ? resolveFloatingSnapTarget(pointer, gesture.workArea, snapThreshold)
        : null;
  }

  function onGestureMove(event: PointerEvent): void {
    const gesture = activeGesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    computeGestureRect(gesture, event.clientX, event.clientY);
    if (!gesture.moved) return;
    event.preventDefault();
    updatePreview(gesture.frame, gesture.latestRect, gesture.latestSnap);
  }

  function commitGesture(gesture: GestureBase): void {
    if (gesture.kind === "drag") {
      if (gesture.latestSnap?.zone === "top") {
        emit({
          type: "set-window-state",
          windowId: gesture.windowId,
          state: "maximized",
        });
      } else if (gesture.latestSnap) {
        emit({
          type: "set-window-bounds",
          windowId: gesture.windowId,
          bounds: { ...gesture.latestSnap.rect },
        });
      } else {
        emit({
          type: "set-window-bounds",
          windowId: gesture.windowId,
          bounds: { ...gesture.latestRect },
        });
      }
      return;
    }
    emit({
      type: "set-window-bounds",
      windowId: gesture.windowId,
      bounds: { ...gesture.latestRect },
    });
  }

  function onGestureUp(event: PointerEvent): void {
    const gesture = activeGesture;
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    if (event.type === "pointerup") {
      computeGestureRect(gesture, event.clientX, event.clientY);
      if (gesture.moved) {
        latestFrameStyle(gesture.frame, gesture.latestRect);
        clearGestureState();
        commitGesture(gesture);
      } else {
        clearGestureState();
        renderGeometry();
      }
      return;
    }
    cancelGesture();
  }

  function latestFrameStyle(frame: HTMLElement, rect: FloatingRect): void {
    setRectStyle(frame, rect);
  }

  function onGestureCancel(): void {
    cancelGesture();
  }

  function onGestureLostCapture(event: Event): void {
    const gesture = activeGesture;
    if (!gesture) return;
    if (event.target !== gesture.grabEl) return;
    cancelGesture();
  }

  function onGestureKeyDown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !activeGesture) return;
    event.preventDefault();
    event.stopPropagation();
    cancelGesture();
  }

  function beginGesture(
    kind: "drag" | "resize",
    window: FloatingWindow,
    frame: HTMLElement,
    grabEl: HTMLElement,
    event: PointerEvent,
    direction?: FloatingResizeDirection,
  ): void {
    if (activeGesture) clearGestureState();
    const resolved = geometryFor(window);
    const gesture: GestureBase = {
      kind,
      pointerId: event.pointerId,
      windowId: window.id,
      frame,
      grabEl,
      startPointer: { x: event.clientX, y: event.clientY },
      startRect: { ...resolved.box.rect },
      workArea: resolved.workArea,
      minSize: resolved.minSize,
      overlayRect: overlay.getBoundingClientRect(),
      moved: false,
      latestRect: { ...resolved.box.rect },
      latestSnap: null,
      ...(direction !== undefined ? { direction } : {}),
    };
    activeGesture = gesture;
    overlay.dataset.floatingGesture = kind;
    grabEl.addEventListener("lostpointercapture", onGestureLostCapture as EventListener);
    win.addEventListener("pointermove", onGestureMove, true);
    win.addEventListener("pointerup", onGestureUp, true);
    win.addEventListener("pointercancel", onGestureUp, true);
    win.addEventListener("keydown", onGestureKeyDown, true);
    win.addEventListener("blur", onGestureCancel);
    try {
      grabEl.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is best-effort; window listeners still track the pointer.
    }
  }

  function emitFocus(windowId: FloatingWindowId): void {
    if (currentDoc.focusedId === windowId) return;
    emit({ type: "focus-window", windowId });
  }

  function onOverlayPointerDownCapture(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const frame = target.closest<HTMLElement>(".nl-floating-window");
    if (!frame || !overlay.contains(frame)) return;
    const id = frame.dataset.windowId;
    if (!id) return;
    emitFocus(id);
    const nearestLayoutRoot = target.closest(".nl-root");
    const insideNestedLayout =
      nearestLayoutRoot !== null && nearestLayoutRoot !== overlay.parentElement;
    if (
      !insideNestedLayout &&
      !isInteractiveElement(target) &&
      !target.closest("[data-floating-drag-handle]")
    ) {
      frame.focus({ preventScroll: true });
    }
  }

  function onOverlayFocusIn(event: FocusEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const frame = target.closest<HTMLElement>(".nl-floating-window");
    if (!frame || !overlay.contains(frame)) return;
    const id = frame.dataset.windowId;
    if (id) emitFocus(id);
  }

  function onOverlayPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    if (activeGesture) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const frame = target.closest<HTMLElement>(".nl-floating-window");
    if (!frame || !overlay.contains(frame)) return;
    const id = frame.dataset.windowId;
    if (!id) return;
    const window = getFloatingWindow(currentDoc, id);
    if (!window) return;

    const resizeHandle = target.closest<HTMLElement>("[data-floating-resize]");
    if (resizeHandle && frame.contains(resizeHandle)) {
      const state = window.state ?? "normal";
      if (window.resizable === false || state !== "normal") return;
      const direction = resizeHandle.dataset.floatingResize as
        | FloatingResizeDirection
        | undefined;
      if (!direction || !RESIZE_DIRECTIONS.includes(direction)) return;
      event.preventDefault();
      beginGesture("resize", window, frame, resizeHandle, event, direction);
      return;
    }

    const dragHandle = target.closest<HTMLElement>("[data-floating-drag-handle]");
    if (
      dragHandle &&
      frame.contains(dragHandle) &&
      dragHandle === target.closest(".nl-floating-title") &&
      !isInteractiveElement(target)
    ) {
      const state = window.state ?? "normal";
      if (window.draggable === false || state !== "normal") return;
      event.preventDefault();
      beginGesture("drag", window, frame, dragHandle, event);
    }
  }

  function onOverlayDblClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element) || isInteractiveElement(target)) return;
    const titlebar = target.closest<HTMLElement>(".nl-floating-title");
    if (!titlebar) return;
    const frame = titlebar.closest<HTMLElement>(".nl-floating-window");
    const id = frame?.dataset.windowId;
    if (!id) return;
    const window = getFloatingWindow(currentDoc, id);
    if (!window) return;
    event.preventDefault();
    emit({
      type: "set-window-state",
      windowId: id,
      state: (window.state ?? "normal") === "maximized" ? "normal" : "maximized",
    });
  }

  function closeWindowId(id: FloatingWindowId): void {
    const window = getFloatingWindow(currentDoc, id);
    if (!window) return;
    if (options.onRequestClose) options.onRequestClose(window);
    else emit({ type: "remove-window", windowId: id });
  }

  function focusWindowId(id: FloatingWindowId): void {
    if (!getFloatingWindow(currentDoc, id)) return;
    emit({ type: "focus-window", windowId: id });
    const record = records.get(id);
    if (record && !record.frame.hidden) record.frame.focus({ preventScroll: true });
  }

  function onOverlayClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const dockButton = target.closest<HTMLElement>("[data-floating-dock-id]");
    if (dockButton && dockEl.contains(dockButton)) {
      const id = dockButton.dataset.floatingDockId;
      if (id) focusWindowId(id);
      return;
    }
    const actionButton = target.closest<HTMLElement>("[data-floating-action]");
    if (!actionButton) return;
    const frame = actionButton.closest<HTMLElement>(".nl-floating-window");
    const id = frame?.dataset.windowId;
    if (!id) return;
    const window = getFloatingWindow(currentDoc, id);
    if (!window) return;
    const action = actionButton.dataset.floatingAction;
    switch (action) {
      case "minimize":
        emit({ type: "set-window-state", windowId: id, state: "minimized" });
        break;
      case "maximize":
        emit({
          type: "set-window-state",
          windowId: id,
          state: (window.state ?? "normal") === "maximized" ? "normal" : "maximized",
        });
        break;
      case "close":
        closeWindowId(id);
        break;
      case "popout":
        options.onRequestPopout?.(window);
        break;
      case "dockBack":
        options.onRequestDockBack?.(window);
        break;
    }
  }

  function onOverlayKeyDown(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (isInteractiveElement(target)) return;
    const frame = target.closest<HTMLElement>(".nl-floating-window");
    if (!frame || !overlay.contains(frame)) return;
    const id = frame.dataset.windowId;
    if (!id) return;
    const window = getFloatingWindow(currentDoc, id);
    if (!window) return;
    if (event.altKey || event.metaKey) return;
    const nearestLayoutRoot = target.closest(".nl-root");
    if (nearestLayoutRoot !== null && nearestLayoutRoot !== overlay.parentElement) return;
    let dx = 0;
    let dy = 0;
    switch (event.key) {
      case "ArrowLeft":
        dx = -1;
        break;
      case "ArrowRight":
        dx = 1;
        break;
      case "ArrowUp":
        dy = -1;
        break;
      case "ArrowDown":
        dy = 1;
        break;
      default:
        return;
    }
    const state = window.state ?? "normal";
    if (state !== "normal") return;
    const step = event.shiftKey ? 1 : 16;
    const resolved = geometryFor(window);
    if (event.ctrlKey) {
      if (window.resizable === false) return;
      const next = resizeFloatingRect(
        resolved.box.rect,
        "se",
        dx * step,
        dy * step,
        resolved.workArea,
        resolved.minSize,
      );
      event.preventDefault();
      emit({ type: "set-window-bounds", windowId: id, bounds: next });
      return;
    }
    if (window.draggable === false) return;
    const next = moveFloatingRect(
      resolved.box.rect,
      dx * step,
      dy * step,
      resolved.workArea,
      resolved.minSize,
    );
    event.preventDefault();
    emit({ type: "set-window-bounds", windowId: id, bounds: next });
  }

  overlay.addEventListener("pointerdown", onOverlayPointerDownCapture, true);
  overlay.addEventListener("pointerdown", onOverlayPointerDown);
  overlay.addEventListener("focusin", onOverlayFocusIn);
  overlay.addEventListener("click", onOverlayClick);
  overlay.addEventListener("dblclick", onOverlayDblClick);
  overlay.addEventListener("keydown", onOverlayKeyDown);

  const onHostResize = (): void => {
    if (!destroyed) renderGeometry();
  };
  let resizeObserver: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(onHostResize);
    resizeObserver.observe(host);
  }
  win.addEventListener("resize", onHostResize);

  function update(nextDoc: FloatingDoc): void {
    if (destroyed) return;
    const previousFocused = currentDoc.focusedId;
    const previousRecord = previousFocused ? records.get(previousFocused) : undefined;
    const activeBefore = doc.activeElement;
    const focusWasInPrevious = Boolean(
      activeBefore && previousRecord && previousRecord.frame.contains(activeBefore),
    );
    currentDoc = nextDoc;
    if (activeGesture) {
      const gestureWindow = getFloatingWindow(currentDoc, activeGesture.windowId);
      if (!gestureWindow || (gestureWindow.state ?? "normal") !== "normal") {
        clearGestureState();
      }
    }
    reconcileWindows();
    for (const window of currentDoc.windows) {
      const record = records.get(window.id);
      if (record) syncWindowChrome(record, window);
    }
    renderGeometry();
    if (previousFocused && previousFocused !== currentDoc.focusedId) {
      const previousWindow = getFloatingWindow(currentDoc, previousFocused);
      const previousHidden = !previousWindow || previousWindow.state === "minimized";
      const nextFocused = currentDoc.focusedId;
      const nextRecord = nextFocused ? records.get(nextFocused) : undefined;
      const activeNow = doc.activeElement;
      const focusLost =
        focusWasInPrevious || activeNow === null || activeNow === doc.body;
      if (previousHidden && nextRecord && !nextRecord.frame.hidden && focusLost) {
        nextRecord.frame.focus({ preventScroll: true });
      }
    }
    const focused = currentDoc.focusedId;
    if (focused !== lastNotifiedFocus) {
      lastNotifiedFocus = focused;
      options.onFocusChange?.(focused);
    }
  }

  reconcileWindows();
  refreshChrome();
  renderGeometry();

  const handle: FloatingHandle = {
    get element() {
      return overlay;
    },
    get container() {
      return host;
    },
    get doc() {
      return currentDoc;
    },
    update,
    setI18n(i18n) {
      translator = floatingTranslator(i18n);
      refreshChrome();
    },
    setTheme(theme) {
      if (theme === null || theme === "auto") delete overlay.dataset.floatingTheme;
      else overlay.dataset.floatingTheme = theme;
    },
    setDensity(density) {
      if (density === null || density === "auto") delete overlay.dataset.floatingDensity;
      else overlay.dataset.floatingDensity = density;
    },
    focusWindow: focusWindowId,
    blurWindow() {
      if (currentDoc.focusedId !== null) emit({ type: "blur-window" });
    },
    minimizeWindow(id) {
      if (getFloatingWindow(currentDoc, id)) {
        emit({ type: "set-window-state", windowId: id, state: "minimized" });
      }
    },
    restoreWindow(id) {
      focusWindowId(id);
    },
    toggleMaximize(id) {
      const window = getFloatingWindow(currentDoc, id);
      if (!window) return;
      emit({
        type: "set-window-state",
        windowId: id,
        state: (window.state ?? "normal") === "maximized" ? "normal" : "maximized",
      });
    },
    closeWindow: closeWindowId,
    getWindowElement(id) {
      return records.get(id)?.frame ?? null;
    },
    getWindowBody(id) {
      return records.get(id)?.body ?? null;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearGestureState();
      resizeObserver?.disconnect();
      win.removeEventListener("resize", onHostResize);
      overlay.removeEventListener("pointerdown", onOverlayPointerDownCapture, true);
      overlay.removeEventListener("pointerdown", onOverlayPointerDown);
      overlay.removeEventListener("focusin", onOverlayFocusIn);
      overlay.removeEventListener("click", onOverlayClick);
      overlay.removeEventListener("dblclick", onOverlayDblClick);
      overlay.removeEventListener("keydown", onOverlayKeyDown);
      for (const type of GUARDED_EVENTS) overlay.removeEventListener(type, stopBubble);
      for (const record of [...records.values()]) removeRecord(record);
      records.clear();
      overlay.remove();
    },
  };

  return handle;
}

export interface FloatingFocusArbiterOptions {
  /** Drive the layout's runtime input-exclusive mode. */
  setLayoutInputExclusive(enabled: boolean): void;
  onChange?: (surface: "layout" | "floating") => void;
}

export interface FloatingFocusArbiter {
  readonly surface: "layout" | "floating";
  /** Call from the floating controller's `onFocusChange` (null => layout). */
  focusFloating(focusedId: FloatingWindowId | null): void;
  /** Call when the layout gains pointer/focus ownership. */
  focusLayout(): void;
  destroy(): void;
}

/**
 * Small host helper that keeps a layout surface and floating overlay mutually
 * exclusive: floating focus enables layout exclusive input and layout focus
 * releases it. Hosts remain free to implement their own arbiter instead.
 */
export function createFloatingFocusArbiter(
  options: FloatingFocusArbiterOptions,
): FloatingFocusArbiter {
  let surface: "layout" | "floating" = "layout";
  return {
    get surface() {
      return surface;
    },
    focusFloating(focusedId) {
      const next = focusedId === null ? "layout" : "floating";
      if (next === surface) return;
      surface = next;
      options.setLayoutInputExclusive(next === "floating");
      options.onChange?.(next);
    },
    focusLayout() {
      if (surface === "layout") return;
      surface = "layout";
      options.setLayoutInputExclusive(false);
      options.onChange?.("layout");
    },
    destroy() {
      if (surface === "floating") {
        surface = "layout";
        options.setLayoutInputExclusive(false);
        options.onChange?.("layout");
      }
    },
  };
}
