import { createI18n } from "@niri-layout/i18n";
import { createTextareaEditor } from "./editor.ts";
import { runShellCode } from "./runner.ts";
import { ensureShellStyles } from "./styles.ts";
import type {
  MountShellPaneOptions,
  ShellEditor,
  ShellHost,
  ShellState,
  ShellStateStore,
  ShellRuntimeId,
} from "./types.ts";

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
    '// Add a pane next to the active one — "blank" is a distraction-free canvas.',
    "// niri.addPane(kind?, { id?, title?, size?, pipeId? })  // kind omitted = pipe newPaneType",
    "// niri.addPipe(kind?, { title?, size? })  // new column/pipe (inherits newPaneType)",
    `// kinds: ${kinds}`,
    "// Other helpers: niri.runAction(id) / niri.close_all()",
    'const id = niri.addPane("blank", { title: "blank · from shell" });',
    'console.log("added blank pane:", id);',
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
  const status = document.createElement("span");
  status.className = "nl-shell-status";
  bar.append(tag, runtimeSelect, runBtn, clearBtn, status);

  const editorSlot = div("nl-shell-editor");
  const output = document.createElement("pre");
  output.className = "nl-shell-output";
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
    root.append(editorSlot, output, foot);
  } else {
    root.append(bar, editorSlot, output, foot);
  }
  slot.appendChild(root);

  const refresh = (): void => {
    status.textContent = current.running
      ? t("shell.status.running")
      : current.runtime === "browser"
        ? t("shell.status.browserRuntime")
        : typeof window !== "undefined" && window.__niriShellBridge
          ? t("shell.status.bridgeRuntime")
          : t("shell.status.bridgeUnavailable");
    output.textContent = current.output || t("shell.output.placeholder");
    output.dataset.empty = current.output ? "false" : "true";
    runBtn.disabled = current.running;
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
  });

  let disposed = false;
  let editor: ShellEditor = createTextareaEditor(makeEditorOptions());
  editorSlot.appendChild(editor.element);

  const run = async (): Promise<void> => {
    if (current.running) return;
    const code = editor.getValue();
    current.code = code;
    current.running = true;
    current.output = "";
    refresh();
    const started = performance.now();
    try {
      const result = await runShellCode(current.runtime, code, host, i18n);
      current.output = result.length > 0 ? result : t("shell.output.empty");
    } catch (error) {
      current.output = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    } finally {
      current.running = false;
      const elapsed = Math.max(0, performance.now() - started);
      const finished = t("shell.status.finished", {
        runtime: current.runtime,
        elapsed: elapsed.toFixed(1),
      });
      current.output = `${current.output}\n# ${finished}`;
      status.textContent = finished;
      refresh();
    }
  };

  runtimeSelect.addEventListener("change", () => {
    current.runtime = runtimeSelect.value as ShellRuntimeId;
    store.set(pane.id, current);
    refresh();
  });
  runBtn.addEventListener("click", () => {
    void run();
  });
  clearBtn.addEventListener("click", () => {
    current.output = "";
    refresh();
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
        editorSlot.replaceChildren(next.element);
        editor.destroy();
        editor = next;
        if (focused) next.focus();
      })
      .catch(() => {
        // Keep the zero-dependency textarea fallback on loader failure.
      });
  }

  refresh();

  return () => {
    if (disposed) return;
    disposed = true;
    editor.destroy();
    bar.remove();
    root.remove();
    // Keep the state entry so undo-restoring a closed shell pane brings back
    // its code/runtime/output; hosts may call store.delete(id) when evicting.
  };
}
