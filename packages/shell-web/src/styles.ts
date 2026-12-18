/**
 * Shell UI styles. Scoped under `.nl-shell` and driven by host-overridable
 * CSS custom properties (with fallbacks to the layout renderer's variables).
 * Injected lazily by `ensureShellStyles`, so importing the package has no
 * module-level side effects.
 */
export const SHELL_STYLES = /* css */ `
.nl-shell,
.nl-shell-bar {
  --_nl-shell-bg: var(--nl-shell-bg, var(--layout-pane-bg, #ffffff));
  --_nl-shell-fg: var(--nl-shell-fg, var(--layout-fg, #1f2933));
  --_nl-shell-muted: var(--nl-shell-muted, color-mix(in srgb, var(--_nl-shell-fg) 62%, transparent));
  --_nl-shell-border: var(--nl-shell-border, var(--layout-pane-border, #c9c9c9));
  --_nl-shell-soft-border: var(--nl-shell-soft-border, color-mix(in srgb, var(--_nl-shell-border) 62%, transparent));
  --_nl-shell-accent: var(--nl-shell-accent, var(--layout-accent, #2563eb));
  --_nl-shell-code-bg: var(--nl-shell-code-bg, var(--_nl-shell-bg));
  --_nl-shell-output-bg: var(--nl-shell-output-bg, color-mix(in srgb, var(--_nl-shell-fg) 6%, var(--_nl-shell-bg)));
  --_nl-shell-button-bg: var(--nl-shell-button-bg, var(--_nl-shell-bg));
  --_nl-shell-button-fg: var(--nl-shell-button-fg, var(--_nl-shell-fg));
  --_nl-shell-font: var(--nl-shell-font, var(--layout-font-family, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  --_nl-shell-mono: var(--nl-shell-mono, var(--_nl-shell-font));
  --_nl-shell-editor-height: var(--nl-shell-editor-height, 140px);
  --_nl-shell-syntax-keyword: var(--nl-shell-syntax-keyword, var(--_nl-shell-accent));
  --_nl-shell-syntax-string: var(--nl-shell-syntax-string, color-mix(in srgb, var(--_nl-shell-accent) 32%, var(--_nl-shell-fg)));
  --_nl-shell-syntax-number: var(--nl-shell-syntax-number, color-mix(in srgb, var(--_nl-shell-accent) 52%, var(--_nl-shell-fg)));
  --_nl-shell-syntax-comment: var(--nl-shell-syntax-comment, color-mix(in srgb, var(--_nl-shell-fg) 52%, transparent));
  --_nl-shell-syntax-invalid: var(--nl-shell-syntax-invalid, #d14343);
}

.nl-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
  padding: 5px 6px 4px;
  color: var(--_nl-shell-fg);
  font: 11px/1.35 var(--_nl-shell-font);
  box-sizing: border-box;
}

.nl-shell *,
.nl-shell *::before,
.nl-shell *::after {
  box-sizing: border-box;
}

.nl-shell-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  min-width: 0;
  font: 9px/1.2 var(--_nl-shell-mono);
  letter-spacing: .04em;
  color: var(--_nl-shell-muted);
  white-space: nowrap;
}
.nl-shell-bar.is-in-title {
  justify-content: flex-end;
  overflow: hidden;
  /* Never shrink the control group: the title text collapses first, then the
     container query hides the runtime select before Run/Clear could clip. */
  flex: 0 0 auto;
  min-width: 0;
  max-width: 100%;
}
.nl-shell-bar.is-in-title .nl-shell-status { display: none; }
.nl-shell-bar.is-in-title .nl-shell-tag { display: none; }
/* Responsive toolbar in the pane title: first the title text collapses, then
   the runtime select shrinks/hides before Run/Clear can ever be clipped. */
.nl-shell-bar.is-in-title .nl-shell-runtime {
  flex: 0 1 auto;
  width: auto;
  min-width: 0;
  max-width: 128px;
}
.nl-shell-bar.is-in-title .nl-shell-btn {
  flex: 0 0 auto;
}
@container nl-pane-title (max-width: 220px) {
  .nl-shell-bar.is-in-title .nl-shell-runtime { display: none; }
}
@container nl-pane-title (max-width: 150px) {
  .nl-shell-bar.is-in-title { gap: 3px; }
  /* At the minimum pane width (120px) the title slot has ~64px beside the
     close action. Collapse Run/Clear to compact icon buttons so they stay
     visible and clickable instead of clipping. */
  .nl-shell-bar.is-in-title .nl-shell-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    min-width: 24px;
    padding: 0;
    font-size: 0;
    line-height: 1;
  }
  .nl-shell-bar.is-in-title .nl-shell-run::before {
    content: "▶";
    font-size: 11px;
    line-height: 1;
  }
  .nl-shell-bar.is-in-title .nl-shell-clear::before {
    content: "⌫";
    font-size: 12px;
    line-height: 1;
  }
}

.nl-shell-tag {
  color: var(--_nl-shell-accent);
  border: 1px solid var(--_nl-shell-border);
  border-radius: 4px;
  padding: 0 3px;
  background: var(--_nl-shell-output-bg);
  text-transform: uppercase;
}

.nl-shell-runtime {
  height: calc(var(--layout-control-size, 32px) - 8px);
  max-width: 128px;
  padding: 0 4px;
  background: var(--_nl-shell-code-bg);
  color: var(--_nl-shell-fg);
  border: 1px solid var(--_nl-shell-border);
  border-radius: 5px;
  font: 10px/1.2 var(--_nl-shell-mono);
}

.nl-shell-btn {
  appearance: none;
  min-height: calc(var(--layout-control-size, 32px) - 8px);
  padding: 0 7px;
  border: 1px solid var(--_nl-shell-border);
  border-radius: 5px;
  background: var(--_nl-shell-button-bg);
  color: var(--_nl-shell-button-fg);
  font: 500 10.5px/1 var(--_nl-shell-mono);
  cursor: pointer;
  white-space: nowrap;
}

.nl-shell-btn:hover:not(:disabled) {
  border-color: var(--_nl-shell-accent);
}

.nl-shell-btn:focus-visible {
  outline: 2px solid var(--_nl-shell-accent);
  outline-offset: 1px;
}

.nl-shell-btn:disabled {
  opacity: .38;
  cursor: default;
}

.nl-shell-btn-primary {
  background: var(--_nl-shell-accent);
  border-color: var(--_nl-shell-accent);
  color: var(--_nl-shell-bg);
}

.nl-shell-status {
  margin-left: auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--_nl-shell-muted);
  font: 10px/1.2 var(--_nl-shell-mono);
}

.nl-shell-editor {
  display: flex;
  flex-direction: column;
  min-height: 100px;
  font: 11px/1.5 var(--_nl-shell-mono);
}

.nl-shell-code {
  width: 100%;
  min-height: 100px;
  resize: vertical;
  padding: 6px;
  background: var(--_nl-shell-code-bg);
  color: var(--_nl-shell-fg);
  border: 1px solid var(--_nl-shell-border);
  border-radius: 6px;
  font: 11px/1.5 var(--_nl-shell-mono);
  tab-size: 2;
}

.nl-shell-code:focus-visible {
  outline: 2px solid var(--_nl-shell-accent);
  outline-offset: 1px;
}

.nl-shell-editor .cm-editor {
  height: var(--_nl-shell-editor-height);
  border: 1px solid var(--_nl-shell-border);
  border-radius: 6px;
  overflow: hidden;
}

.nl-shell-editor .cm-scroller {
  font: 11px/1.5 var(--_nl-shell-mono);
}

.nl-shell-output {
  margin: 0;
  min-height: 0;
  max-height: 180px;
  overflow: auto;
  padding: 5px 6px;
  background: var(--_nl-shell-output-bg);
  color: var(--_nl-shell-fg);
  border: 1px solid var(--_nl-shell-soft-border);
  border-radius: 6px;
  font: 10.5px/1.4 var(--_nl-shell-mono);
  white-space: normal;
  overflow-wrap: anywhere;
}
.nl-shell-output[data-empty="true"] { display: none; }
.nl-shell-line {
  display: block;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.nl-shell-line[data-kind="error"] { color: var(--_nl-shell-syntax-invalid, #d14343); }
.nl-shell-line[data-kind="warn"] { color: var(--_nl-shell-syntax-number, #9a6700); }
.nl-shell-line[data-kind="text"] { opacity: .7; }
.nl-shell-line-kind {
  display: inline-block;
  min-width: 10px;
  margin-right: 4px;
  opacity: .5;
  user-select: none;
}
.nl-shell-value { display: inline; }
.nl-shell-value.is-string { color: var(--_nl-shell-syntax-string); }
.nl-shell-value.is-number,
.nl-shell-value.is-bigint,
.nl-shell-value.is-boolean { color: var(--_nl-shell-syntax-number); }
.nl-shell-value.is-function { color: var(--_nl-shell-syntax-keyword); }
.nl-shell-value.is-null,
.nl-shell-value.is-undefined { opacity: .55; }
.nl-shell-expander {
  appearance: none;
  border: 1px solid var(--_nl-shell-soft-border);
  border-radius: 3px;
  background: transparent;
  color: inherit;
  padding: 0 3px;
  margin: 0;
  font: inherit;
  line-height: 1.25;
  cursor: pointer;
}
.nl-shell-expander:hover,
.nl-shell-expander:focus-visible {
  border-color: var(--_nl-shell-accent);
  outline: none;
}
.nl-shell-children {
  display: block;
  margin: 2px 0 3px 10px;
  padding-left: 7px;
  border-left: 1px solid var(--_nl-shell-soft-border);
}
.nl-shell-children[hidden] { display: none; }
.nl-shell-prop {
  display: block;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.nl-shell-prop-key { opacity: .72; }
.nl-shell-getter {
  opacity: .55;
  font-style: italic;
  cursor: help;
}
.nl-shell-note { opacity: .6; font-style: italic; }
.nl-shell-note.is-error { color: var(--_nl-shell-syntax-invalid, #d14343); opacity: 1; }
.nl-shell-inspect-bar {
  position: absolute;
  right: 8px;
  bottom: 8px;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 5px;
  border-radius: 5px;
  background: var(--_nl-shell-output-bg);
  border: 1px solid var(--_nl-shell-soft-border);
  box-shadow: 0 3px 10px rgb(0 0 0 / .18);
  color: var(--_nl-shell-muted);
  font-size: 9.5px;
}
.nl-shell-inspect-bar[hidden] { display: none; }
.nl-shell-inspect-label { opacity: .7; }

/* Assistive-only security note (no vertical row). */
.nl-shell-foot {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.nl-shell-foot > span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nl-shell-foot > span:last-child {
  max-width: 55%;
  text-align: right;
}
`;

export function ensureShellStyles(doc: Document = document): void {
  if (doc.getElementById("nl-shell-styles")) return;
  const style = doc.createElement("style");
  style.id = "nl-shell-styles";
  style.textContent = SHELL_STYLES;
  doc.head.appendChild(style);
}
