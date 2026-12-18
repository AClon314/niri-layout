/** Shared pointer gesture primitives used by document, settings and strip interactions. */
export const DOUBLE_CLICK_DISTANCE = 12;

export interface PointerPoint {
  clientX: number;
  clientY: number;
}

/** Euclidean distance between two pointer points. */
export function pointerDistance(a: PointerPoint, b: PointerPoint): number {
  return Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
}

/** Capture a pointer on `element`; best-effort because synthetic/cancelled pointers may reject. */
export function capturePointer(element: Element, pointerId: number): void {
  try {
    (element as HTMLElement).setPointerCapture(pointerId);
  } catch {
    // best effort
  }
}

/** Release pointer capture if held; never throws for detached elements. */
export function releasePointerCapture(element: Element, pointerId: number): void {
  try {
    if ((element as HTMLElement).hasPointerCapture(pointerId)) {
      (element as HTMLElement).releasePointerCapture(pointerId);
    }
  } catch {
    // already released
  }
}

export interface DoubleClickTrackerOptions {
  /** Current per-document double-click interval in ms. */
  interval: () => number;
  distance?: number;
  now?: () => number;
}

export interface DoubleClickTracker {
  /** Record a pointer-up click; returns true when it completes a double-click. */
  note(key: string, point: PointerPoint): boolean;
  reset(): void;
}

/**
 * Region-keyed double-click detector driven by pointerup (never native dblclick).
 * A successful pair resets state so triple-clicks start a fresh pair.
 */
export function createDoubleClickTracker(options: DoubleClickTrackerOptions): DoubleClickTracker {
  const distance = options.distance ?? DOUBLE_CLICK_DISTANCE;
  const now = options.now ?? (() => performance.now());
  let previous: { key: string; time: number; x: number; y: number } | null = null;
  return {
    note(key, point) {
      const timestamp = now();
      if (
        previous &&
        previous.key === key &&
        timestamp - previous.time <= options.interval() &&
        Math.hypot(point.clientX - previous.x, point.clientY - previous.y) <= distance
      ) {
        previous = null;
        return true;
      }
      previous = { key, time: timestamp, x: point.clientX, y: point.clientY };
      return false;
    },
    reset() {
      previous = null;
    },
  };
}

/** Whether a release after `startedAt` qualifies as a hold without movement. */
export function isLongPressRelease(
  startedAt: number,
  durationMs: number,
  now: number = performance.now(),
): boolean {
  return now - startedAt >= durationMs;
}

/**
 * Attach temporary window-level pointermove/pointerup/pointercancel listeners
 * for a settings/panel drag session. Returns a synchronous detach cleanup.
 */
export function attachWindowPointerDrag(
  win: Window,
  handlers: {
    move: (event: PointerEvent) => void;
    up: (event: PointerEvent) => void;
    cancel?: (event: PointerEvent) => void;
  },
): () => void {
  const cancel = handlers.cancel ?? ((event: PointerEvent) => handlers.up(event));
  win.addEventListener("pointermove", handlers.move);
  win.addEventListener("pointerup", handlers.up);
  win.addEventListener("pointercancel", cancel);
  return () => {
    win.removeEventListener("pointermove", handlers.move);
    win.removeEventListener("pointerup", handlers.up);
    win.removeEventListener("pointercancel", cancel);
  };
}


export interface KeyboardComboLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

/** Parse a simple combo ("Control+Shift+Enter") and compare against a keydown event. */
export function matchesShortcutCombo(
  event: KeyboardComboLike,
  combo: string | null | undefined,
): boolean {
  if (!combo) return false;
  const parts = combo
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
  let ctrl = false;
  let shift = false;
  let alt = false;
  let meta = false;
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "control" || lower === "ctrl") ctrl = true;
    else if (lower === "shift") shift = true;
    else if (lower === "alt" || lower === "option") alt = true;
    else if (lower === "meta" || lower === "mod" || lower === "cmd" || lower === "command") meta = true;
    else key = part;
  }
  if (!key) return false;
  if (
    Boolean(event.ctrlKey) !== ctrl ||
    Boolean(event.shiftKey) !== shift ||
    Boolean(event.altKey) !== alt ||
    Boolean(event.metaKey) !== meta
  ) {
    return false;
  }
  const wanted = key === "Space" ? " " : key;
  if (wanted.length === 1) {
    return event.key.toLowerCase() === wanted.toLowerCase();
  }
  return event.key.toLowerCase() === wanted.toLowerCase();
}
