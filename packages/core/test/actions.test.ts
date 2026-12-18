import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  computeGeometry,
  createLayout,
  createPane,
  createPipe,
  DEFAULT_BOUNDS,
  DEFAULT_LAYOUT_OPTIONS,
  insertionCommands,
  planLayoutAction,
  planPaneInsertion,
  resolveLayoutKey,
  type LayoutDoc,
} from "../src/index.ts";

function doc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "b",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              children: [
                { kind: "pane", id: "a", title: "A" },
                { kind: "pane", id: "b", title: "B" },
              ],
            },
            { kind: "pipe", id: "side", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
          ],
        },
      },
    ],
  });
}

describe("shared keyboard resolution", () => {
  test("maps Alt combos to focus/move/resize and claims inert vertical ctrl combos", () => {
    expect(resolveLayoutKey({ key: "h", altKey: true })).toEqual({
      kind: "focus",
      direction: "left",
    });
    expect(resolveLayoutKey({ key: "ArrowRight", altKey: true, shiftKey: true })).toEqual({
      kind: "move-pane",
      direction: "right",
    });
    expect(resolveLayoutKey({ key: "l", altKey: true, ctrlKey: true })).toEqual({
      kind: "move-pipe",
      direction: "right",
    });
    expect(resolveLayoutKey({ key: "ArrowUp", altKey: true, ctrlKey: true })).toEqual({
      kind: "inert",
      direction: "up",
    });
    expect(resolveLayoutKey({ key: "=", altKey: true, shiftKey: true })).toEqual({
      kind: "resize",
      grow: true,
      factor: 3,
    });
    expect(resolveLayoutKey({ key: "-", altKey: true })).toEqual({
      kind: "resize",
      grow: false,
      factor: 1,
    });
    expect(resolveLayoutKey({ key: "h" })).toBeNull();
    expect(resolveLayoutKey({ key: "h", altKey: true, metaKey: true })).toBeNull();
  });

  test("modifier is configurable for host keymaps", () => {
    expect(resolveLayoutKey({ key: "h", ctrlKey: true }, { modifier: "Control" })).toEqual({
      kind: "focus",
      direction: "left",
    });
    expect(resolveLayoutKey({ key: "ArrowRight", ctrlKey: true, shiftKey: true }, { modifier: "Control" })).toEqual({
      kind: "move-pane",
      direction: "right",
    });
    expect(resolveLayoutKey({ key: "l", ctrlKey: true, altKey: true }, { modifier: "Control" })).toEqual({
      kind: "move-pipe",
      direction: "right",
    });
    expect(resolveLayoutKey({ key: "h", altKey: true }, { modifier: "Control" })).toBeNull();
    expect(resolveLayoutKey({ key: "h", metaKey: true }, { modifier: "Meta" })).toEqual({
      kind: "focus",
      direction: "left",
    });
  });
});

describe("purer layout action planner", () => {
  test("focus/move/resize/close/cycle actions share one command batch shape", () => {
    const base = doc();
    const geometry = computeGeometry(base, DEFAULT_LAYOUT_OPTIONS);
    const focus = planLayoutAction(base, geometry, { type: "focus", direction: "up" });
    expect(focus.focusPaneId).toBe("a");
    expect(focus.commands).toEqual([{ type: "focus-pane", paneId: "a" }]);

    const move = planLayoutAction(base, geometry, { type: "move-pane", direction: "up" });
    expect(move.commands).toEqual([
      { type: "move-pane", paneId: "b", parentId: "col", index: 0 },
    ]);

    const moved = applyCommand(base, move.commands[0]!);
    const resized = planLayoutAction(moved, geometry, { type: "resize", delta: 20 });
    expect(resized.commands[0]?.type).toBe("resize-node");

    const close = planLayoutAction(base, geometry, { type: "close-pane" });
    expect(close.commands).toEqual([{ type: "remove-pane", paneId: "b" }]);
    const closePipe = planLayoutAction(base, geometry, { type: "close-pipe" });
    expect(closePipe.commands).toEqual([{ type: "remove-pipe", pipeId: "col" }]);

    const flow = planLayoutAction(base, geometry, { type: "toggle-pipe-flow" });
    expect(flow.commands).toEqual([{ type: "set-pipe-traits", pipeId: "col", patches: [{ trait: "flow", value: "tabs" }] }]);

    const meta = planLayoutAction(base, geometry, {
      type: "cycle-pipe-meta",
      presets: [
        { label: "One", color: "red" },
        { label: "Two", color: "blue" },
      ],
    });
    expect(meta.commands).toEqual([
      { type: "set-pipe-traits", pipeId: "col", patches: [{ trait: "label", value: "One" }, { trait: "color", value: "red" }] },
    ]);

    const strip = planLayoutAction(base, geometry, { type: "cycle-strip-position" });
    expect(strip.commands[0]).toEqual({ type: "set-pipe-traits", pipeId: "col", patches: [{ trait: "stripPosition", value: "top" }] });
  });

  test("no-op actions explain themselves instead of emitting commands", () => {
    const base = doc();
    const geometry = computeGeometry(base, DEFAULT_LAYOUT_OPTIONS);
    const edge = planLayoutAction(base, geometry, { type: "focus", direction: "left" });
    expect(edge.commands).toEqual([]);
    expect(edge.reason).toContain("edge");

    const rootClose = planLayoutAction(
      applyCommand(base, { type: "remove-pane", paneId: "a" }),
      geometry,
      { type: "close-pipe" },
    );
    expect(rootClose.commands).toEqual([]);
    expect(rootClose.reason).toContain("no removable pipe");
  });

  test("insertionCommands returns a pane insert or pipe wrapper batch", () => {
    const base = doc();
    const plan = planPaneInsertion(base, { activePaneId: "b" })!;
    const pane = createPane({ id: "new-pane" });
    expect(insertionCommands(plan, pane).map((c) => c.type)).toEqual([
      "insert-pane",
      "focus-pane",
    ]);
    const rootPlan = planPaneInsertion(base, { targetPipeId: "root" })!;
    const pipe = createPipe({
      id: "new-pipe",
      flowAxis: "y",
      label: "Fresh",
      children: [pane.id],
    });
    expect(insertionCommands(rootPlan, pane, pipe).map((c) => c.type)).toEqual([
      "insert-pipe",
      "focus-pane",
    ]);
  });


  test("relative layer focus skips hidden and detached layers; hidden targets are rejected", () => {
    const base = createLayout({
      layers: [
        { id: "bottom", root: { kind: "pipe", id: "rb", flowAxis: "x", children: [{ kind: "pane", id: "pb" }] } },
        { id: "hidden", visible: false, root: { kind: "pipe", id: "rh", flowAxis: "x", children: [{ kind: "pane", id: "ph" }] } },
        { id: "detached", detached: true, root: { kind: "pipe", id: "rd", flowAxis: "x", children: [{ kind: "pane", id: "pd" }] } },
        { id: "top", root: { kind: "pipe", id: "rt", flowAxis: "x", children: [{ kind: "pane", id: "pt" }] } },
      ],
      activeLayerId: "bottom",
    });
    const geometry = computeGeometry(base, DEFAULT_LAYOUT_OPTIONS);
    const next = planLayoutAction(base, geometry, { type: "focus-relative-layer", step: 1 });
    expect(next.targetLayerId).toBe("top");
    expect(next.commands).toEqual([{ type: "focus-layer", layerId: "top" }]);
    const previous = planLayoutAction(base, geometry, { type: "focus-relative-layer", step: -1 });
    expect(previous.commands).toEqual([]);
    const hiddenFocus = planLayoutAction(base, geometry, { type: "focus-layer", layerId: "hidden" });
    expect(hiddenFocus.commands).toEqual([]);
    expect(hiddenFocus.reason).toContain("hidden or detached");
  });

  test("core geometry and command bounds share defaults", () => {
    expect(DEFAULT_BOUNDS.minPipeSize).toBe(DEFAULT_LAYOUT_OPTIONS.minPipeSize);
    expect(DEFAULT_BOUNDS.maxPipeSize).toBe(DEFAULT_LAYOUT_OPTIONS.maxPipeSize);
    expect(DEFAULT_BOUNDS.defaultPipeSize).toBe(DEFAULT_LAYOUT_OPTIONS.defaultPipeSize);
    expect(DEFAULT_BOUNDS.minPaneWidth).toBe(DEFAULT_LAYOUT_OPTIONS.minPaneWidth);
    expect(DEFAULT_BOUNDS.minPaneHeight).toBe(DEFAULT_LAYOUT_OPTIONS.minPaneHeight);
    expect(DEFAULT_LAYOUT_OPTIONS.minPipeSize).toBe(160);
  });
});
