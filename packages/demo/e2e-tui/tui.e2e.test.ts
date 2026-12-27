import { expect, test } from "bun:test";

import {
  captureShot,
  launchTuiDemo,
  waitFor,
  waitForScreen,
} from "./helpers.ts";

test(
  "initial code-graph render exposes toolbar, panes, strips and status bar",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      const text = await app.text();
      for (const label of [
        "[Scenario: code-graph]",
        "[+Pane]",
        "[Float]",
        "[Layers]",
        "[Settings]",
        "[Launcher]",
        "[Theme]",
        "[Lang]",
        "[?]",
      ]) {
        expect(text).toContain(label);
      }
      expect(text).toContain("graph · call graph");
      expect(text).toContain("code · resolver.ts");
      expect(text).toContain("diag · problems");
      expect(text).toContain("problems · 6 findings");
      // Root strip + nested pipe strips.
      expect(text).toContain("niri");
      expect(text).toContain("Group 1");
      expect(text).toContain("Group 2");
      expect(text).toContain("Group 3");
      // Status bar.
      expect(text).toContain("workbench");
      expect(text).toContain("cam (0,0)");
      expect(text).toContain("Alt+Shift+L");
      expect(text).toContain("F1");

      await captureShot(app, "01-main-code-graph.png");
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "embedded root settings switches through every tab and root stripPosition left",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      await app.getByText("[Settings]").click();
      await app.getByText("⚙ niri · Settings").first().expect({ timeout: 5000 });

      let text = await app.text();
      expect(text).toContain(
        "[tabs] [layers] [preferences] [history] [keys] [import json]",
      );
      expect(text).toContain("Show hidden (_)");
      expect(text).toContain("Group 1");
      await captureShot(app, "02-settings-root-tabs.png");

      await app.getByText("[layers]").click();
      await waitForScreen(app, (screen) => screen.includes("+ Stack"));
      text = await app.text();
      expect(text).toContain("+ Stack");
      expect(text).toContain("Show hidden (_)");
      await captureShot(app, "03-settings-root-layers.png");

      await app.getByText("[preferences]").click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge"));
      text = await app.text();
      for (const field of [
        "Direction: Horizontal",
        "Flow:",
        "Gap:",
        "Tabs bar edge:",
        "Max size:",
        "Default size:",
        "Min size:",
        "New pane type:",
        "Close pop-out when empty:",
        "Edge drag resize:",
        "Title double-click:",
        "Tabs bar style:",
        "Double-click speed (ms):",
      ]) {
        expect(text).toContain(field);
      }
      await captureShot(app, "04-settings-root-prefs.png");

      await app.press("End");
      await waitForScreen(app, (screen) => screen.includes("Input priority:"));
      text = await app.text();
      for (const field of [
        "Long-press delay (ms):",
        "Pop-out mode:",
        "Drag engine:",
        "Input priority:",
        "Theme:",
        "Density:",
        "Language:",
      ]) {
        expect(text).toContain(field);
      }

      await app.getByText("[history]").click();
      await waitForScreen(app, (screen) =>
        screen.includes("Add, move, or resize a pane to see history here."),
      );

      await app.getByText("[keys]").click();
      await waitForScreen(
        app,
        (screen) =>
          screen.includes("Keyboard shortcuts") && screen.includes("Mod+ key: Alt"),
      );

      await app.getByText("[import json]").click();
      await waitForScreen(
        app,
        (screen) =>
          screen.includes("Export JSON") &&
          screen.includes("Import layout JSON"),
      );

      // Switch root stripPosition bottom -> top -> left via the trait row.
      await app.getByText("[preferences]").click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge"));
      await app.getByText("Tabs bar edge").first().click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge: top"));
      await app.getByText("Tabs bar edge").first().click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge: left"));

      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("⚙ niri · Settings"));
      await captureShot(app, "08-strip-left.png");
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "embedded nested pipe settings shows only tabs/layers/preferences plus Root",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      await app.getByText("Group 2").first().click();
      await waitForScreen(
        app,
        (screen) => screen.includes("[Root]") && screen.includes("⚙ Group 2"),
        { message: "nested settings overlay" },
      );

      const text = await app.text();
      expect(text).toContain("[tabs]");
      expect(text).toContain("[layers]");
      expect(text).toContain("[preferences]");
      expect(text).toContain("[Root]");
      expect(text).not.toContain("[history]");
      expect(text).not.toContain("[keys]");
      expect(text).not.toContain("[import json]");

      await captureShot(app, "05-settings-nested.png");

      await app.getByText("[layers]").click();
      await waitForScreen(app, (screen) => screen.includes("+ Stack"));
      await app.getByText("[preferences]").click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge"));

      await app.getByText("[Root]").click();
      await waitForScreen(
        app,
        (screen) => screen.includes("[history]") && screen.includes("[import json]"),
        { message: "root settings after [Root]" },
      );
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "global Layers HUD expands the lazy tree and drags its title bar without dropping into layout",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      await app.getByText("[Layers]").click();
      await waitForScreen(app, (screen) => screen.includes("Global Layers (6)"), {
        message: "Layers HUD",
      });
      const statusBefore = (await app.text()).split("\n").at(-1);

      const triangles = await app.getByText("▸").locations();
      expect(triangles.length).toBeGreaterThan(0);
      const triangle = triangles[0]!;
      await app.mouse.click(triangle.start.column, triangle.start.row);
      await waitFor(async () => (await app.getByText("▾").locations()).length > 0);
      await waitForScreen(app, (screen) => screen.includes("[Open]"));
      await captureShot(app, "06-global-layers.png");

      const titleBefore = await app
        .getByText("Global Layers (6)")
        .first()
        .location();
      await app.mouse.drag(
        titleBefore.start.column,
        titleBefore.start.row,
        titleBefore.start.column + 8,
        titleBefore.start.row - 2,
      );
      await waitFor(async () => {
        const loc = await app.getByText("Global Layers (6)").first().location();
        return (
          loc.start.column !== titleBefore.start.column ||
          loc.start.row !== titleBefore.start.row
        );
      });
      const titleAfter = await app
        .getByText("Global Layers (6)")
        .first()
        .location();
      expect(titleAfter.start.column).toBe(titleBefore.start.column + 8);
      expect(titleAfter.start.row).toBe(titleBefore.start.row - 2);

      const textAfter = await app.text();
      expect(textAfter.split("\n").at(-1)).toBe(statusBefore);
      expect(textAfter).toContain("graph · call graph");
      expect(textAfter).toContain("code · resolver.ts");
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "dragging the Group 1/Group 2 splitter shows the resize crosshair and commits cleanly",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      const group2Before = await app.getByText("Group 2").first().location();
      const splitterX = group2Before.start.column - 4;

      await app.mouse.move(splitterX, 16);
      await app.mouse.down(splitterX, 16);
      await app.mouse.move(splitterX + 6, 16);
      await waitForScreen(app, (screen) => screen.includes("┼"), {
        timeout: 3000,
        message: "resize crosshair mid-drag",
      });
      const midText = await app.text();
      expect(midText).toMatch(/\d+ × \d+/);
      await captureShot(app, "07-resize-crosshair.png");

      await app.mouse.up(splitterX + 6, 16);
      await waitForScreen(app, (screen) => !screen.includes("┼"), {
        timeout: 3000,
        message: "crosshair cleared after mouse up",
      });
      const group2After = await app.getByText("Group 2").first().location();
      expect(group2After.start.column).toBeGreaterThan(group2Before.start.column);

      const finalText = await app.text();
      expect(finalText).toContain("graph · call graph");
      expect(finalText).toContain("code · resolver.ts");
      expect(finalText).not.toMatch(/\d+ × \d+/);
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "blender scenario floats a pane as window layer via [Float]",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo(["--scenario=blender"]);
    try {
      await app.getByText("Scenario: blender").first().expect({ timeout: 10_000 });
      await app.getByText("User Perspective").first().expect({ timeout: 5000 });
      await app.getByText("[Float]").click();
      const text = await waitForScreen(
        app,
        (screen) => screen.includes("float-layer-1") && screen.includes("Cube"),
        { message: "floated blender window layer" },
      );
      expect(text).toContain("float-layer-1");
      expect(text).toContain("Cube");
      expect(text).toContain("view");
      await captureShot(app, "09-blender-float.png");
    } finally {
      await app.closeQuiet();
    }
  },
);

test(
  "launcher filters actions, closes with Escape and q exits cleanly with code 0",
  { timeout: 30_000 },
  async () => {
    const app = await launchTuiDemo();
    try {
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      await app.getByText("[Launcher]").click();
      await waitForScreen(app, (screen) => screen.includes("add-pane · action"), {
        message: "launcher overlay",
      });
      expect(await app.text()).toContain("Launcher");

      await app.type("theme");
      await waitForScreen(
        app,
        (screen) =>
          screen.includes("theme · action") &&
          !screen.includes("add-pane · action"),
        { message: "launcher theme filter" },
      );

      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("add-pane · action"), {
        message: "launcher closed",
      });

      await app.press("q");
      await app.waitExit({ timeout: 5000 });
      const state = await app.state();
      expect(state.exited).toBe(0);
    } finally {
      await app.closeQuiet();
    }
  },
);
