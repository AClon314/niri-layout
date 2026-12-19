import { afterEach, describe, expect, test } from "bun:test";
import {
  applyFloatingCommands,
  createFloatingDoc,
  emptyFloatingDoc,
  nextFloatingWindowId,
  serializeFloatingDoc,
  validateFloatingDoc,
} from "@niri-layout/floating";
import { createLayout } from "@niri-layout/core";
import {
  FLOATING_STORAGE_KEY,
  bootFloatingDoc,
  demoFloatingCommands,
  floatingWindowSummary,
  orphanWindowCommands,
  restoreWorkspace,
} from "../src/floatingDemo.ts";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else (globalThis as { window?: unknown }).window = originalWindow;
});

function installFloatingStorage(getItem: () => string | null): void {
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem(key: string) {
        return key === FLOATING_STORAGE_KEY ? getItem() : null;
      },
      setItem() {
        // no-op for boot tests
      },
    },
  };
}

describe("floating demo boot", () => {
  test("a fresh workspace starts with no sample floating windows", () => {
    installFloatingStorage(() => null);
    const boot = bootFloatingDoc();
    expect(boot.restored).toBe(false);
    expect(boot.errors).toEqual([]);
    expect(boot.doc.windows).toEqual([]);
    expect(boot.doc.focusedId).toBeNull();
    expect(boot.doc).toEqual(emptyFloatingDoc());
  });

  test("unavailable or corrupt storage falls back to the empty floating doc", () => {
    installFloatingStorage(() => {
      throw new Error("blocked");
    });
    expect(bootFloatingDoc().doc).toEqual(emptyFloatingDoc());

    installFloatingStorage(() => "{not json");
    const broken = bootFloatingDoc();
    expect(broken.restored).toBe(false);
    expect(broken.doc).toEqual(emptyFloatingDoc());
    expect(broken.errors.some((error) => error.startsWith("parse:"))).toBe(true);
  });

  test("restores saved user windows with minimized state and focus intact", () => {
    const saved = createFloatingDoc(
      [
        {
          id: "saved-notes",
          title: "notes",
          bounds: { x: 10, y: 20, width: 300, height: 200 },
          state: "minimized",
        },
        {
          id: "saved-graph",
          title: "graph",
          paneType: "graph",
          bounds: { x: 40, y: 60, width: 320, height: 220 },
        },
      ],
      { focusedId: "saved-graph" },
    );
    installFloatingStorage(() => serializeFloatingDoc(saved));
    const boot = bootFloatingDoc();
    expect(boot.restored).toBe(true);
    expect(boot.errors).toEqual([]);
    expect(boot.doc).toEqual(saved);
    expect(boot.doc.windows.map((window) => window.id)).toEqual(["saved-notes", "saved-graph"]);
    expect(boot.doc.windows[0]?.state).toBe("minimized");
    expect(boot.doc.focusedId).toBe("saved-graph");
  });
});

describe("explicit floating demo samples", () => {
  test("sample commands load a valid pair that does not disturb user float numbering", () => {
    const commands = demoFloatingCommands(emptyFloatingDoc());
    expect(commands).toHaveLength(2);
    const loaded = applyFloatingCommands(emptyFloatingDoc(), commands).doc;
    expect(validateFloatingDoc(loaded)).toEqual({ ok: true, errors: [] });
    expect(loaded.windows.map((window) => window.paneType)).toEqual(["graph", "list"]);
    expect(loaded.windows.every((window) => window.paneRef === undefined)).toBe(true);
    expect(loaded.focusedId).toBe(loaded.windows[1]!.id);
    // User-floated panes start at the same next id as on an empty layer.
    expect(nextFloatingWindowId(loaded)).toBe(nextFloatingWindowId(emptyFloatingDoc()));
    expect(nextFloatingWindowId(loaded)).not.toBe(loaded.windows[0]?.id);
    expect(demoFloatingCommands(loaded)).toEqual([]);
  });

  test("demo commands append only missing samples without touching user windows", () => {
    const demo = applyFloatingCommands(
      emptyFloatingDoc(),
      demoFloatingCommands(emptyFloatingDoc()),
    ).doc;
    const userWindow = {
      id: nextFloatingWindowId(emptyFloatingDoc()),
      title: "user",
      bounds: { x: 0, y: 0, width: 240, height: 180 },
    };
    const userDoc = applyFloatingCommands(emptyFloatingDoc(), [
      { type: "add-window", window: userWindow },
    ]).doc;
    const merged = applyFloatingCommands(userDoc, demoFloatingCommands(userDoc)).doc;
    expect(merged.windows).toHaveLength(3);
    expect(merged.windows[0]).toEqual(userDoc.windows[0]);
    expect(merged.windows.slice(1).map((window) => window.id)).toEqual(
      demo.windows.map((window) => window.id),
    );
    expect(merged.focusedId).toBe(demo.focusedId);
    expect(demoFloatingCommands(merged)).toEqual([]);
  });

  test("summary reports total, minimized count and focus for toolbar discovery", () => {
    const doc = createFloatingDoc(
      [
        {
          id: "a",
          bounds: { x: 0, y: 0, width: 200, height: 150 },
          state: "minimized",
        },
        {
          id: "b",
          bounds: { x: 20, y: 20, width: 200, height: 150 },
        },
      ],
      { focusedId: "b" },
    );
    expect(floatingWindowSummary(doc)).toEqual({
      total: 2,
      minimized: 1,
      focusedId: "b",
    });
    expect(floatingWindowSummary(emptyFloatingDoc())).toEqual({
      total: 0,
      minimized: 0,
      focusedId: null,
    });
  });
});

describe("restoreWorkspace ownership", () => {
  test("keeps owned detached layers, reattaches orphans and drops stale windows", () => {
    const layout = createLayout({
      activeLayerId: "workbench",
      layers: [
        {
          id: "workbench",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
        {
          id: "carrier-layer",
          activePaneId: "b",
          detached: true,
          root: {
            kind: "pipe",
            id: "carrier-root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "b", title: "B" }],
          },
        },
        {
          id: "orphan-layer",
          activePaneId: "c",
          detached: true,
          root: {
            kind: "pipe",
            id: "orphan-root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "c", title: "C" }],
          },
        },
      ],
    });
    const floating = createFloatingDoc(
      [
        {
          id: "owned-window",
          title: "floating B",
          paneRef: { layerId: "carrier-layer" },
          bounds: { x: 0, y: 0, width: 320, height: 220 },
        },
        {
          id: "stale-window",
          title: "stale owner",
          paneRef: { layerId: "workbench" },
          bounds: { x: 20, y: 20, width: 320, height: 220 },
        },
        {
          id: "standalone-window",
          title: "standalone sample",
          paneType: "list",
          bounds: { x: 40, y: 40, width: 320, height: 220 },
        },
      ],
      { focusedId: "stale-window" },
    );

    expect(
      orphanWindowCommands(layout, floating).map((command) =>
        command.type === "remove-window" ? command.windowId : command.type,
      ),
    ).toEqual(["stale-window"]);

    const restored = restoreWorkspace(layout, floating);
    expect(restored.reattachedLayers).toBe(1);
    expect(restored.doc.layers.find((layer) => layer.id === "carrier-layer")?.detached).toBe(true);
    expect(restored.doc.layers.find((layer) => layer.id === "orphan-layer")?.detached).toBeUndefined();
    expect(restored.floating.windows.map((window) => window.id)).toEqual([
      "owned-window",
      "standalone-window",
    ]);
    expect(restored.floating.focusedId).toBe("standalone-window");
  });
});
