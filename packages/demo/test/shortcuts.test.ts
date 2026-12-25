import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createShortcutManager,
  parseShortcutSettings,
  type ShortcutDefinition,
} from "../src/shortcuts.ts";

const STORAGE_KEY = "niri-layout-demo/shortcuts";

interface MemoryStorage {
  values: Map<string, string>;
  writes: string[];
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(initial?: Record<string, string[]>): MemoryStorage {
  const values = new Map<string, string>();
  if (initial) values.set(STORAGE_KEY, JSON.stringify(initial));
  return {
    values,
    writes: [],
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      this.writes.push(`set:${key}`);
      values.set(key, value);
    },
    removeItem(key) {
      this.writes.push(`remove:${key}`);
      values.delete(key);
    },
  };
}

function installWindow(storage: MemoryStorage): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { localStorage: storage },
  });
}

const DEFINITIONS: readonly ShortcutDefinition[] = [
  { id: "add-pane", title: "Add pane", category: "Panes", defaultKeys: ["Alt+T"] },
  { id: "close-pane", title: "Close pane", category: "Panes", defaultKeys: ["Alt+Q"] },
  { id: "copy", title: "Copy", category: "Json", defaultKeys: [] },
  { id: "help", title: "Help", category: "Help", defaultKeys: ["F1"] },
];

const originalWindow = (globalThis as { window?: unknown }).window;

beforeEach(() => {
  installWindow(memoryStorage());
});

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  }
});

describe("demo shortcut manager import/export", () => {
  test("exportKeys returns the full effective map in definition order with copies", () => {
    const manager = createShortcutManager(DEFINITIONS);
    expect(manager.exportKeys()).toEqual({
      "add-pane": ["Alt+T"],
      "close-pane": ["Alt+Q"],
      copy: [],
      help: ["F1"],
    });
    expect(Object.keys(manager.exportKeys())).toEqual(["add-pane", "close-pane", "copy", "help"]);

    const exported = manager.exportKeys();
    exported["add-pane"]!.push("Mod+K");
    expect(manager.exportKeys()["add-pane"]).toEqual(["Alt+T"]);

    manager.setKeys("add-pane", ["Mod+Alt+N"]);
    manager.setKeys("help", []);
    expect(manager.exportKeys()).toEqual({
      "add-pane": ["Mod+Alt+N"],
      "close-pane": ["Alt+Q"],
      copy: [],
      help: [],
    });
    expect(manager.exportOverrides()).toEqual({
      "add-pane": ["Mod+Alt+N"],
      help: [],
    });
  });

  test("replaceAll normalizes, clears empty arrays, ignores unknown ids and resets missing/non-array entries", () => {
    const storage = memoryStorage();
    installWindow(storage);
    const manager = createShortcutManager(DEFINITIONS);
    let emits = 0;
    manager.onChange(() => emits++);
    storage.writes.length = 0;

    manager.replaceAll({
      "add-pane": ["ctrl+shift+x", 7, null],
      "close-pane": [],
      help: "not-an-array",
      unknown: ["Mod+Z"],
    });

    expect(emits).toBe(1);
    expect(storage.writes).toEqual([`set:${STORAGE_KEY}`]);
    expect(manager.exportKeys()).toEqual({
      "add-pane": ["Mod+Shift+X"],
      "close-pane": [],
      copy: [],
      help: ["F1"],
    });
    expect(JSON.parse(storage.values.get(STORAGE_KEY)!)).toEqual({
      "add-pane": ["Mod+Shift+X"],
      "close-pane": [],
    });

    // Missing known ids reset to defaults; the import still saves/emits once.
    storage.writes.length = 0;
    manager.replaceAll({ "add-pane": ["alt+k"] });
    expect(emits).toBe(2);
    expect(storage.writes).toEqual([`set:${STORAGE_KEY}`]);
    expect(manager.exportKeys()).toEqual({
      "add-pane": ["Alt+K"],
      "close-pane": ["Alt+Q"],
      copy: [],
      help: ["F1"],
    });
    expect(JSON.parse(storage.values.get(STORAGE_KEY)!)).toEqual({
      "add-pane": ["Alt+K"],
    });

    // Resetting every action back to default removes the overrides key.
    storage.writes.length = 0;
    manager.replaceAll({});
    expect(emits).toBe(3);
    expect(storage.writes).toEqual([`remove:${STORAGE_KEY}`]);
    expect(storage.values.has(STORAGE_KEY)).toBe(false);
  });

  test("storage round-trips full effective keys including cleared actions", () => {
    const storage = memoryStorage();
    installWindow(storage);
    const first = createShortcutManager(DEFINITIONS);
    first.replaceAll({
      "add-pane": ["mod+alt+n"],
      "close-pane": [],
      help: ["alt+h"],
      copy: [],
    });

    const second = createShortcutManager(DEFINITIONS);
    expect(second.exportKeys()).toEqual({
      "add-pane": ["Mod+Alt+N"],
      "close-pane": [],
      copy: [],
      help: ["Alt+H"],
    });

    // Unknown stored ids and non-array values are ignored on load.
    storage.values.set(
      STORAGE_KEY,
      JSON.stringify({ "add-pane": "Alt+T", help: ["shift+F1"], ghost: ["Alt+G"] }),
    );
    const third = createShortcutManager(DEFINITIONS);
    expect(third.exportKeys()).toEqual({
      "add-pane": ["Alt+T"],
      "close-pane": ["Alt+Q"],
      copy: [],
      help: ["Shift+F1"],
    });
  });

  test("existing setKeys/reset/conflicts/match continue to behave normally", () => {
    const storage = memoryStorage();
    installWindow(storage);
    const manager = createShortcutManager(DEFINITIONS);
    const changes: number[] = [];
    manager.onChange(() => changes.push(changes.length + 1));
    storage.writes.length = 0;

    manager.setKeys("add-pane", ["Alt+Q"]);
    expect(manager.exportKeys()["add-pane"]).toEqual(["Alt+Q"]);
    expect(manager.conflicts()).toEqual([{ combo: "Alt+Q", actionIds: ["add-pane", "close-pane"] }]);
    expect(storage.writes).toEqual([`set:${STORAGE_KEY}`]);
    expect(changes).toEqual([1]);

    manager.reset("add-pane");
    expect(manager.exportKeys()["add-pane"]).toEqual(["Alt+T"]);
    expect(manager.conflicts()).toEqual([]);
    expect(changes).toEqual([1, 2]);

    const event = {
      repeat: false,
      key: "q",
      ctrlKey: false,
      metaKey: false,
      altKey: true,
      shiftKey: false,
    } as KeyboardEvent;
    expect(manager.match(event)).toBe("close-pane");
  });

  test("parseShortcutSettings accepts only plain objects", () => {
    const value = { "add-pane": ["Alt+T"] };
    expect(parseShortcutSettings(value)).toBe(value);
    expect(parseShortcutSettings(Object.create(null))).toEqual({});
    expect(parseShortcutSettings(null)).toBeNull();
    expect(parseShortcutSettings(undefined)).toBeNull();
    expect(parseShortcutSettings([])).toBeNull();
    expect(parseShortcutSettings("keys")).toBeNull();
    expect(parseShortcutSettings(42)).toBeNull();
    expect(parseShortcutSettings(new Date())).toBeNull();
  });
});
