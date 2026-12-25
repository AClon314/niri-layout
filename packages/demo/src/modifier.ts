/**
 * Host-only standalone modifier preference for Mod+ pointer gestures.
 *
 * The value never enters `LayoutDoc`/JSON/undo history: it is a per-browser
 * runtime preference stored under its own localStorage key and applied to all
 * live layout mounts. Missing/invalid storage falls back to Alt.
 */
import type { LayoutModifier } from "@niri-layout/core";

export const MODIFIER_STORAGE_KEY = "niri-layout-demo/modifier";
export const DEFAULT_MODIFIER: LayoutModifier = "Alt";
export const MODIFIER_OPTIONS: readonly LayoutModifier[] = ["Alt", "Control", "Meta"];

export interface ModifierStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isModifierOption(value: unknown): value is LayoutModifier {
  return value === "Alt" || value === "Control" || value === "Meta";
}

export function normalizeModifier(value: unknown): LayoutModifier {
  return isModifierOption(value) ? value : DEFAULT_MODIFIER;
}

function defaultStorage(): ModifierStorage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // Storage can be blocked by sandbox/privacy settings; fall back to memory.
  }
  return null;
}

/** Read the stored modifier preference; absent/invalid/unreadable → Alt. */
export function loadModifierPreference(storage: ModifierStorage | null = defaultStorage()): LayoutModifier {
  if (!storage) return DEFAULT_MODIFIER;
  try {
    const raw = storage.getItem(MODIFIER_STORAGE_KEY);
    return isModifierOption(raw) ? raw : DEFAULT_MODIFIER;
  } catch {
    return DEFAULT_MODIFIER;
  }
}

/** Persist a canonical modifier preference; returns the stored value. */
export function saveModifierPreference(
  value: unknown,
  storage: ModifierStorage | null = defaultStorage(),
): LayoutModifier {
  const normalized = normalizeModifier(value);
  try {
    storage?.setItem(MODIFIER_STORAGE_KEY, normalized);
  } catch {
    // Storage can be disabled or full; the runtime value still applies.
  }
  return normalized;
}
