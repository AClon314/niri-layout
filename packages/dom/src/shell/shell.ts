import { createI18n } from "@niri-layout/i18n";
import {
  createInspectorSession,
  entriesToText,
  runShellCodeEntries,
  type ShellConsoleEntry,
  type ShellHost,
  type ShellRuntimeId,
  type ShellState,
  type ShellStateStore,
} from "@niri-layout/shell";
import { createTextareaEditor } from "./editor.ts";
import { createDomInspectorSession, type InspectorSession } from "./inspector.ts";
import { ensureShellStyles } from "./styles.ts";
import type { MountShellPaneOptions, ShellEditor } from "./types.ts";

function div(className: string, text?: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, label: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  return node;
}

const defaultShellI18n = createI18n();

function browserLabel(t: (key: string, params?: Record<string, string | number>) => string): string {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return t("shell.runtime.browser", { browser: t("shell.runtime.browsers.firefox") });
  if (/Edg\//.test(ua)) return t("shell.runtime.browser", { browser: t("shell.runtime.browsers.edge") });
  if (/Chrome\//.test(ua)) return t("shell.runtime.browser", { browser: t("shell.runtime.browsers.chrome") });
  if (/Safari\//.test(ua)) return t("shell.runtime.browser", { browser: t("shell.runtime.browsers.safari") });
  return t("shell.runtime.browserDocument");
}

function initialCode(title: string | undefined, paneId: string, host: ShellHost): string {
  const kinds =
    host.kinds.length > 0
      ? host.kinds.join(", ")
      : "graph, code, list, diag, log, palette, history, shell, blank";
  return [
    `// ${title ?? paneId}`,
    "// Launcher-style primitives (run niri.help() for the full list):",
    "//   niri.pane.search({ title: /graph/ })",
    "//   niri.pane.activate({ title: /js shell/ })",
    '//   niri.pipe.set("root", { maxLength: "100%" })',
    "// Pipe helpers: niri.pipe.closeChildren() closes a pipe's children.",
    `// kinds: ${kinds}`,
    'const added = niri.pane.add("blank", { title: "blank · from shell" });',
    'console.log("added blank pane:", added?.id ?? added);',
  ].join("\n");
}

function initialState(options: MountShellPaneOptions): ShellState {
  return {
    code: initialCode(options.pane.title, options.pane.id, options.host),
    runtime: "browser",
    output: "",
    running: false,
  };
}

function getOrCreateState(store: ShellStateStore, options: MountShellPaneOptions): ShellState {
  let state = store.get(options.pane.id);
  if (!state) {
    state = initialState(options);
    store.set(options.pane.id, state);
  }
  return state;
}

/**
 * Mount the zero-dependency shell UI inside a pane content slot.
 * Returns a synchronous cleanup (layout renderPane contract), even when an
 * optional rich editor loads asynchronously via `loadEditor`.
 */
export function mountShellPane(slot: HTMLElement, options: MountShellPaneOptions): () => void {
  const doc = slot.ownerDocument;
  ensureShellStyles(doc);
  slot.replaceChildren();

  const { pane, host, store } = options;
  const i18n = options.i18n ?? defaultShellI18n;
  const t = (key: string, params?: Record<string, string | number>): string => i18n.t(key, params);
  const current = getOrCreateState(store, options);

  const root = div("nl-shell");
  root.dataset.pane = pane.id;

  // One compact top bar: tag, runtime, Run/Clear, status. The old separate
  // head, toolbar and footer rows wasted vertical space; foot copy stays in
  // the DOM for assistive tech (visually hidden via CSS).
  const bar = div("nl-shell-bar");
  if (options.titleSlot) bar.classList.add("is-in-title");
  const tag = document.createElement("span");
  tag.className = "nl-shell-tag";
  tag.textContent = "js";
  const runtimeSelect = document.createElement("select");
  runtimeSelect.className = "nl-shell-runtime";
  runtimeSelect.setAttribute("aria-label", t("shell.runtime.ariaLabel"));
  const runtimeOptions: Array<{ value: ShellRuntimeId; label: string }> = [
    { value: "browser", label: browserLabel(t) },
    { value: "nodejs", label: t("shell.runtime.nodejs") },
    { value: "bun", label: t("shell.runtime.bun") },
  ];
  for (const option of runtimeOptions) {
    const node = document.createElement("option");
    node.value = option.value;
    node.textContent = option.label;
    runtimeSelect.appendChild(node);
  }
  runtimeSelect.value = current.runtime;
  const runBtn = button("nl-shell-btn nl-shell-btn-primary nl-shell-run", t("shell.toolbar.run"));
  runBtn.setAttribute("aria-label", t("shell.toolbar.run"));
  runBtn.title = t("shell.toolbar.run");
  const clearBtn = button("nl-shell-btn nl-shell-clear", t("shell.toolbar.clear"));
  clearBtn.setAttribute("aria-label", t("shell.toolbar.clear"));
  clearBtn.title = t("shell.toolbar.clear");
  const inspectBar = div("nl-shell-inspect-bar");
  inspectBar.hidden = true;
  const cancelInspectBtn = button(
    "nl-shell-btn nl-shell-cancel-inspect",
    t("shell.toolbar.cancel"),
  );
  cancelInspectBtn.setAttribute("aria-label", t("shell.toolbar.cancel"));
  cancelInspectBtn.title = t("shell.toolbar.cancel");
  const inspectLabel = document.createElement("span");
  inspectLabel.className = "nl-shell-inspect-label";
  inspectLabel.textContent = t("shell.status.inspecting");
  inspectBar.append(inspectLabel, cancelInspectBtn);
  const status = document.createElement("span");
  status.className = "nl-shell-status";
  bar.append(tag, runtimeSelect, runBtn, clearBtn, status);

  const editorSlot = div("nl-shell-editor");
  const output = document.createElement("div");
  output.className = "nl-shell-output";
  output.setAttribute("role", "log");
  output.setAttribute("aria-live", "polite");
  output.setAttribute("aria-label", t("shell.output.ariaLabel"));
  output.dataset.empty = "true";

  const foot = div("nl-shell-foot");
  const footLeft = document.createElement("span");
  footLeft.textContent = t("shell.foot.warning");
  const footRight = document.createElement("span");
  footRight.textContent = pane.id;
  foot.append(footLeft, footRight);

  if (options.titleSlot) {
    options.titleSlot.appendChild(bar);
    // Body contains only the single full-bleed editor/input surface (+ sr-only
    // security note); output is attached inline inside that component.
    root.append(editorSlot, foot);
  } else {
    root.append(bar, editorSlot, foot);
  }
  slot.appendChild(root);

  let inspector: InspectorSession = createDomInspectorSession(doc, createInspectorSession());
  const bindInspector = (session: InspectorSession): void => {
    session.setBusyListener((busy) => {
      inspectBar.hidden = !busy;
      if (busy) {
        if (inspectBar.parentElement !== output) output.appendChild(inspectBar);
      } else {
        inspectBar.remove();
      }
    });
  };
  bindInspector(inspector);

  const refresh = (): void => {
    status.textContent = current.running
      ? t("shell.status.running")
      : current.runtime === "browser"
        ? t("shell.status.browserRuntime")
        : Boolean((globalThis as { __niriShellBridge?: unknown }).__niriShellBridge)
          ? t("shell.status.bridgeRuntime")
          : t("shell.status.bridgeUnavailable");
    runBtn.disabled = current.running;
    const hasOutput = Boolean(current.entries?.length) || Boolean(current.output);
    output.dataset.empty = hasOutput ? "false" : "true";
  };

  const renderOutput = (): void => {
    output.replaceChildren();
    const entries = current.entries;
    if (entries && entries.length > 0) {
      for (const entry of entries) output.appendChild(inspector.renderEntry(entry));
      output.dataset.empty = "false";
      return;
    }
    const text = current.output;
    if (text) {
      for (const part of text.split("\n")) {
        output.appendChild(inspector.renderEntry({ kind: "text", values: [part] }));
      }
      output.dataset.empty = "false";
      return;
    }
    refresh();
  };

  const makeEditorOptions = () => ({
    value: current.code,
    ariaLabel: t("shell.editor.ariaLabel"),
    placeholder: t("shell.editor.placeholder"),
    host,
    i18n,
    container: editorSlot,
    onChange(code: string) {
      current.code = code;
    },
    onRun() {
      void run();
    },
    onClear: clearOutput,
  });

  let disposed = false;
  const resetInspector = (): void => {
    inspector.destroy();
    inspector = createDomInspectorSession(doc, createInspectorSession());
    bindInspector(inspector);
    inspectBar.hidden = true;
  };
  const clearOutput = (): void => {
    resetInspector();
    current.output = "";
    current.entries = [];
    inspectBar.hidden = true;
    inspectBar.remove();
    output.replaceChildren();
    refresh();
  };

  // The body has one full-bleed editor/input component. Rich CodeMirror
  // adopts the host-owned output inline (end-of-document block widget); the
  // plain textarea fallback docks it inside the same surface wrapper.
  const attachOutputNode = (target: ShellEditor): void => {
    if (target.attachOutput?.(output)) return;
    editorSlot.appendChild(output);
  };

  let editor: ShellEditor = createTextareaEditor(makeEditorOptions());
  editorSlot.appendChild(editor.element);
  attachOutputNode(editor);

  const run = async (): Promise<void> => {
    if (current.running) return;
    const code = editor.getValue();
    current.code = code;
    current.running = true;
    current.output = "";
    delete current.entries;
    resetInspector();
    inspectBar.hidden = true;
    inspectBar.remove();
    output.replaceChildren();
    output.dataset.empty = "true";
    refresh();
    const started = performance.now();
    let runEntries: ShellConsoleEntry[];
    try {
      runEntries = await runShellCodeEntries(current.runtime, code, host, i18n);
    } catch (error) {
      runEntries = [
        {
          kind: "error",
          values: [error instanceof Error ? `${error.name}: ${error.message}` : String(error)],
        },
      ];
    } finally {
      current.running = false;
    }
    const elapsed = Math.max(0, performance.now() - started);
    const finished = t("shell.status.finished", {
      runtime: current.runtime,
      elapsed: elapsed.toFixed(1),
    });
    const finalText = entriesToText(runEntries);
    const entries: ShellConsoleEntry[] = [
      ...runEntries,
      { kind: "text", values: [`# ${finished}`] },
    ];
    current.entries = entries;
    current.output = `${finalText}${finalText ? "\n" : ""}# ${finished}`;
    status.textContent = finished;
    renderOutput();
    refresh();
  };

  runtimeSelect.addEventListener("change", () => {
    current.runtime = runtimeSelect.value as ShellRuntimeId;
    store.set(pane.id, current);
    refresh();
  });
  runBtn.addEventListener("click", () => {
    void run();
  });
  clearBtn.addEventListener("click", clearOutput);
  cancelInspectBtn.addEventListener("click", () => {
    inspector.abort();
    inspectBar.hidden = true;
    inspectBar.remove();
  });

  if (options.loadEditor) {
    const load = options.loadEditor;
    const editorOptions = makeEditorOptions();
    void Promise.resolve()
      .then(() => load(editorOptions))
      .then((next) => {
        if (disposed) {
          next.destroy();
          return;
        }
        const focused =
          editorSlot.contains(doc.activeElement) || doc.activeElement === editor.element;
        next.setValue(current.code);
        const attached = next.attachOutput?.(output) === true;
        editorSlot.replaceChildren(next.element);
        if (!attached) editorSlot.appendChild(output);
        editor.destroy();
        editor = next;
        if (focused) next.focus();
      })
      .catch(() => {
        // Keep the zero-dependency textarea fallback on loader failure.
      });
  }

  renderOutput();
  refresh();

  return () => {
    if (disposed) return;
    disposed = true;
    inspector.destroy();
    editor.destroy();
    bar.remove();
    root.remove();
    // Keep the state entry so undo-restoring a closed shell pane brings back
    // its code/runtime/output; hosts may call store.delete(id) when evicting.
  };
}
