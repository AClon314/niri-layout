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
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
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
