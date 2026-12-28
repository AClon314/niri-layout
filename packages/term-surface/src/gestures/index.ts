/**
 * Pure pointer gesture engine: normalizes raw pointer events into click,
 * double-click, drag and wheel gestures. Deterministic via an injected clock:
 * no ambient timers or wall-clock reads.
 */
import type {
  TermCapabilities,
  TermMouseButton,
  TermPointerEvent,
} from "../types.ts";

export type TermGestureKind =
  | "click"
  | "double-click"
  | "drag-start"
  | "drag-move"
  | "drag-end"
  | "drag-cancel"
  | "wheel"
  | "hover";

export interface TermGestureEvent {
  type: TermGestureKind;
  kind: TermGestureKind;
  col: number;
  row: number;
  button: TermMouseButton;
  startCol?: number;
  startRow?: number;
  deltaX?: number;
  deltaY?: number;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  meta?: boolean;
}

export interface PointerGestureEngineOptions {
  doubleClickIntervalMs?: number;
  dragThreshold?: number;
  capabilities?: Partial<TermCapabilities>;
  now?: () => number;
}

export interface TermGestureEngine {
  feed(event: TermPointerEvent): TermGestureEvent[];
  cancel(): TermGestureEvent[];
  reset(): void;
}

interface PressState {
  button: TermMouseButton;
  startCol: number;
  startRow: number;
  col: number;
  row: number;
  dragging: boolean;
}

function copyModifiers(
  source: {
    ctrl?: boolean | undefined;
    alt?: boolean | undefined;
    shift?: boolean | undefined;
    meta?: boolean | undefined;
  },
  target: TermGestureEvent,
): TermGestureEvent {
  if (source.ctrl) target.ctrl = true;
  if (source.alt) target.alt = true;
  if (source.shift) target.shift = true;
  if (source.meta) target.meta = true;
  return target;
}

function makeGesture(
  kind: TermGestureKind,
  event: {
    col: number;
    row: number;
    button?: TermMouseButton;
    ctrl?: boolean;
    alt?: boolean;
    shift?: boolean;
    meta?: boolean;
  },
  extra?: {
    startCol?: number;
    startRow?: number;
    deltaX?: number;
    deltaY?: number;
  },
): TermGestureEvent {
  const gesture: TermGestureEvent = {
    type: kind,
    kind,
    col: event.col,
    row: event.row,
    button: event.button ?? "none",
  };
  if (extra?.startCol !== undefined) gesture.startCol = extra.startCol;
  if (extra?.startRow !== undefined) gesture.startRow = extra.startRow;
  if (extra?.deltaX !== undefined) gesture.deltaX = extra.deltaX;
  if (extra?.deltaY !== undefined) gesture.deltaY = extra.deltaY;
  return copyModifiers(event, gesture);
}

/** Create a deterministic pointer gesture recognizer. */
export function createPointerGestureEngine(
  options: PointerGestureEngineOptions = {},
): TermGestureEngine {
  const doubleClickIntervalMs =
    options.doubleClickIntervalMs !== undefined &&
    Number.isFinite(options.doubleClickIntervalMs)
      ? Math.max(0, options.doubleClickIntervalMs)
      : 300;
  const dragThreshold =
    options.dragThreshold !== undefined && Number.isFinite(options.dragThreshold)
      ? Math.max(0, options.dragThreshold)
      : 1;
  const pointerCapability = options.capabilities?.pointer ?? "full";
  const now = options.now ?? (() => 0);

  let pressed: PressState | null = null;
  let lastClickKey = "";
  let lastClickAt = 0;

  const clearState = (): void => {
    pressed = null;
  };

  const engine: TermGestureEngine = {
    feed(event: TermPointerEvent): TermGestureEvent[] {
      if (pointerCapability === "none") return [];
      const button = event.button ?? "none";

      if (event.kind === "wheel") {
        const gesture = makeGesture(
          "wheel",
          { ...event, button: "none" },
          {
            ...(event.deltaX !== undefined ? { deltaX: event.deltaX } : {}),
            ...(event.deltaY !== undefined ? { deltaY: event.deltaY } : {}),
          },
        );
        return [gesture];
      }

      if (event.kind === "double-click") {
        lastClickKey = "";
        pressed = null;
        return [makeGesture("double-click", { ...event, button })];
      }

      if (event.kind === "click") {
        if (button === "left") {
          const at = now();
          const key = `${event.col}:${event.row}:${button}`;
          const elapsed = at - lastClickAt;
          if (lastClickKey === key && elapsed >= 0 && elapsed <= doubleClickIntervalMs) {
            lastClickKey = "";
            lastClickAt = at;
            return [makeGesture("double-click", { ...event, button })];
          }
          lastClickKey = key;
          lastClickAt = at;
        } else {
          lastClickKey = "";
        }
        return [makeGesture("click", { ...event, button })];
      }

      if (event.kind === "down") {
        pressed = {
          button,
          startCol: event.col,
          startRow: event.row,
          col: event.col,
          row: event.row,
          dragging: false,
        };
        return [];
      }

      if (event.kind === "move") {
        if (!pressed) {
          if (pointerCapability !== "full") return [];
          return [makeGesture("hover", { ...event, button: button === "none" ? "none" : button })];
        }
        pressed.col = event.col;
        pressed.row = event.row;
        const dx = Math.abs(event.col - pressed.startCol);
        const dy = Math.abs(event.row - pressed.startRow);
        const distance = Math.max(dx, dy);
        if (!pressed.dragging) {
          if (pointerCapability !== "full") return [];
          if (distance >= dragThreshold) {
            pressed.dragging = true;
            return [
              makeGesture(
                "drag-start",
                { ...event, button: pressed.button },
                { startCol: pressed.startCol, startRow: pressed.startRow },
              ),
            ];
          }
          return [];
        }
        return [
          makeGesture(
            "drag-move",
            { ...event, button: pressed.button },
            { startCol: pressed.startCol, startRow: pressed.startRow },
          ),
        ];
      }

      if (event.kind === "up") {
        if (!pressed) {
          if (button === "none") return [];
          return [];
        }
        const state = pressed;
        clearState();
        if (state.dragging) {
          return [
            makeGesture(
              "drag-end",
              { ...event, button: state.button },
              { startCol: state.startCol, startRow: state.startRow },
            ),
          ];
        }
        if (state.button === "left" || state.button === "none") {
          const at = now();
          const key = `${state.startCol}:${state.startRow}:${state.button}`;
          const elapsed = at - lastClickAt;
          if (lastClickKey === key && elapsed >= 0 && elapsed <= doubleClickIntervalMs) {
            lastClickKey = "";
            lastClickAt = at;
            return [
              makeGesture("double-click", { ...event, button: state.button }, { startCol: state.startCol, startRow: state.startRow }),
            ];
          }
          lastClickKey = key;
          lastClickAt = at;
        } else {
          lastClickKey = "";
        }
        return [
          makeGesture(
            "click",
            { ...event, button: state.button },
            { startCol: state.startCol, startRow: state.startRow },
          ),
        ];
      }

      return [];
    },

    cancel(): TermGestureEvent[] {
      const state = pressed;
      clearState();
      lastClickKey = "";
      lastClickAt = 0;
      if (state && state.dragging) {
        return [
          makeGesture("drag-cancel", {
            col: state.col,
            row: state.row,
            button: state.button,
          }, { startCol: state.startCol, startRow: state.startRow }),
        ];
      }
      return [];
    },

    reset(): void {
      clearState();
      lastClickKey = "";
      lastClickAt = 0;
    },
  };
  return engine;
}
