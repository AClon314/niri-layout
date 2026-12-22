import { describe, expect, test } from "bun:test";
import { createLayout, resolveUiPreferences } from "@niri-layout/core";
import { createFloatingDoc } from "@niri-layout/floating";
import { createDemoHistory } from "../src/demoHistory.ts";

function seed() {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "p",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [{ kind: "pane", id: "p", title: "P" }],
        },
      },
    ],
  });
}

describe("DemoHistory UI preferences", () => {
  test("set-ui-preferences is neutral: no undo entry and redo survives", () => {
    const history = createDemoHistory(seed(), createFloatingDoc());
    const added = history.apply({
      type: "insert-pane",
      parentId: "root",
      pane: { id: "q", kind: "pane", title: "Q" },
    });
    expect(added).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.undo()).toBe(true);
    expect(history.canRedo).toBe(true);

    const uiChanged = history.apply({
      type: "set-ui-preferences",
      patch: { theme: "night", density: "compact" },
    });
    expect(uiChanged).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.canRedo).toBe(true);
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      density: "compact",
    });

    // Redo replays the layout edit but keeps the current UI preferences.
    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.q).toBeDefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      density: "compact",
    });
    expect(history.entries).toHaveLength(1);
  });

  test("undo, redo and discardLast preserve the current UI preferences", () => {
    const history = createDemoHistory(seed(), createFloatingDoc());
    history.apply({ type: "set-ui-preferences", patch: { theme: "warm", flush: true } });
    history.apply({
      type: "insert-pane",
      parentId: "root",
      pane: { id: "q", kind: "pane", title: "Q" },
    });
    history.apply({ type: "set-ui-preferences", patch: { theme: "night", dragPreview: "element" } });
    expect(history.entries).toHaveLength(1);

    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
    });

    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.q).toBeDefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
    });

    history.apply({ type: "set-ui-preferences", patch: { density: "touch" } });
    expect(history.discardLast()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "night",
      flush: true,
      dragPreview: "element",
      density: "touch",
    });
  });

  test("batches keep neutral UI commands out of undo entries but apply them", () => {
    const history = createDemoHistory(seed(), createFloatingDoc());
    expect(
      history.applyBatch([
        { type: "set-ui-preferences", patch: { theme: "day" } },
        {
          type: "insert-pane",
          parentId: "root",
          pane: { id: "q", kind: "pane", title: "Q" },
        },
      ]),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]?.commands?.map((command) => command.type)).toEqual([
      "insert-pane",
    ]);
    expect(resolveUiPreferences(history.doc).theme).toBe("day");

    expect(history.undo()).toBe(true);
    expect(history.doc.nodes.q).toBeUndefined();
    expect(resolveUiPreferences(history.doc).theme).toBe("day");

    // A neutral-only batch leaves history and future untouched.
    history.apply({ type: "set-ui-preferences", patch: { theme: "warm" } });
    expect(history.canRedo).toBe(true);
    expect(history.applyBatch([{ type: "set-ui-preferences", patch: { density: "compact" } }])).toBe(true);
    expect(history.canRedo).toBe(true);
    expect(resolveUiPreferences(history.doc)).toMatchObject({
      theme: "warm",
      density: "compact",
    });
  });

  test("combined layout neutral UI + floating commands records only floating while preserving ui", () => {
    const history = createDemoHistory(seed(), createFloatingDoc());
    history.apply({
      type: "insert-pane",
      parentId: "root",
      pane: { id: "q", kind: "pane", title: "Q" },
    });
    history.undo();
    expect(history.canRedo).toBe(true);
    // Neutral-only combined call does not clear redo or add an undo entry.
    expect(
      history.applyCombined(
        [{ type: "set-ui-preferences", patch: { theme: "warm" } }],
        [],
      ),
    ).toBe(true);
    expect(history.canRedo).toBe(true);
    expect(history.entries).toHaveLength(0);

    const floatingWindow = {
      id: "w1",
      title: "W",
      bounds: { x: 0, y: 0, width: 200, height: 150 },
    };
    expect(
      history.applyCombined(
        [{ type: "set-ui-preferences", patch: { flush: true } }],
        [{ type: "add-window", window: floatingWindow }],
      ),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]?.command).toBeUndefined();
    expect(history.entries[0]?.floatingCommands?.map((command) => command.type)).toEqual([
      "add-window",
    ]);
    expect(resolveUiPreferences(history.doc)).toMatchObject({ theme: "warm", flush: true });
    expect(history.floating.windows.map((window) => window.id)).toEqual(["w1"]);

    expect(history.undo()).toBe(true);
    expect(history.floating.windows).toEqual([]);
    expect(resolveUiPreferences(history.doc)).toMatchObject({ theme: "warm", flush: true });
    expect(history.redo()).toBe(true);
    expect(history.floating.windows.map((window) => window.id)).toEqual(["w1"]);
    expect(resolveUiPreferences(history.doc)).toMatchObject({ theme: "warm", flush: true });
  });
});
