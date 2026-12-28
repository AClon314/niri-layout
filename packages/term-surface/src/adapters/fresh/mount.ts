/**
 * Mount a terminal surface app inside a Fresh editor virtual buffer.
 *
 * Fresh runs plugins in a QuickJS sandbox with only the injected editor and
 * handler globals; this module therefore uses no host/runtime globals and no
 * timers. All rendering is pushed through Fresh's virtual-buffer content API.
 */
import type { TermEvent } from "../../types.ts";
import { tuiFrameToFreshEntries } from "./frame.ts";
import {
  DEFAULT_FRESH_MODE_BINDINGS,
  freshKeySpec,
  freshMouseClickToTuiEvent,
  freshMouseScrollToTuiEvent,
} from "./input.ts";
import type {
  FreshAppLike,
  FreshBufferClosedEvent,
  FreshClickTracker,
  FreshEditorLike,
  FreshModeBinding,
  FreshMouseClickEvent,
  FreshMouseScrollEvent,
  FreshResizeEvent,
  FreshSessionHandle,
  FreshViewportInfo,
  FreshViewportSize,
  FreshVirtualBufferResult,
  FreshMountOptions,
} from "./types.ts";

type TuiEvent = TermEvent;

function dispatchToApp(app: FreshAppLike, event: TuiEvent): boolean | Promise<boolean> {
  const maybeDispatch = (app as {
    dispatchEvent?: (event: TuiEvent) => boolean | Promise<boolean>;
  }).dispatchEvent;
  if (typeof maybeDispatch === "function") {
    return maybeDispatch.call(app, event);
  }
  const maybeHandle = (app as {
    handleEvent?: (event: TuiEvent) => boolean | void;
  }).handleEvent;
  if (typeof maybeHandle === "function") {
    const result = maybeHandle.call(app, event);
    return result === undefined ? false : Boolean(result);
  }
  return false;
}

const DEFAULT_BUFFER_NAME = "*niri-layout*";
const DEFAULT_MODE_NAME = "niri-layout-mode";
const DEFAULT_HANDLER_PREFIX = "niri_layout";
const DEFAULT_MIN_COLS = 40;
const DEFAULT_MIN_ROWS = 12;
const DEFAULT_COLS = 120;
const DEFAULT_ROWS = 36;

function finitePositive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isThenable(value: unknown): value is PromiseLike<boolean> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function eventBufferId(event: {
  buffer_id?: number | null;
  bufferId?: number | null;
}): number | null {
  if (typeof event.buffer_id === "number") return event.buffer_id;
  if (typeof event.bufferId === "number") return event.bufferId;
  return null;
}

function readInitialSize(
  editor: FreshEditorLike,
  minCols: number,
  minRows: number,
): FreshViewportSize {
  let width: number | undefined;
  let height: number | undefined;
  // Fresh `getViewport()` reports the inner text viewport (tab bar and any
  // gutter/scrollbar column already excluded; e.g. 119×35 on a 120×38
  // terminal). Use those exact visible columns/rows without subtracting again
  // so the rightmost layout column stays inside the rendered buffer.
  const viewport: FreshViewportInfo | null = editor.getViewport?.() ?? null;
  if (viewport) {
    width = finitePositive(viewport.width);
    height = finitePositive(viewport.height);
  }
  if (width === undefined || height === undefined) {
    const screen = editor.getScreenSize?.() ?? null;
    if (screen) {
      if (width === undefined) width = finitePositive(screen.width);
      if (height === undefined) height = finitePositive(screen.height);
    }
  }
  return {
    cols: Math.max(minCols, Math.floor(width ?? DEFAULT_COLS)),
    rows: Math.max(minRows, Math.floor(height ?? DEFAULT_ROWS)),
  };
}

/**
 * Mount a TUI layout app in a Fresh virtual buffer, wiring Fresh mode key
 * bindings and mouse/resize/close hooks. Resolves once the buffer exists.
 */
export async function mountTuiInFresh(
  options: FreshMountOptions,
): Promise<FreshSessionHandle> {
  const {
    editor,
    registerHandler,
    app: providedApp,
    createApp,
    bufferName = DEFAULT_BUFFER_NAME,
    modeName = DEFAULT_MODE_NAME,
    handlerPrefix = DEFAULT_HANDLER_PREFIX,
    bindings: configuredBindings,
    inheritNormalBindings = false,
    now,
    onClose,
  } = options;

  const minCols = Math.max(
    1,
    Math.floor(finitePositive(options.minCols) ?? DEFAULT_MIN_COLS),
  );
  const minRows = Math.max(
    1,
    Math.floor(finitePositive(options.minRows) ?? DEFAULT_MIN_ROWS),
  );

  if (!providedApp && !createApp) {
    throw new Error("term-surface/fresh: mountTuiInFresh requires app or createApp");
  }

  const initialSize = readInitialSize(editor, minCols, minRows);
  let app: FreshAppLike;
  if (providedApp) app = providedApp;
  else app = createApp!(initialSize);

  let cols = initialSize.cols;
  let rows = initialSize.rows;
  let appDestroyed = false;
  function destroyAppOnce(): void {
    if (appDestroyed) return;
    appDestroyed = true;
    try {
      app.destroy?.();
    } catch {
      // A failing app teardown must not prevent Fresh hook cleanup.
    }
  }

  // Bring the app to the initial clamped size and render the first frame.
  app.resize?.(cols, rows);
  const initialFrame = app.render();
  const initialContent = tuiFrameToFreshEntries(initialFrame);
  let lineTexts: string[] = initialContent.lineTexts.slice();
  let bufferId: number | null = null;
  let closed = false;

  const bindings: ReadonlyArray<FreshModeBinding> =
    configuredBindings ?? DEFAULT_FRESH_MODE_BINDINGS;
  const usedHandlerNames = new Set<string>();
  function claimHandlerName(base: string): string {
    let name = base;
    let index = 2;
    while (usedHandlerNames.has(name)) {
      name = `${base}_${index}`;
      index += 1;
    }
    usedHandlerNames.add(name);
    return name;
  }

  const clickTracker: FreshClickTracker = {
    lastKey: "",
    lastAt: 0,
    doubleClickMs: 400,
    ...(now ? { now } : {}),
  };

  function renderOnce(): boolean {
    if (closed || bufferId === null) return false;
    const frame = app.render();
    const converted = tuiFrameToFreshEntries(frame);
    lineTexts = converted.lineTexts;
    return Boolean(editor.setVirtualBufferContent(bufferId, converted.entries));
  }

  function dispatchInternal(event: TuiEvent): boolean | Promise<boolean> {
    if (closed) return false;
    const result = dispatchToApp(app, event);
    if (isThenable(result)) {
      return Promise.resolve(result).then(
        (handled) => {
          if (!closed) renderOnce();
          return handled;
        },
        (error: unknown) => {
          if (!closed) renderOnce();
          throw error;
        },
      );
    }
    if (!closed) renderOnce();
    return result;
  }

  function deliver(event: TuiEvent): void {
    if (closed) return;
    let result: boolean | Promise<boolean>;
    try {
      result = dispatchInternal(event);
    } catch {
      return;
    }
    if (isThenable(result)) {
      // Fresh event/mode handlers are fire-and-forget; contain rejections and
      // let the settle callback re-render (e.g. async shell evaluation).
      void Promise.resolve(result).catch(() => {});
    }
  }

  function applyResize(nextColsInput: number, nextRowsInput: number): void {
    if (closed) return;
    const nextCols = Math.max(
      minCols,
      Math.floor(finitePositive(nextColsInput) ?? cols),
    );
    const nextRows = Math.max(
      minRows,
      Math.floor(finitePositive(nextRowsInput) ?? rows),
    );
    cols = nextCols;
    rows = nextRows;
    app.resize?.(nextCols, nextRows);
    renderOnce();
  }

  function readResizedSize(event: FreshResizeEvent): FreshViewportSize {
    let width = finitePositive(event.width) ?? finitePositive(event.cols);
    let height = finitePositive(event.height) ?? finitePositive(event.rows);
    if (width === undefined || height === undefined) {
      const viewport = editor.getViewport?.() ?? null;
      if (viewport) {
        if (width === undefined) width = finitePositive(viewport.width);
        if (height === undefined) height = finitePositive(viewport.height);
      }
      const screen = editor.getScreenSize?.() ?? null;
      if (screen) {
        if (width === undefined) width = finitePositive(screen.width);
        if (height === undefined) height = finitePositive(screen.height);
      }
    }
    return {
      cols: width ?? cols,
      rows: height ?? rows,
    };
  }

  // Register keyboard handlers and the Fresh mode before creating the buffer.
  // Fresh 0.5.13 only accepts compact chords (`A-`, `C-`, `S-`, `M-`), so
  // normalize logical specs and skip duplicate normalized chords.
  const modeBindings: string[][] = [];
  const seenFreshKeys = new Set<string>();
  for (const binding of bindings) {
    const freshKey = freshKeySpec(binding.freshKey);
    if (freshKey.length === 0 || seenFreshKeys.has(freshKey)) continue;
    seenFreshKeys.add(freshKey);
    const commandName = claimHandlerName(
      `${handlerPrefix}_${binding.suffix || "key"}`,
    );
    registerHandler(commandName, () => {
      if (closed) return false;
      deliver(binding.event);
      return true;
    });
    modeBindings.push([freshKey, commandName]);
  }
  editor.defineMode(modeName, modeBindings, true, false, inheritNormalBindings, false);

  let createdId: number;
  let createdSplitId: number | undefined;
  try {
    const result = await editor.createVirtualBuffer({
      name: bufferName,
      mode: modeName,
      readOnly: true,
      showLineNumbers: false,
      showCursors: false,
      editingDisabled: true,
      scrollable: false,
      highlightCurrentLine: false,
      entries: initialContent.entries,
    });
    const created = result as unknown as FreshVirtualBufferResult | number;
    if (typeof created === "number") {
      createdId = created;
    } else if (created && typeof created === "object") {
      createdId = typeof created.bufferId === "number" ? created.bufferId : Number.NaN;
      if (typeof created.splitId === "number") createdSplitId = created.splitId;
    } else {
      createdId = Number.NaN;
    }
    if (!Number.isFinite(createdId)) {
      throw new Error("term-surface/fresh: Fresh did not return a virtual buffer id");
    }
  } catch (error) {
    destroyAppOnce();
    throw error;
  }
  bufferId = createdId;

  const listeners: Array<{ eventName: string; handlerName: string }> = [];
  function cleanup(closeFreshBuffer: boolean): void {
    if (closed) return;
    closed = true;
    for (const listener of listeners) {
      try {
        editor.off?.(listener.eventName, listener.handlerName);
      } catch {
        // Ignore host unsubscribe errors during teardown.
      }
    }
    listeners.length = 0;
    destroyAppOnce();
    if (closeFreshBuffer && bufferId !== null) {
      try {
        editor.closeBuffer?.(bufferId, true);
      } catch {
        // The buffer may already be gone in the host.
      }
    }
    try {
      onClose?.();
    } catch {
      // Host callback errors must not break cleanup.
    }
  }

  function addListener(
    eventName: string,
    baseName: string,
    fn: (...args: any[]) => unknown,
  ): void {
    const handlerName = claimHandlerName(baseName);
    registerHandler(handlerName, fn);
    editor.on(eventName, handlerName);
    listeners.push({ eventName, handlerName });
  }

  addListener(
    "mouse_click",
    `${handlerPrefix}_event_mouse_click`,
    (event: FreshMouseClickEvent) => {
      if (closed) return;
      const targetId = eventBufferId(event);
      if (targetId === null || targetId !== bufferId) return;
      const tuiEvent = freshMouseClickToTuiEvent(event, lineTexts, clickTracker);
      if (!tuiEvent) return;
      deliver(tuiEvent);
    },
  );

  addListener(
    "mouse_scroll",
    `${handlerPrefix}_event_mouse_scroll`,
    (event: FreshMouseScrollEvent) => {
      if (closed) return;
      const targetId = eventBufferId(event);
      if (targetId === null || targetId !== bufferId) return;
      const tuiEvent = freshMouseScrollToTuiEvent(event, lineTexts);
      if (!tuiEvent) return;
      deliver(tuiEvent);
    },
  );

  addListener(
    "resize",
    `${handlerPrefix}_event_resize`,
    (event: FreshResizeEvent) => {
      if (closed) return;
      const size = readResizedSize(event);
      applyResize(size.cols, size.rows);
    },
  );

  addListener(
    "buffer_closed",
    `${handlerPrefix}_event_buffer_closed`,
    (event: FreshBufferClosedEvent) => {
      if (closed) return;
      const targetId = eventBufferId(event);
      if (targetId === null || targetId !== bufferId) return;
      cleanup(false);
    },
  );

  function resizeSession(nextCols: number, nextRows: number): void {
    applyResize(nextCols, nextRows);
  }

  function refresh(): boolean {
    if (closed) return false;
    return renderOnce();
  }

  const handle: FreshSessionHandle = {
    bufferId: createdId,
    ...(createdSplitId !== undefined ? { splitId: createdSplitId } : {}),
    refresh,
    resize: resizeSession,
    dispatchEvent: dispatchInternal,
    getLineTexts: () => lineTexts.slice(),
    isClosed: () => closed,
    destroy: () => cleanup(true),
  };
  return handle;
}
