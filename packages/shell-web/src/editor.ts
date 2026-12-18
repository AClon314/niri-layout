import type { ShellEditor, ShellEditorOptions } from "./types.ts";

/** Dependency-free fallback editor: a plain resizable textarea. */
export function createTextareaEditor(options: ShellEditorOptions): ShellEditor {
  const textarea = document.createElement("textarea");
  textarea.className = "nl-shell-code";
  textarea.spellcheck = false;
  textarea.setAttribute("aria-label", options.ariaLabel ?? "JavaScript source");
  textarea.placeholder = options.placeholder ?? "return 1 + 1; // Ctrl/Cmd+Enter to run";
  textarea.value = options.value;

  const onInput = (): void => options.onChange(textarea.value);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      options.onRun();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
      if (options.onClear) {
        event.preventDefault();
        options.onClear();
      }
      return;
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      shouldSmartRunCode(textarea.value)
    ) {
      event.preventDefault();
      options.onRun();
    }
  };
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("keydown", onKeyDown);

  return {
    element: textarea,
    getValue: () => textarea.value,
    setValue(code) {
      if (textarea.value !== code) textarea.value = code;
    },
    focus() {
      textarea.focus();
    },
    destroy() {
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("keydown", onKeyDown);
      textarea.remove();
    },
  };
}


/**
 * Conservative IPython-style smart-Enter predicate: a non-empty, single-line,
 * bracket/quote-balanced snippet that is not waiting for an operator is
 * complete enough to run on plain Enter. Multi-line drafts always insert a
 * newline on Enter (use Mod+Enter to run explicitly).
 */
export function shouldSmartRunCode(code: string): boolean {
  const text = code.trim();
  if (text.length === 0 || text.includes("\n") || text.includes("\r")) return false;
  // Scan strings/template literals/comments and bracket balance.
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]!;
    const next = text[index + 1];
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "/" && next === "/") break;
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") paren += 1;
    else if (ch === ")") paren -= 1;
    else if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    else if (ch === "{") brace += 1;
    else if (ch === "}") brace -= 1;
    if (paren < 0 || bracket < 0 || brace < 0) return false;
  }
  if (quote || paren !== 0 || bracket !== 0 || brace !== 0) return false;
  // Incomplete trailing operators or punctuation mean more input is expected.
  if (/[+\-*/%=&|?:.,<>^~!\\]$/.test(text)) return false;
  if (/(?:^|[^\w$])(?:await|return|throw|new|typeof|void|delete|in|instanceof|yield|const|let|var|if|else|for|while|switch|case|try|catch|finally|class|function)$/.test(text)) {
    return false;
  }
  return true;
}
