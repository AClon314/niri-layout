import { describe, expect, test } from "bun:test";
import { createLayout, type LayoutDoc } from "@niri-layout/core";
import { dragValidParent } from "../src/dnd/core.ts";
import {
  SETTINGS_PANE_PREFIX,
  SETTINGS_PIPE_ID,
  buildSettingsPipeModel,
  collectSettingsTree,
} from "../src/settings-ui.ts";

function sampleProtectedDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "main",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "locked-pipe",
              flowAxis: "y",
              label: "Locked",
              ungroupable: false,
              children: [
                { id: "lp1", title: "Locked 1", closeable: false },
                { id: "lp2", title: "Locked 2" },
              ],
            },
            { id: "_hiddenPane", title: "Hidden Pane" },
            { id: "normalPane", title: "Normal Pane" },
          ],
        },
      },
    ],
  });
}

describe("DOM meta / protection helpers (Phase 4B-1)", () => {
  test("dragValidParent enforces Pipe.ungroupable:false (allows in-pipe reorder, blocks leaving)", () => {
    const doc = sampleProtectedDoc();
    expect(dragValidParent(doc, "locked-pipe", "lp1", false)).toBe(true);
    expect(dragValidParent(doc, "root", "lp1", false)).toBe(false);
    // Normal pane in ungroupable:true root can move into locked-pipe or root.
    expect(dragValidParent(doc, "locked-pipe", "normalPane", false)).toBe(true);
    expect(dragValidParent(doc, "root", "normalPane", false)).toBe(true);
  });

  test("buildSettingsPipeModel constructs protected _settings pipe and closeable:false panes", () => {
    const model = buildSettingsPipeModel({
      tabs: [
        { id: "tabs", label: "Tabs" },
        { id: "fields", label: "Preferences" },
      ],
      label: "Settings",
      flow: "scroll",
      stripPosition: "bottom",
    });
    expect(model.pipe.id).toBe(SETTINGS_PIPE_ID);
    expect(model.pipe.ungroupable).toBe(false);
    expect(model.pipe.children).toEqual([
      `${SETTINGS_PANE_PREFIX}tabs`,
      `${SETTINGS_PANE_PREFIX}layers`,
      `${SETTINGS_PANE_PREFIX}fields`,
    ]);
    expect(model.panes.every((pane) => pane.closeable === false)).toBe(true);
    expect(model.panes.map((pane) => pane.id)).toContain(`${SETTINGS_PANE_PREFIX}layers`);
  });

  test("collectSettingsTree hides _-prefixed nodes & _settings by default, and reveals them with showHidden", () => {
    const doc = sampleProtectedDoc();
    const tabs = [
      { id: "tabs", label: "Tabs" },
      { id: "fields", label: "Preferences" },
    ];

    const defaultTree = collectSettingsTree(doc, "root", "normalPane", () => false, {
      showHidden: false,
      settingsTabs: tabs,
      settingsTitle: "Settings",
      activeSettingsTab: "tabs",
    });
    const defaultIds = defaultTree.rows.map((r) => r.id);
    expect(defaultIds).toContain("locked-pipe");
    expect(defaultIds).toContain("normalPane");
    expect(defaultIds).not.toContain("_hiddenPane");
    expect(defaultIds).not.toContain(SETTINGS_PIPE_ID);
    expect(defaultIds).not.toContain(`${SETTINGS_PANE_PREFIX}tabs`);

    const lockedRow = defaultTree.rows.find((r) => r.id === "locked-pipe")!;
    expect(lockedRow.ungroupable).toBe(false);
    expect(lockedRow.closeable).toBe(false);
    const lp1Row = defaultTree.rows.find((r) => r.id === "lp1")!;
    expect(lp1Row.closeable).toBe(false);
    // Non-closeable nodes are excluded from bulk-close descendantIds
    expect(defaultTree.descendantIds).not.toContain("lp1");
    expect(defaultTree.descendantIds).not.toContain("locked-pipe");
    expect(defaultTree.descendantIds).toContain("normalPane");

    const revealedTree = collectSettingsTree(doc, "root", "normalPane", () => false, {
      showHidden: true,
      settingsTabs: tabs,
      settingsTitle: "Settings",
      activeSettingsTab: "tabs",
    });
    const revealedIds = revealedTree.rows.map((r) => r.id);
    expect(revealedIds).toContain("_hiddenPane");
    expect(revealedIds).toContain(SETTINGS_PIPE_ID);
    expect(revealedIds).toContain(`${SETTINGS_PANE_PREFIX}tabs`);
    expect(revealedIds).toContain(`${SETTINGS_PANE_PREFIX}fields`);

    const settingsRow = revealedTree.rows.find((r) => r.id === SETTINGS_PIPE_ID)!;
    expect(settingsRow.hiddenPrefix).toBe(true);
    expect(settingsRow.ungroupable).toBe(false);
    expect(settingsRow.closeable).toBe(false);
    expect(settingsRow.synthetic).toBe(true);
  });
});
