import { describe, expect, test } from "bun:test";
import {
  applyCommands,
  createLayout,
  getLayer,
  validate,
  type LayoutCommand,
  type Pipe,
} from "@niri-layout/core";
import {
  planBranchDetach,
  planBranchRestore,
  type BranchOrigin,
} from "../src/branchTransfer.ts";
import { createDemoHistory } from "../src/demoHistory.ts";
import {
  windowLayerPlacement,
  withWindowLayerPlacement,
} from "../src/windowLayer.ts";

function sampleDoc() {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "p",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p", title: "P", size: 280 },
            { kind: "pane", id: "tail", title: "T" },
          ],
        },
      },
    ],
  });
}

describe("window layer placement helpers", () => {
  test("converts viewport bounds with camera offset and omits world at 0,0", () => {
    expect(
      windowLayerPlacement(
        { x: 24, y: 36, width: 300.4, height: 220.6 },
        { x: 120, y: -40 },
      ),
    ).toEqual({
      window: { width: 300, height: 221 },
      world: { x: 144, y: -4 },
    });
    expect(
      windowLayerPlacement(
        { x: 0, y: 0, width: 240, height: 180 },
        { x: 0, y: 0 },
      ),
    ).toEqual({ window: { width: 240, height: 180 } });
    expect("world" in windowLayerPlacement({ x: 0, y: 0, width: 1, height: 1 }, { x: 0, y: 0 })).toBe(
      false,
    );
  });

  test("maps only insert-layer commands into window layers and deep-copies values", () => {
    const plan = planBranchDetach(sampleDoc(), "p", {
      layerId: "win",
      rootId: "win-root",
      label: "floating",
    })!;
    const bounds = { x: 10, y: 20, width: 320, height: 240 };
    const camera = { x: 30, y: 40 };
    const commands = withWindowLayerPlacement(plan.commands, bounds, camera);
    const insert = commands.find((command) => command.type === "insert-layer");
    expect(insert?.type).toBe("insert-layer");
    if (insert?.type === "insert-layer") {
      expect(insert.layer.window).toEqual({ width: 320, height: 240 });
      expect(insert.layer.world).toEqual({ x: 40, y: 60 });
      expect(insert.layer.detached).toBeUndefined();
    }
    expect(commands.filter((command) => command.type !== "insert-layer")).toEqual(
      plan.commands.filter((command) => command.type !== "insert-layer"),
    );
    // Pure input is untouched.
    expect(getLayer(sampleDoc(), "win")).toBeNull();
  });

  test("float/dock batches remain valid single-step history entries", () => {
    const doc = sampleDoc();
    const plan = planBranchDetach(doc, "p", {
      layerId: "win",
      rootId: "win-root",
      label: "floating",
    })!;
    const commands = withWindowLayerPlacement(
      plan.commands,
      { x: 12, y: 18, width: 300, height: 220 },
      { x: 5, y: 7 },
    );
    const applied = applyCommands(doc, commands);
    expect(applied.rejected).toEqual([]);
    expect(validate(applied.doc)).toEqual({ ok: true, errors: [] });
    expect(getLayer(applied.doc, "win")?.window).toEqual({ width: 300, height: 220 });
    expect(getLayer(applied.doc, "win")?.world).toEqual({ x: 17, y: 25 });

    const history = createDemoHistory(doc);
    expect(history.applyBatch(commands, "float p")).toBe(true);
    expect(history.entries).toHaveLength(1);
    const carrier = getLayer(history.doc, "win");
    expect(carrier?.activePaneId).toBe("p");

    const dockCommands: LayoutCommand[] = planBranchRestore(
      history.doc,
      plan.origin satisfies BranchOrigin,
      { carrierLayerId: "win", fallbackToLiveLayer: true },
    );
    expect(history.applyBatch(dockCommands, "dock p")).toBe(true);
    expect(history.entries).toHaveLength(2);
    expect(getLayer(history.doc, "win")).toBeNull();
    expect((history.doc.nodes.root as Pipe).children).toEqual(["p", "tail"]);
    expect(history.doc.nodes.p).toMatchObject({ size: 280 });
  });
});
