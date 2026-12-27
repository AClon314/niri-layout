import type { ShellConsoleEntry } from "./types.ts";

export interface InspectorProperty {
  keyLabel: string;
  kind: "value" | "method" | "getter" | "setter" | "error";
  value?: unknown;
  enumerable: boolean;
  getterSafe: boolean;
}

export interface InspectResult {
  properties: InspectorProperty[];
  truncated: boolean;
  cancelled: boolean;
  error?: string;
}

export interface ShellAbortSignal {
  readonly aborted: boolean;
}

const MAX_KEYS = 500;
const CHUNK = 25;

function keyLabel(key: string | symbol): string {
  return typeof key === "symbol" ? key.toString() : key;
}

function safeFunctionName(fn: Function): string {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(fn, "name");
    if (descriptor && typeof descriptor.value === "string" && descriptor.value) {
      return descriptor.value;
    }
  } catch {
    // Accessing descriptors of proxy functions can throw.
  }
  return "anonymous";
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    try {
      return `${error.name}: ${error.message}`;
    } catch {
      return "Error";
    }
  }
  return typeof error === "string" ? error : "Error";
}

interface TimerScope {
  requestAnimationFrame?: (callback: () => void) => unknown;
  setTimeout?: (callback: () => void, ms?: number) => unknown;
}

function nextTick(): Promise<void> {
  const scope = globalThis as TimerScope;
  if (typeof scope.requestAnimationFrame === "function") {
    return new Promise((resolve) => scope.requestAnimationFrame!(() => resolve()));
  }
  if (typeof scope.setTimeout === "function") {
    return new Promise((resolve) => scope.setTimeout!(() => resolve(), 0));
  }
  // QuickJS / minimal sandbox environments without timers.
  return Promise.resolve();
}

/**
 * Enumerate own properties using descriptors only: accessor getters and Proxy
 * `get` traps are never invoked, and reads are chunked so callers can cancel
 * via AbortSignal between chunks. Proxy ownKeys/getOwnPropertyDescriptor traps
 * (if present) are host JS traps and unavoidable from same-realm code; they
 * only run on an explicit user expansion, never automatically.
 */
export async function inspectOwnProperties(
  value: object,
  signal?: ShellAbortSignal,
): Promise<InspectResult> {
  if (signal?.aborted) {
    return { properties: [], truncated: false, cancelled: true };
  }
  let keys: (string | symbol)[];
  try {
    keys = Reflect.ownKeys(value);
  } catch (error) {
    return {
      properties: [],
      truncated: false,
      cancelled: false,
      error: errorText(error),
    };
  }
  const truncated = keys.length > MAX_KEYS;
  if (truncated) keys = keys.slice(0, MAX_KEYS);
  const properties: InspectorProperty[] = [];
  for (let index = 0; index < keys.length; index += 1) {
    if (index > 0 && index % CHUNK === 0) {
      await nextTick();
      if (signal?.aborted) {
        return { properties, truncated, cancelled: true };
      }
    }
    const key = keys[index]!;
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(value, key);
    } catch (error) {
      properties.push({
        keyLabel: keyLabel(key),
        kind: "error",
        enumerable: false,
        getterSafe: false,
        value: errorText(error),
      });
      continue;
    }
    if (!descriptor) continue;
    if ("value" in descriptor) {
      const item = descriptor.value;
      properties.push({
        keyLabel: keyLabel(key),
        kind: typeof item === "function" ? "method" : "value",
        value: item,
        enumerable: descriptor.enumerable !== false,
        getterSafe: true,
      });
    } else if (typeof descriptor.get === "function") {
      // Deliberately do NOT call descriptor.get(): it is arbitrary user code.
      properties.push({
        keyLabel: keyLabel(key),
        kind: "getter",
        enumerable: descriptor.enumerable !== false,
        getterSafe: false,
      });
    } else {
      properties.push({
        keyLabel: keyLabel(key),
        kind: "setter",
        enumerable: descriptor.enumerable !== false,
        getterSafe: false,
      });
    }
  }
  return { properties, truncated, cancelled: false };
}

/**
 * Console-style value formatter that never invokes accessor getters (and uses
 * descriptors instead of [[Get]]). Used for copy/plain output and the bridge
 * fallback; the DOM inspector renders interactive lazy trees.
 */
export function formatShellValue(value: unknown): string {
  const seen = new WeakSet<object>();
  const format = (item: unknown, depth: number, top: boolean): string => {
    if (typeof item === "string") return top ? item : JSON.stringify(item);
    if (typeof item === "function") return `[Function ${safeFunctionName(item)}]`;
    if (typeof item === "undefined") return "undefined";
    if (item === null) return "null";
    if (typeof item === "number" || typeof item === "boolean" || typeof item === "bigint") {
      return String(item);
    }
    if (typeof item === "symbol") return item.toString();
    if (item instanceof Error) {
      try {
        return `${item.name}: ${item.message}\n${item.stack ?? ""}`.trim();
      } catch {
        return "Error";
      }
    }
    if (typeof item !== "object") return String(item);
    if (seen.has(item)) return "[Circular]";
    if (depth > 4) return Array.isArray(item) ? "[Array]" : "[Object]";
    seen.add(item);
    const pad = "  ".repeat(depth + 1);
    const closePad = "  ".repeat(depth);
    if (Array.isArray(item)) {
      let length = 0;
      try {
        const descriptor = Object.getOwnPropertyDescriptor(item, "length");
        if (descriptor && typeof descriptor.value === "number") length = descriptor.value;
      } catch {
        return "[Array]";
      }
      const limit = Math.min(length, 100);
      const parts: string[] = [];
      for (let index = 0; index < limit; index += 1) {
        let descriptor: PropertyDescriptor | undefined;
        try {
          descriptor = Object.getOwnPropertyDescriptor(item, String(index));
        } catch {
          parts.push(`${pad}[Uninspectable]`);
          continue;
        }
        if (!descriptor) {
          parts.push(`${pad}undefined`);
        } else if ("value" in descriptor) {
          parts.push(`${pad}${format(descriptor.value, depth + 1, false)}`);
        } else if (typeof descriptor.get === "function") {
          parts.push(`${pad}[Getter]`);
        } else {
          parts.push(`${pad}[Setter]`);
        }
      }
      if (length > limit) parts.push(`${pad}… ${length - limit} more`);
      return parts.length > 0 ? `[\n${parts.join(",\n")}\n${closePad}]` : "[]";
    }
    let keys: (string | symbol)[] = [];
    try {
      keys = Reflect.ownKeys(item).filter((key) => {
        if (typeof key === "symbol") return true;
        try {
          const descriptor = Object.getOwnPropertyDescriptor(item, key);
          return descriptor?.enumerable === true;
        } catch {
          return true;
        }
      });
    } catch (error) {
      return `[Uninspectable: ${errorText(error)}]`;
    }
    const limit = Math.min(keys.length, 100);
    const parts: string[] = [];
    for (let index = 0; index < limit; index += 1) {
      const key = keys[index]!;
      let descriptor: PropertyDescriptor | undefined;
      try {
        descriptor = Object.getOwnPropertyDescriptor(item, key);
      } catch {
        parts.push(`${pad}${String(key)}: [Uninspectable]`);
        continue;
      }
      if (!descriptor) continue;
      const label = typeof key === "symbol" ? key.toString() : JSON.stringify(key);
      if ("value" in descriptor) {
        parts.push(`${pad}${label}: ${format(descriptor.value, depth + 1, false)}`);
      } else if (typeof descriptor.get === "function") {
        parts.push(`${pad}${label}: [Getter]`);
      } else {
        parts.push(`${pad}${label}: [Setter]`);
      }
    }
    if (keys.length > limit) parts.push(`${pad}… ${keys.length - limit} more`);
    return parts.length > 0 ? `{\n${parts.join(",\n")}\n${closePad}}` : "{}";
  };
  return format(value, 0, true);
}

export function entriesToText(entries: readonly ShellConsoleEntry[]): string {
  const lines: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "text") {
      if (entry.values[0] !== undefined) lines.push(String(entry.values[0]));
      continue;
    }
    const text = entry.values.map((value) => formatShellValue(value)).join(" ");
    if (entry.kind === "result") lines.push(text);
    else lines.push(text);
  }
  return lines.join("\n");
}

export interface InspectorSession {
  readonly signal: ShellAbortSignal;
  readonly busy: boolean;
  abort(): void;
  destroy(): void;
  setBusyListener(listener: ((busy: boolean) => void) | undefined): void;
  inspect(value: unknown): Promise<InspectResult>;
}

interface AbortControllerLike {
  readonly signal: ShellAbortSignal;
  abort(): void;
}

type AbortControllerCtor = new () => AbortControllerLike;

function createAbortController(): AbortControllerLike {
  const Ctor = (globalThis as { AbortController?: AbortControllerCtor }).AbortController;
  if (typeof Ctor === "function") {
    try {
      return new Ctor();
    } catch {
      // Fall through to the minimal controller.
    }
  }
  let aborted = false;
  return {
    signal: {
      get aborted() {
        return aborted;
      },
    },
    abort() {
      aborted = true;
    },
  };
}

/**
 * Headless inspector lifecycle used by DOM/TUI hosts: manages abort/busy state
 * and runs chunked descriptor inspection without ever touching DOM globals.
 */
export function createInspectorSession(): InspectorSession {
  const controller = createAbortController();
  let busyCount = 0;
  let busyListener: ((busy: boolean) => void) | undefined;
  const notifyBusy = (): void => {
    busyListener?.(busyCount > 0);
  };
  const beginBusy = (): void => {
    busyCount += 1;
    notifyBusy();
  };
  const endBusy = (): void => {
    busyCount = Math.max(0, busyCount - 1);
    notifyBusy();
  };
  const session: InspectorSession = {
    signal: controller.signal,
    get busy() {
      return busyCount > 0;
    },
    abort() {
      if (!controller.signal.aborted) controller.abort();
    },
    destroy() {
      session.abort();
      busyCount = 0;
      notifyBusy();
    },
    setBusyListener(listener) {
      busyListener = listener;
    },
    inspect(value) {
      beginBusy();
      return inspectOwnProperties(value as object, session.signal).finally(endBusy);
    },
  };
  return session;
}
