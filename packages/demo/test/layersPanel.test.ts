import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  applyCommand,
  computeGeometry,
  createLayout,
  validate,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  LAYERS_PANEL_MIN_HEIGHT,
  LAYERS_PANEL_MIN_WIDTH,
  clampLayersPanelFrame,
  copyLayerId,
  deleteLayerCommand,
  deriveLayerRowStates,
  docIndexToVisualIndex,
  formatOpacityPercent,
  loadLayersPanelFrame,
  layerDisplayName,
  layerThumbnailBlocks,
  listedDocIndexToVisualIndex,
  collectGlobalLayersTreePage,
  listedVisualIndexToDocIndex,
  moveLayerCommandForVisualTarget,
  moveLayerVisualStep,
  newLayerInsertionIndex,
  normalizeLayerNameInput,
  opacityCommand,
  opacityCommandValue,
  opacityToPercent,
  parseOpacityPercent,
  parseLayersPanelFrame,
  planDuplicateLayer,
  planGroupLayers,
  planNewLayer,
  planUngroupLayer,
  renameCommand,
  resizeLayersPanelFrame,
  resolveSelectedLayerId,
  saveLayersPanelFrame,
  serializeLayersPanelFrame,
  visualIndexToDocIndex,
  visualLayers,
} from "../src/layersPanel.ts";
import {
  DEFAULT_TREE_PAGE_SIZE,
  createAsyncTreeSearcher,
  createLazyTreeState,
  growLazyTreePage,
} from "@niri-layout/dom";

function sampleDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "base",
    layers: [
      {
        id: "base",
        name: "Base",
        root: {
          kind: "pipe",
          id: "root-base",
          flowAxis: "x",
          label: "niri",
          children: [
            { kind: "pane", id: "p1", title: "Pane 1", size: 320 },
            {
              kind: "pipe",
              id: "column",
              flowAxis: "y",
              label: "Column",
              color: "#4aa8ff",
              size: 380,
              children: [
                { kind: "pane", id: "p2", title: "Pane 2", paneType: "code" },
                { kind: "pane", id: "p3", title: "Pane 3", size: 160 },
              ],
            },
          ],
        },
      },
      {
        id: "overlay",
        visible: false,
        world: { x: 5000, y: 5000 },
        root: {
          kind: "pipe",
          id: "root-overlay",
          flowAxis: "y",
          children: [{ kind: "pane", id: "palette", title: "Palette" }],
        },
      },
      {
        id: "notes",
        name: "Notes",
        opacity: 0.4,
        world: { x: 20, y: -30 },
        root: {
          kind: "pipe",
          id: "root-notes",
          flowAxis: "x",
          children: [{ kind: "pane", id: "note-pane", title: "Note" }],
        },
      },
    ],
  });
}

describe("layers panel pure helpers", () => {
  test("visual order and visual↔doc index conversions", () => {
    const doc = sampleDoc();
    expect(visualLayers(doc).map((layer) => layer.id)).toEqual(["notes", "overlay", "base"]);
    expect(visualIndexToDocIndex(0, 3)).toBe(2);
    expect(visualIndexToDocIndex(1, 3)).toBe(1);
    expect(visualIndexToDocIndex(2, 3)).toBe(0);
    expect(visualIndexToDocIndex(99, 3)).toBe(0);
    expect(visualIndexToDocIndex(-4, 3)).toBe(2);
    expect(docIndexToVisualIndex(0, 3)).toBe(2);
    expect(docIndexToVisualIndex(2, 3)).toBe(0);
    expect(visualIndexToDocIndex(0, 0)).toBe(0);
    expect(docIndexToVisualIndex(0, 0)).toBe(0);
  });

  test("row states expose active, selected, hidden, locked, detached and action guards", () => {
    const doc = sampleDoc();
    const states = deriveLayerRowStates(doc, "base");
    expect(states.map((state) => [state.id, state.visualIndex, state.docIndex])).toEqual([
      ["notes", 0, 2],
      ["overlay", 1, 1],
      ["base", 2, 0],
    ]);
    const notes = states.find((state) => state.id === "notes")!;
    expect(notes).toMatchObject({
      active: false,
      selected: false,
      visible: true,
      hidden: false,
      locked: false,
      detached: false,
      interactive: true,
      canActivate: true,
      canToggleVisibility: true,
      canToggleLock: true,
      canRemove: true,
      opacity: 0.4,
      opacityPercent: 40,
      displayName: "Notes",
      world: { x: 20, y: -30 },
    });
    const overlay = states.find((state) => state.id === "overlay")!;
    expect(overlay).toMatchObject({
      active: false,
      hidden: true,
      visible: false,
      canActivate: false,
      world: { x: 5000, y: 5000 },
      displayName: "overlay",
    });
    const base = states.find((state) => state.id === "base")!;
    expect(base).toMatchObject({ active: true, selected: true, displayName: "Base" });

    // Locking/hiding the sole interactive live layer is guarded by core rules.
    const onlyInteractive = createLayout({
      layers: [
        {
          id: "l1",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p1" }],
          },
        },
        {
          id: "l2",
          visible: false,
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
      ],
      activeLayerId: "l1",
    });
    const guards = deriveLayerRowStates(onlyInteractive, "l1");
    const l1 = guards.find((state) => state.id === "l1")!;
    expect(l1.canToggleVisibility).toBe(false);
    expect(l1.canToggleLock).toBe(false);
    expect(l1.canRemove).toBe(false);
    const l2 = guards.find((state) => state.id === "l2")!;
    expect(l2.canToggleVisibility).toBe(true);
    expect(l2.canRemove).toBe(true);

    const detachedDoc = applyCommand(doc, {
      type: "set-layer-detached",
      layerId: "overlay",
      detached: true,
    });
    const detached = deriveLayerRowStates(detachedDoc, "overlay").find(
      (state) => state.id === "overlay",
    )!;
    expect(detached.detached).toBe(true);
    expect(detached.canToggleLock).toBe(false);
    expect(detached.canActivate).toBe(false);
  });

  test("selection fallback keeps existing selection, otherwise active, otherwise clamped visual neighbor", () => {
    const doc = sampleDoc();
    expect(resolveSelectedLayerId(doc, "notes")).toBe("notes");
    expect(resolveSelectedLayerId(doc, "missing")).toBe("base");
    expect(resolveSelectedLayerId(doc, null)).toBe("base");
    const broken = { ...doc, activeLayerId: "missing" } as LayoutDoc;
    expect(resolveSelectedLayerId(broken, null, 1)).toBe("overlay");
    expect(resolveSelectedLayerId(broken, null, 99)).toBe("base");
    expect(resolveSelectedLayerId(broken, null, -3)).toBe("notes");
    const empty = { ...doc, layers: [], activeLayerId: "" } as LayoutDoc;
    expect(resolveSelectedLayerId(empty, null, 0)).toBeNull();
  });

  test("name and opacity conversions normalize, clamp and clear defaults", () => {
    expect(layerDisplayName({ id: "layer-1" })).toBe("layer-1");
    expect(layerDisplayName({ id: "layer-1", name: "  Hello  " })).toBe("Hello");
    expect(layerDisplayName({ id: "layer-1", name: "   " })).toBe("layer-1");
    expect(normalizeLayerNameInput("  New Name ")).toBe("New Name");
    expect(normalizeLayerNameInput("   ")).toBeNull();

    expect(opacityToPercent(undefined)).toBe(100);
    expect(opacityToPercent(0.4)).toBe(40);
    expect(opacityToPercent(0.004)).toBe(0);
    expect(opacityToPercent(0.996)).toBe(100);
    expect(formatOpacityPercent(0.375)).toBe("38%");
    expect(parseOpacityPercent(" 42 ")).toBe(42);
    expect(parseOpacityPercent("150")).toBe(100);
    expect(parseOpacityPercent("-8")).toBe(0);
    expect(parseOpacityPercent("")).toBeNull();
    expect(parseOpacityPercent("abc")).toBeNull();
    expect(parseOpacityPercent("NaN")).toBeNull();
    expect(opacityCommandValue(100)).toBeNull();
    expect(opacityCommandValue(42)).toBe(0.42);
    expect(opacityCommandValue(0)).toBe(0);
    expect(opacityCommandValue(150)).toBeNull();

    expect(opacityCommand("l1", 100)).toEqual({
      type: "set-layer-opacity",
      layerId: "l1",
      opacity: null,
    });
    expect(opacityCommand("l1", 25)).toEqual({
      type: "set-layer-opacity",
      layerId: "l1",
      opacity: 0.25,
    });
    expect(renameCommand("l1", "  Main  ")).toEqual({
      type: "set-layer-name",
      layerId: "l1",
      name: "Main",
    });
    expect(renameCommand("l1", "   ")).toEqual({
      type: "set-layer-name",
      layerId: "l1",
      name: null,
    });
  });

  test("planNewLayer builds a valid empty layer to the right of live layers without stealing via hidden frames", () => {
    const doc = sampleDoc();
    const plan = planNewLayer(doc, { viewportWidth: 1000, viewportHeight: 800, gap: 64 });
    // Live bbox includes base (0..1000, y 0) and notes (20..1020, y -30);
    // hidden overlay at 5000 is ignored, so right edge is 1020 + 64 = 1084.
    expect(plan.world).toEqual({ x: 1084, y: -30 });
    expect(plan.layerId).toBe("layer-1");
    expect(plan.rootId).toBe("pipe-1");
    expect(plan.command.layer).toMatchObject({
      id: "layer-1",
      rootId: "pipe-1",
      activePaneId: null,
      world: { x: 1084, y: -30 },
    });
    expect(plan.command.index).toBe(doc.layers.length);
    const root = plan.command.nodes[plan.rootId];
    expect(root?.kind).toBe("pipe");
    if (root?.kind === "pipe") {
      expect(root.flowAxis).toBe("x");
      expect(root.label).toBe("niri 4");
      expect(root.children).toEqual([]);
    }
    expect(validateCommand(doc, plan.command)).toBeNull();
    const next = applyCommand(doc, plan.command);
    expect(next.activeLayerId).toBe("layer-1");
    expect(next.layers.at(-1)?.id).toBe("layer-1");
    expect(next.layers.at(-1)?.activePaneId).toBeNull();
    expect(validate(next).ok).toBe(true);

    // No live layers (all hidden/detached) falls back to 0,0 and omits world.
    const created = createLayout({
      layers: [
        {
          id: "h1",
          visible: false,
          world: { x: 900, y: 900 },
          root: { kind: "pipe", id: "rh", flowAxis: "x", children: [] },
        },
        {
          id: "h2",
          visible: false,
          root: { kind: "pipe", id: "rh2", flowAxis: "x", children: [] },
        },
      ],
    });
    const allHidden: LayoutDoc = {
      ...created,
      layers: created.layers.map((layer) => ({ ...layer, visible: false })),
    };
    const fallback = planNewLayer(allHidden, { viewportWidth: 1000, viewportHeight: 800 });
    expect(fallback.world).toEqual({ x: 0, y: 0 });
    expect("world" in fallback.command.layer).toBe(false);
  });

  test("planDuplicateLayer deep-copies ids/tree and preserves layer fields, traits, world and active pane mapping", () => {
    const doc = createLayout({
      activeLayerId: "base",
      layers: [
        {
          id: "base",
          name: "Main",
          opacity: 0.35,
          pointerEvents: "none",
          world: { x: 12, y: 34 },
          activePaneId: "p3",
          root: {
            kind: "pipe",
            id: "root-base",
            flowAxis: "x",
            label: "niri",
            gap: "12px",
            stripPosition: "top",
            maxLength: null,
            newPaneType: "code",
            children: [
              { kind: "pane", id: "p1", title: "Pane 1", size: 320, minWidth: 120 },
              {
                kind: "pipe",
                id: "column",
                flowAxis: "y",
                label: "Column",
                color: "#4aa8ff",
                size: 380,
                children: [
                  { kind: "pane", id: "p2", title: "Pane 2", paneType: "code" },
                  { kind: "pane", id: "p3", title: "Pane 3", size: 160 },
                ],
              },
            ],
          },
        },
        {
          id: "other",
          root: {
            kind: "pipe",
            id: "root-other",
            flowAxis: "x",
            children: [{ kind: "pane", id: "o1", title: "Other" }],
          },
        },
      ],
    });
    // Core requires at least one interactive live layer; unlock base via doc
    // with hidden? createLayout promotes if none interactive; base has none so
    // topmost live other? Here base pointerEvents none + other interactive works,
    // but active requested base falls back to other. Use active other.
    const activeDoc = { ...doc, activeLayerId: "other" };
    const plan = planDuplicateLayer(activeDoc, "base");
    expect(plan).not.toBeNull();
    expect(plan!.layerId).toBe("base-copy");
    expect(plan!.rootId).not.toBe("root-base");
    expect(plan!.command.index).toBe(1); // directly above source
    expect(validateCommand(activeDoc, plan!.command)).toBeNull();
    const layer = plan!.command.layer;
    expect(layer).toMatchObject({
      id: "base-copy",
      name: "Main copy",
      opacity: 0.35,
      pointerEvents: "none",
      world: { x: 12, y: 34 },
    });
    expect(layer.world).not.toBe(activeDoc.layers[0]!.world);
    expect("detached" in layer).toBe(false);
    expect("visible" in layer).toBe(false);
    const copiedIds = Object.keys(plan!.command.nodes);
    expect(copiedIds).toHaveLength(5);
    for (const id of copiedIds) {
      expect(id in activeDoc.nodes).toBe(false);
      expect(activeDoc.layers.some((item) => item.id === id)).toBe(false);
    }
    const newRoot = plan!.command.nodes[plan!.rootId]!;
    expect(newRoot.kind).toBe("pipe");
    if (newRoot.kind === "pipe") {
      expect(newRoot.label).toBe("niri");
      expect(newRoot.gap).toBe("12px");
      expect(newRoot.stripPosition).toBe("top");
      expect(newRoot.maxLength).toBeNull();
      expect(newRoot.newPaneType).toBe("code");
      expect(newRoot.children).toHaveLength(2);
      expect(newRoot.children[0]).not.toBe("p1");
    }
    const activePane = plan!.command.layer.activePaneId;
    expect(activePane).toBeTruthy();
    expect(plan!.command.nodes[activePane!]).toMatchObject({
      kind: "pane",
      id: activePane,
      title: "Pane 3",
      size: 160,
    });
    const next = applyCommand(activeDoc, plan!.command);
    expect(next.activeLayerId).toBe("other"); // through copy must not steal active
    expect(validate(next).ok).toBe(true);
    expect(next.nodes[activePane!]).toEqual(plan!.command.nodes[activePane!]);

    // Hidden source copy keeps visible:false and also doesn't steal active.
    const hiddenDoc = applyCommand(activeDoc, {
      type: "set-layer-visible",
      layerId: "base",
      visible: false,
    });
    const hiddenPlan = planDuplicateLayer(hiddenDoc, "base");
    expect(hiddenPlan?.command.layer.visible).toBe(false);

    // Detached source copy is a normal live copy (no orphan carrier flag).
    const detachedDoc = applyCommand(activeDoc, {
      type: "set-layer-detached",
      layerId: "base",
      detached: true,
    });
    const detachedPlan = planDuplicateLayer(detachedDoc, "base");
    expect(detachedPlan).not.toBeNull();
    expect("detached" in detachedPlan!.command.layer).toBe(false);
    expect(detachedPlan!.command.layer.visible).toBeUndefined();
  });

  test("copyLayerId avoids collisions with existing layer and node ids", () => {
    const doc = createLayout({
      layers: [
        {
          id: "l1",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p1" }],
          },
        },
        {
          id: "l1-copy",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [] },
        },
        {
          id: "l1-copy-2",
          root: { kind: "pipe", id: "r3", flowAxis: "x", children: [] },
        },
      ],
    });
    expect(copyLayerId(doc, "l1")).toBe("l1-copy-3");
    expect(copyLayerId(doc, "fresh")).toBe("fresh-copy");
  });

  test("move commands convert visual targets to doc indices and no-op at current position", () => {
    const doc = sampleDoc();
    // Visual order: notes, overlay, base. Move notes to bottom (visual 2).
    const toBottom = moveLayerCommandForVisualTarget(doc, "notes", 2);
    expect(toBottom).toEqual({ type: "move-layer", layerId: "notes", index: 0 });
    const movedBottom = applyCommand(doc, toBottom!);
    expect(movedBottom.layers.map((layer) => layer.id)).toEqual(["notes", "base", "overlay"]);
    expect(movedBottom.activeLayerId).toBe("base");

    // Move base to visual top (visual 0) → doc index 2.
    const toTop = moveLayerCommandForVisualTarget(doc, "base", 0);
    expect(toTop).toEqual({ type: "move-layer", layerId: "base", index: 2 });
    const movedTop = applyCommand(doc, toTop!);
    expect(movedTop.layers.map((layer) => layer.id)).toEqual(["overlay", "notes", "base"]);

    expect(moveLayerCommandForVisualTarget(doc, "notes", 0)).toBeNull();
    expect(moveLayerCommandForVisualTarget(doc, "missing", 0)).toBeNull();
    expect(moveLayerVisualStep(doc, "overlay", -1)).toEqual({
      type: "move-layer",
      layerId: "overlay",
      index: 2,
    });
    expect(moveLayerVisualStep(doc, "overlay", 1)).toEqual({
      type: "move-layer",
      layerId: "overlay",
      index: 0,
    });
    expect(moveLayerVisualStep(doc, "notes", -1)).toBeNull();
    expect(moveLayerVisualStep(doc, "base", 1)).toBeNull();

    const single = createLayout({
      layers: [
        {
          id: "only",
          root: {
            kind: "pipe",
            id: "r",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p" }],
          },
        },
      ],
    });
    const removeLast: LayoutCommand = { type: "remove-layer", layerId: "only" };
    expect(validateCommand(single, removeLast)).not.toBeNull();
    expect(deleteLayerCommand(single, "only")).toBeNull();
    expect(deleteLayerCommand(doc, "overlay")).toEqual({
      type: "remove-layer",
      layerId: "overlay",
    });
  });

  test("thumbnail blocks use percent-positioned visible panes capped at maxBlocks and degrade for empty layers", () => {
    const doc = sampleDoc();
    const geometry = computeGeometry(doc, {
      viewportWidth: 1000,
      viewportHeight: 800,
      padding: 10,
    });
    const blocks = layerThumbnailBlocks(geometry, "base", 12);
    expect(blocks.length).toBe(3);
    for (const block of blocks) {
      expect(block.left).toBeGreaterThanOrEqual(0);
      expect(block.top).toBeGreaterThanOrEqual(0);
      expect(block.width).toBeGreaterThan(0);
      expect(block.height).toBeGreaterThan(0);
      expect(block.left + block.width).toBeLessThanOrEqual(100.001);
      expect(block.top + block.height).toBeLessThanOrEqual(100.001);
    }
    expect(layerThumbnailBlocks(geometry, "missing")).toEqual([]);
    expect(layerThumbnailBlocks(null, "base")).toEqual([]);

    const empty = createLayout({
      layers: [
        {
          id: "empty",
          root: { kind: "pipe", id: "re", flowAxis: "x", children: [] },
        },
      ],
    });
    const emptyGeometry = computeGeometry(empty, {
      viewportWidth: 1000,
      viewportHeight: 800,
    });
    expect(layerThumbnailBlocks(emptyGeometry, "empty")).toEqual([]);

    const manyPanes = Array.from({ length: 20 }, (_, index) => ({
      kind: "pane" as const,
      id: `p${index}`,
      title: `Pane ${index}`,
      size: 100,
    }));
    const many = createLayout({
      layers: [
        {
          id: "many",
          root: {
            kind: "pipe",
            id: "rm",
            flowAxis: "x",
            children: manyPanes,
          },
        },
      ],
    });
    const manyGeometry = computeGeometry(many, {
      viewportWidth: 2000,
      viewportHeight: 800,
    });
    const sampled = layerThumbnailBlocks(manyGeometry, "many", 12);
    expect(sampled).toHaveLength(12);
    expect(new Set(sampled.map((block) => block.id)).size).toBe(12);
  });
});

describe("layers panel window layers and HUD frame helpers", () => {
  function windowDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          root: {
            kind: "pipe",
            id: "r-main",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p1" }],
          },
        },
        {
          id: "win-normal",
          activePaneId: "w1",
          window: { width: 320, height: 240 },
          world: { x: 40, y: 60 },
          root: {
            kind: "pipe",
            id: "r-win",
            flowAxis: "y",
            children: [{ kind: "pane", id: "w1" }],
          },
        },
        {
          id: "win-min",
          activePaneId: "w2",
          window: { width: 300, height: 220, state: "minimized" },
          root: {
            kind: "pipe",
            id: "r-min",
            flowAxis: "y",
            children: [{ kind: "pane", id: "w2" }],
          },
        },
        {
          id: "win-max",
          activePaneId: "w3",
          window: { width: 340, height: 260, state: "maximized" },
          root: {
            kind: "pipe",
            id: "r-max",
            flowAxis: "y",
            children: [{ kind: "pane", id: "w3" }],
          },
        },
      ],
    });
  }

  test("row states expose window/minimized/maximized and allow restoring a minimized window via activation", () => {
    const doc = windowDoc();
    const states = deriveLayerRowStates(doc, "main");
    const normal = states.find((state) => state.id === "win-normal")!;
    expect(normal.window).toEqual({ width: 320, height: 240 });
    expect(normal.minimized).toBe(false);
    expect(normal.maximized).toBe(false);
    expect(normal.canActivate).toBe(true);
    const minimized = states.find((state) => state.id === "win-min")!;
    expect(minimized.minimized).toBe(true);
    expect(minimized.interactive).toBe(false);
    expect(minimized.active).toBe(false);
    expect(minimized.canActivate).toBe(true);
    const maximized = states.find((state) => state.id === "win-max")!;
    expect(maximized.maximized).toBe(true);
    expect(maximized.window?.state).toBe("maximized");
  });

  test("row states expose follow (pinned) and draggable (move-linked) states and duplicate preserves follow:false", () => {
    const base = windowDoc();
    const pinnedDoc = applyCommand(
      applyCommand(base, { type: "set-layer-follow", layerId: "win-normal", follow: false }),
      { type: "set-layer-detached", layerId: "win-max", detached: true },
    );
    const states = deriveLayerRowStates(pinnedDoc, "main", [
      "main",
      "win-normal",
      "win-min",
      "win-max",
    ]);
    const main = states.find((state) => state.id === "main")!;
    const normal = states.find((state) => state.id === "win-normal")!;
    const minimized = states.find((state) => state.id === "win-min")!;
    const detachedMax = states.find((state) => state.id === "win-max")!;

    expect(main.follow).toBe(true);
    expect(main.draggable).toBe(true);
    expect(normal.follow).toBe(false);
    expect(normal.draggable).toBe(true);
    // Minimized and detached/maximized layers cannot be linked as draggable.
    expect(minimized.follow).toBe(true);
    expect(minimized.draggable).toBe(false);
    expect(detachedMax.draggable).toBe(false);

    // Works with a Set of linked layer ids as well.
    const setStates = deriveLayerRowStates(pinnedDoc, "main", new Set(["win-normal"]));
    expect(setStates.find((state) => state.id === "main")!.draggable).toBe(false);
    expect(setStates.find((state) => state.id === "win-normal")!.draggable).toBe(true);

    // Duplicating a pinned layer preserves follow:false; duplicating a following layer omits it.
    const dupPinned = planDuplicateLayer(pinnedDoc, "win-normal");
    expect(dupPinned?.command.layer.follow).toBe(false);
    const dupMain = planDuplicateLayer(pinnedDoc, "main");
    expect("follow" in dupMain!.command.layer).toBe(false);
  });

  test("planDuplicateLayer deep-copies window fields and strips detached", () => {
    const doc = windowDoc();
    const plan = planDuplicateLayer(doc, "win-min")!;
    expect(plan).not.toBeNull();
    expect(plan.command.layer.window).toEqual({ width: 300, height: 220, state: "minimized" });
    expect(plan.command.layer.window).not.toBe(doc.layers[2]!.window);
    expect("detached" in plan.command.layer).toBe(false);
    expect(validateCommand(doc, plan.command)).toBeNull();
  });

  test("HUD frame parse/serialize/clamp/resize/persistence stay valid", () => {
    expect(parseLayersPanelFrame(null)).toBeNull();
    expect(parseLayersPanelFrame("{bad")).toBeNull();
    expect(parseLayersPanelFrame(JSON.stringify({ x: 1, y: 2, width: 300, height: 240 }))).toEqual({
      x: 1,
      y: 2,
      width: 300,
      height: 240,
    });
    expect(parseLayersPanelFrame(JSON.stringify({ x: 1, y: 2, width: 0, height: 240 }))).toBeNull();
    expect(
      serializeLayersPanelFrame({ x: 1.4, y: 2.6, width: 300.2, height: 240.8 }),
    ).toBe(JSON.stringify({ x: 1, y: 3, width: 300, height: 241 }));

    const stage = { width: 1000, height: 700 };
    // Out-of-bounds frames clamp inside the margin and honor minimum sizes.
    const clamped = clampLayersPanelFrame(
      { x: -100, y: 9999, width: 50, height: 50 },
      stage,
    );
    expect(clamped).toEqual({
      x: 8,
      y: stage.height - 8 - LAYERS_PANEL_MIN_HEIGHT,
      width: LAYERS_PANEL_MIN_WIDTH,
      height: LAYERS_PANEL_MIN_HEIGHT,
    });
    expect(clampLayersPanelFrame({ x: 2000, y: -50, width: 2000, height: 2000 }, stage)).toEqual({
      x: 1000 - 8 - (1000 - 16),
      y: 8,
      width: 1000 - 16,
      height: 700 - 16,
    });
    // Small stage shrinks below nominal min size instead of overflowing.
    expect(clampLayersPanelFrame({ x: 0, y: 0, width: 400, height: 400 }, { width: 200, height: 180 })).toEqual({
      x: 8,
      y: 8,
      width: 184,
      height: 164,
    });

    const resizedSe = resizeLayersPanelFrame(
      { x: 200, y: 100, width: 300, height: 240 },
      "se",
      80,
      50,
      stage,
    );
    expect(resizedSe).toEqual({ x: 200, y: 100, width: 380, height: 290 });
    const resizedSw = resizeLayersPanelFrame(
      { x: 600, y: 100, width: 300, height: 240 },
      "sw",
      -100,
      20,
      stage,
    );
    // Left edge moves; right edge stays fixed at 600 + 300.
    expect(resizedSw).toEqual({ x: 500, y: 100, width: 400, height: 260 });
    const minSw = resizeLayersPanelFrame(
      { x: 600, y: 100, width: 300, height: 240 },
      "sw",
      300,
      0,
      stage,
    );
    expect(minSw.width).toBe(LAYERS_PANEL_MIN_WIDTH);
    expect(minSw.x + minSw.width).toBe(900);

    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    expect(loadLayersPanelFrame(storage)).toBeNull();
    saveLayersPanelFrame({ x: 12, y: 34, width: 360, height: 300 }, storage);
    expect(loadLayersPanelFrame(storage)).toEqual({ x: 12, y: 34, width: 360, height: 300 });
  });
});

describe("layers panel group/ungroup helpers", () => {
  test("planGroupLayers generates deterministic group-N / stack-N ids and validates against doc", () => {
    const doc = sampleDoc();
    expect(planGroupLayers(doc, [])).toBeNull();
    expect(planGroupLayers(doc, ["missing"])).toBeNull();

    const detachedDoc = applyCommand(doc, {
      type: "set-layer-detached",
      layerId: "overlay",
      detached: true,
    });
    expect(planGroupLayers(detachedDoc, ["base", "overlay"])).toBeNull();

    const cmd = planGroupLayers(doc, ["base", "notes"], "  My Folder  ");
    expect(cmd).toEqual({
      type: "group-layers",
      layerIds: ["base", "notes"],
      groupLayerId: "group-1",
      stackId: "stack-1",
      name: "My Folder",
    });
    expect(validateCommand(doc, cmd!)).toBeNull();

    const grouped = applyCommand(doc, cmd!);
    expect(validate(grouped).ok).toBe(true);

    // Second group skips already-used group-1 / stack-1 ids.
    const cmd2 = planGroupLayers(grouped, ["overlay"]);
    expect(cmd2).toEqual({
      type: "group-layers",
      layerIds: ["overlay"],
      groupLayerId: "group-2",
      stackId: "stack-2",
    });

    // Row states expose isGroup and childCount accurately.
    const states = deriveLayerRowStates(grouped, "group-1");
    const groupRow = states.find((row) => row.id === "group-1")!;
    expect(groupRow.isGroup).toBe(true);
    expect(groupRow.childCount).toBe(2);
    expect(groupRow.displayName).toBe("My Folder");
    const overlayRow = states.find((row) => row.id === "overlay")!;
    expect(overlayRow.isGroup).toBe(false);
    expect(overlayRow.childCount).toBe(0);
  });

  test("planUngroupLayer validates layer groups and rejects non-group layers", () => {
    const doc = sampleDoc();
    expect(planUngroupLayer(doc, "base")).toBeNull();
    expect(planUngroupLayer(doc, "missing")).toBeNull();

    const groupCmd = planGroupLayers(doc, ["base", "notes"])!;
    const grouped = applyCommand(doc, groupCmd);

    const ungroupCmd = planUngroupLayer(grouped, "group-1");
    expect(ungroupCmd).toEqual({ type: "ungroup-layers", layerId: "group-1" });
    expect(validateCommand(grouped, ungroupCmd!)).toBeNull();

    const restored = applyCommand(grouped, ungroupCmd!);
    expect(validate(restored).ok).toBe(true);
    expect(restored.layers.map((layer) => layer.id)).toEqual(["overlay", "base", "notes"]);
  });
});

describe("layers panel stylesheet", () => {
  test("new panel rules use OKLCH/OKLab tokens and avoid hex/rgb/hsl/srgb literals", () => {
    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    const start = css.indexOf("/* --- layers panel");
    const end = css.indexOf("/* --- status bar", start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const section = css.slice(start, end);
    expect(section).toContain("color-mix(in oklab");
    expect(section).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(section).not.toMatch(/\b(?:rgba?|hsla?|srgb)\(/i);
    expect(section).not.toMatch(/in srgb/i);
    // Fonts/spacing use layout tokens rather than hard-coded sizing.
    expect(section).toContain("var(--layout-font-size");
    expect(section).toContain("var(--layout-ui-gap");
    expect(section).toContain("var(--layout-control-size");
    // Reduced motion and camera-motion-off disable transitions.
    expect(section).toContain("prefers-reduced-motion");
    expect(section).toContain('data-camera-motion="off"');
  });
});

describe("layers panel hidden _ meta layers (Phase 4B-2)", () => {
  function metaDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "workbench",
      layers: [
        {
          id: "workbench",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p1", title: "Pane 1" }],
          },
        },
        {
          id: "overlay",
          visible: false,
          root: { kind: "pipe", id: "overlay-root", flowAxis: "x", children: [] },
        },
        {
          id: "toolbar",
          follow: false,
          pointerEvents: "none",
          root: {
            kind: "pipe",
            id: "toolbar-root",
            flowAxis: "x",
            ungroupable: false,
            children: [{ kind: "pane", id: "toolbar-pane", closeable: false }],
          },
        },
        {
          id: "status",
          follow: false,
          pointerEvents: "none",
          root: {
            kind: "pipe",
            id: "status-root",
            flowAxis: "x",
            ungroupable: false,
            children: [{ kind: "pane", id: "status-pane", closeable: false }],
          },
        },
        {
          id: "_layers",
          visible: false,
          follow: false,
          pointerEvents: "none",
          root: {
            kind: "pipe",
            id: "_layers-root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "_layers-pane", closeable: false }],
          },
        },
        {
          id: "_settings",
          visible: false,
          follow: false,
          pointerEvents: "none",
          root: {
            kind: "pipe",
            id: "_settings",
            flowAxis: "y",
            children: [{ kind: "pane", id: "_settings:tabs", closeable: false }],
          },
        },
      ],
    });
  }

  test("visualLayers and listed index maps skip _-prefixed hidden layers when showHidden is false", () => {
    const doc = metaDoc();
    expect(visualLayers(doc).map((layer) => layer.id)).toEqual([
      "_settings",
      "_layers",
      "status",
      "toolbar",
      "overlay",
      "workbench",
    ]);
    expect(visualLayers(doc, false).map((layer) => layer.id)).toEqual([
      "status",
      "toolbar",
      "overlay",
      "workbench",
    ]);
    // Displayed visual index -> actual doc.layers index (0=workbench ... 5=_settings).
    expect(listedVisualIndexToDocIndex(doc, 0, false)).toBe(3); // status
    expect(listedVisualIndexToDocIndex(doc, 1, false)).toBe(2); // toolbar
    expect(listedVisualIndexToDocIndex(doc, 2, false)).toBe(1); // overlay
    expect(listedVisualIndexToDocIndex(doc, 3, false)).toBe(0); // workbench
    expect(listedVisualIndexToDocIndex(doc, 99, false)).toBe(0);
    expect(listedDocIndexToVisualIndex(doc, 3, false)).toBe(0);
    expect(listedDocIndexToVisualIndex(doc, 0, false)).toBe(3);
    // Hidden layers map to -1 when filtered out.
    expect(listedDocIndexToVisualIndex(doc, 4, false)).toBe(-1);
    expect(listedDocIndexToVisualIndex(doc, 5, false)).toBe(-1);
    expect(listedDocIndexToVisualIndex(doc, 4, true)).toBe(1);
    expect(listedDocIndexToVisualIndex(doc, 5, true)).toBe(0);
  });

  test("new layers insert above non-hidden layers and before trailing hidden _ layers", () => {
    const doc = metaDoc();
    expect(newLayerInsertionIndex(doc)).toBe(4);
    expect(newLayerInsertionIndex(sampleDoc())).toBe(3);
    const plan = planNewLayer(doc);
    expect(plan.command.index).toBe(4);
    const withNew = applyCommand(doc, plan.command);
    expect(withNew.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      "overlay",
      "toolbar",
      "status",
      plan.layerId,
      "_layers",
      "_settings",
    ]);
    expect(validate(withNew).ok).toBe(true);
  });

  test("deriveLayerRowStates, selection fallback and row flags respect showHidden", () => {
    const doc = metaDoc();
    const hiddenStates = deriveLayerRowStates(doc, "_layers", [], true);
    expect(hiddenStates.map((state) => [state.id, state.visualIndex, state.docIndex, state.hiddenId])).toEqual([
      ["_settings", 0, 5, true],
      ["_layers", 1, 4, true],
      ["status", 2, 3, false],
      ["toolbar", 3, 2, false],
      ["overlay", 4, 1, false],
      ["workbench", 5, 0, false],
    ]);

    const listedStates = deriveLayerRowStates(doc, "_layers", [], false);
    expect(listedStates.map((state) => [state.id, state.visualIndex, state.docIndex, state.hiddenId])).toEqual([
      ["status", 0, 3, false],
      ["toolbar", 1, 2, false],
      ["overlay", 2, 1, false],
      ["workbench", 3, 0, false],
    ]);

    // Hidden selection falls back to active, then nearest listed visual index.
    expect(resolveSelectedLayerId(doc, "_layers", null, true)).toBe("_layers");
    expect(resolveSelectedLayerId(doc, "_layers", null, false)).toBe("workbench");
    const broken = { ...doc, activeLayerId: "_layers" } as LayoutDoc;
    expect(resolveSelectedLayerId(broken, "_layers", 0, false)).toBe("status");
    expect(resolveSelectedLayerId(broken, "_layers", 2, false)).toBe("overlay");
  });

  test("move-layer visual target mapping preserves trailing hidden layers without skipping indices", () => {
    const doc = metaDoc();
    // Visible visual order [status, toolbar, overlay, workbench].
    // Move status (top visible) one step down -> swap with toolbar.
    const down = moveLayerVisualStep(doc, "status", 1, false);
    expect(down).toEqual({ type: "move-layer", layerId: "status", index: 2 });
    const movedDown = applyCommand(doc, down!);
    expect(movedDown.layers.map((layer) => layer.id)).toEqual([
      "workbench",
      "overlay",
      "status",
      "toolbar",
      "_layers",
      "_settings",
    ]);
    expect(visualLayers(movedDown, false).map((layer) => layer.id)).toEqual([
      "toolbar",
      "status",
      "overlay",
      "workbench",
    ]);

    // Move workbench (bottom visible) to top visible -> placed before trailing hidden layers.
    const upTop = moveLayerCommandForVisualTarget(doc, "workbench", 0, false);
    expect(upTop).toEqual({ type: "move-layer", layerId: "workbench", index: 3 });
    const movedTop = applyCommand(doc, upTop!);
    expect(movedTop.layers.map((layer) => layer.id)).toEqual([
      "overlay",
      "toolbar",
      "status",
      "workbench",
      "_layers",
      "_settings",
    ]);
    expect(validate(movedTop).ok).toBe(true);

    // Moving to visual bottom lands below all visible layers.
    const toBottom = moveLayerCommandForVisualTarget(doc, "status", 3, false);
    expect(toBottom).toEqual({ type: "move-layer", layerId: "status", index: 0 });
    expect(applyCommand(doc, toBottom!).layers.map((layer) => layer.id)).toEqual([
      "status",
      "workbench",
      "overlay",
      "toolbar",
      "_layers",
      "_settings",
    ]);

    // Hidden rows remain in their relative position when showHidden is true.
    expect(moveLayerVisualStep(doc, "_settings", 1, true)).toEqual({
      type: "move-layer",
      layerId: "_settings",
      index: 4,
    });
    // Boundary and hidden-as-filtered no-ops.
    expect(moveLayerVisualStep(doc, "status", -1, false)).toBeNull();
    expect(moveLayerVisualStep(doc, "workbench", 1, false)).toBeNull();
    expect(moveLayerVisualStep(doc, "_layers", -1, false)).toBeNull();
  });

  test("childCount ignores hidden stack items when showHidden is false and includes them when true", () => {
    const grouped = createLayout({
      layers: [
        {
          id: "workbench",
          root: {
            kind: "stack",
            id: "stack",
            activeItemId: "child-a",
            items: [
              {
                id: "child-a",
                node: {
                  kind: "pipe",
                  id: "pipe-a",
                  flowAxis: "x",
                  children: [{ kind: "pane", id: "p-a" }],
                },
              },
              {
                id: "_child-b",
                node: {
                  kind: "pipe",
                  id: "pipe-b",
                  flowAxis: "x",
                  children: [{ kind: "pane", id: "p-b" }],
                },
              },
            ],
          },
        },
      ],
    });
    const listed = deriveLayerRowStates(grouped, "workbench", [], false)[0]!;
    expect(listed.isGroup).toBe(true);
    expect(listed.childCount).toBe(1);
    const all = deriveLayerRowStates(grouped, "workbench", [], true)[0]!;
    expect(all.childCount).toBe(2);
  });
});

describe("global layers unified lazy tree and pane-style header", () => {
  test("collectGlobalLayersTreePage lazily expands layers → pipes → panes → stacks/overlays", () => {
    const doc = createLayout({
      activeLayerId: "workbench",
      layers: [
        {
          id: "workbench",
          name: "Workbench",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "p1", title: "Pane 1" },
              {
                kind: "pipe",
                id: "column",
                flowAxis: "y",
                children: [
                  { kind: "pane", id: "p2", title: "Pane 2" },
                ],
              },
              {
                kind: "stack",
                id: "stack",
                activeItemId: "item-a",
                items: [
                  { id: "item-a", node: { kind: "pane", id: "p3", title: "Pane 3" } },
                ],
              },
            ],
          },
        },
        {
          id: "overlay-layer",
          name: "Overlay",
          root: { kind: "pipe", id: "overlay-root", flowAxis: "y", children: [] },
        },
      ],
    });
    const docWithOverlay = applyCommand(doc, {
      type: "insert-stack",
      parentId: "p2",
      stack: { kind: "stack", id: "overlay", label: "Overlay", items: [] },
    });
    const state = createLazyTreeState();
    state.initialized = true;

    // Collapsed: only top-level layer rows (top-to-bottom).
    const collapsed = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(collapsed.rows.map((row) => [row.kind, row.id])).toEqual([
      ["layer", "overlay-layer"],
      ["layer", "workbench"],
    ]);

    // Expand the workbench layer → root pipe row only.
    state.expandedIds.add("layer:workbench");
    let page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.map((row) => [row.kind, row.id])).toEqual([
      ["layer", "overlay-layer"],
      ["layer", "workbench"],
      ["pipe", "root"],
    ]);

    // Expand root pipe → panes + nested column + stack.
    state.expandedIds.add("node:root");
    page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.map((row) => [row.kind, row.id])).toEqual([
      ["layer", "overlay-layer"],
      ["layer", "workbench"],
      ["pipe", "root"],
      ["pane", "p1"],
      ["pipe", "column"],
      ["stack", "stack"],
    ]);

    // Expand nested column → pane with overlay stack → expand pane → overlay.
    state.expandedIds.add("node:column");
    page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.some((row) => row.kind === "pane" && row.id === "p2")).toBe(true);
    state.expandedIds.add("node:p2");
    page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.some((row) => row.kind === "stack" && row.id === "overlay")).toBe(true);

    // Expand nested stack → stack-item → pane child.
    state.expandedIds.add("node:stack");
    page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.some((row) => row.kind === "stack-item" && row.id === "item-a")).toBe(true);
    state.expandedIds.add("stack-item:stack:item-a");
    page = collectGlobalLayersTreePage(docWithOverlay, state);
    expect(page.rows.some((row) => row.kind === "pane" && row.id === "p3")).toBe(true);
    // Depths increase monotonically through the expanded chain.
    const depthOf = (kind: string, id: string) =>
      page.rows.find((row) => row.kind === kind && row.id === id)!.depth;
    expect(depthOf("layer", "workbench")).toBeLessThan(depthOf("pipe", "root"));
    expect(depthOf("pipe", "root")).toBeLessThan(depthOf("pane", "p1"));
    expect(depthOf("pane", "p2")).toBeLessThan(depthOf("stack", "overlay"));
  });

  test("global layers pagination loads one page at a time and grows via growLazyTreePage", () => {
    const children = Array.from({ length: 70 }, (_, index) => ({
      kind: "pane" as const,
      id: `p${index}`,
      title: `Pane ${index}`,
    }));
    const doc = createLayout({
      layers: [
        {
          id: "workbench",
          root: { kind: "pipe", id: "root", flowAxis: "x", children },
        },
      ],
    });
    const state = createLazyTreeState();
    state.initialized = true;
    state.expandedIds.add("layer:workbench");
    state.expandedIds.add("node:root");
    expect(state.pageLimit).toBe(DEFAULT_TREE_PAGE_SIZE);
    const first = collectGlobalLayersTreePage(doc, state);
    expect(first.rows).toHaveLength(DEFAULT_TREE_PAGE_SIZE);
    expect(first.rows[0]!.kind).toBe("layer");
    expect(first.hasMore).toBe(true);
    growLazyTreePage(state, DEFAULT_TREE_PAGE_SIZE);
    expect(state.pageLimit).toBe(DEFAULT_TREE_PAGE_SIZE * 2);
    const second = collectGlobalLayersTreePage(doc, state);
    // layer + root pipe + 70 panes = 72 rows, all rendered after growing.
    expect(second.rows).toHaveLength(72);
    expect(second.hasMore).toBe(false);
  });

  test("global layers async search filters lazily and cancels stale queries", async () => {
    const doc = createLayout({
      layers: [
        {
          id: "workbench",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "graph", title: "Graph" },
              { kind: "pane", id: "symbols", title: "Symbols" },
              { kind: "pipe", id: "column", flowAxis: "y", children: [{ kind: "pane", id: "notes", title: "Notes" }] },
            ],
          },
        },
      ],
    });
    const results: Array<{ rows: string[]; truncated: boolean }> = [];
    const searcher = createAsyncTreeSearcher({
      getDoc: () => doc,
      scope: { kind: "global-layers" },
      limit: 10,
      chunkSize: 8,
      yieldToHost: () => Promise.resolve(),
      onResult: (result) => {
        results.push({
          rows: result.matches.map((row) => `${row.kind}:${row.id}`),
          truncated: result.truncated,
        });
      },
    });
    searcher.search("symbols");
    searcher.search("notes");
    expect(searcher.pending).toBe(true);
    for (let index = 0; index < 200 && results.length === 0; index += 1) {
      await Promise.resolve();
    }
    expect(results).toHaveLength(1);
    expect(results[0]!.rows).toEqual(["pipe:column", "pane:notes"]);

    // Cancelling drops an in-flight search and clears pending.
    const cancelled: number[] = [];
    const second = createAsyncTreeSearcher({
      getDoc: () => doc,
      scope: { kind: "global-layers" },
      yieldToHost: () => Promise.resolve(),
      onResult: () => cancelled.push(1),
    });
    second.search("graph");
    second.cancel();
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toEqual([]);
    expect(second.pending).toBe(false);
  });

  test("index.html and stylesheet carry the unified pane-style title bar and drag guard", () => {
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(html).toContain('id="layers"');
    expect(html).toContain('data-no-drag="true"');
    expect(html).toContain('draggable="false"');
    expect(html).toContain("layer-panel-head nl-pane-header");
    expect(html).toContain("nl-pane-title layer-title-wrap");
    expect(html).toContain("nl-pane-header-actions layer-head-actions");
    expect(html).toContain("pane-close-btn layer-close");
    expect(html).toContain('class="nl-pane-title-text layer-title">Global Layers</h2>');
    expect(html).toContain('<span class="layer-title-icon" aria-hidden="true">▤</span>');
    expect(html).not.toContain("<svg");

    const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
    const start = css.indexOf("/* --- layers panel");
    const end = css.indexOf("/* --- status bar", start);
    const section = css.slice(start, end);
    for (const token of [
      "--layout-pane-header-bg",
      "--layout-pane-header-fg",
      "--layout-pane-border",
      "--layout-pane-header-height",
      "--layout-font-family",
      "--layout-font-size",
    ]) {
      expect(section).toContain(token);
    }
    expect(section).toContain(".layer-panel-head .nl-pane-title");
    expect(section).toContain(".layer-panel-head .nl-pane-header-actions");
    expect(section).toContain(".layers-panel .layer-head-actions > .pane-close-btn");
    expect(section).toContain(".layer-search-input");
    expect(section).toContain(".layer-tree-row");
    expect(section).toContain(".layer-tree-more");
    expect(section).toContain(".layer-tree-gear .nl-icon-gear");
    expect(section).toMatch(/\.layer-tree-gear \.nl-icon-gear[\s\S]*min-width:\s*15px/);
    expect(section).toMatch(/\.layer-tree-gear \.nl-icon-gear[\s\S]*overflow:\s*visible/);
    expect(section).toContain("line-height: 1");
    expect(section).toContain("font-size:");
    // UI chrome uses special-character glyphs; no inline SVG icon sprites remain.
    const panelSource = readFileSync(new URL("../src/layersPanel.ts", import.meta.url), "utf8");
    expect(panelSource).not.toContain("<svg");
    expect(panelSource).not.toContain("_SVG");
    expect(panelSource).toContain("mountLayerManager");
  });
});
