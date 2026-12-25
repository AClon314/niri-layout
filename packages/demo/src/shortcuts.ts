/**
 * Demo global shortcut registry (VSCode-style model, no framework).
 *
 * Actions are declared once with an id, category and default key combos;
 * users can rebind or clear them, overrides persist in localStorage, and the
 * registry normalizes keyboard events into canonical combos ("Mod+Shift+Z",
 * "Alt+H", "?"). Typing guards live in the caller so embedded editors keep
 * their keys.
 */

export interface ShortcutDefinition {
  id: string;
  title: string;
  category: string;
  defaultKeys: readonly string[];
  hint?: string;
}

export interface ShortcutRecord extends ShortcutDefinition {
  keys: string[];
}

export interface ShortcutConflict {
  combo: string;
  actionIds: string[];
}

export interface ShortcutManager {
  all(): ShortcutRecord[];
  get(id: string): ShortcutRecord | undefined;
  setKeys(id: string, combos: readonly string[]): void;
  reset(id?: string): void;
  match(event: KeyboardEvent): string | null;
  conflicts(): ShortcutConflict[];
  onChange(listener: () => void): () => void;
  exportOverrides(): Record<string, string[]>;
  /** Full effective key map (defaults + overrides + cleared empty arrays), copied. */
  exportKeys(): Record<string, string[]>;
  /** Replace all known actions from an imported effective map in one save/emit. */
  replaceAll(keys: Record<string, unknown>): void;
}

const STORAGE_KEY = "niri-layout-demo/shortcuts";

const isMac = (): boolean =>
  typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

function normalizeKey(raw: string): string {
  if (raw === " ") return "Space";
  const key = raw.trim();
  if (key === "Escape" || key === "Esc") return "Esc";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** Canonicalize a user-provided combo. */
export function normalizeCombo(input: string): string {
  const parts = input
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  let key = "";
  let mod = false;
  let alt = false;
  let shift = false;
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "ctrl" || lower === "control" || lower === "cmd" || lower === "meta" || lower === "command") {
      mod = true;
    } else if (lower === "alt" || lower === "option") {
      alt = true;
    } else if (lower === "shift") {
      shift = true;
    } else {
      key = normalizeKey(part);
    }
  }
  if (!key) return "";
  const out: string[] = [];
  if (mod) out.push("Mod");
  if (alt) out.push("Alt");
  if (shift && (key.length > 1 || /[A-Z]/.test(key))) out.push("Shift");
  out.push(key);
  return out.join("+");
}

/** Accept a plain object (not null/array) as an imported shortcut map. */
export function parseShortcutSettings(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  return value as Record<string, unknown>;
}

export function comboFromEvent(event: KeyboardEvent): string {
  const key = normalizeKey(event.key);
  if (!key || key === "Dead" || key === "Unidentified") return "";
  if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta" || key === "OS" || key === "AltGraph" || key === "CapsLock") {
    return "";
  }
  const out: string[] = [];
  if (event.ctrlKey || event.metaKey) out.push("Mod");
  if (event.altKey) out.push("Alt");
  if (event.shiftKey && (key.length > 1 || /[A-Z]/.test(key))) out.push("Shift");
  out.push(key);
  return out.join("+");
}

export function formatCombo(combo: string): string[] {
  const mac = isMac();
  return combo
    .split("+")
    .filter(Boolean)
    .map((part) => {
      if (part === "Mod") return mac ? "⌘" : "Ctrl";
      if (part === "Alt") return mac ? "⌥" : "Alt";
      if (part === "Shift") return mac ? "⇧" : "Shift";
      if (part === "Esc") return "Esc";
      return part;
    });
}

export function createShortcutManager(definitions: readonly ShortcutDefinition[]): ShortcutManager {
  const records = new Map<string, ShortcutRecord>();
  for (const def of definitions) {
    records.set(def.id, {
      ...def,
      defaultKeys: [...def.defaultKeys],
      keys: def.defaultKeys.map(normalizeCombo).filter(Boolean),
    });
  }
  const listeners = new Set<() => void>();

  function resetRecord(record: ShortcutRecord): void {
    record.keys = record.defaultKeys.map(normalizeCombo).filter(Boolean);
  }

  function load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== "object") return;
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        const record = records.get(id);
        if (!record || !Array.isArray(value)) continue;
        record.keys = value
          .filter((item): item is string => typeof item === "string")
          .map(normalizeCombo)
          .filter(Boolean);
      }
    } catch {
      // ignore malformed storage
    }
  }

  function save(): void {
    try {
      const overrides: Record<string, string[]> = {};
      for (const record of records.values()) {
        const defaults = record.defaultKeys.map(normalizeCombo).filter(Boolean);
        if (record.keys.length !== defaults.length || record.keys.some((key, index) => key !== defaults[index])) {
          overrides[record.id] = [...record.keys];
        }
      }
      if (Object.keys(overrides).length === 0) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
    } catch {
      // storage may be unavailable
    }
  }

  function emit(): void {
    for (const listener of listeners) listener();
  }

  load();

  return {
    all() {
      return Array.from(records.values(), (record) => ({
        ...record,
        defaultKeys: [...record.defaultKeys],
        keys: [...record.keys],
      }));
    },
    get(id) {
      const record = records.get(id);
      if (!record) return undefined;
      return { ...record, defaultKeys: [...record.defaultKeys], keys: [...record.keys] };
    },
    setKeys(id, combos) {
      const record = records.get(id);
      if (!record) return;
      record.keys = combos.map(normalizeCombo).filter(Boolean);
      save();
      emit();
    },
    reset(id) {
      if (id) {
        const record = records.get(id);
        if (!record) return;
        resetRecord(record);
      } else {
        for (const record of records.values()) resetRecord(record);
      }
      save();
      emit();
    },
    match(event) {
      if (event.repeat) return null;
      const combo = comboFromEvent(event);
      if (!combo) return null;
      for (const record of records.values()) {
        if (record.keys.includes(combo)) return record.id;
      }
      return null;
    },
    conflicts() {
      const byCombo = new Map<string, string[]>();
      for (const record of records.values()) {
        for (const combo of record.keys) {
          const ids = byCombo.get(combo) ?? [];
          ids.push(record.id);
          byCombo.set(combo, ids);
        }
      }
      const out: ShortcutConflict[] = [];
      for (const [combo, actionIds] of byCombo) {
        if (actionIds.length > 1) out.push({ combo, actionIds });
      }
      return out;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    exportOverrides() {
      const overrides: Record<string, string[]> = {};
      for (const record of records.values()) {
        const defaults = record.defaultKeys.map(normalizeCombo).filter(Boolean);
        if (record.keys.length !== defaults.length || record.keys.some((key, index) => key !== defaults[index])) {
          overrides[record.id] = [...record.keys];
        }
      }
      return overrides;
    },
    exportKeys() {
      const keys: Record<string, string[]> = {};
      for (const record of records.values()) {
        keys[record.id] = [...record.keys];
      }
      return keys;
    },
    replaceAll(keys) {
      for (const record of records.values()) {
        const value = Object.prototype.hasOwnProperty.call(keys, record.id) ? keys[record.id] : undefined;
        if (Array.isArray(value)) {
          record.keys = value
            .filter((item): item is string => typeof item === "string")
            .map(normalizeCombo)
            .filter(Boolean);
        } else {
          resetRecord(record);
        }
      }
      save();
      emit();
    },
  };
}
