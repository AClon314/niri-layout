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

function nextTick(): Promise<void> {
  if (typeof requestAnimationFrame === "function") {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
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
  signal?: AbortSignal,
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
  readonly signal: AbortSignal;
  readonly busy: boolean;
  abort(): void;
  destroy(): void;
  setBusyListener(listener: ((busy: boolean) => void) | undefined): void;
  renderValue(value: unknown, top?: boolean): HTMLElement;
  renderEntry(entry: ShellConsoleEntry): HTMLElement;
}

function primitiveText(value: unknown, top: boolean): string | null {
  if (typeof value === "string") return top ? value : JSON.stringify(value);
  if (typeof value === "undefined") return "undefined";
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return `ƒ ${safeFunctionName(value)}()`;
  // Arbitrary objects (including Error/Proxy instances) stay opaque here so
  // automatic rendering never triggers getPrototypeOf/Symbol.toStringTag
  // traps. Explicit expansion reveals own descriptors lazily.
  return null;
}

export function createInspectorSession(doc: Document): InspectorSession {
  const controller = new AbortController();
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
    renderValue(value: unknown, top = true): HTMLElement {
      const wrap = doc.createElement("span");
      wrap.className = "nl-shell-value";
      if (typeof value === "function") {
        wrap.classList.add("is-function");
        wrap.textContent = primitiveText(value, top) ?? "ƒ()";
        return wrap;
      }
      const primitive = primitiveText(value, top);
      if (primitive !== null) {
        const type = typeof value;
        wrap.classList.add(`is-${value === null ? "null" : type}`);
        wrap.textContent = primitive;
        return wrap;
      }
      // Object/array: summary only; no property reads until explicit expand.
      const isArray = Array.isArray(value);
      const summary = doc.createElement("button");
      summary.type = "button";
      summary.className = "nl-shell-expander";
      summary.dataset.expanded = "false";
      summary.textContent = isArray ? "[…]" : "{…}";
      summary.title = isArray
        ? "Array (lazy inspect; accessors/proxy get traps are not invoked)"
        : "Object (lazy inspect; accessors/proxy get traps are not invoked)";
      wrap.appendChild(summary);
      const children = doc.createElement("span");
      children.className = "nl-shell-children";
      children.hidden = true;
      wrap.appendChild(children);
      let loading = false;
      summary.addEventListener("click", () => {
        if (children.hidden) {
          children.hidden = false;
          summary.dataset.expanded = "true";
          summary.textContent = isArray ? "[−]" : "{−}";
          if (!loading) {
            loading = true;
            beginBusy();
            // Re-read on every explicit expansion so plain data descriptors are
            // live snapshots; accessor getters are still never invoked.
            children.replaceChildren();
            void inspectOwnProperties(value as object, session.signal)
              .then((result) => {
                loading = false;
                if (result.cancelled) {
                  const note = doc.createElement("span");
                  note.className = "nl-shell-note";
                  note.textContent = "(cancelled)";
                  children.appendChild(note);
                  return;
                }
                if (result.error) {
                  const note = doc.createElement("span");
                  note.className = "nl-shell-note is-error";
                  note.textContent = `(inspection error: ${result.error})`;
                  children.appendChild(note);
                  return;
                }
                for (const prop of result.properties) {
                  const row = doc.createElement("span");
                  row.className = "nl-shell-prop";
                  row.dataset.propKind = prop.kind;
                  const key = doc.createElement("span");
                  key.className = "nl-shell-prop-key";
                  key.textContent = `${prop.keyLabel}: `;
                  row.appendChild(key);
                  if (prop.kind === "value" || prop.kind === "method") {
                    row.appendChild(session.renderValue(prop.value, false));
                  } else if (prop.kind === "getter") {
                    const getter = doc.createElement("span");
                    getter.className = "nl-shell-getter";
                    getter.textContent = "(…)";
                    getter.title =
                      "Getter not invoked: accessor getters may execute side effects / external functions.";
                    row.appendChild(getter);
                  } else if (prop.kind === "setter") {
                    const setter = doc.createElement("span");
                    setter.className = "nl-shell-getter";
                    setter.textContent = "(setter)";
                    row.appendChild(setter);
                  } else {
                    const error = doc.createElement("span");
                    error.className = "nl-shell-note is-error";
                    error.textContent = String(prop.value ?? "(error)");
                    row.appendChild(error);
                  }
                  children.appendChild(row);
                }
                if (result.truncated) {
                  const note = doc.createElement("span");
                  note.className = "nl-shell-note";
                  note.textContent = "… truncated";
                  children.appendChild(note);
                }
              })
              .catch((error: unknown) => {
                loading = false;
                const note = doc.createElement("span");
                note.className = "nl-shell-note is-error";
                note.textContent = `(inspection error: ${errorText(error)})`;
                children.appendChild(note);
              })
              .finally(() => {
                endBusy();
              });
          }
        } else {
          children.hidden = true;
          summary.dataset.expanded = "false";
          summary.textContent = isArray ? "[…]" : "{…}";
        }
      });
      return wrap;
    },
    renderEntry(entry: ShellConsoleEntry): HTMLElement {
      const line = doc.createElement("div");
      line.className = "nl-shell-line";
      line.dataset.kind = entry.kind;
      if (entry.kind === "text") {
        line.classList.add("is-text");
        line.textContent = String(entry.values[0] ?? "");
        return line;
      }
      const marker = doc.createElement("span");
      marker.className = "nl-shell-line-kind";
      marker.textContent =
        entry.kind === "result" ? "←" : entry.kind === "log" ? "›" : entry.kind;
      line.appendChild(marker);
      const body = doc.createElement("span");
      body.className = "nl-shell-line-body";
      if (entry.values.length === 0) {
        body.textContent = "undefined";
      } else {
        entry.values.forEach((value, index) => {
          if (index > 0) body.appendChild(doc.createTextNode(" "));
          body.appendChild(session.renderValue(value, true));
        });
      }
      line.appendChild(body);
      return line;
    },
  };
  return session;
}
