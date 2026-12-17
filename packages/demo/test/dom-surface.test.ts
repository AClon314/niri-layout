import { describe, expect, test } from "bun:test";
import { createLayout } from "@niri-layout/core";
import { filterDocForLayer } from "@niri-layout/dom";

describe("DOM surface layer slice", () => {
  test("filterDocForLayer preserves every document-global property", () => {
    const doc = createLayout({
      resizeMode: "resize",
      titleDoubleClick: "screen",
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
    expect(slice.resizeMode).toBe("resize");
    expect(slice.titleDoubleClick).toBe("screen");
    expect(slice.activeLayerId).toBe("L");
    expect(slice.nodes.root).toBeDefined();
    expect(slice.nodes.p).toBeDefined();
    expect(Object.keys(slice).sort()).toEqual(Object.keys(doc).sort());
    // Missing layer still carries globals but no layers/nodes.
    const missing = filterDocForLayer(doc, "missing");
    expect(missing.resizeMode).toBe("resize");
    expect(missing.titleDoubleClick).toBe("screen");
    expect(missing.layers).toEqual([]);
    expect(missing.nodes).toEqual({});
  });
});
