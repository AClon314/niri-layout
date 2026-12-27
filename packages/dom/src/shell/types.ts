import type { Pane } from "@niri-layout/core";
import type {
  ShellBridge,
  ShellHost,
  ShellI18n,
  ShellStateStore,
} from "@niri-layout/shell";

declare global {
  interface Window {
    __niriShellBridge?: ShellBridge;
  }
}

export interface ShellEditorOptions {
  value: string;
  ariaLabel?: string;
  placeholder?: string;
  host: ShellHost;
  /** Optional translator passed through to editor/completion UI. */
  i18n?: ShellI18n;
  /** The element that will receive the editor DOM; useful for theme/measure hooks. */
  container: HTMLElement;
  onChange(code: string): void;
  onRun(): void;
  /** Optional: Mod-K-style clear of the transcript/output. */
  onClear?(): void;
}

export interface ShellEditor {
  element: HTMLElement;
  getValue(): string;
  setValue(code: string): void;
  focus(): void;
  destroy(): void;
  /**
   * Optional: adopt the host-owned `.nl-shell-output` element inline inside
   * the editor surface (CodeMirror renders it as an end-of-document block
   * widget). Return false/omit to dock it inside the shared surface wrapper.
   */
  attachOutput?(element: HTMLElement): boolean;
}

export type ShellEditorLoader = (
  options: ShellEditorOptions,
) => ShellEditor | Promise<ShellEditor>;

export interface MountShellPaneOptions {
  pane: Pane;
  host: ShellHost;
  store: ShellStateStore;
  /** Optional translator (defaults to bundled en_US); see @niri-layout/i18n. */
  i18n?: ShellI18n;
  /** Optional rich editor (for example CodeMirror). Textarea is the fallback. */
  loadEditor?: ShellEditorLoader;
  /**
   * Optional host-owned header/title slot. When provided, the compact shell
   * toolbar (tag/runtime/Run/Clear) mounts there instead of inside the pane
   * body, leaving the editor/output full height. Removed on cleanup.
   */
  titleSlot?: HTMLElement;
}
