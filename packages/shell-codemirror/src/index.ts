import { createNiriCompletionSource } from "./completions.ts";
import type { Extension } from "@codemirror/state";
import type {
  MountShellPaneOptions,
  ShellEditor,
  ShellEditorLoader,
  ShellEditorOptions,
} from "@niri-layout/shell-web";
import { mountShellPane } from "@niri-layout/shell-web";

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

  const { EditorState, Prec } = stateMod;
  const { EditorView, keymap, tooltips } = viewMod;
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
    startCompletion,
  } = autocompleteMod;
  const { javascript, javascriptLanguage } = jsMod;
  const { tags } = highlightMod;

  const accent = "var(--nl-shell-accent, var(--layout-accent, #2563eb))";
  const fg = "var(--nl-shell-fg, var(--layout-fg, #1f2933))";
  const codeBg = "var(--nl-shell-code-bg, var(--layout-pane-bg, #ffffff))";
  const border = "var(--nl-shell-border, var(--layout-pane-border, #c9c9c9))";
  const muted =
    "var(--nl-shell-muted, color-mix(in srgb, var(--nl-shell-fg, var(--layout-fg, #1f2933)) 62%, transparent))";
  const mono =
    "var(--nl-shell-mono, var(--nl-shell-font, var(--layout-font-family, ui-monospace, SFMono-Regular, Menlo, monospace)))";

  const highlightStyle = HighlightStyle.define([
    {
      tag: [tags.keyword, tags.controlKeyword, tags.definitionKeyword, tags.operatorKeyword, tags.modifier],
      color: "var(--nl-shell-syntax-keyword, var(--_nl-shell-syntax-keyword, #2563eb))",
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment, tags.meta],
      color: "var(--nl-shell-syntax-comment, var(--_nl-shell-syntax-comment, #7b8794))",
      fontStyle: "italic",
    },
    {
      tag: [tags.string, tags.character, tags.attributeValue, tags.regexp, tags.escape, tags.special(tags.string)],
      color: "var(--nl-shell-syntax-string, var(--_nl-shell-syntax-string, #3f7f5f))",
    },
    {
      tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom],
      color: "var(--nl-shell-syntax-number, var(--_nl-shell-syntax-number, #9a6700))",
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace],
      color: "var(--nl-shell-syntax-number, var(--_nl-shell-syntax-number, #9a6700))",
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
      color: "var(--nl-shell-syntax-invalid, #d14343)",
      textDecoration: "underline wavy",
    },
  ]);

  const theme = EditorView.theme(
    {
      "&.cm-focused": {
        outline: `2px solid ${accent}`,
        outlineOffset: "1px",
      },
      ".cm-scroller": {
        color: fg,
        backgroundColor: codeBg,
        fontFamily: mono,
        lineHeight: "1.5",
      },
      ".cm-content": {
        caretColor: accent,
        padding: "6px 0",
      },
      ".cm-line": {
        padding: "0 8px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: accent,
      },
      ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": {
        backgroundColor: `color-mix(in srgb, ${accent} 30%, transparent)`,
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

  const state = EditorState.create({
    doc: options.value,
    extensions: [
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
        EditorView.domEventHandlers({
          keydown(event, view) {
            if (event.isComposing || event.defaultPrevented) return false;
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
    destroy() {
      view.destroy();
    },
  };
}

/**
 * Convenience entry: shell-web UI with CodeMirror 6 wired through its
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
