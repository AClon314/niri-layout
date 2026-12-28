import { describe, expect, test } from "bun:test";
import { createPointerGestureEngine } from "../src/gestures/index.ts";
import type { TermPointerEvent } from "../src/types.ts";

function pointer(
  kind: TermPointerEvent["kind"],
  col: number,
  row: number,
  extra: Partial<TermPointerEvent> = {},
): TermPointerEvent {
  return { type: "pointer", kind, col, row, button: "left", ...extra };
}

describe("pointer gesture engine", () => {
  test("normalizes down/up into click and double-click using injected now", () => {
    let now = 1000;
    const engine = createPointerGestureEngine({ now: () => now, doubleClickIntervalMs: 300 });
    expect(engine.feed(pointer("down", 4, 2))).toEqual([]);
    expect(engine.feed(pointer("up", 4, 2))).toEqual([
      {
        type: "click",
        kind: "click",
        col: 4,
        row: 2,
        button: "left",
        startCol: 4,
        startRow: 2,
      },
    ]);
    expect(engine.feed(pointer("down", 4, 2))).toEqual([]);
    expect(engine.feed(pointer("up", 4, 2))).toEqual([
      {
        type: "double-click",
        kind: "double-click",
        col: 4,
        row: 2,
        button: "left",
        startCol: 4,
        startRow: 2,
      },
    ]);
    // Tracker resets after double-click.
    now = 1100;
    engine.feed(pointer("down", 4, 2));
    expect(engine.feed(pointer("up", 4, 2))[0]?.kind).toBe("click");
    // Too late after the interval is a single click.
    now = 5000;
    engine.feed(pointer("down", 4, 2));
    const late = engine.feed(pointer("up", 4, 2));
    expect(late[0]?.kind).toBe("click");
    // Different cell is never a double-click.
    now = 5050;
    engine.feed(pointer("down", 5, 2));
    expect(engine.feed(pointer("up", 5, 2))[0]?.kind).toBe("click");
  });

  test("handles pre-normalized click and double-click events", () => {
    let now = 200;
    const engine = createPointerGestureEngine({ now: () => now });
    expect(engine.feed(pointer("click", 1, 1))).toEqual([
      {
        type: "click",
        kind: "click",
        col: 1,
        row: 1,
        button: "left",
      },
    ]);
    now = 300;
    expect(engine.feed(pointer("click", 1, 1))[0]?.kind).toBe("double-click");
    expect(engine.feed(pointer("double-click", 2, 2, { button: "right" }))[0]).toEqual({
      type: "double-click",
      kind: "double-click",
      col: 2,
      row: 2,
      button: "right",
    });
  });

  test("emits drag-start, drag-move, drag-end across threshold", () => {
    const engine = createPointerGestureEngine({ now: () => 0, dragThreshold: 1 });
    expect(engine.feed(pointer("down", 1, 1))).toEqual([]);
    // Same cell is still below threshold.
    expect(engine.feed(pointer("move", 1, 1))).toEqual([]);
    expect(engine.feed(pointer("move", 2, 1))).toEqual([
      {
        type: "drag-start",
        kind: "drag-start",
        col: 2,
        row: 1,
        button: "left",
        startCol: 1,
        startRow: 1,
      },
    ]);
    expect(engine.feed(pointer("move", 5, 3))).toEqual([
      {
        type: "drag-move",
        kind: "drag-move",
        col: 5,
        row: 3,
        button: "left",
        startCol: 1,
        startRow: 1,
      },
    ]);
    expect(engine.feed(pointer("up", 5, 3))).toEqual([
      {
        type: "drag-end",
        kind: "drag-end",
        col: 5,
        row: 3,
        button: "left",
        startCol: 1,
        startRow: 1,
      },
    ]);
    // Up without a drag after drag doesn't produce click.
    expect(engine.feed(pointer("up", 5, 3))).toEqual([]);
  });

  test("respects custom dragThreshold and modifiers", () => {
    const engine = createPointerGestureEngine({ now: () => 0, dragThreshold: 2 });
    engine.feed(pointer("down", 0, 0, { shift: true }));
    expect(engine.feed(pointer("move", 1, 0, { shift: true }))).toEqual([]);
    expect(engine.feed(pointer("move", 0, 2, { shift: true }))).toEqual([
      {
        type: "drag-start",
        kind: "drag-start",
        col: 0,
        row: 2,
        button: "left",
        startCol: 0,
        startRow: 0,
        shift: true,
      },
    ]);
  });

  test("cancel emits drag-cancel only during an active drag and clears state", () => {
    let now = 0;
    const engine = createPointerGestureEngine({ now: () => now });
    engine.feed(pointer("down", 2, 2));
    expect(engine.cancel()).toEqual([]);
    // Press was discarded, so a following up does nothing.
    expect(engine.feed(pointer("up", 2, 2))).toEqual([]);

    engine.feed(pointer("down", 2, 2));
    expect(engine.feed(pointer("move", 4, 2))[0]?.kind).toBe("drag-start");
    expect(engine.cancel()).toEqual([
      {
        type: "drag-cancel",
        kind: "drag-cancel",
        col: 4,
        row: 2,
        button: "left",
        startCol: 2,
        startRow: 2,
      },
    ]);
    expect(engine.feed(pointer("up", 4, 2))).toEqual([]);

    engine.feed(pointer("down", 1, 1));
    engine.feed(pointer("up", 1, 1));
    engine.reset();
    now = 10;
    engine.feed(pointer("down", 1, 1));
    expect(engine.feed(pointer("up", 1, 1))[0]?.kind).toBe("click");
  });

  test("wheel and hover handling plus capability gating", () => {
    const engine = createPointerGestureEngine({ now: () => 0 });
    expect(
      engine.feed(pointer("wheel", 3, 4, { button: "none", deltaX: -1, deltaY: 2, ctrl: true })),
    ).toEqual([
      {
        type: "wheel",
        kind: "wheel",
        col: 3,
        row: 4,
        button: "none",
        deltaX: -1,
        deltaY: 2,
        ctrl: true,
      },
    ]);
    expect(engine.feed(pointer("move", 3, 4, { button: "none" }))).toEqual([
      {
        type: "hover",
        kind: "hover",
        col: 3,
        row: 4,
        button: "none",
      },
    ]);

    const clickOnly = createPointerGestureEngine({
      now: () => 0,
      capabilities: { pointer: "click" },
    });
    expect(clickOnly.feed(pointer("move", 1, 1, { button: "none" }))).toEqual([]);
    expect(clickOnly.feed(pointer("down", 1, 1))).toEqual([]);
    expect(clickOnly.feed(pointer("move", 5, 5))).toEqual([]);
    const up = clickOnly.feed(pointer("up", 5, 5));
    expect(up[0]?.kind).toBe("click");

    const disabled = createPointerGestureEngine({
      now: () => 0,
      capabilities: { pointer: "none" },
    });
    expect(disabled.feed(pointer("down", 1, 1))).toEqual([]);
    expect(disabled.feed(pointer("wheel", 1, 1, { button: "none", deltaY: 1 }))).toEqual([]);
  });
});
