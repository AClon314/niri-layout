import { describe, expect, test } from "bun:test";
import {
  DEFAULT_MODIFIER,
  MODIFIER_OPTIONS,
  MODIFIER_STORAGE_KEY,
  isModifierOption,
  loadModifierPreference,
  normalizeModifier,
  saveModifierPreference,
  type ModifierStorage,
} from "../src/modifier.ts";

function memoryStorage(initial?: string): ModifierStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  if (initial !== undefined) values.set(MODIFIER_STORAGE_KEY, initial);
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  };
}

describe("demo modifier preference pure helpers", () => {
  test("options/default and validation are stable", () => {
    expect(MODIFIER_OPTIONS).toEqual(["Alt", "Control", "Meta"]);
    expect(DEFAULT_MODIFIER).toBe("Alt");
    expect(MODIFIER_STORAGE_KEY).toBe("niri-layout-demo/modifier");
    expect(isModifierOption("Alt")).toBe(true);
    expect(isModifierOption("Control")).toBe(true);
    expect(isModifierOption("Meta")).toBe(true);
    expect(isModifierOption("Shift")).toBe(false);
    expect(isModifierOption(null)).toBe(false);
    expect(isModifierOption(undefined)).toBe(false);
    expect(normalizeModifier("Meta")).toBe("Meta");
    expect(normalizeModifier("Shift")).toBe("Alt");
    expect(normalizeModifier(42)).toBe("Alt");
  });

  test("load: missing/invalid/unreadable fall back to Alt; valid values load", () => {
    expect(loadModifierPreference(null)).toBe("Alt");
    expect(loadModifierPreference(memoryStorage())).toBe("Alt");
    expect(loadModifierPreference(memoryStorage("Shift"))).toBe("Alt");
    expect(loadModifierPreference(memoryStorage(""))).toBe("Alt");
    expect(loadModifierPreference(memoryStorage("Control"))).toBe("Control");
    expect(loadModifierPreference(memoryStorage("Meta"))).toBe("Meta");
    const throwing: ModifierStorage = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    expect(loadModifierPreference(throwing)).toBe("Alt");
    expect(() => saveModifierPreference("Meta", throwing)).not.toThrow();
    expect(saveModifierPreference("Meta", throwing)).toBe("Meta");
  });

  test("save writes canonical values and returns normalized result", () => {
    const storage = memoryStorage();
    expect(saveModifierPreference("Control", storage)).toBe("Control");
    expect(storage.values.get(MODIFIER_STORAGE_KEY)).toBe("Control");
    expect(loadModifierPreference(storage)).toBe("Control");
    expect(saveModifierPreference("bogus", storage)).toBe("Alt");
    expect(storage.values.get(MODIFIER_STORAGE_KEY)).toBe("Alt");
    expect(saveModifierPreference("Alt", null)).toBe("Alt");
  });
});
