import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  buildSettingsLayoutDoc,
  createPane,
  createPipe,
  resolveNodeFloatable,
  resolveNodePopoutable,
  validate,
  validateCommand,
  type LayoutDoc,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function build(activeTabId = "layers") {
  const target = createPipe({
    id: "target",
    flowAxis: "x",
    label: "Target",
    color: "oklch(0.6 0.1 200)",
    children: [],
  });
  return buildSettingsLayoutDoc({
    targetPipe: target,
    resolvedFlow: "scroll",
    resolvedStripPosition: "left",
    tabs: [
      { id: "tabs", title: "Tabs" },
      { id: "layers", title: "Layers", size: "fill" },
      { id: "fields", title: "Preferences" },
    ],
    activeTabId,
    label: "Settings: Target",
  });
}

describe("buildSettingsLayoutDoc", () => {
  test("builds a valid protected canonical settings LayoutDoc", () => {
    const doc = build();
    expect(validate(doc)).toEqual({ ok: true, errors: [] });
    expect(doc.activeLayerId).toBe("_settings-layer");
    expect(doc.layers).toHaveLength(1);
    expect(doc.layers[0]).toEqual({
      id: "_settings-layer",
      rootId: "_settings",
      activePaneId: "_settings:layers",
    });
    const root = doc.nodes._settings as Pipe;
    expect(root.flowAxis).toBe("y");
    expect(root.flow).toBe("scroll");
    expect(root.stripPosition).toBe("left");
    expect(root.label).toBe("Settings: Target");
    expect(root.color).toBe("oklch(0.6 0.1 200)");
    expect(root.ungroupable).toBe(false);
    expect(root.floatable).toBe(false);
    expect(root.popoutable).toBe(false);
    expect(root.defaultLength).toBe("fit");
    expect(root.maxLength).toBeNull();
    expect(root.children).toEqual(["_settings:tabs", "_settings:layers", "_settings:fields"]);

    const layersPane = doc.nodes["_settings:layers"] as Pane;
    expect(layersPane.title).toBe("Layers");
    expect(layersPane.paneType).toBe("settings:layers");
    expect(layersPane.size).toBe("fill");
    expect(layersPane.closeable).toBe(false);
    expect(layersPane.floatable).toBe(false);
    expect(layersPane.popoutable).toBe(false);
    expect((doc.nodes["_settings:tabs"] as Pane).size).toBe("fit");
  });

  test("supports flowAxis override, omitted activeTab and empty tabs", () => {
    const target = createPipe({ id: "t", flowAxis: "x", label: "T" });
    const doc = buildSettingsLayoutDoc({
      targetPipe: target,
      resolvedFlow: "tabs",
      resolvedStripPosition: "top",
      flowAxis: "x",
      tabs: [{ id: "tabs", title: "Tabs" }],
    });
    expect(validate(doc).ok).toBe(true);
    expect((doc.nodes._settings as Pipe).flowAxis).toBe("x");
    expect((doc.nodes._settings as Pipe).flow).toBe("tabs");
    expect((doc.nodes._settings as Pipe).stripPosition).toBe("top");
    expect(doc.layers[0]!.activePaneId).toBe("_settings:tabs");

    const empty = buildSettingsLayoutDoc({
      targetPipe: target,
      resolvedFlow: "scroll",
      resolvedStripPosition: "bottom",
      tabs: [],
    });
    expect(validate(empty).ok).toBe(true);
    expect(empty.layers[0]!.activePaneId).toBeNull();
    expect((empty.nodes._settings as Pipe).children).toEqual([]);
  });

  test("allows internal reorder/resize but rejects external escape, removal, float and popout", () => {
    const doc = build();
    // Internal reorder within the same protected pipe is allowed.
    expect(
      validateCommand(doc, {
        type: "move-pane",
        paneId: "_settings:fields",
        parentId: "_settings",
        index: 0,
      }),
    ).toBeNull();
    const reordered = applyCommand(doc, {
      type: "move-pane",
      paneId: "_settings:fields",
      parentId: "_settings",
      index: 0,
    });
    expect((reordered.nodes._settings as Pipe).children[0]).toBe("_settings:fields");
    expect(validate(reordered).ok).toBe(true);

    // Protection helpers block float/popout for pipe and panes.
    expect(resolveNodeFloatable(doc, "_settings")).toBe(false);
    expect(resolveNodePopoutable(doc, "_settings")).toBe(false);
    expect(resolveNodeFloatable(doc, "_settings:tabs")).toBe(false);
    expect(resolveNodePopoutable(doc, "_settings:tabs")).toBe(false);

    // Removing a protected pane or pipe is rejected.
    expect(validateCommand(doc, { type: "remove-pane", paneId: "_settings:tabs" })).toBe(
      "remove-pane: pane is not closeable",
    );
    expect(validateCommand(doc, { type: "remove-pipe", pipeId: "_settings" })).toBe(
      "remove-pipe: the root pipe belongs to its layer",
    );
    expect(validateCommand(doc, { type: "dissolve-pipe", pipeId: "_settings" })).toBe(
      "dissolve-pipe: the root pipe belongs to its layer",
    );

    // Add an external layer/pipe and verify escaping the protected pipe fails.
    const withExternal: LayoutDoc = {
      ...doc,
      layers: [
        ...doc.layers,
        { id: "other", rootId: "ext", activePaneId: "ep" },
      ],
      nodes: {
        ...doc.nodes,
        ext: createPipe({ id: "ext", flowAxis: "x", label: "Ext", children: ["ep"] }),
        ep: createPane({ id: "ep", title: "External" }),
      },
    };
    expect(validate(withExternal).ok).toBe(true);
    expect(
      validateCommand(withExternal, {
        type: "move-pane",
        paneId: "_settings:tabs",
        parentId: "ext",
      }),
    ).toBe("move-pane: source pipe does not allow moving children out");
    expect(applyCommand(withExternal, {
      type: "move-pane",
      paneId: "_settings:tabs",
      parentId: "ext",
    })).toBe(withExternal);
    expect(
      validateCommand(withExternal, {
        type: "wrap-pane",
        paneId: "_settings:tabs",
        pipe: createPipe({ id: "wrap", flowAxis: "y" }),
        parentId: "ext",
      }),
    ).toBe("wrap-pane: source pipe does not allow moving children out");
    expect(
      validateCommand(withExternal, {
        type: "group-panes",
        paneIds: ["_settings:tabs", "ep"],
        pipe: createPipe({ id: "grp", flowAxis: "y" }),
        parentId: "ext",
      }),
    ).toBe("group-panes: source pipe does not allow moving children out");
  });
});
