import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createHistory,
  createLayout,
  serialize,
  type LayoutCommand,
  type LayoutDoc,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function pane(id: string): Pane {
  return { kind: "pane", id };
}

function baseDoc(): LayoutDoc {
  return createLayout({
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "p1", flowAxis: "y", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
          { kind: "pipe", id: "p2", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
        ],
      },
    }],
  });
}

function twoLayerDoc(): LayoutDoc {
  return createLayout({
    layers: [
      { id: "bottom", root: { kind: "pipe", id: "r0", flowAxis: "x", children: [{ kind: "pane", id: "p0" }] } },
      { id: "top", root: { kind: "pipe", id: "r1", flowAxis: "y", children: [{ kind: "pane", id: "p1" }] } },
    ],
    activeLayerId: "bottom",
  });
}

const insertX: LayoutCommand = { type: "insert-pane", pane: pane("x"), parentId: "p1", index: 0 };
const focusB: LayoutCommand = { type: "focus-pane", paneId: "b" };
const removeUnknown: LayoutCommand = { type: "remove-pane", paneId: "zzz" };

describe("apply / undo / redo", () => {
  test("undo restores the exact previous document reference", () => {
    const initial = baseDoc();
    const history = createHistory(initial);

    expect(history.apply(insertX)).toBe(true);
    const inserted = history.doc;
    expect(inserted).not.toBe(initial);
    expect((inserted.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.command).toEqual(insertX);
    expect(history.entries[0]!.docBefore).toBe(initial);

    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);

    expect(history.redo()).toBe(true);
    expect(history.doc).not.toBe(initial);
    expect(serialize(history.doc)).toBe(serialize(inserted));
    expect(history.canRedo).toBe(false);
    expect(history.canUndo).toBe(true);
  });

  test("redo replays through the same command, so state matches", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    history.apply(insertX);
    history.apply({ type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] });
    const afterTwo = history.doc;

    history.undo();
    history.undo();
    expect(history.doc).toBe(initial);
    history.redo();
    history.redo();
    expect(serialize(history.doc)).toBe(serialize(afterTwo));
  });

  test("a new applied command clears the redo stack", () => {
    const history = createHistory(baseDoc());
    history.apply(insertX);
    history.undo();
    expect(history.canRedo).toBe(true);
    history.apply(focusB);
    expect(history.canRedo).toBe(false);
  });

  test("undo/redo on an empty history are no-ops", () => {
    const history = createHistory(baseDoc());
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });

  test("invalid commands add nothing", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(history.apply(removeUnknown)).toBe(false);
    expect(history.doc).toBe(initial);
    expect(history.entries).toEqual([]);
    expect(history.canUndo).toBe(false);

    history.apply(insertX);
    const afterInsert = history.doc;
    expect(history.apply({ type: "insert-pane", pane: pane("a"), parentId: "p1" })).toBe(false);
    expect(history.doc).toBe(afterInsert);
    expect(history.entries).toHaveLength(1);
  });

  test("valid no-op commands add nothing", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(history.apply({ type: "focus-pane", paneId: "a" })).toBe(false);
    expect(history.entries).toEqual([]);
    expect(history.entries).toEqual([]);
  });

  test("applies command bounds during undo/redo replays", () => {
    const history = createHistory(baseDoc(), { bounds: { minPipeSize: 500 } });
    history.apply({ type: "resize-node", nodeId: "p1", size: 1 });
    expect((history.doc.nodes.p1 as Pipe).size).toBe(500);
    history.undo();
    history.redo();
    expect((history.doc.nodes.p1 as Pipe).size).toBe(500);
  });

  test("set-pipe-meta and set-layer-detached undo/redo", () => {
    const seed = baseDoc();
    const initial: LayoutDoc = {
      ...seed,
      layers: [
        ...seed.layers,
        { id: "aux", rootId: "aux-root", activePaneId: null },
      ],
      nodes: {
        ...seed.nodes,
        "aux-root": { kind: "pipe", id: "aux-root", flowAxis: "x", children: [] },
      },
    };
    const initialLabel = (initial.nodes.p1 as Pipe).label;
    expect(initialLabel).toBe("Group 1");
    const history = createHistory(initial);
    expect(history.apply({ type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Files" }, { trait: "color", value: "blue" }] })).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).label).toBe("Files");
    expect((history.doc.nodes.p1 as Pipe).color).toBe("blue");
    expect(history.apply({ type: "set-layer-detached", layerId: "L", detached: true })).toBe(true);
    expect(history.doc.layers[0]!.detached).toBe(true);
    expect(history.doc.activeLayerId).toBe("aux");
    const afterBoth = history.doc;

    expect(history.undo()).toBe(true);
    expect(history.doc.layers[0]!.detached).toBeUndefined();
    expect((history.doc.nodes.p1 as Pipe).label).toBe("Files");
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
    expect((history.doc.nodes.p1 as Pipe).label).toBe(initialLabel);

    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect(serialize(history.doc)).toBe(serialize(afterBoth));
  });
});

describe("applyBatch", () => {
  test("is a single undo step", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    const batch: LayoutCommand[] = [insertX, focusB];

    expect(history.applyBatch(batch)).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.doc.layers[0]!.activePaneId).toBe("b");
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.docBefore).toBe(initial);
    expect(history.entries[0]!.command).toEqual(insertX);
    expect(history.entries[0]!.commands).toEqual(batch);

    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);

    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.doc.layers[0]!.activePaneId).toBe("b");
  });

  test("skips invalid commands inside a batch", () => {
    const history = createHistory(baseDoc());
    expect(history.applyBatch([insertX, removeUnknown, focusB])).toBe(true);
    expect(history.entries[0]!.commands).toEqual([insertX, focusB]);
  });

  test("returns false when nothing applies", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(history.applyBatch([])).toBe(false);
    expect(history.applyBatch([removeUnknown])).toBe(false);
    expect(history.applyBatch([{ type: "focus-pane", paneId: "a" }])).toBe(false);
    expect(history.doc).toBe(initial);
    expect(history.entries).toEqual([]);
  });

  test("a failed batch does not clear redo", () => {
    const history = createHistory(baseDoc());
    history.apply(insertX);
    history.undo();
    expect(history.canRedo).toBe(true);
    expect(history.applyBatch([removeUnknown])).toBe(false);
    expect(history.canRedo).toBe(true);
  });
});

describe("limit and reset", () => {
  test("trims the oldest entries", () => {
    const initial = baseDoc();
    const history = createHistory(initial, { limit: 2 });
    history.apply({ type: "insert-pane", pane: pane("x1"), parentId: "p1" });
    const afterFirst = history.doc;
    history.apply({ type: "insert-pane", pane: pane("x2"), parentId: "p1" });
    history.apply({ type: "insert-pane", pane: pane("x3"), parentId: "p1" });

    expect(history.entries).toHaveLength(2);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(false);
    expect(serialize(history.doc)).toBe(serialize(afterFirst!));

    // History limit is at least one step.
    const single = createHistory(initial, { limit: 0 });
    single.apply(insertX);
    single.apply(focusB);
    expect(single.entries).toHaveLength(1);
  });

  test("reset replaces the document and clears both stacks", () => {
    const history = createHistory(baseDoc());
    history.apply(insertX);
    history.undo();
    const replacement = twoLayerDoc();
    history.reset(replacement);
    expect(history.doc).toBe(replacement);
    expect(history.entries).toEqual([]);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toBe(false);
  });
});

describe("recordFocus: false", () => {
  test("focus-pane changes the doc without creating an entry or clearing redo", () => {
    const initial = baseDoc();
    const history = createHistory(initial, { recordFocus: false });
    history.apply(insertX);
    const afterInsert = history.doc;
    expect(history.entries).toHaveLength(1);

    expect(history.apply(focusB)).toBe(true);
    expect(history.doc.layers[0]!.activePaneId).toBe("b");
    expect(history.entries).toHaveLength(1);

    // Undo goes back to before the structural command, not just the focus.
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
    expect(history.canRedo).toBe(true);

    // A focus change does not clear the redo stack.
    expect(history.apply(focusB)).toBe(true);
    expect((history.doc.layers[0] as { activePaneId: string | null }).activePaneId).toBe("b");
    expect(history.canRedo).toBe(true);

    expect(history.redo()).toBe(true);
    // The replayed structural command is not a focus command, so the focus set
    // after the undo survives the redo.
    expect(history.doc.nodes).toEqual(afterInsert!.nodes);
    expect(history.doc.layers[0]!.activePaneId).toBe("b");
  });

  test("focus-layer is also excluded", () => {
    const history = createHistory(twoLayerDoc(), { recordFocus: false });
    expect(history.apply({ type: "focus-layer", layerId: "top" })).toBe(true);
    expect(history.doc.activeLayerId).toBe("top");
    expect(history.entries).toEqual([]);
    expect(history.canUndo).toBe(false);
  });

  test("structural commands are still recorded", () => {
    const history = createHistory(baseDoc(), { recordFocus: false });
    expect(history.apply(insertX)).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.entries).toEqual([]);
  });

  test("a focus-only batch is applied but not committed as a history step", () => {
    const initial = baseDoc();
    const history = createHistory(initial, { recordFocus: false });
    // The focus changes are applied to the doc (and report "changed"), but
    // there is nothing to undo and redo is untouched.
    expect(history.applyBatch([focusB])).toBe(true);
    expect(history.doc.layers.find((layer) => layer.id === history.doc.activeLayerId)?.activePaneId).toBe("b");
    expect(history.entries).toEqual([]);
    expect(history.canUndo).toBe(false);
  });

  test("mixed batches keep only the structural commands", () => {
    const initial = baseDoc();
    const history = createHistory(initial, { recordFocus: false });
    expect(history.applyBatch([focusB, insertX])).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.commands).toEqual([insertX]);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
  });

  test("recordFocus: true (default) records focus commands", () => {
    const history = createHistory(baseDoc());
    expect(history.apply(focusB)).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.doc.layers[0]!.activePaneId).toBe("a");
  });
});

describe("history and manual applyCommand agree", () => {
  test("applying the same sequence yields the same document", () => {
    const initial = baseDoc();
    const commands: LayoutCommand[] = [
      insertX,
      { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] },
      { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Main" }, { trait: "color", value: "red" }] },
      { type: "resize-node", nodeId: "p2", size: 260 },
      focusB,
      { type: "remove-pane", paneId: "c" },
      { type: "set-layer-detached", layerId: "L", detached: true },
    ];
    const history = createHistory(initial);
    for (const command of commands) history.apply(command);

    let manual = initial;
    for (const command of commands) manual = applyCommand(manual, command);

    expect(serialize(history.doc)).toBe(serialize(manual));
  });
});

describe("resize-pair and resize mode history", () => {
  test("undo/redo restore both sizes and pipe resize mode", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(
      history.apply({
        type: "resize-pair",
        firstId: "a",
        firstSize: 320,
        secondId: "b",
        secondSize: 180,
      }),
    ).toBe(true);
    expect((history.doc.nodes.a as Pane).size).toBe(320);
    expect((history.doc.nodes.b as Pane).size).toBe(180);
    expect(history.apply({ type: "set-resize-mode", mode: "split" })).toBe(true);
    expect((history.doc.nodes.root as Pipe).resizeMode).toBe("split");
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.root as Pipe).resizeMode).toBeUndefined();
    expect((history.doc.nodes.a as Pane).size).toBe(320);
    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(initial);
    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.a as Pane).size).toBe(320);
    expect((history.doc.nodes.b as Pane).size).toBe(180);
    expect((history.doc.nodes.root as Pipe).resizeMode).toBe("split");
  });
});

describe("pipe trait title double-click and newPaneType history", () => {
  test("undo/redo restore root pipe trait and per-pipe inherited trait", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(history.apply({ type: "set-title-double-click", mode: "screen" })).toBe(true);
    expect((history.doc.nodes.root as Pipe).titleDoubleClick).toBe("screen");
    expect(
      history.apply({ type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "newPaneType", value: "graph" }] }),
    ).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).newPaneType).toBe("graph");
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).newPaneType).toBeUndefined();
    expect((history.doc.nodes.root as Pipe).titleDoubleClick).toBe("screen");
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.root as Pipe).titleDoubleClick).toBeUndefined();
    expect(history.doc).toBe(initial);
    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.root as Pipe).titleDoubleClick).toBe("screen");
    expect((history.doc.nodes.p1 as Pipe).newPaneType).toBe("graph");
  });
});

describe("history labels and futureEntries", () => {
  test("labels survive undo/redo and futureEntries exposes the redo stack", () => {
    const initial = baseDoc();
    const history = createHistory(initial);
    expect(history.apply(insertX, "insert x")).toBe(true);
    expect(history.applyBatch(
      [
        { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "flow", value: "tabs" }] },
        { type: "set-pipe-traits", pipeId: "p1", patches: [{ trait: "label", value: "Main" }] },
      ],
      "flow + label",
    )).toBe(true);
    expect(history.entries.map((entry) => entry.label)).toEqual(["insert x", "flow + label"]);
    expect(history.futureEntries).toHaveLength(0);
    expect(history.undo()).toBe(true);
    expect(history.entries.map((entry) => entry.label)).toEqual(["insert x"]);
    expect(history.futureEntries).toHaveLength(1);
    expect(history.futureEntries[0]!.label).toBe("flow + label");
    expect(history.futureEntries[0]!.commands).toHaveLength(2);
    expect(history.redo()).toBe(true);
    expect(history.entries.map((entry) => entry.label)).toEqual(["insert x", "flow + label"]);
    expect(history.futureEntries).toHaveLength(0);
  });
});
