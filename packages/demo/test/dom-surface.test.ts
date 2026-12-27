import { describe, expect, test } from "bun:test";
import { createLayout } from "@niri-layout/core";
import { filterDocForLayer } from "@niri-layout/dom";

describe("DOM surface layer slice", () => {
  test("filterDocForLayer preserves UI prefs and per-pipe traits", () => {
    const doc = createLayout({
      resizeMode: "split",
      titleDoubleClick: "screen",
      ui: { theme: "warm", density: "compact", dragPreview: "element", flush: true },
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            newPaneType: "blank",
            children: [{ kind: "pane", id: "p", title: "Pane" }],
          },
        },
      ],
    });
    const slice = filterDocForLayer(doc, "L");
    expect((slice.nodes.root as { resizeMode?: string }).resizeMode).toBe("split");
    expect((slice.nodes.root as { titleDoubleClick?: string }).titleDoubleClick).toBe("screen");
    expect(slice.ui).toEqual({
      theme: "warm",
      density: "compact",
      dragPreview: "element",
      flush: true,
    });
    expect(slice.activeLayerId).toBe("L");
    expect(slice.nodes.root).toBeDefined();
    expect(slice.nodes.p).toBeDefined();
    expect(Object.keys(slice).sort()).toEqual(Object.keys(doc).sort());
    // Missing layer still carries UI prefs but no layers/nodes/traits.
    const missing = filterDocForLayer(doc, "missing");
    expect(missing.ui).toEqual(slice.ui);
    expect(missing.layers).toEqual([]);
    expect(missing.nodes).toEqual({});
    expect(Object.keys(missing).sort()).toEqual(
      ["activeLayerId", "layers", "nodes", "ui", "version"].sort(),
    );
  });

  test("filterDocForLayer forces fullPage off without mutating shared doc.ui", () => {
    const doc = createLayout({
      ui: { theme: "night", density: "compact", flush: true, fullPage: true },
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "Pane" }],
          },
        },
      ],
    });
    const slice = filterDocForLayer(doc, "L");
    expect(slice.ui).toEqual({
      theme: "night",
      density: "compact",
      flush: true,
      fullPage: false,
    });
    expect(slice.ui).not.toBe(doc.ui);
    // Shared document preferences are untouched; false stays same reference.
    expect(doc.ui).toEqual({
      theme: "night",
      density: "compact",
      flush: true,
      fullPage: true,
    });
    const alreadyOff = createLayout({
      ui: { theme: "warm", fullPage: false },
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "Pane" }],
          },
        },
      ],
    });
    expect(filterDocForLayer(alreadyOff, "L").ui).toBe(alreadyOff.ui);
    expect(filterDocForLayer(doc, "missing").ui?.fullPage).toBe(false);
  });
});
