import type {
  InspectorSession as HeadlessInspectorSession,
  ShellConsoleEntry,
} from "@niri-layout/shell";

export interface InspectorSession {
  readonly signal: { readonly aborted: boolean };
  readonly busy: boolean;
  abort(): void;
  destroy(): void;
  setBusyListener(listener: ((busy: boolean) => void) | undefined): void;
  renderValue(value: unknown, top?: boolean): HTMLElement;
  renderEntry(entry: ShellConsoleEntry): HTMLElement;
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

export function createDomInspectorSession(
  doc: Document,
  lifecycle: HeadlessInspectorSession,
): InspectorSession {
  const session: InspectorSession = {
    signal: lifecycle.signal,
    get busy() {
      return lifecycle.busy;
    },
    abort() {
      lifecycle.abort();
    },
    destroy() {
      lifecycle.destroy();
    },
    setBusyListener(listener) {
      lifecycle.setBusyListener(listener);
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
            // Re-read on every explicit expansion so plain data descriptors are
            // live snapshots; accessor getters are still never invoked.
            children.replaceChildren();
            void lifecycle
              .inspect(value)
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
