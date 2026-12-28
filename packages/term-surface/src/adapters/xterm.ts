/**
 * Duck-typed `@xterm/xterm` adapter. Zero DOM and zero `@xterm/xterm` runtime
 * dependency: only the structural `XtermLike` surface is required.
 */
import type { TermEvent, TermFrame, TermSurfaceApp } from "../types.ts";
import { createAnsiInputParser } from "../input/index.ts";
import {
  ANSI_CLEAR_SCREEN,
  ANSI_DISABLE_BRACKETED_PASTE,
  ANSI_DISABLE_FOCUS_EVENTS,
  ANSI_DISABLE_KITTY_KEYBOARD,
  ANSI_DISABLE_MODIFY_OTHER_KEYS,
  ANSI_DISABLE_MOUSE_BUTTON_MOTION,
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_BRACKETED_PASTE,
  ANSI_ENABLE_FOCUS_EVENTS,
  ANSI_ENABLE_KITTY_KEYBOARD,
  ANSI_ENABLE_MODIFY_OTHER_KEYS,
  ANSI_ENABLE_MOUSE_BUTTON_MOTION,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
  frameToAnsi,
} from "../ansi/index.ts";

export interface XtermDisposableLike {
  dispose(): void;
}

export interface XtermLike {
  cols: number;
  rows: number;
  write(data: string): unknown;
  onData(listener: (data: string) => void): XtermDisposableLike;
  onResize?(listener: (size: { cols: number; rows: number }) => void): XtermDisposableLike;
  focus?(): void;
}

export interface XtermAdapterOptions {
  altScreen?: boolean;
  mouse?: boolean;
  mouseMode?: "any" | "button" | "none";
  bracketedPaste?: boolean;
  focusEvents?: boolean;
  kittyKeyboard?: boolean;
  modifyOtherKeys?: boolean;
  truecolor?: boolean;
  diffOnly?: boolean;
  syncUpdate?: boolean;
  focus?: boolean;
  destroyApp?: boolean;
  onEvent?: (event: TermEvent) => void;
}

export interface XtermSessionHandle {
  readonly disposed: boolean;
  readonly cols: number;
  readonly rows: number;
  refresh(): void;
  write(frame?: TermFrame): void;
  resize(cols?: number, rows?: number): void;
  dispose(): void;
}

/** Mount a `TermSurfaceApp` inside an `@xterm/xterm`-compatible terminal. */
export function mountInXterm(
  term: XtermLike,
  app: TermSurfaceApp,
  options: XtermAdapterOptions = {},
): XtermSessionHandle {
  const altScreen = options.altScreen !== false;
  const mouseMode = options.mouseMode ?? (options.mouse === false ? "none" : "any");
  const mouseEnabled = mouseMode !== "none";
  const useButtonMotion = mouseMode === "button";
  const kittyKeyboard = options.kittyKeyboard === true;
  const modifyOtherKeys = options.modifyOtherKeys === true;
  const bracketedPaste = options.bracketedPaste !== false;
  const focusEvents = options.focusEvents === true;
  const truecolor = options.truecolor === true;
  const diffOnly = options.diffOnly !== false;
  const syncUpdate = options.syncUpdate !== false;
  const destroyApp = options.destroyApp !== false;

  const parser = createAnsiInputParser();
  const disposables: XtermDisposableLike[] = [];
  let disposed = false;
  let needsFullRedraw = true;
  let currentCols = Math.max(1, Math.floor(term.cols));
  let currentRows = Math.max(1, Math.floor(term.rows));

  const write = (data: string): void => {
    if (data.length === 0) return;
    term.write(data);
  };

  app.resize?.(currentCols, currentRows);

  const renderNow = (forceFull = false): void => {
    if (disposed) return;
    const frame = app.render();
    const effectiveDiffOnly = forceFull || needsFullRedraw ? false : diffOnly;
    needsFullRedraw = false;
    write(
      frameToAnsi(frame, {
        truecolor,
        diffOnly: effectiveDiffOnly,
        syncUpdate,
      }),
    );
  };

  // Enter modes before the first frame.
  if (altScreen) write(ANSI_ENTER_ALT_SCREEN);
  write(`${ANSI_CLEAR_SCREEN}\u001b[?25l`);
  if (mouseEnabled) {
    write(useButtonMotion ? ANSI_ENABLE_MOUSE_BUTTON_MOTION : ANSI_ENABLE_MOUSE_SGR);
  }
  if (bracketedPaste) write(ANSI_ENABLE_BRACKETED_PASTE);
  if (focusEvents) write(ANSI_ENABLE_FOCUS_EVENTS);
  if (kittyKeyboard) write(ANSI_ENABLE_KITTY_KEYBOARD);
  if (modifyOtherKeys) write(ANSI_ENABLE_MODIFY_OTHER_KEYS);
  if (options.focus === true) term.focus?.();

  const dataDisposable = term.onData((data: string) => {
    if (disposed) return;
    const events = parser.feed(data);
    if (events.length === 0) return;
    for (const event of events) {
      options.onEvent?.(event);
      app.handleEvent(event);
    }
    renderNow(false);
  });
  disposables.push(dataDisposable);

  if (typeof term.onResize === "function") {
    const resizeDisposable = term.onResize((size) => {
      if (disposed) return;
      const nextCols = Math.max(1, Math.floor(size.cols));
      const nextRows = Math.max(1, Math.floor(size.rows));
      currentCols = nextCols;
      currentRows = nextRows;
      app.resize?.(nextCols, nextRows);
      needsFullRedraw = true;
      renderNow(true);
    });
    disposables.push(resizeDisposable);
  }

  renderNow(true);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    for (const disposable of disposables) {
      try {
        disposable.dispose();
      } catch {
        // Ignore host disposal errors during teardown.
      }
    }
    disposables.length = 0;
    parser.reset();
    if (modifyOtherKeys) write(ANSI_DISABLE_MODIFY_OTHER_KEYS);
    if (kittyKeyboard) write(ANSI_DISABLE_KITTY_KEYBOARD);
    if (focusEvents) write(ANSI_DISABLE_FOCUS_EVENTS);
    if (bracketedPaste) write(ANSI_DISABLE_BRACKETED_PASTE);
    if (mouseEnabled) {
      write(useButtonMotion ? ANSI_DISABLE_MOUSE_BUTTON_MOTION : ANSI_DISABLE_MOUSE_SGR);
    }
    if (altScreen) write(ANSI_LEAVE_ALT_SCREEN);
    write("\u001b[0m\u001b[?25h");
    if (destroyApp) {
      try {
        app.destroy?.();
      } catch {
        // App teardown errors must not break host cleanup.
      }
    }
  };

  return {
    get disposed() {
      return disposed;
    },
    get cols() {
      return currentCols;
    },
    get rows() {
      return currentRows;
    },
    refresh() {
      needsFullRedraw = true;
      renderNow(true);
    },
    write(frame?: TermFrame) {
      if (disposed) return;
      if (frame) {
        write(
          frameToAnsi(frame, {
            truecolor,
            diffOnly,
            syncUpdate,
          }),
        );
      } else {
        renderNow(false);
      }
    },
    resize(cols?: number, rows?: number) {
      if (disposed) return;
      if (cols !== undefined && Number.isFinite(cols) && cols > 0) {
        currentCols = Math.max(1, Math.floor(cols));
      }
      if (rows !== undefined && Number.isFinite(rows) && rows > 0) {
        currentRows = Math.max(1, Math.floor(rows));
      }
      app.resize?.(currentCols, currentRows);
      needsFullRedraw = true;
      renderNow(true);
    },
    dispose,
  };
}
