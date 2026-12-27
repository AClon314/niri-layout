/**
 * Shell UI styles. Scoped under `.nl-shell` and driven by host-overridable
 * CSS custom properties (with fallbacks to the layout renderer's variables).
 * Injected lazily by `ensureShellStyles`, so importing the package has no
 * module-level side effects.
 */
export const SHELL_STYLES = /* css */ `
.nl-shell,
.nl-shell-bar {
  --_nl-shell-bg: var(--nl-shell-bg, var(--layout-pane-bg, oklch(1 0 0)));
  --_nl-shell-fg: var(--nl-shell-fg, var(--layout-fg, oklch(0.276 0.0233 248.68)));
  --_nl-shell-muted: var(--nl-shell-muted, color-mix(in oklab, var(--_nl-shell-fg) 62%, transparent));
  --_nl-shell-border: var(--nl-shell-border, var(--layout-pane-border, oklch(0.8359 0 0)));
  --_nl-shell-soft-border: var(--nl-shell-soft-border, color-mix(in oklab, var(--_nl-shell-border) 62%, transparent));
  --_nl-shell-accent: var(--nl-shell-accent, var(--layout-accent, oklch(0.5461 0.2152 262.88)));
  --_nl-shell-code-bg: var(--nl-shell-code-bg, var(--_nl-shell-bg));
  --_nl-shell-output-bg: var(--nl-shell-output-bg, color-mix(in oklab, var(--_nl-shell-fg) 6%, var(--_nl-shell-bg)));
  --_nl-shell-button-bg: var(--nl-shell-button-bg, var(--_nl-shell-bg));
  --_nl-shell-button-fg: var(--nl-shell-button-fg, var(--_nl-shell-fg));
  --_nl-shell-font: var(--nl-shell-font, var(--layout-font-family, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace));
  --_nl-shell-mono: var(--nl-shell-mono, var(--_nl-shell-font));
  --_nl-shell-syntax-keyword: var(--nl-shell-syntax-keyword, var(--_nl-shell-accent));
  --_nl-shell-syntax-string: var(--nl-shell-syntax-string, color-mix(in oklab, var(--_nl-shell-accent) 32%, var(--_nl-shell-fg)));
  --_nl-shell-syntax-number: var(--nl-shell-syntax-number, color-mix(in oklab, var(--_nl-shell-accent) 52%, var(--_nl-shell-fg)));
  --_nl-shell-syntax-comment: var(--nl-shell-syntax-comment, color-mix(in oklab, var(--_nl-shell-fg) 52%, transparent));
  --_nl-shell-syntax-invalid: var(--nl-shell-syntax-invalid, oklch(0.5858 0.1788 24.53));
}

.nl-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 160px;
  gap: 0;
  padding: 0;
  overflow: hidden;
  color: var(--_nl-shell-fg);
  background: var(--_nl-shell-code-bg);
  font: var(--layout-font-size-sm, 11px)/1.5 var(--_nl-shell-mono);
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
  font: var(--layout-font-size-xs, 10px)/1.2 var(--_nl-shell-mono);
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
    font-size: var(--layout-font-size-sm, 11px);
    line-height: 1;
  }
  .nl-shell-bar.is-in-title .nl-shell-clear::before {
    content: "⌫";
    font-size: var(--layout-font-size, 12px);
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
  border-radius: var(--layout-radius);
  font: var(--layout-font-size-xs, 10px)/1.2 var(--_nl-shell-mono);
}

.nl-shell-btn {
  appearance: none;
  min-height: calc(var(--layout-control-size, 32px) - 8px);
  padding: 0 7px;
  border: 1px solid var(--_nl-shell-border);
  border-radius: var(--layout-radius);
  background: var(--_nl-shell-button-bg);
  color: var(--_nl-shell-button-fg);
  font: 500 var(--layout-font-size-sm, 11px)/1 var(--_nl-shell-mono);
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
  font: var(--layout-font-size-xs, 10px)/1.2 var(--_nl-shell-mono);
}

.nl-shell-editor {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font: inherit;
}

.nl-shell-code {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  min-height: 0;
  resize: none;
  padding: 10px 12px;
  background: transparent;
  color: var(--_nl-shell-fg);
  border: 0;
  border-radius: 0;
  font: inherit;
  line-height: 1.5;
  tab-size: 2;
  outline: none;
}

.nl-shell-code:focus-visible {
  box-shadow: inset 0 0 0 2px var(--_nl-shell-accent);
}

.nl-shell-editor .cm-editor {
  flex: 1 1 auto;
  width: 100%;
  height: 100%;
  border: 0;
  border-radius: 0;
  background: transparent;
  overflow: hidden;
}

.nl-shell-editor .cm-scroller {
  font: inherit;
  line-height: 1.5;
}

/* Inline output inside the single editor surface: no separate card box. */
.nl-shell-inline-output {
  display: block;
  width: 100%;
  min-width: 0;
  margin-top: 6px;
  border-top: 1px solid var(--_nl-shell-soft-border);
  user-select: text;
}
.nl-shell-inline-output:has(> .nl-shell-output[data-empty="true"]) { display: none; }

.nl-shell-output {
  margin: 0;
  min-height: 0;
  padding: 8px 12px 14px;
  background: transparent;
  color: var(--_nl-shell-fg);
  border: 0;
  font: calc(var(--layout-font-size-sm, 11px) * .96)/1.5 var(--_nl-shell-mono);
  white-space: normal;
  overflow-wrap: anywhere;
}
/* Plain textarea fallback docks the same output inside the shared surface. */
.nl-shell-editor > .nl-shell-output {
  flex: 0 1 auto;
  max-height: 45%;
  overflow: auto;
  border-top: 1px solid var(--_nl-shell-soft-border);
  background: color-mix(in oklab, var(--_nl-shell-fg) 3%, transparent);
}
.nl-shell-output[data-empty="true"] { display: none; }
.nl-shell-line {
  display: block;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.nl-shell-line[data-kind="error"] { color: var(--_nl-shell-syntax-invalid, oklch(0.5858 0.1788 24.53)); }
.nl-shell-line[data-kind="warn"] { color: var(--_nl-shell-syntax-number, oklch(0.5542 0.1169 75.01)); }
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
.nl-shell-note.is-error { color: var(--_nl-shell-syntax-invalid, oklch(0.5858 0.1788 24.53)); opacity: 1; }
.nl-shell-inspect-bar {
  position: sticky;
  bottom: 2px;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: max-content;
  margin: 4px 0 0 auto;
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--_nl-shell-output-bg);
  border: 1px solid var(--_nl-shell-soft-border);
  box-shadow: 0 3px 10px oklch(0 0 0 / 0.18);
  color: var(--_nl-shell-muted);
  font-size: var(--layout-font-size-xs, 10px);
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
