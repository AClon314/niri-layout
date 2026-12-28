import { describe, expect, test } from "bun:test";
import {
  applyCommands,
  createLayout,
  createPane,
  createStack,
  resolveLayerWorld,
  resolveLayerWindow,
  validateCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  buildSettingsRows,
  createSettingsOverlayState,
  mountTuiLayout,
  type TuiHitTarget,
  type TuiLayoutHandle,
  type TuiMountOptions,
} from "@niri-layout/tui";

function makeClock(): () => number {
  let time = 1000;
  return () => {
    time += 1000;
    return time;
  };
}

function mount(partial: Partial<TuiMountOptions> & { doc: LayoutDoc }): TuiLayoutHandle {
  return mountTuiLayout({
    cols: 100,
    rows: 30,
    ...partial,
    now: partial.now ?? makeClock(),
  });
}

function scanClick(handle: TuiLayoutHandle, predicate: (hit: TuiHitTarget) => boolean): boolean {
  handle.render();
  const result = handle.getLastRender()!;
  const targets = result.hitMap.all().filter(predicate);
  for (const target of targets) {
    const startX = Math.max(0, target.rect.x);
    const startY = Math.max(0, target.rect.y);
    const endX = Math.min(result.grid.cols - 1, target.rect.x + target.rect.width - 1);
    const endY = Math.min(result.grid.rows - 1, target.rect.y + target.rect.height - 1);
    for (let row = startY; row <= endY; row += 1) {
      for (let col = startX; col <= endX; col += 1) {
        const hit = result.hitMap.hitTest(col, row);
        if (hit && predicate(hit)) {
          return handle.dispatchEvent({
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
  throw new Error("action target not found");
}

function renderText(handle: TuiLayoutHandle): string {
  handle.render();
  return handle.getLastRender()!.grid.toPlainText();
}

function settingsDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            { kind: "pane", id: "p1", title: "Alpha" },
            { kind: "pane", id: "_secret", title: "SecretPane" },
            {
              kind: "pipe",
              id: "group",
              flowAxis: "y",
              label: "Group",
              ungroupable: false,
              children: [{ kind: "pane", id: "p2", title: "Beta" }],
            },
          ],
        },
      },
      {
        id: "_system",
        visible: false,
        root: {
          kind: "pipe",
          id: "_system-root",
          flowAxis: "x",
          children: [{ kind: "pane", id: "_system-pane", title: "SystemPane" }],
        },
      },
    ],
  });
}

function windowLayersDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        name: "Main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "Alpha" },
            { kind: "pane", id: "p2", title: "Beta" },
          ],
        },
      },
      {
        id: "win",
        name: "FloatWin",
        world: { x: 40, y: 30 },
        window: { width: 320, height: 220, state: "minimized" },
        activePaneId: "wp",
        root: {
          kind: "pipe",
          id: "win-root",
          flowAxis: "y",
          label: "FloatWin",
          children: [{ kind: "pane", id: "wp", title: "WinPane" }],
        },
      },
      {
        id: "_meta",
        name: "Meta",
        visible: false,
        root: { kind: "pipe", id: "_meta-root", flowAxis: "x", children: [] },
      },
    ],
  });
}

describe("Settings overlay", () => {
  test("tabs tab hides _ nodes, toggles show hidden, adds and closes nodes with guards", () => {
    const handle = mount({ doc: settingsDoc() });
    expect(handle.overlays.openPipeSettings("root", "tabs")).toBe(true);
    expect(handle.overlays.getSettingsState().open).toBe(true);
    let text = renderText(handle);
    expect(text).toContain("⚙ niri · Settings");
    expect(text).not.toContain("Settings: Layout settings");
    expect(text).toContain("Alpha");
    expect(text).toContain("Beta");
    expect(text).not.toContain("SecretPane");
    expect(text).not.toContain("SystemPane");

    scanClick(handle, (hit) => hit.action === "settingsToggleHidden");
    expect(handle.overlays.getSettingsState().showHidden).toBe(true);
    text = renderText(handle);
    expect(text).toContain("SecretPane");

    const beforePanes = Object.values(handle.getDoc().nodes).filter((node) => node.kind === "pane").length;
    scanClick(handle, (hit) => hit.action === "settingsAddPane");
    expect(Object.values(handle.getDoc().nodes).filter((node) => node.kind === "pane").length).toBe(beforePanes + 1);

    // Close p1 via inline action; closeable true
    scanClick(handle, (hit) => hit.action === "settingsNodeClose" && hit.meta?.paneId === "p1");
    expect(handle.getDoc().nodes.p1).toBeUndefined();

    // Group is ungroupable:false -> dissolve button disabled/absent
    const disabledDissolve = handle.getLastRender()!.hitMap.all().some(
      (hit) => hit.action === "settingsNodeDissolve" && hit.meta?.pipeId === "group",
    );
    expect(disabledDissolve).toBe(false);
  });

  test("preferences tab cycles global fields, edits/cycles/resets pipe traits and preferences", () => {
    const prefCalls: string[] = [];
    const handle = mount({
      doc: settingsDoc(),
      rows: 90,
      host: {
        preferences: {
          theme: "auto",
          resolvedTheme: "day",
          setTheme: (value) => prefCalls.push(`theme:${value}`),
          density: "auto",
          resolvedDensity: "compact",
          setDensity: (value) => prefCalls.push(`density:${value}`),
          locale: "auto",
          resolvedLocale: "en_US",
          setLocale: (value) => prefCalls.push(`locale:${value}`),
          onResetDefaults: () => prefCalls.push("reset"),
        },
      },
    });
    handle.overlays.openPipeSettings("root", "preferences");
    let text = renderText(handle);
    expect(text).toContain("Edge drag resize");
    expect(text).toContain("Auto (day)");
    expect(text).toContain("Auto (compact)");

    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTrait" &&
        hit.meta?.trait === "resizeMode" &&
        hit.meta?.pipeId === "root",
    );
    expect((handle.getDoc().nodes.root as { resizeMode?: string }).resizeMode).toBe("split");
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTrait" &&
        hit.meta?.trait === "titleDoubleClick" &&
        hit.meta?.pipeId === "root",
    );
    expect((handle.getDoc().nodes.root as { titleDoubleClick?: string }).titleDoubleClick).toBe("web");
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTrait" &&
        hit.meta?.trait === "singleTabsBar" &&
        hit.meta?.pipeId === "root",
    );
    expect((handle.getDoc().nodes.root as { singleTabsBar?: boolean }).singleTabsBar).toBe(true);
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTrait" &&
        hit.meta?.trait === "dragBackend" &&
        hit.meta?.pipeId === "root",
    );
    expect((handle.getDoc().nodes.root as { dragBackend?: string }).dragBackend).toBe("pointer");
    scanClick(handle, (hit) => hit.action === "settingsCyclePref" && hit.meta?.field === "theme");
    expect(prefCalls).toContain("theme:day");
    expect(handle.controls.getTheme()).toBe("day");
    scanClick(handle, (hit) => hit.action === "settingsCyclePref" && hit.meta?.field === "density");
    expect(prefCalls).toContain("density:compact");
    scanClick(handle, (hit) => hit.action === "settingsCyclePref" && hit.meta?.field === "locale");
    expect(prefCalls).toContain("locale:en_US");
    scanClick(handle, (hit) => hit.action === "settingsResetDefaults");
    expect(prefCalls).toContain("reset");

    // Trait flow cycle (root scroll -> tabs)
    scanClick(handle, (hit) => hit.action === "settingsTrait" && hit.meta?.trait === "flow");
    expect((handle.getDoc().nodes.root as { flow?: string }).flow).toBe("tabs");
    // Reset button resets explicit trait to inherit/default
    scanClick(handle, (hit) => hit.action === "settingsTraitReset" && hit.meta?.trait === "flow");
    expect((handle.getDoc().nodes.root as { flow?: string }).flow).toBeUndefined();

    // Gap edit via click + text + Enter
    scanClick(handle, (hit) => hit.action === "settingsTrait" && hit.meta?.trait === "gap");
    expect(handle.overlays.getSettingsState().editingField?.id).toBe("trait:root:gap");
    handle.dispatchEvent({ type: "text", text: "12" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect((handle.getDoc().nodes.root as { gap?: unknown }).gap).toBe(12);
    expect(handle.overlays.getSettingsState().editingField).toBeNull();

    // autoCloseEmpty toggle
    scanClick(handle, (hit) => hit.action === "settingsTrait" && hit.meta?.trait === "autoCloseEmpty");
    expect((handle.getDoc().nodes.root as { autoCloseEmpty?: boolean }).autoCloseEmpty).toBe(false);

    // Keyboard tab switch + navigation + cycle
    handle.dispatchEvent({ type: "key", key: "Tab" });
    expect(handle.overlays.getSettingsState().activeTab).toBe("history");
    handle.dispatchEvent({ type: "key", key: "Tab", shift: true });
    expect(handle.overlays.getSettingsState().activeTab).toBe("preferences");
    handle.dispatchEvent({ type: "key", key: "ArrowDown" });
    expect(handle.overlays.getSettingsState().selectedIndex).toBeGreaterThanOrEqual(0);
    handle.dispatchEvent({ type: "key", key: "Escape" });
    expect(handle.overlays.getSettingsState().open).toBe(false);
  });

  test("history, keys and import tabs are interactive", () => {
    const historyCalls: string[] = [];
    let jumpIndex = -1;
    const history = {
      entries: () => [
        { index: 0, label: "add pane", current: true },
        { index: 1, label: "older", current: false },
      ],
      canUndo: () => true,
      canRedo: () => false,
      undo: () => historyCalls.push("undo"),
      redo: () => historyCalls.push("redo"),
      jumpTo: (index: number) => {
        jumpIndex = index;
        historyCalls.push(`jump:${index}`);
      },
      syncHidden: false,
      setSyncHidden: (value: boolean) => historyCalls.push(`sync:${value}`),
    };
    const rebinds: Array<{ id: string; keys: readonly string[] }> = [];
    let modifier = "Alt" as "Alt" | "Control" | "Meta";
    let resetAll = 0;
    const shortcuts = {
      list: () => [
        { id: "undo", label: "Undo", keys: ["Alt+Z"], group: "History" },
        { id: "help", label: "Help", keys: ["F1"], group: "Help" },
      ],
      rebind: (id: string, keys: readonly string[]) => rebinds.push({ id, keys }),
      resetAll: () => {
        resetAll += 1;
      },
      get modifierKey() {
        return modifier;
      },
      setModifierKey: (mod: "Alt" | "Control" | "Meta") => {
        modifier = mod;
      },
    };
    const imports: string[] = [];
    const serialization = {
      exportJson: () => '{"version":"0.1.0","layers":[]}',
      importJson: (raw: string) => {
        imports.push(raw);
        return { ok: raw.includes("version") };
      },
    };
    const handle = mount({
      doc: settingsDoc(),
      host: { history, shortcuts, serialization },
    });

    handle.overlays.openPipeSettings("root", "history");
    expect(renderText(handle)).toContain("add pane");
    scanClick(handle, (hit) => hit.action === "settingsHistoryUndo");
    expect(historyCalls).toContain("undo");
    expect(historyCalls.includes("redo")).toBe(false);
    scanClick(handle, (hit) => hit.action === "settingsHistoryJump" && hit.meta?.index === 1);
    expect(jumpIndex).toBe(1);
    scanClick(handle, (hit) => hit.action === "settingsHistorySync");
    expect(historyCalls).toContain("sync:true");

    handle.overlays.openPipeSettings("root", "keys");
    let text = renderText(handle);
    expect(text).toContain("Undo");
    expect(text).toContain("Alt+Z");
    scanClick(handle, (hit) => hit.action === "settingsModifier");
    expect(modifier).toBe("Control");
    expect(handle.controls.getModifierKey()).toBe("Control");
    scanClick(handle, (hit) => hit.action === "settingsShortcutRebind" && hit.meta?.id === "undo");
    expect(handle.overlays.getSettingsState().capturingShortcutId).toBe("undo");
    handle.dispatchEvent({ type: "key", key: "k", alt: true });
    expect(rebinds).toEqual([{ id: "undo", keys: ["Alt+K"] }]);
    expect(handle.overlays.getSettingsState().capturingShortcutId).toBeNull();
    // filter editing
    scanClick(handle, (hit) => hit.action === "settingsKeyFilter");
    handle.dispatchEvent({ type: "text", text: "help" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect(handle.overlays.getSettingsState().keyFilter).toBe("help");
    text = renderText(handle);
    expect(text).toContain("Help");
    expect(text).not.toContain("Undo");
    scanClick(handle, (hit) => hit.action === "settingsShortcutsReset");
    expect(resetAll).toBe(1);

    handle.overlays.openPipeSettings("root", "import");
    expect(renderText(handle)).toContain('"version"');
    scanClick(handle, (hit) => hit.action === "settingsImportEdit");
    handle.dispatchEvent({ type: "text", text: '{"version":"0.1.0"}' });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect(handle.overlays.getSettingsState().importBuffer).toBe('{"version":"0.1.0"}');
    scanClick(handle, (hit) => hit.action === "settingsImportApply");
    expect(imports).toEqual(['{"version":"0.1.0"}']);
    expect(handle.overlays.getSettingsState().importError).toBeNull();
  });
});

describe("Layers panel overlay", () => {
  function layeredDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          name: "Main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p1", title: "Alpha" }],
          },
        },
        {
          id: "second",
          name: "Second",
          activePaneId: "p2",
          root: {
            kind: "pipe",
            id: "root2",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p2", title: "Beta" }],
          },
        },
        {
          id: "_hidden",
          name: "HiddenSys",
          visible: false,
          root: { kind: "pipe", id: "_hidden-root", flowAxis: "x", children: [] },
        },
      ],
    });
  }

  test("lists top-to-bottom, hides _ unless toggled, toggles eye/lock/follow/link/opacity/rename", () => {
    const syncCalls: boolean[] = [];
    const handle = mount({
      doc: layeredDoc(),
      host: {
        history: {
          entries: () => [],
          canUndo: () => false,
          canRedo: () => false,
          undo: () => {},
          redo: () => {},
          jumpTo: () => {},
          syncHidden: false,
          setSyncHidden: (value) => syncCalls.push(value),
        },
      },
    });
    handle.overlays.openLayers();
    let text = renderText(handle);
    expect(text).toContain("Second");
    expect(text).toContain("Main");
    const selectRows = handle.getLastRender()!.hitMap
      .all()
      .filter((hit) => hit.action === "layersSelect" && hit.meta?.rowId)
      .map((hit) => hit.meta!.rowId);
    expect(selectRows.indexOf("second")).toBeLessThan(selectRows.indexOf("main"));
    expect(text).not.toContain("HiddenSys");
    expect(text).toContain("Show hidden (_)");

    scanClick(handle, (hit) => hit.action === "layersToggleShowHidden");
    expect(handle.controls.getShowHidden()).toBe(true);
    expect(handle.overlays.getLayersState().showHidden).toBe(true);
    expect(renderText(handle)).toContain("HiddenSys");
    scanClick(handle, (hit) => hit.action === "layersToggleSyncHidden");
    expect(syncCalls).toEqual([true]);

    // select Main
    scanClick(handle, (hit) => hit.action === "layersSelect" && hit.meta?.rowId === "main");
    expect(handle.overlays.getLayersState().selectedLayerId).toBe("main");

    scanClick(handle, (hit) => hit.action === "layersEye" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.visible).toBe(false);
    scanClick(handle, (hit) => hit.action === "layersEye" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.visible).toBeUndefined();

    scanClick(handle, (hit) => hit.action === "layersLock" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.pointerEvents).toBe("none");
    scanClick(handle, (hit) => hit.action === "layersLock" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.pointerEvents).toBeUndefined();

    scanClick(handle, (hit) => hit.action === "layersFollow" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.follow).toBe(false);
    scanClick(handle, (hit) => hit.action === "layersFollow" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.follow).toBeUndefined();

    scanClick(handle, (hit) => hit.action === "layersDraggable" && hit.meta?.rowId === "main");
    expect(handle.controls.getMoveLinkedLayers()).toEqual(["main"]);
    scanClick(handle, (hit) => hit.action === "layersDraggable" && hit.meta?.rowId === "main");
    expect(handle.controls.getMoveLinkedLayers()).toEqual([]);

    scanClick(handle, (hit) => hit.action === "layersOpacityMinus" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.opacity).toBe(0.9);
    scanClick(handle, (hit) => hit.action === "layersOpacityPlus" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.opacity).toBeUndefined();
    scanClick(handle, (hit) => hit.action === "layersOpacityMinus" && hit.meta?.rowId === "main");
    scanClick(handle, (hit) => hit.action === "layersOpacityReset" && hit.meta?.rowId === "main");
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.opacity).toBeUndefined();

    // inline rename via F2 + text + Enter
    handle.dispatchEvent({ type: "key", key: "F2" });
    expect(handle.overlays.getLayersState().renamingLayerId).toBe("main");
    handle.dispatchEvent({ type: "text", text: "Renamed" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.name).toBe("Renamed");
    handle.dispatchEvent({ type: "key", key: "F2" });
    for (let i = 0; i < 20; i += 1) handle.dispatchEvent({ type: "key", key: "Backspace" });
    handle.dispatchEvent({ type: "text", text: "Work" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect(handle.getDoc().layers.find((layer) => layer.id === "main")?.name).toBe("Work");

    // Esc closes
    handle.dispatchEvent({ type: "key", key: "Escape" });
    expect(handle.overlays.isLayersOpen()).toBe(false);
  });

  test("footer actions new/duplicate/delete/reorder/group/ungroup and last-layer guard", () => {
    const handle = mount({ doc: layeredDoc() });
    handle.overlays.openLayers();
    const initialLayers = handle.getDoc().layers.length;
    scanClick(handle, (hit) => hit.action === "layersNew");
    expect(handle.getDoc().layers.length).toBe(initialLayers + 1);
    const createdId = handle.overlays.getLayersState().selectedLayerId!;
    expect(createdId).toBeTruthy();

    // rename created then duplicate
    handle.dispatchEvent({ type: "key", key: "F2" });
    handle.dispatchEvent({ type: "text", text: " - copy me" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    scanClick(handle, (hit) => hit.action === "layersDuplicate");
    expect(handle.getDoc().layers.length).toBe(initialLayers + 2);
    expect(handle.getDoc().layers.some((layer) => layer.name?.includes("copy"))).toBe(true);

    // reorder selected up/down
    const selectedBefore = handle.overlays.getLayersState().selectedLayerId!;
    const indexBefore = handle.getDoc().layers.findIndex((layer) => layer.id === selectedBefore);
    scanClick(handle, (hit) => hit.action === "layersMoveDown");
    const indexAfter = handle.getDoc().layers.findIndex((layer) => layer.id === selectedBefore);
    expect(indexAfter).toBe(indexBefore - 1);

    // delete selected duplicated layer
    const countBeforeDelete = handle.getDoc().layers.length;
    scanClick(handle, (hit) => hit.action === "layersDelete");
    expect(handle.getDoc().layers.length).toBe(countBeforeDelete - 1);

    // group linked layers then ungroup
    const selectable = handle.getDoc().layers.filter((layer) => layer.id !== "_hidden").map((layer) => layer.id);
    handle.controls.setMoveLinkedLayers(selectable.slice(0, 2));
    scanClick(handle, (hit) => hit.action === "layersGroup");
    const groupLayer = handle.getDoc().layers.find((layer) => handle.getDoc().nodes[layer.rootId]?.kind === "stack");
    expect(groupLayer).toBeDefined();
    expect(handle.controls.getMoveLinkedLayers()).toEqual([]);
    handle.overlays.getLayersState().selectedLayerId = groupLayer!.id;
    handle.overlays.getLayersState().selectedNodeId = groupLayer!.rootId;
    scanClick(handle, (hit) => hit.action === "layersUngroup");
    const stillGrouped = handle.getDoc().layers.some((layer) => handle.getDoc().nodes[layer.rootId]?.kind === "stack");
    expect(stillGrouped).toBe(false);

    // Delete down to one interactive layer; last delete blocked
    for (let guard = 0; guard < 10; guard += 1) {
      const state = handle.overlays.getLayersState();
      const rowId = state.selectedLayerId;
      if (!rowId) break;
      const canDelete = validateCommand(handle.getDoc(), { type: "removeLayer", layerId: rowId }) === null;
      if (!canDelete) break;
      scanClick(handle, (hit) => hit.action === "layersDelete");
    }
    const interactive = handle.getDoc().layers.filter(
      (layer) => layer.visible !== false && layer.detached !== true && handle.getDoc().nodes[layer.rootId]?.kind === "pipe",
    );
    expect(interactive.length).toBeGreaterThanOrEqual(1);
  });

  test("nested stack group expands/collapses and minimized window row restores and reveals", () => {
    const grouped = mount({
      doc: createLayout({
        activeLayerId: "main",
        layers: [
          {
            id: "main",
            name: "Main",
            activePaneId: "p1",
            root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "p1", title: "Alpha" }] },
          },
          {
            id: "second",
            name: "Second",
            activePaneId: "p2",
            root: { kind: "pipe", id: "root2", flowAxis: "x", children: [{ kind: "pane", id: "p2", title: "Beta" }] },
          },
        ],
      }),
    });
    grouped.controls.setMoveLinkedLayers(["main", "second"]);
    grouped.overlays.openLayers();
    scanClick(grouped, (hit) => hit.action === "layersGroup");
    const groupLayer = grouped.getDoc().layers.find((layer) => grouped.getDoc().nodes[layer.rootId]?.kind === "stack")!;
    expect(groupLayer).toBeDefined();
    const stackId = groupLayer.rootId;
    grouped.overlays.openLayers();
    expect(grouped.overlays.getLayersState().expandedStacks.has(stackId)).toBe(true);
    let text = renderText(grouped);
    expect(text).toContain("GROUP");
    expect(text).toContain("Main");
    expect(text).toContain("Second");
    scanClick(grouped, (hit) => hit.action === "layersToggleGroup" && hit.meta?.stackId === stackId);
    expect(grouped.overlays.getLayersState().expandedStacks.has(stackId)).toBe(false);
    text = renderText(grouped);
    expect(text).not.toContain("Main");
    expect(text).not.toContain("Second");
    scanClick(grouped, (hit) => hit.action === "layersToggleGroup" && hit.meta?.stackId === stackId);
    expect(renderText(grouped)).toContain("Main");

    const winHandle = mount({ doc: windowLayersDoc() });
    winHandle.overlays.openLayers();
    text = renderText(winHandle);
    expect(text).toContain("FloatWin");
    expect(text).toContain("WIN");
    expect(text).toContain("MIN");
    expect(text).not.toContain("Meta");

    winHandle.overlays.openPipeSettings("root", "tabs");
    expect(winHandle.overlays.getSettingsState().open).toBe(true);
    winHandle.overlays.openLayers();

    scanClick(winHandle, (hit) => hit.action === "layersSelect" && hit.meta?.rowId === "win");
    expect(winHandle.overlays.getLayersState().selectedLayerId).toBe("win");
    winHandle.dispatchEvent({ type: "key", key: "Enter" });
    const restored = winHandle.getDoc().layers.find((layer) => layer.id === "win")!;
    expect(resolveLayerWindow(restored)?.state).toBeUndefined();
    expect(winHandle.getDoc().activeLayerId).toBe("win");
    expect(resolveLayerWorld(restored).x).toBe(40);
    expect(winHandle.overlays.isLayersOpen()).toBe(true);
  });
});

describe("Built-in chrome overlays: help, empty hint, toast, dock", () => {
  test("help opens/closes via F1, scrolls with keys/wheel and renders sections", () => {
    const handle = mount({
      doc: settingsDoc(),
      host: {
        shortcuts: {
          list: () => [{ id: "undo", label: "Undo", keys: ["Alt+Z"] }],
          rebind: () => {},
          resetAll: () => {},
        },
      },
    });
    expect(handle.overlays.isHelpOpen()).toBe(false);
    handle.dispatchEvent({ type: "key", key: "F1" });
    expect(handle.overlays.isHelpOpen()).toBe(true);
    const text = renderText(handle);
    expect(text).toContain("Quick guide");
    expect(text).toContain("Keyboard");
    expect(text).toContain("Alt+Z");
    handle.dispatchEvent({ type: "key", key: "PageDown" });
    handle.dispatchEvent({ type: "pointer", kind: "wheel", col: 10, row: 10, deltaY: 1 });
    // Close via rendered [×] hit.
    scanClick(handle, (hit) => hit.action === "helpClose");
    expect(handle.overlays.isHelpOpen()).toBe(false);
    handle.dispatchEvent({ type: "key", key: "F1" });
    handle.dispatchEvent({ type: "key", key: "Escape" });
    expect(handle.overlays.isHelpOpen()).toBe(false);
  });

  test("empty hint appears on an empty active layer and clicking it adds a pane", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          root: { kind: "pipe", id: "root", flowAxis: "x", children: [] },
        },
      ],
    });
    const handle = mount({ doc });
    const text = renderText(handle);
    expect(text).toContain("No panes yet");
    scanClick(handle, (hit) => hit.action === "emptyHintAdd");
    const panes = Object.values(handle.getDoc().nodes).filter((node) => node.kind === "pane");
    expect(panes.length).toBe(1);
    expect(renderText(handle)).not.toContain("No panes yet");
  });

  test("toast renders bottom-right and expires with injected clock", () => {
    let time = 1000;
    const handle = mount({
      doc: settingsDoc(),
      now: () => {
        time += 1000;
        return time;
      },
    });
    handle.controls.showToast("Saved layout", 2500);
    const text = renderText(handle);
    expect(text).toContain("Saved layout");
    time += 10000;
    expect(renderText(handle)).not.toContain("Saved layout");
  });

  test("window dock restore button restores minimized window and focuses it", () => {
    const handle = mount({ doc: windowLayersDoc() });
    const text = renderText(handle);
    expect(text).toContain("FloatWin");
    expect(text).toContain("❐");
    const dock = handle.getLastRender()!.hitMap.all().find((hit) => hit.kind === "dock-restore");
    expect(dock).toBeDefined();
    const col = dock!.rect.x + 1;
    const row = dock!.rect.y;
    handle.dispatchEvent({ type: "pointer", kind: "click", col, row, button: "left" });
    const layer = handle.getDoc().layers.find((entry) => entry.id === "win")!;
    expect(resolveLayerWindow(layer)?.state).toBeUndefined();
    expect(handle.getDoc().activeLayerId).toBe("win");
  });
});


describe("Embedded pipe settings panel (Phase 2)", () => {
  function embeddedDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "p1", title: "Alpha" },
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                label: "Group",
                stripPosition: "top",
                size: "fill",
                children: [
                  { kind: "pane", id: "p2", title: "Beta" },
                  { kind: "pane", id: "p3", title: "Gamma" },
                ],
              },
            ],
          },
        },
      ],
    });
  }

  test("docks inside the target pipe above/below its strip and highlights its gear", () => {
    const handle = mount({ doc: embeddedDoc(), cols: 120, rows: 40 });
    expect(handle.overlays.openPipeSettings("root", "tabs")).toBe(true);
    let text = renderText(handle);
    expect(text).toContain("⚙ niri · Settings");
    expect(text).not.toContain("Settings: Layout settings");
    expect(text).toContain("⚙ niri");
    const result = handle.getLastRender()!;
    const all = result.hitMap.all();
    const close = all.find((hit) => hit.action === "settingsClose")!;
    const rootStrip = all.find((hit) => hit.kind === "strip-settings" && hit.pipeId === "root")!;
    expect(close.rect.y).toBeLessThan(rootStrip.rect.y);
    const gear = all.find((hit) => hit.kind === "strip-settings" && hit.pipeId === "root")!;
    expect(gear.meta?.settingsOpen).toBe(true);
    const tabIds = all
      .filter((hit) => hit.action === "settingsTab")
      .map((hit) => hit.meta?.tab);
    expect(tabIds).toEqual(["tabs", "layers", "preferences", "history", "keys", "import"]);

    // Top-strip nested pipe: panel docks below its strip.
    expect(handle.overlays.openPipeSettings("group", "tabs")).toBe(true);
    renderText(handle);
    const groupResult = handle.getLastRender()!;
    const groupClose = groupResult.hitMap.all().find((hit) => hit.action === "settingsClose")!;
    const groupStrip = groupResult.hitMap.all().find(
      (hit) => hit.kind === "strip-drag" && hit.pipeId === "group",
    )!;
    expect(groupClose.rect.y).toBeGreaterThan(groupStrip.rect.y);
  });

  test("non-root pipes hide history/keys/import and offer [Root] action", () => {
    const handle = mount({ doc: embeddedDoc(), cols: 120, rows: 40 });
    expect(handle.overlays.openPipeSettings("group", "history")).toBe(true);
    expect(handle.overlays.getSettingsState().activeTab).toBe("tabs");
    renderText(handle);
    const all = handle.getLastRender()!.hitMap.all();
    const tabIds = all
      .filter((hit) => hit.action === "settingsTab")
      .map((hit) => hit.meta?.tab);
    expect(tabIds).toEqual(["tabs", "layers", "preferences"]);
    expect(all.some((hit) => hit.action === "settingsOpenRoot")).toBe(true);
    const rootHit = all.find((hit) => hit.action === "settingsOpenRoot")!;
    const closeHit = all.find((hit) => hit.action === "settingsClose")!;
    expect(rootHit.rect.x + rootHit.rect.width).toBeLessThan(closeHit.rect.x);
    const groupText = handle.getLastRender()!.grid.toPlainText();
    expect(groupText).not.toContain("Settings: Layout settings");
    scanClick(handle, (hit) => hit.action === "settingsOpenRoot");
    expect(handle.overlays.getSettingsState().pipeId).toBe("root");
    renderText(handle);
    const rootTabs = handle.getLastRender()!.hitMap
      .all()
      .filter((hit) => hit.action === "settingsTab")
      .map((hit) => hit.meta?.tab);
    expect(rootTabs).toContain("history");
  });

  test("lazy tabs tree expands/collapses branches and paginates with Load more", () => {
    const handle = mount({ doc: embeddedDoc(), cols: 120, rows: 40 });
    handle.overlays.openPipeSettings("root", "tabs");
    let text = renderText(handle);
    expect(text).toContain("Beta");
    expect(text).toContain("Gamma");
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTreeToggle" &&
        hit.meta?.scope === "tabs" &&
        (hit.meta?.id === "group" || hit.meta?.rowKey === "node:group"),
    );
    renderText(handle);
    expect(
      handle
        .getLastRender()!
        .hitMap.all()
        .some((hit) => hit.action === "settingsNodeFocus" && hit.meta?.nodeId === "p2"),
    ).toBe(false);
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTreeToggle" &&
        hit.meta?.scope === "tabs" &&
        (hit.meta?.id === "group" || hit.meta?.rowKey === "node:group"),
    );
    renderText(handle);
    expect(
      handle
        .getLastRender()!
        .hitMap.all()
        .some((hit) => hit.action === "settingsNodeFocus" && hit.meta?.nodeId === "p2"),
    ).toBe(true);

    // Pagination: >60 children expose a Load more row on the scrolled tail.
    const children = Array.from({ length: 65 }, (_, index) => ({
      kind: "pane" as const,
      id: `p${index}`,
      title: `Pane${index}`,
    }));
    const bigDoc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p0",
          root: { kind: "pipe", id: "bigroot", flowAxis: "x", label: "big", children },
        },
      ],
    });
    const big = mount({ doc: bigDoc, cols: 120, rows: 90 });
    big.overlays.openPipeSettings("bigroot", "tabs");
    big.dispatchEvent({ type: "key", key: "End" });
    big.render();
    expect(big.getLastRender()!.hitMap.all().some((hit) => hit.action === "settingsTreeLoadMore")).toBe(true);
    scanClick(big, (hit) => hit.action === "settingsTreeLoadMore");
    const state = big.overlays.getSettingsState();
    expect(state.tabsPageLimit).toBeGreaterThan(60);
    // Pure row builder also reports load more at the default page size.
    const pureState = createSettingsOverlayState();
    pureState.open = true;
    pureState.pipeId = "bigroot";
    pureState.activeTab = "tabs";
    const rows = buildSettingsRows(bigDoc, pureState);
    expect(rows.some((row) => row.action === "settingsTreeLoadMore")).toBe(true);
  });

  test("pipe-scoped layers tab manages stacks/items strictly inside the target pipe", () => {
    const base = embeddedDoc();
    const withStack = applyCommands(base, [
      {
        type: "insertStackItem",
        stackId: (() => {
          const group = base.nodes.group;
          if (group?.kind !== "pipe") throw new Error("missing group");
          return "stack-in-group";
        })(),
        item: { id: "si1", nodeId: "sp1", name: "LayerItem" },
        nodes: { sp1: createPane({ id: "sp1", title: "StackPane" }) },
      },
    ]).doc;
    void withStack;
    // Insert a real stack first, then an item inside it.
    const stacked = applyCommands(base, [
      {
        type: "insertStack",
        parentId: "group",
        stack: createStack("stack-in-group", []),
      },
      {
        type: "insertStackItem",
        stackId: "stack-in-group",
        item: { id: "si1", nodeId: "sp1", name: "LayerItem" },
        nodes: { sp1: createPane({ id: "sp1", title: "StackPane" }) },
      },
    ]).doc;
    const handle = mount({ doc: stacked, cols: 140, rows: 60 });
    expect(handle.overlays.openPipeSettings("group", "layers")).toBe(true);
    let text = renderText(handle);
    expect(text).toContain("LayerItem");
    const all = handle.getLastRender()!.hitMap.all();
    expect(all.some((hit) => hit.meta?.nodeId === "p1" || hit.meta?.paneId === "p1")).toBe(false);
    const actions = new Set(all.map((hit) => hit.action));
    for (const action of [
      "settingsLayerEye",
      "settingsLayerLock",
      "settingsLayerFollow",
      "settingsLayerOpacityDec",
      "settingsLayerOpacityInc",
      "settingsLayerReorderDown",
      "settingsLayerRemove",
    ]) {
      expect(actions.has(action)).toBe(true);
    }
    scanClick(handle, (hit) => hit.action === "settingsLayerEye");
    const stack = handle.getDoc().nodes["stack-in-group"];
    expect(stack?.kind === "stack" ? stack.items[0]?.visible : undefined).toBe(false);
    scanClick(handle, (hit) => hit.action === "settingsLayerOpacityDec");
    const stackAfter = handle.getDoc().nodes["stack-in-group"];
    expect(stackAfter?.kind === "stack" ? stackAfter.items[0]?.opacity : undefined).toBe(0.9);
    // Shared layer-manager scope adds stack items & overlay stacks inside the pipe.
    expect(actions.has("settingsLayerAddItem")).toBe(true);
    expect(actions.has("settingsLayerAttachOverlay")).toBe(true);
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsLayerAddItem" &&
        hit.meta?.stackId === "stack-in-group",
    );
    const withItem = handle.getDoc().nodes["stack-in-group"];
    expect(withItem?.kind === "stack" ? withItem.items.length : 0).toBe(2);
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsLayerAttachOverlay" &&
        (hit.meta?.paneId === "p2" || hit.meta?.nodeId === "p2"),
    );
    const paneWithOverlay = handle.getDoc().nodes.p2;
    expect(paneWithOverlay?.kind === "pane" && typeof paneWithOverlay.stackId === "string").toBe(true);
    scanClick(handle, (hit) => hit.action === "settingsLayersAddStack");
    const group = handle.getDoc().nodes.group;
    expect(group?.kind === "pipe" ? group.children.some((id) => handle.getDoc().nodes[id]?.kind === "stack") : false).toBe(true);
  });

  test("flowAxis row toggles x/y non-inherited on root and nested pipes", () => {
    const handle = mount({ doc: embeddedDoc(), cols: 140, rows: 120 });
    handle.overlays.openPipeSettings("root", "preferences");
    let text = renderText(handle);
    expect(text).toContain("Direction: Horizontal");
    let hits = handle.getLastRender()!.hitMap.all();
    expect(
      hits.some(
        (hit) =>
          hit.action === "settingsTraitReset" && hit.meta?.trait === "flowAxis",
      ),
    ).toBe(false);
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsFlowAxis" && hit.meta?.pipeId === "root",
    );
    expect((handle.getDoc().nodes.root as { flowAxis?: string }).flowAxis).toBe("y");
    text = renderText(handle);
    expect(text).toContain("Direction: Vertical");

    handle.overlays.openPipeSettings("group", "preferences");
    text = renderText(handle);
    // Embedded nested pipe starts y and is not inherited from root.
    expect(text).toContain("Direction: Vertical");
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsFlowAxis" && hit.meta?.pipeId === "group",
    );
    expect((handle.getDoc().nodes.group as { flowAxis?: string }).flowAxis).toBe("x");
    expect((handle.getDoc().nodes.root as { flowAxis?: string }).flowAxis).toBe("y");
    hits = handle.getLastRender()!.hitMap.all();
    expect(
      hits.some(
        (hit) =>
          hit.action === "settingsTraitReset" && hit.meta?.trait === "flowAxis",
      ),
    ).toBe(false);
  });

  test("fillMinLength trait editing, null/None reset and equalize button work in TUI preferences", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [
              { kind: "pane", id: "p1", title: "Alpha", size: 200 },
              { kind: "pane", id: "p2", title: "Beta" },
            ],
          },
        },
      ],
    });
    const handle = mount({ doc, cols: 120, rows: 90 });
    handle.overlays.openPipeSettings("root", "preferences");
    const initialText = renderText(handle);
    expect(initialText).toContain("Fill min length");
    expect(initialText).toContain("33% (≈3)");

    scanClick(
      handle,
      (hit) => hit.action === "settingsTrait" && hit.meta?.trait === "fillMinLength",
    );
    expect(handle.overlays.getSettingsState().editingField?.id).toBe(
      "trait:root:fillMinLength",
    );
    handle.dispatchEvent({ type: "text", text: "25%" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect((handle.getDoc().nodes.root as { fillMinLength?: unknown }).fillMinLength).toBe("25%");
    expect(renderText(handle)).toContain("25% (≈4)");

    // Typing "none" sets explicit null (always split); the reset button clears to inherit.
    scanClick(
      handle,
      (hit) => hit.action === "settingsTrait" && hit.meta?.trait === "fillMinLength",
    );
    handle.overlays.getSettingsState().editingField!.buffer = "";
    handle.dispatchEvent({ type: "text", text: "none" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    expect((handle.getDoc().nodes.root as { fillMinLength?: unknown }).fillMinLength).toBeNull();
    expect(renderText(handle)).toContain("None");
    scanClick(
      handle,
      (hit) =>
        hit.action === "settingsTraitReset" && hit.meta?.trait === "fillMinLength",
    );
    expect(
      (handle.getDoc().nodes.root as { fillMinLength?: unknown }).fillMinLength,
    ).toBeUndefined();

    // Equalize is enabled while a direct child has an explicit size; one click clears it.
    expect(
      handle.getLastRender()!.hitMap.all().some((hit) => hit.action === "settingsEqualizePipe"),
    ).toBe(true);
    scanClick(handle, (hit) => hit.action === "settingsEqualizePipe");
    expect((handle.getDoc().nodes.p1 as { size?: unknown }).size).toBeUndefined();
  });

  test("root preferences include Label/Color + 17 traits + host prefs and non-root inherits", () => {
    const handle = mount({ doc: embeddedDoc(), cols: 140, rows: 120 });
    handle.overlays.openPipeSettings("root", "preferences");
    const text = renderText(handle);
    expect(text).toContain("Group name");
    expect(text).toContain("Group color: ■ auto");
    // Group name is editable but never carries a stray reset icon.
    const prefHits = handle.getLastRender()!.hitMap.all();
    expect(
      prefHits.some(
        (hit) =>
          hit.action === "settingsPipeMetaReset" && hit.meta?.field === "label",
      ),
    ).toBe(false);
    expect(text).toContain("Flow:");
    expect(text).toContain("Input priority:");
    expect(text).toContain("Theme");
    expect(text).toContain("Drag preview");
    expect(text).toContain("Flush");
    expect(text).toContain("Reset all");
    expect(text).not.toContain("— traits —");
    // Non-root shows inherit(...) when trait omitted.
    handle.overlays.openPipeSettings("group", "preferences");
    const childText = renderText(handle);
    expect(childText).toContain("inherit (");

    // Explicit color shows a colored swatch + explicit value with reset; label keeps no stray reset.
    const coloredDoc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "CustomName",
            color: "#4aa8ff",
            children: [{ kind: "pane", id: "p1", title: "Alpha" }],
          },
        },
      ],
    });
    const colored = mount({ doc: coloredDoc, cols: 140, rows: 90 });
    colored.overlays.openPipeSettings("root", "preferences");
    const coloredText = renderText(colored);
    expect(coloredText).toContain("Group color: ■ #4aa8ff");
    const coloredHits = colored.getLastRender()!.hitMap.all();
    expect(
      coloredHits.some(
        (hit) =>
          hit.action === "settingsPipeMetaReset" && hit.meta?.field === "color",
      ),
    ).toBe(true);
    expect(
      coloredHits.some(
        (hit) =>
          hit.action === "settingsPipeMetaReset" && hit.meta?.field === "label",
      ),
    ).toBe(false);
  });
});

describe("Phase C settings LayoutDoc sub-render", () => {
  test("embedded settings panel renders a real protected settings LayoutDoc with tab/pane hits", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "p1", title: "Alpha" },
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                label: "Group",
                children: [{ kind: "pane", id: "p2", title: "Beta" }],
              },
            ],
          },
        },
      ],
    });
    const handle = mount({ doc, cols: 120, rows: 40 });
    handle.overlays.openPipeSettings("root", "preferences");
    const docBefore = JSON.stringify(handle.getDoc());
    handle.render();
    const all = handle.getLastRender()!.hitMap.all();
    const tabHits = all.filter((hit) => hit.action === "settingsTab");
    expect(tabHits.map((hit) => hit.meta?.tab)).toEqual([
      "tabs",
      "layers",
      "preferences",
      "history",
      "keys",
      "import",
    ]);
    expect(tabHits.every((hit) => hit.meta?.overlay === "settings")).toBe(true);
    expect(tabHits.every((hit) => hit.meta?.subDoc === true)).toBe(true);
    // Active tab pane body comes from the real `_settings:<tab>` LayoutDoc node.
    expect(
      all.some(
        (hit) =>
          hit.kind === "pane-body" && hit.paneId === "_settings:preferences",
      ),
    ).toBe(true);
    // Protected settings panes have no close buttons; the settings pipe has no add button.
    expect(
      all.some(
        (hit) =>
          (hit.kind === "pane-close" || hit.kind === "strip-tab-close") &&
          String(hit.paneId ?? hit.nodeId ?? "").startsWith("_settings"),
      ),
    ).toBe(false);
    expect(all.some((hit) => hit.kind === "strip-add" && hit.pipeId === "_settings")).toBe(false);
    const text = handle.getLastRender()!.grid.toPlainText();
    expect(text).toContain("[tabs] [layers] [preferences] [history] [keys] [import json]");

    // Clicking a settings strip tab switches the active pane; the outer doc is untouched.
    scanClick(handle, (hit) => hit.action === "settingsTab" && hit.meta?.tab === "keys");
    handle.render();
    const after = handle.getLastRender()!.hitMap.all();
    expect(
      after.some((hit) => hit.kind === "pane-body" && hit.paneId === "_settings:keys"),
    ).toBe(true);
    expect(JSON.stringify(handle.getDoc())).toBe(docBefore);
  });
});

describe("Global layers panel lazy tree + HUD drag", () => {
  function treeDoc(): LayoutDoc {
    return createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          name: "Main",
          activePaneId: "p1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "p1", title: "Alpha" },
              {
                kind: "pipe",
                id: "group",
                flowAxis: "y",
                label: "Group",
                children: [{ kind: "pane", id: "p2", title: "Beta" }],
              },
            ],
          },
        },
      ],
    });
  }

  test("expands layer → pipe → pane lazily and search filters", () => {
    const handle = mount({ doc: treeDoc(), cols: 120, rows: 40 });
    handle.overlays.openLayers();
    let text = renderText(handle);
    expect(text).toContain("Main");
    expect(
      handle
        .getLastRender()!
        .hitMap.all()
        .some((hit) => hit.action === "layersSelect" && hit.meta?.nodeId === "p1"),
    ).toBe(false);
    scanClick(
      handle,
      (hit) =>
        hit.action === "layersToggleNode" &&
        (hit.meta?.layerId === "main" || hit.meta?.treeKey === "layer:main"),
    );
    scanClick(
      handle,
      (hit) =>
        hit.action === "layersToggleNode" &&
        hit.meta?.treeKey === "node:root",
    );
    text = renderText(handle);
    expect(
      handle
        .getLastRender()!
        .hitMap.all()
        .some((hit) => hit.action === "layersSelect" && hit.meta?.nodeId === "p1"),
    ).toBe(true);
    expect(text).toContain("Group");
    // Nested pipe row has settings + open + close actions.
    const all = handle.getLastRender()!.hitMap.all();
    expect(all.some((hit) => hit.action === "layersOpenPipeSettings")).toBe(true);
    expect(all.some((hit) => hit.action === "layersOpenNode")).toBe(true);
    // Child row actions are cleanly right-aligned with 1-cell gaps, not jammed
    // before the node name.
    expect(text).toContain("[⚙] [Open] [×]");
    expect(text).not.toContain("▸[⚙]");
    // Layer row control icons have 1-cell spaces between them and separate hit
    // targets.
    const layerRow = text.split("\n").find((line) => line.includes("Main") && line.includes("ACTIVE"));
    expect(layerRow).toContain("▾ ●");
    const eyeHit = all.find(
      (hit) => hit.action === "layersEye" && hit.meta?.rowId === "main",
    )!;
    const lockHit = all.find(
      (hit) => hit.action === "layersLock" && hit.meta?.rowId === "main",
    )!;
    const followHit = all.find(
      (hit) => hit.action === "layersFollow" && hit.meta?.rowId === "main",
    )!;
    expect(lockHit.rect.x).toBeGreaterThanOrEqual(eyeHit.rect.x + eyeHit.rect.width + 1);
    expect(followHit.rect.x).toBeGreaterThanOrEqual(lockHit.rect.x + lockHit.rect.width + 1);
    // Pane-style title bar is filled and separated by a horizontal divider.
    const panelText = handle.getLastRender()!.grid.toPlainText();
    expect(panelText).toMatch(/─{8,}/);
    // Search filter
    handle.dispatchEvent({ type: "key", key: "/" });
    handle.dispatchEvent({ type: "text", text: "Beta" });
    handle.dispatchEvent({ type: "key", key: "Enter" });
    text = renderText(handle);
    expect(text).toContain("Beta");
    expect(
      handle
        .getLastRender()!
        .hitMap.all()
        .some((hit) => hit.action === "layersSelect" && hit.meta?.nodeId === "p1"),
    ).toBe(false);
  });

  test("dragging the title bar moves only the floating HUD and clamps to viewport", () => {
    const handle = mount({ doc: treeDoc(), cols: 100, rows: 40 });
    handle.overlays.openLayers();
    handle.render();
    const beforeDoc = JSON.stringify(handle.getDoc());
    const beforeClose = handle.getLastRender()!.hitMap
      .all()
      .find((hit) => hit.action === "layersClose")!;
    const dragHit = handle.getLastRender()!.hitMap
      .all()
      .find((hit) => hit.action === "layersDragTitle")!;
    const cx = dragHit.rect.x + Math.floor(dragHit.rect.width / 2);
    const cy = dragHit.rect.y;
    handle.dispatchEvent({ type: "pointer", kind: "down", col: cx, row: cy, button: "left" });
    handle.dispatchEvent({ type: "pointer", kind: "move", col: cx + 3, row: cy - 2, button: "left" });
    handle.dispatchEvent({ type: "pointer", kind: "up", col: cx + 3, row: cy - 2, button: "left" });
    const state = handle.overlays.getLayersState();
    expect(state.offsetX).toBe(3);
    expect(state.offsetY).toBe(-2);
    expect(JSON.stringify(handle.getDoc())).toBe(beforeDoc);
    handle.render();
    const afterClose = handle.getLastRender()!.hitMap
      .all()
      .find((hit) => hit.action === "layersClose")!;
    expect(afterClose.rect.x).toBe(beforeClose.rect.x + 3);
    expect(afterClose.rect.y).toBe(beforeClose.rect.y - 2);

    // Extreme drag clamps to viewport bounds.
    const drag2 = handle.getLastRender()!.hitMap
      .all()
      .find((hit) => hit.action === "layersDragTitle")!;
    const x2 = drag2.rect.x + Math.floor(drag2.rect.width / 2);
    const y2 = drag2.rect.y;
    handle.dispatchEvent({ type: "pointer", kind: "down", col: x2, row: y2, button: "left" });
    handle.dispatchEvent({ type: "pointer", kind: "move", col: x2 + 1000, row: y2 + 1000, button: "left" });
    handle.dispatchEvent({ type: "pointer", kind: "up", col: x2 + 1000, row: y2 + 1000, button: "left" });
    const clamped = handle.overlays.getLayersState();
    expect(clamped.offsetX).toBeLessThan(1000);
    expect(clamped.offsetY).toBeLessThan(1000);
    handle.render();
    const boxClose = handle.getLastRender()!.hitMap
      .all()
      .find((hit) => hit.action === "layersClose")!;
    expect(boxClose.rect.x).toBeGreaterThanOrEqual(0);
    expect(boxClose.rect.y).toBeGreaterThanOrEqual(0);
    expect(boxClose.rect.x + boxClose.rect.width).toBeLessThanOrEqual(100);
    expect(boxClose.rect.y + boxClose.rect.height).toBeLessThanOrEqual(40);
    expect(JSON.stringify(handle.getDoc())).toBe(beforeDoc);
  });
});
