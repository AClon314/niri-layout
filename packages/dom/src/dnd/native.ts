/**
 * Experimental native HTML5 Drag & Drop backend for mouse drags.
 *
 * The browser owns the drag image and cross-window transport; this module
 * attaches native listeners, marks drag sources with `draggable`, serializes
 * branches via core `serializeBranch`, filters same-layout vs external drops
 * and delegates target resolution/feedback/commit to the shared drag core.
 * Touch/pen drags remain on the pointer backend.
 */
import {
  findNodePosition,
  parseBranchPayload,
  planBranchImport,
  resolveDragBackend,
  serializeBranch,
  type LayoutDoc,
  type NodeId,
} from "@niri-layout/core";
import { isInteractiveTarget } from "../dom.ts";
import type { LayoutI18n } from "../i18n.ts";
import {
  createDragPreviewScene,
  presentNativeDragPreview,
  type DragPreviewMode,
  type NativeDragPreviewHandle,
} from "../drag-preview.ts";
import {
  gesturesYieldToPane,
  type DragCore,
} from "./core.ts";
import type {
  DragFeedbackState,
  DragSourceInfo,
  DropTarget,
  InteractionHost,
  NativeDragConfig,
  NativeDragOrigin,
} from "./types.ts";

export const NATIVE_DRAG_MIME = "application/x-niri-layout+branch+json";
export const NATIVE_DRAG_KIND_MIME = "application/x-niri-layout+branch-kind";
export const NATIVE_DRAG_ORIGIN_MIME = "application/x-niri-layout+origin";

const NATIVE_DRAG_ORIGIN_FORMAT = "niri-layout/origin";
const NATIVE_DRAG_ORIGIN_VERSION = 1;
const NATIVE_DRAG_ORIGIN_KEYS = ["format", "version", "layerId", "nodeId", "kind"] as const;

export interface ResolvedNativeDragConfig {
  readonly mimeType: string;
  readonly kindMimeType: string;
  readonly originMimeType: string;
}

function isNonEmptyId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Runtime guard for a native drag origin supplied by a host callback. */
export function isNativeDragOrigin(value: unknown): value is NativeDragOrigin {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    isNonEmptyId(record.layerId) &&
    isNonEmptyId(record.nodeId) &&
    (record.kind === "pane" || record.kind === "pipe")
  );
}

/** Strictly serialize origin metadata; invalid origins return `null`. */
export function serializeNativeDragOrigin(origin: NativeDragOrigin): string | null {
  if (!isNativeDragOrigin(origin)) return null;
  return JSON.stringify({
    format: NATIVE_DRAG_ORIGIN_FORMAT,
    version: NATIVE_DRAG_ORIGIN_VERSION,
    layerId: origin.layerId,
    nodeId: origin.nodeId,
    kind: origin.kind,
  });
}

/** Strictly parse origin metadata: exact own keys, types and non-empty ids. */
export function parseNativeDragOrigin(raw: string): NativeDragOrigin | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== NATIVE_DRAG_ORIGIN_KEYS.length) return null;
  for (const key of NATIVE_DRAG_ORIGIN_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) return null;
  }
  if (record.format !== NATIVE_DRAG_ORIGIN_FORMAT) return null;
  if (record.version !== NATIVE_DRAG_ORIGIN_VERSION) return null;
  if (!isNonEmptyId(record.layerId) || !isNonEmptyId(record.nodeId)) return null;
  if (record.kind !== "pane" && record.kind !== "pipe") return null;
  return { layerId: record.layerId, nodeId: record.nodeId, kind: record.kind };
}

/** Normalize optional native drag MIME config (empty/invalid falls back). */
export function resolveNativeDragConfig(config?: NativeDragConfig): ResolvedNativeDragConfig {
  const mime =
    typeof config?.mimeType === "string" && config.mimeType.trim().length > 0
      ? config.mimeType.trim()
      : NATIVE_DRAG_MIME;
  const kindMime =
    typeof config?.kindMimeType === "string" && config.kindMimeType.trim().length > 0
      ? config.kindMimeType.trim()
      : NATIVE_DRAG_KIND_MIME;
  const originMime =
    typeof config?.originMimeType === "string" && config.originMimeType.trim().length > 0
      ? config.originMimeType.trim()
      : NATIVE_DRAG_ORIGIN_MIME;
  return { mimeType: mime, kindMimeType: kindMime, originMimeType: originMime };
}

export interface BranchDragData {
  json: string;
  kind: "pane" | "pipe" | "stack";
}

/** Serialize a branch subtree into the native drag payload (pure). */
export function buildBranchDragData(doc: LayoutDoc, nodeId: NodeId): BranchDragData | null {
  const payload = serializeBranch(doc, nodeId);
  if (!payload) return null;
  return { json: JSON.stringify(payload), kind: payload.rootKind };
}

function hasType(dataTransfer: DataTransfer | null | undefined, wanted: string): boolean {
  if (!dataTransfer) return false;
  const types = dataTransfer.types;
  if (!types) return false;
  const lower = wanted.toLowerCase();
  for (let index = 0; index < types.length; index += 1) {
    const value = types[index];
    if (typeof value === "string" && value.toLowerCase() === lower) return true;
  }
  return false;
}

export interface NativeDragBackendDeps {
  host: InteractionHost;
  core: DragCore;
  t: LayoutI18n["t"];
  config?: NativeDragConfig | undefined;
  dragSource: "header" | "pane";
  dragEnabled: boolean;
  isInputExclusive(): boolean;
  /** True when pointer drag owns input (active drag or last pointer was touch/pen). */
  shouldYieldNativeDrag(): boolean;
  /** Current shared drag preview mode (read at each dragstart, never cached). */
  getDragPreviewMode(): DragPreviewMode;
  /** Read-only document presentation disables drag starts and drops. */
  isDocumentMode(): boolean;
  cancelPointerGesture(): void;
  suppressNextClick(): void;
  announce(message: string): void;
}

export interface NativeDragBackend {
  attach(): void;
  detach(): void;
  syncAfterRender(): void;
  cancel(): boolean;
  readonly active: boolean;
  readonly dragging: boolean;
}

interface NativeDragSession extends DragFeedbackState {
  preview: NativeDragPreviewHandle | null;
  /** Escape keydown observed while the native drag was active. */
  escapeCancelled: boolean;
}

/**
 * Chromium suppresses `keydown` during a native drag, so an Escape cancel can
 * only be observed through the trailing `keyup` (or a late dragend) after
 * `dragend`. Defer drag-out fallback briefly to let that Escape keyup cancel
 * the pending pop-out instead of windowing the cancelled branch.
 */
const DRAGEND_FALLBACK_DELAY_MS = 80;

function emptyFeedback(): DragFeedbackState {
  return {
    source: "chip",
    nodeId: "",
    isPipe: false,
    sourcePipeId: "",
    label: "",
    lastClientX: 0,
    lastClientY: 0,
    target: null,
    hoist: false,
    dropLine: null,
    dropLineParent: null,
    indicator: null,
    indicatorParent: null,
    highlighted: null,
    hint: null,
    popoutHint: null,
  };
}

export function createNativeDragBackend(deps: NativeDragBackendDeps): NativeDragBackend {
  const { host, core, t } = deps;
  const doc = host.root.ownerDocument;
  const win = doc.defaultView ?? window;
  const resolved = resolveNativeDragConfig(deps.config);
  const mime = resolved.mimeType;
  const kindMime = resolved.kindMimeType;
  const originMime = resolved.originMimeType;
  const REJECT_KEY = "dom.drop.native.invalid";

  let attached = false;
  let session: NativeDragSession | null = null;
  let externalState: DragFeedbackState | null = null;
  let externalActive = false;
  let shield: HTMLElement | null = null;
  const marked = new Set<HTMLElement>();
  let pendingDragEndCommit: {
    state: NativeDragSession;
    target: DropTarget;
    timer: number;
  } | null = null;

  function cancelPendingDragEndCommit(): void {
    if (!pendingDragEndCommit) return;
    win.clearTimeout(pendingDragEndCommit.timer);
    pendingDragEndCommit = null;
  }

  function isOutsideViewport(clientX: number, clientY: number): boolean {
    return (
      clientX < 0 ||
      clientY < 0 ||
      clientX >= win.innerWidth ||
      clientY >= win.innerHeight
    );
  }

  function announceReject(): void {
    const text = t(REJECT_KEY);
    deps.announce(text === REJECT_KEY ? "Drop ignored" : text);
  }

  function hitTest(clientX: number, clientY: number): Element | null {
    const stack =
      typeof doc.elementsFromPoint === "function"
        ? doc.elementsFromPoint(clientX, clientY)
        : [];
    for (const item of stack) {
      if (!(item instanceof Element)) continue;
      if (item.closest(".nl-dnd-shield")) continue;
      if (item.closest(".nl-drag-ghost")) continue;
      if (item.closest(".nl-drop-indicator, .nl-drop-line, .nl-drop-hint, .nl-popout-hint")) {
        continue;
      }
      return item;
    }
    const under = doc.elementFromPoint(clientX, clientY);
    if (
      !(under instanceof Element) ||
      under.closest(".nl-dnd-shield") ||
      under.closest(".nl-drag-ghost") ||
      under.closest(".nl-drop-indicator, .nl-drop-line, .nl-drop-hint, .nl-popout-hint")
    ) {
      return null;
    }
    return under;
  }

  function ensureShield(): void {
    if (shield?.isConnected) {
      if (host.root.lastElementChild !== shield) host.root.appendChild(shield);
      host.root.classList.add("is-native-dragging");
      return;
    }
    shield = doc.createElement("div");
    shield.className = "nl-dnd-shield";
    shield.setAttribute("aria-hidden", "true");
    shield.dataset.nlPart = "dnd-shield";
    host.root.appendChild(shield);
    host.root.classList.add("is-native-dragging");
  }

  function removeShieldIfIdle(): void {
    if (session || externalActive) return;
    shield?.remove();
    shield = null;
    host.root.classList.remove("is-native-dragging");
  }

  function markDraggable(element: HTMLElement): void {
    if (marked.has(element)) return;
    // Never override a host-provided draggable attribute; only track ours.
    if (element.hasAttribute("draggable")) return;
    element.setAttribute("draggable", "true");
    marked.add(element);
  }

  function unmarkDraggable(element: HTMLElement): void {
    if (!marked.delete(element)) return;
    element.removeAttribute("draggable");
  }

  function clearMarks(): void {
    for (const element of [...marked]) unmarkDraggable(element);
  }

  function isExcludedSource(element: Element): boolean {
    return Boolean(
      element.closest(
        ".nl-pipe-settings, .nl-settings-panel, .is-layer-hidden, .is-tab-hidden, [inert]",
      ),
    );
  }

  function sourceDoc(): LayoutDoc {
    return host.getDoc();
  }

  function nativeSourceAllowed(info: DragSourceInfo): boolean {
    return resolveDragBackend(sourceDoc(), info.sourcePipeId) !== "pointer";
  }

  function resolveSource(target: Element): DragSourceInfo | null {
    if (!deps.dragEnabled) return null;
    if (deps.isInputExclusive()) return null;
    if (isExcludedSource(target)) return null;
    if (gesturesYieldToPane(target, sourceDoc())) return null;
    if (target.closest(".nl-pipe-settings, .nl-settings-panel")) return null;
    const result = resolveSourceInfo(target);
    if (!result || !nativeSourceAllowed(result)) return null;
    return result;
  }

  function resolveSourceInfo(target: Element): DragSourceInfo | null {

    const labelEl = target.closest<HTMLElement>(".nl-pipe-strip-label");
    if (labelEl) {
      const pipeId = labelEl.dataset.pipeId;
      const docNow = sourceDoc();
      const pipe = pipeId ? docNow.nodes[pipeId] : null;
      const position = pipeId ? findNodePosition(docNow, pipeId) : null;
      if (
        !pipeId ||
        pipe?.kind !== "pipe" ||
        !position ||
        docNow.nodes[position.parentId]?.kind !== "pipe"
      ) {
        return null;
      }
      return {
        source: "label",
        nodeId: pipeId,
        isPipe: true,
        sourcePipeId: position.parentId,
        label: pipe.label ?? pipe.id,
      };
    }

    const chip = target.closest<HTMLElement>(".nl-pipe-strip-tab");
    if (chip) {
      if (target !== chip) {
        const nested = target.closest(
          "input, textarea, select, button, a[href], [contenteditable='true'], [data-no-drag]",
        );
        if (nested && nested !== chip) return null;
      }
      const pipeId = chip.dataset.pipeId;
      const childId = chip.dataset.childId;
      if (!pipeId || !childId) return null;
      const docNow = sourceDoc();
      const node = docNow.nodes[childId];
      const isGroupHeader = chip.classList.contains("nl-single-tab-group-header");
      const isPipe = isGroupHeader || node?.kind === "pipe";
      return {
        source: "chip",
        nodeId: childId,
        isPipe,
        sourcePipeId: pipeId,
        label:
          isGroupHeader && node?.kind === "pipe"
            ? (node.label ?? node.id)
            : (chip.textContent ?? childId),
      };
    }

    const paneEl = target.closest<HTMLElement>(".nl-pane");
    if (!paneEl) return null;
    if (isInteractiveTarget(target)) return null;
    const paneId = paneEl.dataset.nodeId ?? paneEl.dataset.paneId;
    if (!paneId) return null;
    const docNow = sourceDoc();
    const paneNode = docNow.nodes[paneId];
    if (!paneNode || paneNode.kind !== "pane") return null;
    const inHeader = Boolean(target.closest(".nl-pane-header"));
    if (deps.dragSource !== "pane" && !inHeader) return null;
    const position = findNodePosition(docNow, paneId);
    return {
      source: "pane",
      nodeId: paneId,
      isPipe: false,
      sourcePipeId: position?.parentId ?? paneId,
      label: paneNode.title ?? paneNode.id,
    };
  }

  function insideMarked(target: Element): boolean {
    for (let el: Element | null = target; el; el = el.parentElement) {
      if (marked.has(el as HTMLElement)) return true;
    }
    return false;
  }

  function ensureExternalState(): DragFeedbackState {
    if (!externalState) externalState = emptyFeedback();
    return externalState;
  }

  function cleanupExternal(): void {
    externalActive = false;
    if (externalState) {
      core.clearFeedback(externalState);
      externalState = null;
    }
    removeShieldIfIdle();
  }

  function finishSession(commit: boolean): void {
    const state = session;
    if (!state) return;
    session = null;
    state.preview?.destroy();
    state.preview = null;
    core.clearFeedback(state);
    removeShieldIfIdle();
    host.root.classList.remove("is-native-dragging");
    host.setDragging(false);
    deps.suppressNextClick();
    if (commit && state.target) core.commit(state, state.target);
  }

  function rootOwner(target: EventTarget | null): Element | null {
    if (!(target instanceof Element)) return null;
    // The native element-preview ghost carries `.nl-root` for theme tokens and
    // is appended to body for a task; never let it impersonate a layout root.
    if (target.closest(".nl-drag-ghost")) return null;
    return target.closest(".nl-root");
  }

  function resolveGrabElement(source: DragSourceInfo, target: Element): HTMLElement {
    if (source.source === "pane") {
      return target.closest<HTMLElement>(".nl-pane") ?? (target instanceof HTMLElement ? target : host.root);
    }
    if (source.source === "label") {
      return target.closest<HTMLElement>(".nl-pipe-strip-label") ?? host.root;
    }
    return target.closest<HTMLElement>(".nl-pipe-strip-tab") ?? host.root;
  }

  const onDragStart = (event: DragEvent): void => {
    if (!attached || event.defaultPrevented) return;
    cancelPendingDragEndCommit();
    if (deps.isDocumentMode()) {
      if (session) finishSession(false);
      event.preventDefault();
      return;
    }
    if (session) {
      event.preventDefault();
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    const explicitDraggable = target.closest('[draggable="true"]');
    if (explicitDraggable && !marked.has(explicitDraggable as HTMLElement)) return;
    if (deps.shouldYieldNativeDrag()) {
      if (insideMarked(target)) event.preventDefault();
      return;
    }
    const source = resolveSource(target);
    if (!source) {
      if (insideMarked(target)) event.preventDefault();
      return;
    }
    const dataTransfer = event.dataTransfer;
    if (!dataTransfer) {
      event.preventDefault();
      return;
    }
    const branch = buildBranchDragData(host.getDoc(), source.nodeId);
    if (!branch) {
      event.preventDefault();
      return;
    }
    try {
      dataTransfer.effectAllowed = "copyMove";
      dataTransfer.setData(mime, branch.json);
      dataTransfer.setData(kindMime, branch.kind);
    } catch {
      event.preventDefault();
      return;
    }
    if (deps.config?.origin) {
      try {
        const originValue = deps.config.origin(source);
        const originJson = isNativeDragOrigin(originValue)
          ? serializeNativeDragOrigin(originValue)
          : null;
        if (originJson) dataTransfer.setData(originMime, originJson);
      } catch {
        // Origin metadata is optional and must never block the drag.
      }
    }
    deps.cancelPointerGesture();
    let preview: NativeDragPreviewHandle | null = null;
    try {
      const grabEl = resolveGrabElement(source, target);
      const scene = createDragPreviewScene({
        doc,
        host,
        source,
        grabEl,
        mode: deps.getDragPreviewMode(),
        pointerX: event.clientX,
        pointerY: event.clientY,
      });
      preview = presentNativeDragPreview(scene, dataTransfer);
    } catch {
      preview = null;
    }
    const state: NativeDragSession = {
      ...source,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      target: null,
      hoist: event.shiftKey,
      dropLine: null,
      dropLineParent: null,
      indicator: null,
      indicatorParent: null,
      highlighted: null,
      hint: null,
      popoutHint: null,
      preview,
      escapeCancelled: false,
    };
    session = state;
    ensureShield();
    host.setDragging(true);
    host.root.classList.add("is-native-dragging");
    core.update(state, event.clientX, event.clientY, hitTest);
  };

  const onRootDragEnter = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) {
      if (session) finishSession(false);
      if (externalActive) cleanupExternal();
      return;
    }
    if (rootOwner(event.target) !== host.root) return;
    if (session) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      ensureShield();
      return;
    }
    if (!hasType(event.dataTransfer, mime)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    externalActive = true;
    ensureShield();
  };

  const onRootDragOver = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    if (rootOwner(event.target) !== host.root) return;
    if (session) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      ensureShield();
      session.hoist = event.shiftKey;
      core.update(session, event.clientX, event.clientY, hitTest);
      return;
    }
    if (!hasType(event.dataTransfer, mime)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    externalActive = true;
    ensureShield();
    const target = core.resolveExternalDropTarget(event.clientX, event.clientY, hitTest);
    core.applyExternalFeedback(
      ensureExternalState(),
      target,
      event.clientX,
      event.clientY,
      hitTest,
    );
  };

  const onRootDragLeave = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    const related = event.relatedTarget;
    if (related instanceof Node) {
      if (host.root.contains(related)) return;
    } else {
      const rect = host.root.getBoundingClientRect();
      if (
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      ) {
        return;
      }
    }
    if (session) {
      const relatedOwner = rootOwner(related);
      if (relatedOwner && relatedOwner !== host.root) {
        // Entering another layout root is a cross-layout copy target, not a
        // drag-out pop-out: clear source feedback and let that root resolve it.
        core.clearFeedback(session);
        session.target = null;
        return;
      }
      if (related === null) {
        const rect = host.root.getBoundingClientRect();
        const inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        if (inside) {
          core.clearFeedback(session);
          session.target = null;
          return;
        }
      }
      // Leaving the root to page chrome / body outside: update the detach and
      // pop-out cue immediately instead of waiting for the next dragover (which
      // browsers throttle and may not emit before drop).
      core.applyExternalFeedback(session, { kind: "detach" }, event.clientX, event.clientY, hitTest);
      return;
    }
    if (externalActive) cleanupExternal();
  };

  const onRootDrop = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    if (rootOwner(event.target) !== host.root) return;
    if (session) {
      event.preventDefault();
      const state = session;
      state.hoist = event.shiftKey;
      core.update(state, event.clientX, event.clientY, hitTest);
      finishSession(true);
      return;
    }
    if (!hasType(event.dataTransfer, mime)) return;
    event.preventDefault();
    const dropTarget = core.resolveExternalDropTarget(event.clientX, event.clientY, hitTest);
    const text = event.dataTransfer?.getData(mime) ?? "";
    cleanupExternal();
    const parsed = parseBranchPayload(text);
    if (!parsed.ok) {
      announceReject();
      return;
    }
    if (!dropTarget) {
      announceReject();
      return;
    }
    let origin: NativeDragOrigin | null = null;
    try {
      origin = parseNativeDragOrigin(event.dataTransfer?.getData(originMime) ?? "");
      if (
        origin &&
        (origin.nodeId !== parsed.payload.rootId || origin.kind !== parsed.payload.rootKind)
      ) {
        origin = null;
      }
    } catch {
      origin = null;
    }
    if (deps.config?.onExternalDrop) {
      let handled: boolean | void = false;
      try {
        handled = deps.config.onExternalDrop({
          payload: parsed.payload,
          target: { parentId: dropTarget.parentId, index: dropTarget.index },
          origin,
        });
      } catch {
        handled = false;
      }
      if (handled === true) return;
    }
    const reservedIds = deps.config?.reservedNodeIds?.();
    const plan = planBranchImport(host.getDoc(), parsed.payload, {
      parentId: dropTarget.parentId,
      index: dropTarget.index,
      ...(reservedIds !== undefined ? { reservedIds } : {}),
    });
    if (!plan) {
      announceReject();
      return;
    }
    for (const command of plan.commands) host.emit(command);
  };

  const onWindowDragEnter = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    const owner = rootOwner(event.target);
    if (session) {
      if (owner === host.root) return; // handled by root listener
      if (owner) {
        // Another layout owns this point (cross-layout copy): drop stale cue.
        core.clearFeedback(session);
        session.target = null;
        return;
      }
      // Entering root-external page chrome/body: accept the drag immediately and
      // show the detach/pop-out cue even before a throttled dragover arrives.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      ensureShield();
      session.hoist = event.shiftKey;
      core.update(session, event.clientX, event.clientY, hitTest);
      return;
    }
    if (owner) return;
    if (!hasType(event.dataTransfer, mime)) return;
    // External branch payload outside every layout: keep navigation blocked.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };

  const onWindowDragOver = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    const owner = rootOwner(event.target);
    if (session) {
      if (owner === host.root) return; // handled by root listener
      if (owner) {
        core.clearFeedback(session);
        session.target = null;
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      ensureShield();
      session.hoist = event.shiftKey;
      core.update(session, event.clientX, event.clientY, hitTest);
      return;
    }
    if (owner) return;
    if (!hasType(event.dataTransfer, mime)) return;
    // Our system payload outside every layout: prevent browser navigation.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
  };

  const onWindowDrop = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) return;
    const owner = rootOwner(event.target);
    if (session) {
      if (owner === host.root) return; // root drop already finished the session
      if (owner) {
        // Cross-layout copy drop is handled by that root's listener.
        core.clearFeedback(session);
        session.target = null;
        return;
      }
      event.preventDefault();
      const state = session;
      state.hoist = event.shiftKey;
      core.update(state, event.clientX, event.clientY, hitTest);
      finishSession(true);
      return;
    }
    if (owner) return;
    if (!hasType(event.dataTransfer, mime)) return;
    event.preventDefault();
    if (externalActive) cleanupExternal();
  };

  const onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    if (session) session.escapeCancelled = true;
    cancelPendingDragEndCommit();
  };

  const onWindowKeyUp = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    if (session) session.escapeCancelled = true;
    cancelPendingDragEndCommit();
  };

  const onWindowDragEnd = (event: DragEvent): void => {
    if (!attached) return;
    if (deps.isDocumentMode()) {
      cancelPendingDragEndCommit();
      if (session) finishSession(false);
      if (externalActive) cleanupExternal();
      return;
    }
    if (session) {
      const state = session;
      const target = state.target;
      // Chromium fires dragend with dropEffect "none" and no drop when the
      // pointer is released outside the browser window. Treat only that
      // out-of-window release as a detach/pop-out (successful cross-window
      // drops report copy/move, and Escape/keyup cancellation is excluded).
      const shouldCommit =
        !state.escapeCancelled &&
        target?.kind === "detach" &&
        event.dataTransfer?.dropEffect === "none" &&
        isOutsideViewport(event.clientX, event.clientY);
      finishSession(false);
      if (shouldCommit && target) {
        const timer = win.setTimeout(() => {
          const pending = pendingDragEndCommit;
          if (!pending) return;
          pendingDragEndCommit = null;
          core.commit(pending.state, pending.target);
        }, DRAGEND_FALLBACK_DELAY_MS);
        pendingDragEndCommit = { state, target, timer };
      }
    }
    if (externalActive) cleanupExternal();
  };

  function attach(): void {
    if (attached) return;
    attached = true;
    host.root.addEventListener("dragstart", onDragStart);
    host.root.addEventListener("dragenter", onRootDragEnter);
    host.root.addEventListener("dragover", onRootDragOver);
    host.root.addEventListener("dragleave", onRootDragLeave);
    host.root.addEventListener("drop", onRootDrop);
    win.addEventListener("dragenter", onWindowDragEnter);
    win.addEventListener("dragover", onWindowDragOver);
    win.addEventListener("drop", onWindowDrop);
    win.addEventListener("dragend", onWindowDragEnd);
    win.addEventListener("keydown", onWindowKeyDown, true);
    win.addEventListener("keyup", onWindowKeyUp, true);
  }

  function detach(): void {
    if (attached) {
      attached = false;
      host.root.removeEventListener("dragstart", onDragStart);
      host.root.removeEventListener("dragenter", onRootDragEnter);
      host.root.removeEventListener("dragover", onRootDragOver);
      host.root.removeEventListener("dragleave", onRootDragLeave);
      host.root.removeEventListener("drop", onRootDrop);
      win.removeEventListener("dragenter", onWindowDragEnter);
      win.removeEventListener("dragover", onWindowDragOver);
      win.removeEventListener("drop", onWindowDrop);
      win.removeEventListener("dragend", onWindowDragEnd);
      win.removeEventListener("keydown", onWindowKeyDown, true);
      win.removeEventListener("keyup", onWindowKeyUp, true);
    }
    cancelPendingDragEndCommit();
    if (session) finishSession(false);
    if (externalActive) cleanupExternal();
    clearMarks();
    shield?.remove();
    shield = null;
    host.root.classList.remove("is-native-dragging");
  }

  function syncAfterRender(): void {
    if (!attached) return;
    if (session && !host.getDoc().nodes[session.nodeId]) finishSession(false);
    if (shield?.isConnected && host.root.lastElementChild !== shield) {
      host.root.appendChild(shield);
    }
    const desired = new Set<HTMLElement>();
    if (deps.dragEnabled && !deps.isDocumentMode()) {
      if (deps.dragSource === "pane") {
        for (const paneEl of host.root.querySelectorAll<HTMLElement>(".nl-pane")) {
          if (isExcludedSource(paneEl)) continue;
          desired.add(paneEl);
        }
      } else {
        for (const headerEl of host.root.querySelectorAll<HTMLElement>(".nl-pane-header")) {
          if (isExcludedSource(headerEl)) continue;
          desired.add(headerEl);
        }
      }
      for (const chip of host.root.querySelectorAll<HTMLElement>(".nl-pipe-strip-tab")) {
        if (isExcludedSource(chip)) continue;
        desired.add(chip);
      }
      const docNow = host.getDoc();
      for (const label of host.root.querySelectorAll<HTMLElement>(".nl-pipe-strip-label")) {
        if (isExcludedSource(label)) continue;
        const pipeId = label.dataset.pipeId;
        if (!pipeId) continue;
        const position = findNodePosition(docNow, pipeId);
        if (!position || docNow.nodes[position.parentId]?.kind !== "pipe") continue;
        desired.add(label);
      }
    }
    for (const element of [...marked]) {
      if (!element.isConnected || !desired.has(element)) unmarkDraggable(element);
    }
    for (const element of desired) markDraggable(element);
  }

  return {
    attach,
    detach,
    syncAfterRender,
    cancel() {
      const had = Boolean(session) || externalActive || Boolean(pendingDragEndCommit);
      cancelPendingDragEndCommit();
      if (session) finishSession(false);
      if (externalActive) cleanupExternal();
      return had;
    },
    get active() {
      return attached;
    },
    get dragging() {
      return Boolean(session);
    },
  };
}
