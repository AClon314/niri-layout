import type { Pane } from "@niri-layout/core";

export type ShellRuntimeId = "browser" | "nodejs" | "bun";

export interface ShellBridgeRequest {
  runtime: "nodejs" | "bun";
  code: string;
  timeoutMs?: number;
}

export interface ShellBridgeResult {
  output: string;
  error?: string;
}

export interface ShellBridge {
  run(request: ShellBridgeRequest): Promise<ShellBridgeResult>;
}

declare global {
  interface Window {
    __niriShellBridge?: ShellBridge;
  }
}

export interface ShellPaneOptions {
  id?: string;
  title?: string;
  size?: "fit" | "fill" | number;
  pipeId?: string;
}

/** Host actions exposed to evaluated code as `niri.*` and to completion. */
export interface ShellHost {
  kinds: readonly string[];
  /** Optional action ids for `niri.runAction(...)` completion. */
  actions?: readonly string[];
  addPane(kind?: string, options?: ShellPaneOptions): string | null;
  addPipe(kind?: string, options?: Omit<ShellPaneOptions, "pipeId">): string | null;
  runAction(actionId: string): boolean;
  closeAll(): void;
}

export interface ShellState {
  code: string;
  runtime: ShellRuntimeId;
  output: string;
  running: boolean;
}

export interface ShellStateStore {
  get(paneId: string): ShellState | undefined;
  set(paneId: string, state: ShellState): void;
  delete(paneId: string): void;
}

export interface ShellEditorOptions {
  value: string;
  ariaLabel?: string;
  host: ShellHost;
  /** The element that will receive the editor DOM; useful for theme/measure hooks. */
  container: HTMLElement;
  onChange(code: string): void;
  onRun(): void;
}

export interface ShellEditor {
  element: HTMLElement;
  getValue(): string;
  setValue(code: string): void;
  focus(): void;
  destroy(): void;
}

export type ShellEditorLoader = (
  options: ShellEditorOptions,
) => ShellEditor | Promise<ShellEditor>;

export interface MountShellPaneOptions {
  pane: Pane;
  host: ShellHost;
  store: ShellStateStore;
  /** Optional rich editor (for example CodeMirror). Textarea is the fallback. */
  loadEditor?: ShellEditorLoader;
}
