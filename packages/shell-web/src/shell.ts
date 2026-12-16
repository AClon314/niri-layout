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

function browserLabel(): string {
  const ua = navigator.userAgent;
  if (/Firefox\//.test(ua)) return "browser · Firefox";
  if (/Edg\//.test(ua)) return "browser · Edge";
  if (/Chrome\//.test(ua)) return "browser · Chrome";
  if (/Safari\//.test(ua)) return "browser · Safari";
  return "browser · this document";
}

function initialCode(title: string | undefined, paneId: string, host: ShellHost): string {
  const kinds =
    host.kinds.length > 0
      ? host.kinds.join(", ")
      : "graph, code, list, diag, log, palette, history, shell, blank";
  return [
    `// ${title ?? paneId}`,
    '// Add a pane next to the active one — "blank" is a distraction-free canvas.',
    "// niri.addPane(kind, { id?, title?, size?, pipeId? })",
    "// niri.addPipe(kind, { title?, size? })  // new column/pipe",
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
  const current = getOrCreateState(store, options);

  const root = div("nl-shell");
  root.dataset.pane = pane.id;

  const head = div("nl-shell-head");
  const tag = document.createElement("span");
  tag.className = "nl-shell-tag";
  tag.textContent = "js";
  const runtimeSelect = document.createElement("select");
  runtimeSelect.className = "nl-shell-runtime";
  runtimeSelect.setAttribute("aria-label", "Shell runtime");
  const runtimeOptions: Array<{ value: ShellRuntimeId; label: string }> = [
    { value: "browser", label: browserLabel() },
    { value: "nodejs", label: "nodejs · host bridge" },
    { value: "bun", label: "bun · host bridge" },
  ];
  for (const option of runtimeOptions) {
    const node = document.createElement("option");
    node.value = option.value;
    node.textContent = option.label;
    runtimeSelect.appendChild(node);
  }
  runtimeSelect.value = current.runtime;
  head.append(tag, runtimeSelect);

  const bar = div("nl-shell-toolbar");
  const runBtn = button("nl-shell-btn nl-shell-btn-primary nl-shell-run", "▶ Run");
  const clearBtn = button("nl-shell-btn nl-shell-clear", "Clear");
  const status = document.createElement("span");
  status.className = "nl-shell-status";
  bar.append(runBtn, clearBtn, status);

  const editorSlot = div("nl-shell-editor");
  const output = document.createElement("pre");
  output.className = "nl-shell-output";
  output.setAttribute("aria-label", "Shell output");

  const foot = div("nl-shell-foot");
  const footLeft = document.createElement("span");
  footLeft.textContent = "unsandboxed demo eval — do not run untrusted code";
  const footRight = document.createElement("span");
  footRight.textContent = pane.id;
  foot.append(footLeft, footRight);

  root.append(head, bar, editorSlot, output, foot);
  slot.appendChild(root);

  const refresh = (): void => {
    status.textContent = current.running
      ? "running…"
      : current.runtime === "browser"
        ? "browser runtime"
        : typeof window !== "undefined" && window.__niriShellBridge
          ? "bridge runtime"
          : "bridge unavailable";
    output.textContent = current.output || "# output appears here";
    runBtn.disabled = current.running;
  };

  let disposed = false;
  let editor: ShellEditor = createTextareaEditor({
    value: current.code,
    ariaLabel: "JavaScript source",
    host,
    container: editorSlot,
    onChange(code) {
      current.code = code;
    },
    onRun() {
      void run();
    },
  });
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
      const result = await runShellCode(current.runtime, code, host);
      current.output = result.length > 0 ? result : "(no output)";
    } catch (error) {
      current.output = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    } finally {
      current.running = false;
      const elapsed = Math.max(0, performance.now() - started);
      current.output = `${current.output}\n# ${current.runtime} · ${elapsed.toFixed(1)} ms`;
      status.textContent = `${current.runtime} · ${elapsed.toFixed(1)} ms`;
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
    const editorOptions = {
      value: current.code,
      ariaLabel: "JavaScript source",
      host,
      container: editorSlot,
      onChange(code: string) {
        current.code = code;
      },
      onRun() {
        void run();
      },
    };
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
    root.remove();
    // Keep the state entry so undo-restoring a closed shell pane brings back
    // its code/runtime/output; hosts may call store.delete(id) when evicting.
  };
}
