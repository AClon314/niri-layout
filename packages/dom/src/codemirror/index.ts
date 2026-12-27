import { createNiriCompletionSource } from "./completions.ts";
import type { Extension } from "@codemirror/state";
import type { DecorationSet, WidgetType as WidgetTypeValue } from "@codemirror/view";
import type {
  MountShellPaneOptions,
  ShellEditor,
  ShellEditorLoader,
  ShellEditorOptions,
} from "../shell/index.ts";
import { mountShellPane } from "../shell/index.ts";
import { shouldSmartRunCode } from "@niri-layout/shell";

export { createNiriCompletionSource } from "./completions.ts";

export interface CodeMirrorEditorOptions extends ShellEditorOptions {
  /** Extra host extensions (shared peer @codemirror/state makes this safe). */
  extensions?: readonly Extension[];
  /** Override dark/light base selection; auto-detected from `.nl-root[data-theme]`. */
  dark?: boolean;
  /**
   * Live editor command keybindings: command id -> canonical combos such as
   * "Mod+Enter", "Shift+Backspace", "Alt+Space". Supported ids:
   * `cm-run`, `cm-delete-line`, `cm-complete`. Called on each keydown so
   * host rebinding takes effect immediately.
   */
  keybindings?: () => Readonly<Record<string, readonly string[]>>;
}

type KeyEventLike = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>;

function canonicalKeyName(raw: string): string {
  if (raw === " ") return "Space";
  const key = raw.trim();
  if (!key) return "";
  if (key === "Esc" || key === "Escape") return "Escape";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** Match a canonical host shortcut combo (Mod/Alt/Shift + key) against a keydown. */
export function matchesEditorKeybinding(event: KeyEventLike, combo: string): boolean {
  const parts = combo
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return false;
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
      key = canonicalKeyName(part);
    }
  }
  if (!key) return false;
  if (canonicalKeyName(event.key) !== key) return false;
  if (Boolean(event.ctrlKey || event.metaKey) !== mod) return false;
  if (Boolean(event.altKey) !== alt) return false;
  if (Boolean(event.shiftKey) !== shift) return false;
  return true;
}

export interface MountShellPaneWithCodeMirrorOptions {
  extensions?: readonly Extension[];
  dark?: boolean;
}

function detectDark(container: HTMLElement, explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  const root = container.closest(".nl-root");
  const theme = root?.getAttribute("data-theme");
  if (theme === "night") return true;
  if (theme === "day" || theme === "warm") return false;
  return typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * Lazily import CodeMirror 6 and mount the rich JavaScript shell editor.
 * The caller/package peer owns CodeMirror 6 versions; this module only creates
 * a self-contained EditorView and returns the shell's editor facade.
 */
export async function createCodeMirrorEditor(
  options: CodeMirrorEditorOptions,
): Promise<ShellEditor> {
  const [stateMod, viewMod, languageMod, commandsMod, autocompleteMod, jsMod, highlightMod] =
    await Promise.all([
      import("@codemirror/state"),
      import("@codemirror/view"),
      import("@codemirror/language"),
      import("@codemirror/commands"),
      import("@codemirror/autocomplete"),
      import("@codemirror/lang-javascript"),
      import("@lezer/highlight"),
    ]);

  const { EditorState, Prec, StateEffect, StateField } = stateMod;
  const { EditorView, keymap, tooltips, Decoration, WidgetType } = viewMod;
  const {
    HighlightStyle,
    bracketMatching,
    indentOnInput,
    syntaxHighlighting,
  } = languageMod;
  const { defaultKeymap, history, historyKeymap, deleteLine } = commandsMod;
  const {
    autocompletion,
    closeBrackets,
    closeBracketsKeymap,
    completionStatus,
    startCompletion,
  } = autocompleteMod;
  const { javascript, javascriptLanguage } = jsMod;
  const { tags } = highlightMod;

  const accent = "var(--nl-shell-accent, var(--layout-accent, oklch(0.5461 0.2152 262.88)))";
  const fg = "var(--nl-shell-fg, var(--layout-fg, oklch(0.276 0.0233 248.68)))";
  const codeBg = "var(--nl-shell-code-bg, var(--layout-pane-bg, oklch(1 0 0)))";
  const border = "var(--nl-shell-border, var(--layout-pane-border, oklch(0.8359 0 0)))";
  const muted =
    "var(--nl-shell-muted, color-mix(in oklab, var(--nl-shell-fg, var(--layout-fg, oklch(0.276 0.0233 248.68))) 62%, transparent))";
  const mono =
    "var(--nl-shell-mono, var(--nl-shell-font, var(--layout-font-family, ui-monospace, SFMono-Regular, Menlo, monospace)))";

  const highlightStyle = HighlightStyle.define([
    {
      tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.operatorKeyword, tags.modifier],
      color: "var(--nl-shell-syntax-keyword, var(--_nl-shell-syntax-keyword, oklch(0.5461 0.2152 262.88)))",
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.meta],
      color: "var(--nl-shell-syntax-comment, var(--_nl-shell-syntax-comment, oklch(0.618 0.0242 250.35)))",
      fontStyle: "italic",
    },
    {
      tag: [tags.string, tags.character, tags.attributeValue, tags.regexp, tags.escape, tags.special(tags.string)],
      color: "var(--nl-shell-syntax-string, var(--_nl-shell-syntax-string, oklch(0.5445 0.0838 160.02)))",
    },
    {
      tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
      color: "var(--nl-shell-syntax-number, var(--_nl-shell-syntax-number, oklch(0.5542 0.1169 75.01)))",
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace],
      color: "var(--nl-shell-syntax-number, var(--_nl-shell-syntax-number, oklch(0.5542 0.1169 75.01)))",
    },
    {
      tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName],
      color: fg,
      fontWeight: "600",
    },
    {
      tag: [tags.definition(tags.variableName), tags.definition(tags.propertyName)],
      color: fg,
    },
    {
      tag: [tags.variableName, tags.propertyName, tags.name],
      color: fg,
    },
    {
      tag: [tags.operator, tags.punctuation, tags.bracket],
      color: muted,
    },
    {
      tag: tags.invalid,
      color: "var(--nl-shell-syntax-invalid, oklch(0.5858 0.1788 24.53))",
      textDecoration: "underline wavy",
    },
  ]);

  const theme = EditorView.theme(
    {
      "&.cm-focused": {
        outline: `2px solid ${accent}`,
        outlineOffset: "-2px",
      },
      ".cm-scroller": {
        color: fg,
        backgroundColor: codeBg,
        fontFamily: mono,
        lineHeight: "1.5",
      },
      ".cm-content": {
        caretColor: accent,
        padding: "10px 0 18px",
      },
      ".cm-line": {
        padding: "0 12px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: accent,
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: `color-mix(in oklab, ${accent} 30%, transparent)`,
      },
      ".cm-tooltip": {
        backgroundColor: codeBg,
        color: fg,
        border: `1px solid ${border}`,
        borderRadius: "5px",
        overflow: "hidden",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul": {
        fontFamily: mono,
        maxHeight: "220px",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
        padding: "2px 6px",
      },
      ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: accent,
        color: codeBg,
      },
      ".cm-completionDetail": {
        color: muted,
        fontStyle: "normal",
        marginLeft: "8px",
      },
    },
    { dark: detectDark(options.container, options.dark) },
  );

  const root = (options.container.closest(".nl-root") as HTMLElement | null) ?? document.body;
  const niriCompletions = createNiriCompletionSource(options.host, options.i18n);

  // Host-owned output element rendered inline after the code as one block
  // widget inside .cm-content: one full-bleed surface/scrollbar, while the
  // EditorState doc stays code-only (undo/selection/copy remain clean).
  class ShellOutputWidget extends WidgetType {
    constructor(readonly output: HTMLElement) {
      super();
    }
    override eq(other: WidgetTypeValue): boolean {
      return other instanceof ShellOutputWidget && other.output === this.output;
    }
    override toDOM(): HTMLElement {
      const wrap = options.container.ownerDocument.createElement("div");
      wrap.className = "nl-shell-inline-output";
      wrap.setAttribute("contenteditable", "false");
      wrap.appendChild(this.output);
      return wrap;
    }
    override ignoreEvent(): boolean {
      return true;
    }
  }
  const setOutputEffect = StateEffect.define<HTMLElement | null>();
  interface OutputFieldState {
    output: HTMLElement | null;
    widget: ShellOutputWidget | null;
    decorations: DecorationSet;
  }
  const outputField = StateField.define<OutputFieldState>({
    create() {
      return {
        output: null,
        widget: null,
        decorations: Decoration.none,
      };
    },
    update(value, tr) {
      let next = value;
      for (const effect of tr.effects) {
        if (!effect.is(setOutputEffect)) continue;
        const output = effect.value;
        const widget = output ? new ShellOutputWidget(output) : null;
        next = {
          output,
          widget,
          decorations: widget
            ? Decoration.set([
                Decoration.widget({ widget, block: true, side: 1 }).range(tr.state.doc.length),
              ])
            : Decoration.none,
        };
      }
      if (next !== value) return next;
      if (!value.widget || !tr.docChanged) return value;
      // Re-anchor the same widget instance at the end of the input without
      // touching the document; DOM state (expanded inspectors, buttons) lives
      // in the host-owned output element and is preserved.
      return {
        ...value,
        decorations: Decoration.set([
          Decoration.widget({ widget: value.widget, block: true, side: 1 }).range(
            tr.state.doc.length,
          ),
        ]),
      };
    },
    provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
  });

  const state = EditorState.create({
    doc: options.value,
    extensions: [
      outputField,
      javascript(),
      javascriptLanguage.data.of({ autocomplete: niriCompletions }),
      history(),
      EditorView.lineWrapping,
      bracketMatching(),
      indentOnInput(),
      closeBrackets(),
      autocompletion({
        activateOnTyping: true,
        icons: false,
        tooltipClass: () => "nl-shell-completion",
      }),
      tooltips({ parent: root, position: "fixed" }),
      syntaxHighlighting(highlightStyle),
      theme,
      keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
      Prec.highest(
        keymap.of([
          {
            key: "Enter",
            run(view) {
              if (completionStatus(view.state) === "active") return false;
              if (!shouldSmartRunCode(view.state.doc.toString())) return false;
              options.onRun();
              return true;
            },
          },
          {
            key: "Mod-k",
            run() {
              if (!options.onClear) return false;
              options.onClear();
              return true;
            },
          },
        ]),
      ),
      Prec.highest(
        EditorView.domEventHandlers({
          keydown(event, view) {
            if (event.isComposing || event.defaultPrevented) return false;
            if (
              (event.ctrlKey || event.metaKey) &&
              !event.altKey &&
              event.key.toLowerCase() === "k" &&
              options.onClear
            ) {
              options.onClear();
              event.preventDefault();
              return true;
            }
            const defaults: Record<string, readonly string[]> = {
              "cm-run": ["Mod+Enter"],
              "cm-delete-line": ["Shift+Backspace"],
              "cm-complete": ["Alt+Space"],
            };
            const custom = options.keybindings?.();
            const bindingsFor = (id: string): readonly string[] =>
              custom && Object.prototype.hasOwnProperty.call(custom, id)
                ? (custom[id] ?? [])
                : (defaults[id] ?? []);
            const commands: Record<string, (target: typeof view) => boolean> = {
              "cm-run": () => {
                options.onRun();
                return true;
              },
              "cm-delete-line": (target) => deleteLine(target),
              "cm-complete": (target) => startCompletion(target),
            };
            for (const [id, run] of Object.entries(commands)) {
              const combos = bindingsFor(id);
              if (combos.length === 0) continue;
              if (!combos.some((combo) => matchesEditorKeybinding(event, combo))) continue;
              if (run(view)) {
                event.preventDefault();
                return true;
              }
            }
            return false;
          },
        }),
      ),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) options.onChange(update.state.doc.toString());
      }),
      ...(options.extensions ?? []),
    ],
  });

  const view = new EditorView({ state, parent: options.container });
  return {
    element: view.dom as HTMLElement,
    getValue: () => view.state.doc.toString(),
    setValue(code: string) {
      if (view.state.doc.toString() === code) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } });
    },
    focus() {
      view.focus();
    },
    attachOutput(element: HTMLElement) {
      view.dispatch({ effects: setOutputEffect.of(element) });
      return true;
    },
    destroy() {
      view.destroy();
    },
  };
}

/**
 * Convenience entry: shell UI with CodeMirror 6 wired through its
 * `loadEditor` hook. Importing this module only pulls a tiny wrapper; the
 * actual CodeMirror packages are dynamically imported when a shell mounts.
 */
export function mountShellPaneWithCodeMirror(
  slot: HTMLElement,
  options: Omit<MountShellPaneOptions, "loadEditor">,
  codeMirror: MountShellPaneWithCodeMirrorOptions = {},
): () => void {
  const loadEditor: ShellEditorLoader = (editorOptions) =>
    createCodeMirrorEditor({
      ...editorOptions,
      ...(codeMirror.extensions ? { extensions: codeMirror.extensions } : {}),
      ...(codeMirror.dark !== undefined ? { dark: codeMirror.dark } : {}),
    });
  return mountShellPane(slot, { ...options, loadEditor });
}
