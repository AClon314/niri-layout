import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createLayout,
  findNodePosition,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  resolveLayerWindow,
  resolveLayerWorld,
  serialize,
  validate,
  type Pane,
} from "@niri-layout/core";
import { createI18n } from "@niri-layout/i18n";
import {
  resolveTuiTheme,
  stringDisplayWidth,
  type TuiFrame,
  type TuiPaneRenderContext,
} from "@niri-layout/tui";
import {
  createTuiDemo,
  renderDemoPaneLines,
  type TuiDemoHandle,
  type TuiDemoOptions,
} from "../src/tui/index.ts";

function createDemo(overrides: Partial<TuiDemoOptions> = {}): TuiDemoHandle {
  return createTuiDemo({
    cols: 140,
    rows: 36,
    ...overrides,
  });
}

function linesOf(frame: TuiFrame): string[] {
  return frame.lines.map((line) => line.map((run) => run.text).join(""));
}

function frameText(demo: TuiDemoHandle): string {
  return linesOf(demo.render()).join("\n");
}

function clickHit(
  demo: TuiDemoHandle,
  predicate: (hit: {
    kind: string;
    action?: string;
    layerId?: string;
    nodeId?: string;
    paneId?: string;
    pipeId?: string;
    meta?: Record<string, unknown>;
    rect: { x: number; y: number; width: number; height: number };
  }) => boolean,
): boolean {
  demo.render();
  const result = demo.getLayoutHandle().getLastRender();
  if (!result) throw new Error("no render result");
  const targets = result.hitMap.all().filter((hit) => predicate(hit));
  for (const target of targets) {
    const startX = Math.max(0, target.rect.x);
    const startY = Math.max(0, target.rect.y);
    const endX = Math.min(result.grid.cols - 1, target.rect.x + target.rect.width - 1);
    const endY = Math.min(result.grid.rows - 1, target.rect.y + target.rect.height - 1);
    for (let row = startY; row <= endY; row += 1) {
      for (let col = startX; col <= endX; col += 1) {
        const hit = result.hitMap.hitTest(col, row);
        if (hit && predicate(hit)) {
          return demo.dispatchEvent({
            type: "pointer",
            kind: "click",
            col,
            row,
            button: "left",
          });
        }
      }
    }
  }
  throw new Error("clickHit: target not found");
}

function clickAt(demo: TuiDemoHandle, col: number, row: number): boolean {
  return demo.dispatchEvent({
    type: "pointer",
    kind: "click",
    col,
    row,
    button: "left",
  });
}

function clickText(demo: TuiDemoHandle, text: string): boolean {
  const lines = linesOf(demo.render());
  for (let row = 0; row < lines.length; row += 1) {
    const line = lines[row] ?? "";
    const index = line.indexOf(text);
    if (index < 0) continue;
    const col = index + Math.floor(text.length / 2);
    return clickAt(demo, col, row);
  }
  throw new Error(`clickText: "${text}" not found`);
}

function countPaneType(demo: TuiDemoHandle, paneType: string): number {
  return Object.values(demo.getDoc().nodes).filter(
    (node) => node.kind === "pane" && node.paneType === paneType,
  ).length;
}

function syntheticContext(
  paneType: string,
  width = 60,
  height = 20,
  id = `${paneType}-pane`,
  title = `${paneType} · demo`,
): TuiPaneRenderContext {
  const pane = {
    kind: "pane",
    id,
    title,
    paneType,
  } as Pane;
  return {
    pane,
    layer: { id: "workbench", rootId: "root", activePaneId: id },
    width,
    height,
    active: true,
    exclusive: false,
    scrollTop: 0,
    theme: resolveTuiTheme("night"),
    density: "default",
    i18n: createI18n(),
  };
}

function panePlain(paneType: string, width = 60, height = 20, title?: string): string {
  const id = `${paneType}-pane`;
  const ctx = syntheticContext(paneType, width, height, id, title ?? `${paneType} · demo`);
  return renderDemoPaneLines(ctx)
    .map((line) => line.map((run) => run.text).join(""))
    .join("\n");
}

describe("TUI mock pane content", () => {
  test("code-graph scenario renders chrome, graph, code, diag, log, list and palette panes", () => {
    const demo = createDemo({ cols: 160, rows: 44 });
    const text = frameText(demo);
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
    expect(text).toContain("main");
    expect(text).toContain("loadLayout");
    expect(text).toContain("computeGeometry");
    expect(text).toContain("renderFrame");
    expect(text).toContain("[ERR]");
    expect(text).toContain("[WARN]");
    expect(text).toContain("[INFO]");
    expect(text).toContain("geometry.ts:42");
    expect(text).toContain("09:12:");
    expect(text).toContain("OUTLINE");
    expect(text).toContain("workbench");
    expect(text).toContain("push");
    expect(text).toContain("cam (0,0)");
    expect(text).toContain("Alt+T");
    expect(text).toContain("F1");
    expect(text).not.toContain("EXCLUSIVE");
    expect(text).not.toContain("PICK:");

    demo.runAction("overlay");
    const overlayText = frameText(demo);
    expect(overlayText).toContain("OKLCH palette");
    expect(overlayText).toContain("theme=night");
    expect(overlayText).toContain("density=default");
    expect(overlayText).toContain("█");
    demo.destroy();
  });

  test("blender scenario renders viewport, outliner, properties and timeline panes", () => {
    const demo = createDemo({ cols: 140, rows: 36, scenario: "blender" });
    const text = frameText(demo);
    expect(text).toContain("[Scenario: blender]");
    expect(text).toContain("User Perspective");
    expect(text).toContain("8 verts");
    expect(text).toContain("12 edges");
    expect(text).toContain("Scene Collection");
    expect(text).toContain("Camera");
    expect(text).toContain("Cube");
    expect(text).toContain("Light");
    expect(text).toContain("Location");
    expect(text).toContain("Rotation");
    expect(text).toContain("Material");
    expect(text).toContain("◆");
    expect(text).toContain("frame 42");
    expect(text).toContain("toolbar · tools");
    demo.destroy();
  });

  test("renderDemoPaneLines covers every pane kind and fallback with CJK-safe widths", () => {
    const graph = panePlain("graph", 60, 20);
    expect(graph).toContain("main");
    expect(graph).toContain("loadLayout");
    expect(graph).toContain("computeGeometry");
    expect(graph).toContain("renderFrame");

    const code = panePlain("code", 60, 20);
    expect(code).toContain("1 ");
    expect(code).toContain("computeGeometry");
    expect(code).toContain("// geometry");

    const diag = panePlain("diag", 60, 20);
    expect(diag).toContain("[ERR]");
    expect(diag).toContain("[WARN]");
    expect(diag).toContain("[INFO]");
    expect(diag).toContain("geometry.ts:42");

    const log = panePlain("log", 60, 20);
    expect(log).toContain("09:12:");

    const list = panePlain("list", 60, 20);
    expect(list).toContain("OUTLINE");
    expect(list).toContain("●");

    const palette = panePlain("palette", 60, 20);
    expect(palette).toContain("theme=night");
    expect(palette).toContain("density=default");
    expect(palette).toContain("█");

    const blank = panePlain("blank", 40, 8);
    expect(blank).toContain("blank");
    expect(blank).toContain("40×8");

    const iframe = panePlain("iframe", 50, 12, "iframe · https://example.com/demo");
    expect(iframe).toContain("iframe fallback");
    expect(iframe).toContain("url:");
    expect(iframe).toContain("https://example.com/demo");

    const toolbar = panePlain("toolbar", 24, 20);
    for (const tool of ["Select", "Move", "Rotate", "Scale", "Cursor", "Annotate"]) {
      expect(toolbar).toContain(tool);
    }

    const viewport = panePlain("viewport", 60, 20);
    expect(viewport).toContain("Cube");
    expect(viewport).toContain("X");
    expect(viewport).toContain("Y");
    expect(viewport).toContain("Z");
    expect(viewport).toContain("Camera");

    const outliner = panePlain("outliner", 40, 12);
    for (const item of ["Scene Collection", "Camera", "Cube", "Light"]) {
      expect(outliner).toContain(item);
    }

    const properties = panePlain("properties", 44, 16);
    for (const item of ["Location", "Rotation", "Scale", "Material"]) {
      expect(properties).toContain(item);
    }

    const timeline = panePlain("timeline", 60, 8);
    expect(timeline).toContain("◆");
    expect(timeline).toContain("▲ frame 42");

    const fallback = panePlain("mystery", 40, 8, "mystery · custom title");
    expect(fallback).toContain("mystery · custom title");
    expect(fallback).toContain("paneType: mystery");
    expect(fallback).toContain("id: mystery-pane");
    expect(fallback).toContain("40×8");

    const cjkCtx = syntheticContext(
      "mystery",
      18,
      6,
      "cjk-pane",
      "中文窗格标题 · 很长的说明文字",
    );
    const cjkLines = renderDemoPaneLines(cjkCtx);
    for (const line of cjkLines) {
      const width = stringDisplayWidth(line.map((run) => run.text).join(""));
      expect(width).toBeLessThanOrEqual(18);
    }
    const joined = cjkLines.map((line) => line.map((run) => run.text).join("")).join("\n");
    expect(joined).toContain("中文窗格");
  });
});

describe("TUI demo localization and preferences", () => {
  test("switches locale en_US ↔ zh_CN with CJK-safe display widths", () => {
    const demo = createDemo({ cols: 120, rows: 36 });
    expect(demo.getLocale()).toBe("en_US");
    demo.setLocale("zh_CN");
    expect(demo.getLocale()).toBe("zh_CN");
    demo.runAction("settings");
    let text = frameText(demo);
    expect(text).toContain("⚙ niri · 设置");
    const frame = demo.render();
    for (const line of linesOf(frame)) {
      expect(stringDisplayWidth(line)).toBe(120);
    }
    demo.setLocale("en_US");
    text = frameText(demo);
    expect(text).toContain("⚙ niri · Settings");
    expect(demo.getLocale()).toBe("en_US");
    demo.destroy();
  });

  test("theme and density switches use history-neutral set-ui-preferences", () => {
    const demo = createDemo({ cols: 140, rows: 40 });
    expect(demo.getHistory().canUndo).toBe(false);
    demo.getLayoutHandle().controls.setTheme("warm");
    demo.getLayoutHandle().controls.setDensity("compact");
    expect(demo.getDoc().ui?.theme).toBe("warm");
    expect(demo.getDoc().ui?.density).toBe("compact");
    expect(demo.getHistory().canUndo).toBe(false);
    expect(demo.getHistory().entries.length).toBe(0);

    demo.runAction("overlay");
    const text = frameText(demo);
    expect(text).toContain("theme=warm");
    expect(text).toContain("density=compact");
    expect(text).toContain("█");

    demo.runAction("add-pane");
    expect(demo.getHistory().canUndo).toBe(true);
    demo.runAction("undo");
    expect(demo.getDoc().ui?.theme).toBe("warm");
    expect(demo.getDoc().ui?.density).toBe("compact");
    demo.destroy();
  });

  test("settings preferences show resolved auto values and reset defaults is undoable", () => {
    const demo = createDemo({ cols: 140, rows: 90, locale: "auto" });
    demo.getLayoutHandle().controls.setTheme("auto");
    demo.getLayoutHandle().controls.setDensity("auto");
    demo.runAction("settings");
    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "preferences");
    const text = frameText(demo);
    expect(text).toContain("Auto (day)");
    expect(text).toContain("Auto (default)");
    expect(text).toContain("Auto (en_US)");

    const beforePanes = countPaneType(demo, "code");
    demo.runAction("add-pane");
    const afterAdd = Object.keys(demo.getDoc().nodes).length;
    expect(afterAdd).toBeGreaterThan(0);
    demo.render();
    clickHit(demo, (hit) => hit.action === "settings-reset-defaults");
    expect(demo.getDoc().ui?.theme ?? "auto").toBe("auto");
    expect(demo.getDoc().ui?.density ?? "auto").toBe("auto");
    expect(countPaneType(demo, "code")).toBeLessThanOrEqual(beforePanes + 1);
    expect(demo.getHistory().canUndo).toBe(true);
    demo.destroy();
  });
});

describe("TUI window layers, settings and layers panels", () => {
  test("floats, minimizes to dock HUD, restores, maximizes, restores and closes window layers", () => {
    const demo = createDemo({ cols: 120, rows: 36 });
    expect(demo.runAction("toggle-floating")).toBe(true);
    const floatLayer = demo.getDoc().layers.find((layer) => resolveLayerWindow(layer) !== null);
    expect(floatLayer).toBeDefined();
    const layerId = floatLayer!.id;
    const win = resolveLayerWindow(floatLayer!)!;
    expect(win.width).toBeGreaterThan(0);
    expect(win.height).toBeGreaterThan(0);
    expect(resolveLayerWorld(floatLayer!)).toEqual({ x: 40, y: 40 });
    expect(demo.getDoc().activeLayerId).toBe(layerId);

    clickHit(
      demo,
      (hit) => hit.kind === "pane-window-action" && hit.action === "minimize" && hit.layerId === layerId,
    );
    const minimized = demo.getDoc().layers.find((layer) => layer.id === layerId);
    expect(isLayerWindowMinimized(minimized!)).toBe(true);
    expect(frameText(demo)).toContain("❐");

    clickHit(demo, (hit) => hit.kind === "dock-restore" && hit.layerId === layerId);
    const restored = demo.getDoc().layers.find((layer) => layer.id === layerId);
    expect(resolveLayerWindow(restored!)?.state).toBeUndefined();
    expect(demo.getDoc().activeLayerId).toBe(layerId);

    clickHit(
      demo,
      (hit) => hit.kind === "pane-window-action" && hit.action === "maximize" && hit.layerId === layerId,
    );
    expect(
      isLayerWindowMaximized(demo.getDoc().layers.find((layer) => layer.id === layerId)!),
    ).toBe(true);
    clickHit(
      demo,
      (hit) => hit.kind === "pane-window-action" && hit.action === "maximize" && hit.layerId === layerId,
    );
    expect(
      isLayerWindowMaximized(demo.getDoc().layers.find((layer) => layer.id === layerId)!),
    ).toBe(false);

    clickHit(
      demo,
      (hit) => hit.kind === "pane-window-action" && hit.action === "dock" && hit.layerId === layerId,
    );
    expect(demo.getDoc().layers.some((layer) => layer.id === layerId)).toBe(false);
    expect(demo.getDoc().nodes.graph).toBeDefined();
    expect(demo.getDoc().activeLayerId).toBe("workbench");

    expect(demo.runAction("toggle-floating")).toBe(true);
    const second = demo.getDoc().layers.find((layer) => resolveLayerWindow(layer) !== null)!;
    clickHit(
      demo,
      (hit) =>
        hit.kind === "pane-window-action" && hit.action === "close" && hit.layerId === second.id,
    );
    expect(demo.getDoc().layers.some((layer) => layer.id === second.id)).toBe(false);
    demo.destroy();
  });

  test("settings overlay supports all root tabs, resizeMode cycle, history undo/redo and hidden nodes", () => {
    const doc = createLayout({
      activeLayerId: "workbench",
      layers: [
        {
          id: "workbench",
          activePaneId: "alpha",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "alpha", title: "AlphaPane" },
              { kind: "pane", id: "_secret", title: "SecretPane" },
            ],
          },
        },
      ],
    });
    const demo = createDemo({ cols: 140, rows: 40 });
    expect(demo.importJson(serialize(doc)).ok).toBe(true);
    expect(clickText(demo, "[Settings]")).toBe(true);
    let state = demo.getLayoutHandle().overlays.getSettingsState();
    expect(state.open).toBe(true);
    expect(state.activeTab).toBe("tabs");
    expect(state.pipeId).toBe("root");

    let text = frameText(demo);
    expect(text).toContain("⚙ niri · Settings");
    expect(text).toContain("AlphaPane");
    expect(text).not.toContain("SecretPane");
    clickHit(demo, (hit) => hit.action === "settings-toggle-hidden");
    text = frameText(demo);
    expect(text).toContain("SecretPane");

    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "preferences");
    text = frameText(demo);
    expect(text).toContain("Edge drag resize");
    clickHit(
      demo,
      (hit) =>
        hit.action === "settings-trait" &&
        hit.meta?.trait === "resizeMode" &&
        hit.meta?.pipeId === "root",
    );
    expect((demo.getDoc().nodes.root as { resizeMode?: string }).resizeMode).toBe("split");

    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "history");
    expect(frameText(demo)).toContain("Undo");
    clickHit(demo, (hit) => hit.action === "settings-history-undo");
    expect((demo.getDoc().nodes.root as { resizeMode?: string }).resizeMode).toBeUndefined();
    clickHit(demo, (hit) => hit.action === "settings-history-redo");
    expect((demo.getDoc().nodes.root as { resizeMode?: string }).resizeMode).toBe("split");

    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "keys");
    text = frameText(demo);
    expect(text).toContain("Alt+V");
    expect(text).toContain("Alt+P");
    clickHit(demo, (hit) => hit.action === "settings-modifier");
    expect(demo.getLayoutHandle().controls.getModifierKey()).toBe("Control");

    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "import");
    text = frameText(demo);
    expect(text).toContain("Export JSON");

    demo.dispatchEvent({ type: "key", key: "Escape" });
    state = demo.getLayoutHandle().overlays.getSettingsState();
    expect(state.open).toBe(false);
    demo.destroy();
  });

  test("layers panel toggles toolbar/status chrome, show hidden, sync hidden, follow and draggable", () => {
    const demo = createDemo({ cols: 140, rows: 40 });
    expect(demo.runAction("layers")).toBe(true);
    expect(demo.getLayoutHandle().overlays.isLayersOpen()).toBe(true);
    let text = frameText(demo);
    expect(text).toContain("Show hidden (_)");
    expect(text).toContain("Sync _ state");

    clickHit(demo, (hit) => hit.action === "layers-eye" && hit.meta?.rowId === "toolbar");
    expect(demo.getDoc().layers.find((layer) => layer.id === "toolbar")?.visible).toBe(false);
    let lines = linesOf(demo.render());
    expect(lines[0]).not.toContain("[Scenario:");
    expect(lines[0]).not.toContain("[+Pane]");

    clickHit(demo, (hit) => hit.action === "layers-eye" && hit.meta?.rowId === "toolbar");
    expect(demo.getDoc().layers.find((layer) => layer.id === "toolbar")?.visible).toBeUndefined();
    lines = linesOf(demo.render());
    expect(lines[0]).toContain("[Scenario:");

    clickHit(demo, (hit) => hit.action === "layers-eye" && hit.meta?.rowId === "status");
    expect(demo.getDoc().layers.find((layer) => layer.id === "status")?.visible).toBe(false);
    lines = linesOf(demo.render());
    expect(lines.join("\n")).not.toContain("cam (");

    clickHit(demo, (hit) => hit.action === "layers-eye" && hit.meta?.rowId === "status");
    lines = linesOf(demo.render());
    expect(lines.join("\n")).toContain("cam (");

    clickHit(demo, (hit) => hit.action === "layers-toggle-show-hidden");
    expect(demo.getLayoutHandle().overlays.getLayersState().showHidden).toBe(true);
    demo.render();
    expect(
      demo
        .getLayoutHandle()
        .getLastRender()
        ?.hitMap.all()
        .some((hit) => hit.action === "layers-select" && hit.meta?.rowId === "_layers"),
    ).toBe(true);

    expect(demo.getHistory().syncHidden).toBe(false);
    clickHit(demo, (hit) => hit.action === "layers-toggle-sync-hidden");
    expect(demo.getHistory().syncHidden).toBe(true);

    clickHit(demo, (hit) => hit.action === "layers-follow" && hit.meta?.rowId === "workbench");
    expect(demo.getDoc().layers.find((layer) => layer.id === "workbench")?.follow).toBe(false);
    clickHit(demo, (hit) => hit.action === "layers-follow" && hit.meta?.rowId === "workbench");
    expect(demo.getDoc().layers.find((layer) => layer.id === "workbench")?.follow).toBeUndefined();

    clickHit(demo, (hit) => hit.action === "layers-draggable" && hit.meta?.rowId === "workbench");
    expect(demo.getLayoutHandle().controls.getMoveLinkedLayers()).toContain("workbench");
    clickHit(demo, (hit) => hit.action === "layers-draggable" && hit.meta?.rowId === "workbench");
    expect(demo.getLayoutHandle().controls.getMoveLinkedLayers()).not.toContain("workbench");
    demo.destroy();
  });
});

describe("TUI interactive shell, launcher and click-only mode", () => {
  test("interactive JS shell pane executes niri.pane.add('code')", async () => {
    const demo = createDemo({ cols: 140, rows: 40 });
    const before = countPaneType(demo, "code");
    expect(demo.runAction("shell-pane")).toBe(true);
    const activeLayer = demo.getDoc().layers.find((layer) => layer.id === demo.getDoc().activeLayerId);
    const activePane = activeLayer?.activePaneId ? demo.getDoc().nodes[activeLayer.activePaneId] : null;
    expect(activePane?.kind === "pane" ? activePane.paneType : null).toBe("shell");
    expect(frameText(demo)).toContain("[REPL]");

    demo.dispatchEvent({ type: "text", text: 'niri.pane.add("code")' });
    demo.dispatchEvent({ type: "key", key: "Enter" });
    await Promise.resolve();
    await Promise.resolve();
    expect(countPaneType(demo, "code")).toBe(before + 1);

    demo.dispatchEvent({ type: "key", key: "ArrowUp" });
    demo.render();
    demo.destroy();
  });

  test("global launcher overlay fuzzy-searches and executes actions/pane types", () => {
    const demo = createDemo({ cols: 140, rows: 40, scenario: "blender" });
    demo.dispatchEvent({ type: "key", key: "p", alt: true });
    expect(demo.isLauncherOpen()).toBe(true);
    expect(frameText(demo)).toContain("Launcher");

    demo.dispatchEvent({ type: "text", text: "blender" });
    const filtered = frameText(demo);
    expect(filtered).toContain("Blender");
    demo.dispatchEvent({ type: "key", key: "Enter" });
    expect(demo.isLauncherOpen()).toBe(false);

    demo.dispatchEvent({ type: "key", key: "p", ctrl: true });
    expect(demo.isLauncherOpen()).toBe(true);
    demo.dispatchEvent({ type: "text", text: "layers" });
    demo.dispatchEvent({ type: "key", key: "Enter" });
    expect(demo.isLauncherOpen()).toBe(false);
    expect(demo.getLayoutHandle().overlays.isLayersOpen()).toBe(true);
    demo.dispatchEvent({ type: "key", key: "Escape" });
    expect(demo.getLayoutHandle().overlays.isLayersOpen()).toBe(false);

    demo.switchScenario("code-graph");
    const before = countPaneType(demo, "code");
    demo.toggleLauncher();
    expect(demo.isLauncherOpen()).toBe(true);
    demo.dispatchEvent({ type: "text", text: "code" });
    demo.dispatchEvent({ type: "key", key: "Enter" });
    expect(demo.isLauncherOpen()).toBe(false);
    expect(countPaneType(demo, "code")).toBe(before + 1);

    // Escape closes the launcher.
    demo.toggleLauncher(true);
    demo.dispatchEvent({ type: "key", key: "Escape" });
    expect(demo.isLauncherOpen()).toBe(false);
    demo.destroy();
  });

  test("click-only mode clicks toolbar buttons and tabs, then Pick → Drop reorganizes panes", () => {
    const demo = createDemo({ cols: 140, rows: 40, capabilities: { pointer: "click" } });
    const nodesBefore = Object.keys(demo.getDoc().nodes).length;
    expect(clickText(demo, "[+Pane]")).toBe(true);
    expect(Object.keys(demo.getDoc().nodes).length).toBeGreaterThan(nodesBefore);

    demo.render();
    const result = demo.getLayoutHandle().getLastRender()!;
    const sourceTab = result.hitMap
      .all()
      .find((hit) => hit.kind === "strip-tab" && hit.nodeId === "source");
    expect(sourceTab).toBeDefined();
    clickAt(demo, sourceTab!.rect.x + 1, sourceTab!.rect.y);
    const activeLayer = demo.getDoc().layers.find((layer) => layer.id === demo.getDoc().activeLayerId);
    expect(activeLayer?.activePaneId).toBe("source");

    expect(demo.runAction("pick")).toBe(true);
    expect(demo.getLayoutHandle().controls.getPickedNodeId()).toBe("source");
    demo.render();
    const targetTab = demo
      .getLayoutHandle()
      .getLastRender()!
      .hitMap.all()
      .find((hit) => hit.kind === "strip-tab" && hit.nodeId === "editors");
    expect(targetTab).toBeDefined();
    clickAt(demo, targetTab!.rect.x + 1, targetTab!.rect.y);
    expect(demo.getLayoutHandle().controls.getPickedNodeId()).toBeNull();
    expect(findNodePosition(demo.getDoc(), "source")?.parentId).toBe("editors");
    demo.destroy();
  });
});

describe("TUI export/import, storage, actions and CLI", () => {
  test("JSON export/import roundtrips layout with modifierKey, shortcuts and syncHidden rules", () => {
    const demo = createDemo({ cols: 120, rows: 36 });
    demo.runAction("add-pane");

    demo.runAction("settings");
    clickHit(demo, (hit) => hit.action === "settings-tab" && hit.meta?.tab === "keys");
    clickHit(demo, (hit) => hit.action === "settings-modifier");
    clickHit(demo, (hit) => hit.action === "settings-shortcut-rebind" && hit.meta?.id === "add-pane");
    demo.dispatchEvent({ type: "key", key: "k", alt: true });
    demo.dispatchEvent({ type: "key", key: "Escape" });

    const exported = demo.exportJson();
    const parsed = JSON.parse(exported) as Record<string, unknown>;
    expect(parsed.modifierKey).toBe("Control");
    expect((parsed.shortcuts as Record<string, string[]>)["add-pane"]).toEqual(["Alt+K"]);
    expect((parsed.layers as Array<{ id: string }>).some((layer) => layer.id.startsWith("_"))).toBe(false);

    const fresh = createDemo({ cols: 120, rows: 36 });
    const imported = fresh.importJson(exported);
    expect(imported.ok).toBe(true);
    expect(fresh.getDoc().nodes.graph).toBeDefined();
    expect(fresh.exportJson()).toContain('"modifierKey":"Control"');
    expect(JSON.parse(fresh.exportJson()).shortcuts["add-pane"]).toEqual(["Alt+K"]);
    expect(validate(fresh.getDoc()).ok).toBe(true);

    // syncHidden true keeps `_` layers in export.
    fresh.runAction("layers");
    clickHit(fresh, (hit) => hit.action === "layers-toggle-sync-hidden");
    const withHidden = JSON.parse(fresh.exportJson()) as { layers: Array<{ id: string }> };
    expect(withHidden.layers.some((layer) => layer.id === "_layers")).toBe(true);

    expect(fresh.importJson("not-json").ok).toBe(false);
    expect(fresh.importJson("{}").ok).toBe(false);
    expect(fresh.importJson("   ").ok).toBe(false);
    demo.destroy();
    fresh.destroy();
  });

  test("storage load/save roundtrip persists layout, visible chrome and ui preferences", () => {
    let saved: string | null = null;
    let saves = 0;
    const storage = {
      load: () => saved,
      save: (raw: string) => {
        saved = raw;
        saves += 1;
      },
    };
    const demo = createDemo({ cols: 120, rows: 36, storage });
    demo.runAction("add-pane");
    demo.getLayoutHandle().controls.setTheme("warm");
    demo.runAction("layers");
    clickHit(demo, (hit) => hit.action === "layers-eye" && hit.meta?.rowId === "toolbar");
    expect(saves).toBeGreaterThan(0);
    expect(saved).not.toBeNull();
    const nodeIds = Object.keys(demo.getDoc().nodes).sort();
    const rootChildren = (demo.getDoc().nodes.root as { children: string[] }).children.slice();
    demo.destroy();

    const restored = createDemo({ cols: 120, rows: 36, storage });
    expect(Object.keys(restored.getDoc().nodes).sort()).toEqual(nodeIds);
    expect((restored.getDoc().nodes.root as { children: string[] }).children).toEqual(rootChildren);
    expect(restored.getDoc().ui?.theme).toBe("warm");
    expect(restored.getDoc().layers.find((layer) => layer.id === "toolbar")?.visible).toBe(false);
    expect(restored.getDoc().layers.find((layer) => layer.id === "_layers")).toBeDefined();
    restored.destroy();
  });

  test("action router covers layout, view, overlays, exclusive input, pick, help and quit", () => {
    let quits = 0;
    const demo = createDemo({
      cols: 140,
      rows: 40,
      onQuit: () => {
        quits += 1;
      },
    });
    expect(demo.runAction("add-pipe")).toBe(true);
    expect(demo.runAction("pipe-flow")).toBe(true);
    expect(demo.runAction("group-meta")).toBe(true);
    expect(demo.runAction("strip-cycle")).toBe(true);
    expect(demo.runAction("overlay")).toBe(true);
    expect(demo.runAction("layer-prev")).toBe(true);
    expect(demo.runAction("layer-next")).toBe(true);
    expect(demo.runAction("fit-camera")).toBe(true);
    expect(demo.runAction("input-exclusive")).toBe(true);
    expect(demo.getLayoutHandle().controls.getInputExclusive()).toBe(true);
    let text = frameText(demo);
    expect(text).toContain("EXCLUSIVE");
    expect(demo.runAction("input-exclusive")).toBe(true);
    expect(demo.getLayoutHandle().controls.getInputExclusive()).toBe(false);

    expect(demo.runAction("pick")).toBe(true);
    expect(demo.getLayoutHandle().controls.getPickedNodeId()).not.toBeNull();
    text = frameText(demo);
    expect(text).toContain("PICK:");
    expect(demo.runAction("pick")).toBe(true);
    expect(demo.getLayoutHandle().controls.getPickedNodeId()).toBeNull();

    expect(demo.runAction("help")).toBe(true);
    expect(demo.getLayoutHandle().overlays.isHelpOpen()).toBe(true);
    demo.dispatchEvent({ type: "key", key: "Escape" });
    expect(demo.getLayoutHandle().overlays.isHelpOpen()).toBe(false);

    expect(demo.runAction("theme")).toBe(true);
    expect(demo.runAction("density")).toBe(true);
    expect(demo.runAction("locale")).toBe(true);
    expect(demo.runAction("scenario")).toBe(true);
    expect(demo.getScenario()).toBe("blender");
    expect(demo.runAction("quit")).toBe(true);
    expect(quits).toBe(1);
    demo.destroy();
  });

  test("keyboard shortcuts route actions, overlays, exclusive input and help", () => {
    const demo = createDemo({ cols: 140, rows: 40 });

    demo.dispatchEvent({ type: "key", key: "L", alt: true, shift: true });
    expect(demo.getLayoutHandle().overlays.isLayersOpen()).toBe(true);
    demo.dispatchEvent({ type: "key", key: "Escape" });
    expect(demo.getLayoutHandle().overlays.isLayersOpen()).toBe(false);

    demo.dispatchEvent({ type: "key", key: "/", alt: true });
    expect(demo.getLayoutHandle().overlays.getSettingsState().activeTab).toBe("keys");
    demo.dispatchEvent({ type: "key", key: "Escape" });

    demo.dispatchEvent({ type: "key", key: "h", alt: true });
    expect(demo.getLayoutHandle().overlays.getSettingsState().activeTab).toBe("history");
    demo.dispatchEvent({ type: "key", key: "Escape" });

    const before = Object.keys(demo.getDoc().nodes).length;
    demo.dispatchEvent({ type: "key", key: "t", alt: true });
    expect(Object.keys(demo.getDoc().nodes).length).toBeGreaterThan(before);
    demo.dispatchEvent({ type: "key", key: "q", alt: true });
    demo.dispatchEvent({ type: "key", key: "z", alt: true });
    demo.dispatchEvent({ type: "key", key: "z", alt: true, shift: true });

    demo.dispatchEvent({ type: "key", key: "v", alt: true });
    expect(demo.getDoc().layers.some((layer) => resolveLayerWindow(layer) !== null)).toBe(true);
    demo.dispatchEvent({ type: "key", key: "v", alt: true });
    expect(demo.getDoc().layers.some((layer) => resolveLayerWindow(layer) !== null)).toBe(false);

    demo.dispatchEvent({ type: "key", key: "Enter", ctrl: true, shift: true });
    expect(demo.getLayoutHandle().controls.getInputExclusive()).toBe(true);
    demo.dispatchEvent({ type: "key", key: "Enter", ctrl: true, shift: true });
    expect(demo.getLayoutHandle().controls.getInputExclusive()).toBe(false);

    demo.dispatchEvent({ type: "key", key: "F1" });
    expect(demo.getLayoutHandle().overlays.isHelpOpen()).toBe(true);
    demo.dispatchEvent({ type: "key", key: "Escape" });
    expect(demo.getLayoutHandle().overlays.isHelpOpen()).toBe(false);
    demo.destroy();
  });

  test("CLI --snapshot renders ANSI output and exits 0", () => {
    const root = resolve(import.meta.dir, "../../..");
    const result = spawnSync(
      process.execPath,
      [
        "run",
        "packages/demo/src/tui/cli.ts",
        "--snapshot",
        "--scenario=blender",
        "--cols=100",
        "--rows=30",
      ],
      { cwd: root, encoding: "utf8", timeout: 30_000 },
    );
    expect(result.status).toBe(0);
    expect(result.stdout.length).toBeGreaterThan(500);
    expect(result.stdout).toContain("\u001b[");
    expect(result.stdout).toContain("[Scenario: blender]");
    expect(result.stderr).toBe("");
  });

  test("CLI interactive TTY paints initial frame immediately, handles ?/Esc and quits on q", async () => {
    const root = resolve(import.meta.dir, "../../..");
    let out = "";
    let stage = 0;
    const decoder = new TextDecoder();
    const proc = Bun.spawn([process.execPath, "run", "packages/demo/src/tui/cli.ts"], {
      cwd: root,
      env: { ...process.env, TERM: "xterm-kitty" },
      terminal: {
        cols: 100,
        rows: 28,
        data(term, chunk) {
          out += decoder.decode(chunk);
          const plain = out
            .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
            .replace(/\u001b\]8;;[^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "");
          if (stage === 0 && plain.includes("Scenario: code-graph")) {
            stage = 1;
            term.write("?");
          } else if (stage === 1 && plain.includes("Quick guide")) {
            stage = 2;
            term.write("\u001b");
            setTimeout(() => term.write("q"), 40);
          }
        },
      },
    });
    const timer = setTimeout(() => proc.kill(), 8_000);
    const code = await proc.exited;
    clearTimeout(timer);
    expect(code).toBe(0);
    expect(stage).toBe(2);
    expect(out).toContain("\u001b[?1049h");
    expect(out).toContain("\u001b[?1049l");
  });

  test("host-agnostic boundary modules contain zero host runtime references", () => {
    const root = resolve(import.meta.dir, "../src/tui");
    const forbidden = ["node:", "process", "Buffer", "window", "document", "setTimeout", "setInterval"];
    for (const file of ["content.ts", "demo.ts", "index.ts"]) {
      const source = readFileSync(join(root, file), "utf8");
      for (const token of forbidden) {
        expect(source.includes(token)).toBe(false);
      }
    }
  });
});
