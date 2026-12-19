import { describe, expect, test } from "bun:test";
import { PipeSettingsState } from "../src/settings-state.ts";

describe("PipeSettingsState operations", () => {
  test("prunes selection and produces sorted/filtered views", () => {
    const state = new PipeSettingsState();
    state.selection.add("keep");
    state.selection.add("drop");
    state.pruneSelection(new Set(["keep"]));
    expect([...state.selection]).toEqual(["keep"]);

    state.toggleTreeCollapsed("b");
    state.toggleTreeCollapsed("a");
    expect(state.collapsedTree()).toEqual(["a", "b"]);
    state.toggleTreeCollapsed("a");
    expect(state.collapsedTree()).toEqual(["b"]);

    state.paneSizes.set("p1:fields", 220);
    state.paneSizes.set("p2:fields", 300);
    state.paneSizes.set("p1:tabs", 120);
    expect(state.paneSizesFor("p1")).toEqual([
      ["p1:fields", 220],
      ["p1:tabs", 120],
    ]);

    state.detectorState.set("p1:gap", { samples: [1], firstAt: null, pressedAt: null });
    state.detectorState.set("p2:gap", { samples: [2], firstAt: null, pressedAt: null });
    state.clearDetectorsFor("p1");
    expect([...state.detectorState.keys()]).toEqual(["p2:gap"]);
  });

  test("consumes click suppression once", () => {
    const state = new PipeSettingsState();
    expect(state.consumeSuppressedClick()).toBe(false);
    state.suppressNextClick();
    expect(state.consumeSuppressedClick()).toBe(true);
    expect(state.consumeSuppressedClick()).toBe(false);
    state.suppressNextClick();
    state.clearClickSuppression();
    expect(state.consumeSuppressedClick()).toBe(false);
  });

  test("resets transient open/selection/tab/width state on destroy", () => {
    const state = new PipeSettingsState();
    state.activePipeId = "p1";
    state.selection.add("a");
    state.activeTab.set("p1", "fields");
    state.paneWidths.set("p1", 500);
    state.paneOrder.set("p1", ["fields", "tabs"]);
    state.resetForDestroy();
    expect(state.activePipeId).toBeNull();
    expect(state.selection.size).toBe(0);
    expect(state.activeTab.size).toBe(0);
    expect(state.paneWidths.size).toBe(0);
    expect(state.paneOrder.get("p1")).toEqual(["fields", "tabs"]);
  });
});
