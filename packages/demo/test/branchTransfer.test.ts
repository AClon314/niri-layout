import { describe, expect, test } from "bun:test";
import {
  applyCommands,
  createLayout,
  getLayer,
  resolvePipeTraits,
  validate,
  type InputPriority,
  type LayoutCommand,
  type LayoutDoc,
  type Pipe,
} from "@niri-layout/core";
import {
  planActiveRootBranchDetach,
  planBranchDetach,
  planBranchRestore,
  shouldAutoCloseCarrier,
  type BranchCarrier,
  type BranchOrigin,
} from "../src/branchTransfer.ts";
import { createDemoHistory } from "../src/demoHistory.ts";
import { withWindowLayerPlacement } from "../src/windowLayer.ts";

function apply(doc: LayoutDoc, commands: readonly LayoutCommand[]): LayoutDoc {
  const result = applyCommands(doc, commands);
  expect(result.rejected).toEqual([]);
  expect(validate(result.doc)).toEqual({ ok: true, errors: [] });
  return result.doc;
}

const floatingCarrier: BranchCarrier = {
  layerId: "carrier",
  rootId: "carrier-root",
  label: "floating",
  detached: true,
};

describe("branch transfer plans", () => {
  test("detaches a nested pane, keeps a singleton source pipe, and restores slot/size/crossSize", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "parent",
                flowAxis: "y",
                children: [
                  { kind: "pane", id: "p", size: 280, crossSize: 240 },
                  { kind: "pane", id: "sibling" },
                ],
              },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });

    const plan = planBranchDetach(doc, "p", floatingCarrier)!;
    expect(plan.origin).toMatchObject({
      sourceLayerId: "L",
      sourceRootId: "root",
      sourceParentId: "parent",
      sourceParentFlowAxis: "y",
      sourceIndex: 0,
      branchId: "p",
      branchKind: "pane",
      branchSize: 280,
      branchCrossSize: 240,
      activePaneId: "p",
    });
    expect(plan.origin.fallbackAnchors).toEqual([{ pipeId: "root", index: 0 }]);

    const detached = apply(doc, plan.commands);
    // keepSourcePipe: the surviving single member does not auto-ungroup `parent`.
    expect((detached.nodes.parent as Pipe).children).toEqual(["sibling"]);
    expect(getLayer(detached, "carrier")?.detached).toBe(true);
    expect((detached.nodes["carrier-root"] as Pipe).children).toEqual(["p"]);
    expect(detached.nodes.p).toMatchObject({ size: "fill", crossSize: 240 });
    expect(getLayer(detached, "carrier")?.activePaneId).toBe("p");
    expect(detached.activeLayerId).toBe("L");

    const restore = planBranchRestore(detached, plan.origin);
    const docked = apply(detached, restore);
    expect(getLayer(docked, "carrier")).toBeNull();
    expect((docked.nodes.parent as Pipe).children).toEqual(["p", "sibling"]);
    expect(docked.nodes.p).toMatchObject({ size: 280, crossSize: 240 });
    expect(getLayer(docked, "L")?.activePaneId).toBe("p");
    expect(docked.activeLayerId).toBe("L");
    // Original doc and detached doc are untouched by pure planning.
    expect(getLayer(doc, "carrier")).toBeNull();
    expect(getLayer(detached, "carrier")).not.toBeNull();
  });

  test("pop-out active root branch keeps the active child pane and cross-axis size/crossSize", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p2",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                size: 320,
                crossSize: 240,
                children: [
                  { kind: "pane", id: "p1" },
                  { kind: "pane", id: "p2" },
                ],
              },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });

    const plan = planActiveRootBranchDetach(doc, {
      layerId: "popout",
      rootId: "popout-root",
      label: "popout",
    })!;
    expect(plan.origin).toMatchObject({
      sourceParentId: "root",
      sourceParentFlowAxis: "x",
      sourceIndex: 0,
      branchId: "group",
      branchKind: "pipe",
      branchSize: 320,
      branchCrossSize: 240,
      activePaneId: "p2",
    });

    const popped = apply(doc, plan.commands);
    expect(getLayer(popped, "popout")?.activePaneId).toBe("p2");
    expect(popped.nodes.group).toMatchObject({ size: "fill" });

    const restore = planBranchRestore(popped, plan.origin);
    expect(restore).toContainEqual({ type: "focus-pane", paneId: "p2" });
    expect(restore).toContainEqual({ type: "focus-layer", layerId: "L" });

    const restored = apply(popped, restore);
    expect(getLayer(restored, "popout")).toBeNull();
    expect((restored.nodes.root as Pipe).children).toEqual(["group", "tail"]);
    expect(restored.nodes.group).toMatchObject({ size: 320, crossSize: 240 });
    expect(getLayer(restored, "L")?.activePaneId).toBe("p2");
    expect(restored.activeLayerId).toBe("L");
  });

  test("falls back to surviving ancestor anchors when the original parent disappeared", () => {
    const makeDoc = () =>
      createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "p",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [
                {
                  kind: "pipe",
                  id: "outer",
                  flowAxis: "y",
                  children: [
                    { kind: "pane", id: "stay1" },
                    { kind: "pipe", id: "inner", flowAxis: "x", children: [{ kind: "pane", id: "p", size: 280 }] },
                    { kind: "pane", id: "stay2" },
                  ],
                },
                { kind: "pane", id: "tail" },
              ],
            },
          },
        ],
      });

    const doc = makeDoc();
    const plan = planBranchDetach(doc, "p", floatingCarrier)!;
    expect(plan.origin.fallbackAnchors).toEqual([
      { pipeId: "outer", index: 1 },
      { pipeId: "root", index: 0 },
    ]);
    const detached = apply(doc, plan.commands);

    // First anchor: original parent `inner` is removed, `outer` survives.
    const withoutInner = apply(detached, [{ type: "remove-pipe", pipeId: "inner" }]);
    const restoredOuter = apply(withoutInner, planBranchRestore(withoutInner, plan.origin));
    expect((restoredOuter.nodes.outer as Pipe).children).toEqual(["stay1", "p", "stay2"]);

    // Second anchor: `outer` is also gone, so the branch lands at root index 0.
    const withoutOuter = apply(withoutInner, [{ type: "remove-pipe", pipeId: "outer" }]);
    const restoredRoot = apply(withoutOuter, planBranchRestore(withoutOuter, plan.origin));
    expect((restoredRoot.nodes.root as Pipe).children).toEqual(["p", "tail"]);
    expect(restoredRoot.nodes.p).toMatchObject({ size: 280 });
  });

  test("restores multiple survivors when the branch pipe was dissolved in the carrier", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "bar",
                flowAxis: "y",
                size: 260,
                crossSize: 240,
                children: [
                  { kind: "pane", id: "p1" },
                  { kind: "pane", id: "p2" },
                ],
              },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });

    const plan = planBranchDetach(doc, "bar", floatingCarrier)!;
    const detached = apply(doc, plan.commands);
    const dissolved = apply(detached, [{ type: "dissolve-pipe", pipeId: "bar" }]);
    expect(dissolved.nodes.bar).toBeUndefined();
    expect((dissolved.nodes["carrier-root"] as Pipe).children).toEqual(["p1", "p2"]);

    const restored = apply(dissolved, planBranchRestore(dissolved, plan.origin));
    expect((restored.nodes.root as Pipe).children).toEqual(["p1", "p2", "tail"]);
    expect(restored.nodes.p1).toMatchObject({ size: 260, crossSize: 240 });
    expect(restored.nodes.p2).toMatchObject({ size: 260, crossSize: 240 });
    expect(getLayer(restored, "L")?.activePaneId).toBe("p1");
  });

  test("empty carrier removes only its layer and refocuses the destination layer", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "bar", flowAxis: "y", children: [{ kind: "pane", id: "p1" }] },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });
    const plan = planBranchDetach(doc, "bar", floatingCarrier)!;
    const detached = apply(doc, plan.commands);
    const emptied = apply(detached, [{ type: "remove-pipe", pipeId: "bar" }]);
    expect((emptied.nodes["carrier-root"] as Pipe).children).toEqual([]);

    const restore = planBranchRestore(emptied, plan.origin);
    expect(restore.some((command) => command.type === "move-pipe" || command.type === "move-pane")).toBe(false);
    const restored = apply(emptied, restore);
    expect(getLayer(restored, "carrier")).toBeNull();
    expect((restored.nodes.root as Pipe).children).toEqual(["tail"]);
    expect(restored.activeLayerId).toBe("L");
  });

  test("missing origin or source layer falls back to a live layer according to caller option", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p", size: 300 },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });

    // Floating after reload: no runtime origin, carrier still holds the branch.
    const plan = planBranchDetach(doc, "p", floatingCarrier)!;
    const detached = apply(doc, plan.commands);
    const reloaded = apply(
      detached,
      planBranchRestore(detached, undefined, { carrierLayerId: "carrier" }),
    );
    expect(getLayer(reloaded, "carrier")).toBeNull();
    expect((reloaded.nodes.root as Pipe).children).toEqual(["tail", "p"]);
    expect(reloaded.nodes.p).not.toHaveProperty("size");
    expect(getLayer(reloaded, "L")?.activePaneId).toBe("p");

    // Floating fallback: source layer disappeared, active live M receives survivors.
    const withOther = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", size: 300 }],
          },
        },
        {
          id: "M",
          activePaneId: null,
          root: { kind: "pipe", id: "m-root", flowAxis: "x", children: [] },
        },
      ],
    });
    const plan2 = planBranchDetach(withOther, "p", floatingCarrier)!;
    const detached2 = apply(withOther, plan2.commands);
    const sourceGone = apply(detached2, [{ type: "remove-layer", layerId: "L" }]);
    expect(getLayer(sourceGone, "L")).toBeNull();
    const docked = apply(
      sourceGone,
      planBranchRestore(sourceGone, plan2.origin, { fallbackToLiveLayer: true }),
    );
    expect((docked.nodes["m-root"] as Pipe).children).toEqual(["p"]);
    expect(docked.nodes.p).toMatchObject({ size: 300 });
    expect(docked.activeLayerId).toBe("M");

    // Pop-out default preserves old behavior: no live-layer fallback.
    const popoutOnly = apply(sourceGone, planBranchRestore(sourceGone, plan2.origin));
    expect(getLayer(popoutOnly, "carrier")).toBeNull();
    expect((popoutOnly.nodes["m-root"] as Pipe).children).toEqual([]);
  });

  test("carrier root inherits resolved autoCloseEmpty false and omits default true", () => {
    const makeDoc = (autoCloseEmpty?: boolean | null) =>
      createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "p",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              ...(autoCloseEmpty !== undefined ? { autoCloseEmpty } : {}),
              children: [
                {
                  kind: "pipe",
                  id: "group",
                  flowAxis: "y",
                  children: [{ kind: "pane", id: "p" }],
                },
              ],
            },
          },
        ],
      });

    // Default true: carrier root omits the explicit trait and resolves true.
    const defaultDoc = makeDoc();
    const defaultPlan = planActiveRootBranchDetach(defaultDoc, {
      layerId: "popout",
      rootId: "popout-root",
      label: "popout",
    })!;
    expect(defaultPlan.rootPipe).not.toHaveProperty("autoCloseEmpty");
    const defaultDetached = apply(defaultDoc, defaultPlan.commands);
    expect((defaultDetached.nodes["popout-root"] as Pipe).autoCloseEmpty).toBeUndefined();
    expect(resolvePipeTraits(defaultDetached, "popout-root").autoCloseEmpty).toBe(true);
    expect(shouldAutoCloseCarrier(defaultDetached, "popout")).toBe(false);
    expect(shouldAutoCloseCarrier(apply(defaultDetached, [
      { type: "remove-pane", paneId: "p" },
    ]), "popout")).toBe(true);

    // Source pipe resolves false: carrier root carries explicit false, so an
    // emptied carrier stays open (helper reports false).
    const falseDoc = makeDoc(false);
    const falsePlan = planActiveRootBranchDetach(falseDoc, {
      layerId: "popout",
      rootId: "popout-root",
      label: "popout",
    })!;
    expect(falsePlan.rootPipe.autoCloseEmpty).toBe(false);
    const falseDetached = apply(falseDoc, falsePlan.commands);
    expect((falseDetached.nodes["popout-root"] as Pipe).autoCloseEmpty).toBe(false);
    expect(resolvePipeTraits(falseDetached, "popout-root").autoCloseEmpty).toBe(false);
    const emptied = apply(falseDetached, [{ type: "remove-pane", paneId: "p" }]);
    // autoCloseEmpty false: empty carrier stays open (helper reports false).
    expect(shouldAutoCloseCarrier(emptied, "popout")).toBe(false);
    // Restore still removes the carrier regardless of its trait.
    const restored = apply(emptied, planBranchRestore(emptied, falsePlan.origin));
    expect(getLayer(restored, "popout")).toBeNull();
  });

  test("pipe branch uses its own resolved autoCloseEmpty trait for the carrier root", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            autoCloseEmpty: false,
            children: [
              {
                kind: "pipe",
                id: "own-true",
                flowAxis: "y",
                autoCloseEmpty: true,
                children: [{ kind: "pane", id: "p1" }],
              },
              {
                kind: "pipe",
                id: "inherits-false",
                flowAxis: "y",
                children: [{ kind: "pane", id: "p2" }],
              },
            ],
          },
        },
      ],
    });

    // Branch pipe explicitly true overrides the root false → carrier omits.
    const truePlan = planBranchDetach(doc, "own-true", {
      layerId: "c1",
      rootId: "c1-root",
      label: "floating",
      detached: true,
    })!;
    expect(truePlan.rootPipe).not.toHaveProperty("autoCloseEmpty");

    // Branch pipe inherits root false → carrier root gets explicit false.
    const falsePlan = planBranchDetach(doc, "inherits-false", {
      layerId: "c2",
      rootId: "c2-root",
      label: "floating",
      detached: true,
    })!;
    expect(falsePlan.rootPipe.autoCloseEmpty).toBe(false);
    const detached = apply(doc, falsePlan.commands);
    expect(resolvePipeTraits(detached, "c2-root").autoCloseEmpty).toBe(false);
  });

  test("window-layer float and dock are single undo steps in one LayoutDoc history", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p", size: 300 },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });
    const plan = planBranchDetach(doc, "p", {
      layerId: "carrier",
      rootId: "carrier-root",
      label: "floating",
    })!;
    const commands = withWindowLayerPlacement(
      plan.commands,
      { x: 24, y: 36, width: 240, height: 180 },
      { x: 100, y: 50 },
    );
    const history = createDemoHistory(doc);

    expect(history.applyBatch(commands, "float p")).toBe(true);
    expect(history.entries.length).toBe(1);
    const carrier = getLayer(history.doc, "carrier");
    expect(carrier?.window).toEqual({ width: 240, height: 180 });
    expect(carrier?.world).toEqual({ x: 124, y: 86 });
    expect(carrier?.detached).toBeUndefined();
    expect(history.doc.layers.some((layer) => layer.id === "carrier")).toBe(true);

    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(getLayer(history.doc, "carrier")).toBeNull();
    expect(history.redo()).toBe(true);
    expect(getLayer(history.doc, "carrier")?.window).toEqual({ width: 240, height: 180 });

    const dockCommands = planBranchRestore(history.doc, plan.origin, {
      carrierLayerId: "carrier",
      fallbackToLiveLayer: true,
    });
    expect(history.applyBatch(dockCommands, "dock p")).toBe(true);
    expect(history.entries.length).toBe(2);
    expect(getLayer(history.doc, "carrier")).toBeNull();
    expect((history.doc.nodes.root as Pipe).children).toEqual(["p", "tail"]);
    expect(history.doc.nodes.p).toMatchObject({ size: 300 });

    expect(history.undo()).toBe(true);
    expect(getLayer(history.doc, "carrier")?.window).toEqual({ width: 240, height: 180 });
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect(getLayer(history.doc, "carrier")).toBeNull();
  });

  test("pop-out save replay is pure and close restores as one history entry", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p", size: 300 },
              { kind: "pane", id: "tail" },
            ],
          },
        },
      ],
    });
    const plan = planActiveRootBranchDetach(doc, {
      layerId: "popout",
      rootId: "popout-root",
      label: "popout",
    })!;
    const popped = apply(doc, plan.commands);
    const restore = planBranchRestore(popped, plan.origin);

    // Saving/exporting replays commands onto a copy without touching the live doc.
    const snapshot = apply(popped, restore);
    expect(getLayer(popped, "popout")).not.toBeNull();
    expect(getLayer(snapshot, "popout")).toBeNull();
    expect((snapshot.nodes.root as Pipe).children).toEqual(["p", "tail"]);
    expect(snapshot.nodes.p).toMatchObject({ size: 300 });

    const history = createDemoHistory(popped);
    expect(history.applyBatch(restore, "pop-out · restore")).toBe(true);
    expect(history.entries.length).toBe(1);
    expect(getLayer(history.doc, "popout")).toBeNull();
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(popped);
    expect(history.redo()).toBe(true);
    expect(getLayer(history.doc, "popout")).toBeNull();
  });


  test("carrier root carries all 16 resolved traits from the source pipe branch", () => {
    const priority: InputPriority = {
      shortcuts: ["host", "layout", "pane"],
      gestures: ["pane", "host", "layout"],
    };
    const doc = createLayout({
      layers: [{
        id: "L",
        activePaneId: "p",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          autoCloseEmpty: false,
          resizeMode: "split",
          titleDoubleClick: "screen",
          singleTabsBar: true,
          doubleClickInterval: 320,
          longPressDuration: 750,
          dragOutPopout: "pip",
          dragBackend: "pointer",
          inputPriority: priority,
          children: [
            {
              kind: "pipe",
              id: "group",
              flowAxis: "y",
              children: [{ kind: "pane", id: "p" }],
            },
            {
              kind: "pipe",
              id: "own",
              flowAxis: "y",
              resizeMode: "push",
              dragBackend: "native",
              children: [{ kind: "pane", id: "own-pane" }],
            },
          ],
        },
      }],
    });
    const inheritedPlan = planBranchDetach(doc, "p", {
      layerId: "c1",
      rootId: "c1-root",
      label: "floating",
      detached: true,
    })!;
    const inheritedDoc = apply(doc, inheritedPlan.commands);
    const inherited = resolvePipeTraits(inheritedDoc, "c1-root");
    expect(inherited).toMatchObject({
      autoCloseEmpty: false,
      resizeMode: "split",
      titleDoubleClick: "screen",
      singleTabsBar: true,
      doubleClickInterval: 320,
      longPressDuration: 750,
      dragOutPopout: "pip",
      dragBackend: "pointer",
      inputPriority: priority,
    });
    expect((inheritedDoc.nodes["c1-root"] as Pipe).autoCloseEmpty).toBe(false);
    expect((inheritedDoc.nodes["c1-root"] as Pipe).inputPriority).toEqual(priority);

    // A detached pipe branch uses its own resolved overrides while inheriting
    // unaffected traits from ancestors.
    const ownPlan = planBranchDetach(doc, "own", {
      layerId: "c2",
      rootId: "c2-root",
      label: "floating",
      detached: true,
    })!;
    const own = resolvePipeTraits(apply(doc, ownPlan.commands), "c2-root");
    expect(own).toMatchObject({
      resizeMode: "push",
      dragBackend: "native",
      dragOutPopout: "pip",
      titleDoubleClick: "screen",
      inputPriority: priority,
    });
  });

  test("carrier-keyed origins keep interleaved float/dock undo distinct when ids repeat", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a", size: 210 },
              { kind: "pane", id: "b", size: 260 },
            ],
          },
        },
      ],
    });
    const history = createDemoHistory(doc);
    const origins = new Map<string, BranchOrigin>();
    const floatPane = (paneId: string, carrierId: string): void => {
      const plan = planBranchDetach(history.doc, paneId, {
        layerId: carrierId,
        rootId: `${carrierId}-root`,
        label: "floating",
      })!;
      origins.set(carrierId, plan.origin);
      const commands = withWindowLayerPlacement(
        plan.commands,
        { x: 0, y: 0, width: 200, height: 150 },
        { x: 0, y: 0 },
      );
      expect(history.applyBatch(commands, `float ${paneId}`)).toBe(true);
    };
    const dockWindow = (carrierId: string): void => {
      expect(
        history.applyBatch(
          planBranchRestore(history.doc, origins.get(carrierId), {
            carrierLayerId: carrierId,
            fallbackToLiveLayer: true,
          }),
          `dock ${carrierId}`,
        ),
      ).toBe(true);
    };

    // A floats/docks, then B reuses the same numbering slot.
    floatPane("a", "float-layer-1");
    dockWindow("float-layer-1");
    floatPane("b", "float-layer-2");
    dockWindow("float-layer-2");

    // Undo back to A's floating state; its origin must still be A's, not B's.
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    const carrier = getLayer(history.doc, "float-layer-1");
    expect(carrier?.window).toEqual({ width: 200, height: 150 });
    expect(carrier?.activePaneId).toBe("a");
    const restoreA = planBranchRestore(history.doc, origins.get("float-layer-1"), {
      carrierLayerId: "float-layer-1",
      fallbackToLiveLayer: true,
    });
    const dockedA = apply(history.doc, restoreA);
    expect((dockedA.nodes.root as Pipe).children).toEqual(["a", "b"]);
    expect(dockedA.nodes.a).toMatchObject({ size: 210 });
    expect(dockedA.nodes.b).toMatchObject({ size: 260 });
  });
});
