import type {
  DefaultLength,
  LayoutCommand,
  LayoutDoc,
  MaxLength,
  MinLength,
  Pane,
  Pipe,
  Size,
  StripPosition,
} from "@niri-layout/core";
import type { MessageParams } from "@niri-layout/i18n";

export type ShellRuntimeId = "browser" | "nodejs" | "bun";

export interface ShellI18n {
  readonly locale?: string;
  t(key: string, params?: MessageParams): string;
}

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
  size?: Size;
  pipeId?: string;
}

export type ShellTargetPattern =
  | string
  | RegExp
  | ((value: unknown) => boolean);

export interface PaneSearchQuery {
  kind?: string;
  id?: ShellTargetPattern;
  title?: ShellTargetPattern;
  paneType?: ShellTargetPattern;
  type?: ShellTargetPattern;
  pipeId?: ShellTargetPattern;
  layerId?: ShellTargetPattern;
  text?: ShellTargetPattern;
  active?: boolean;
}

export interface PipeSearchQuery extends PaneSearchQuery {
  label?: ShellTargetPattern;
  flowAxis?: "x" | "y";
  flow?: "scroll" | "tabs";
  root?: boolean;
  parentId?: ShellTargetPattern;
}

export interface LayerSearchQuery {
  kind?: string;
  id?: ShellTargetPattern;
  name?: ShellTargetPattern;
  rootId?: ShellTargetPattern;
  active?: boolean;
  visible?: boolean;
  detached?: boolean;
  interactive?: boolean;
  pointerEvents?: "auto" | "none";
  opacity?: number | ShellTargetPattern;
}

export interface PaneInfo {
  kind: "pane";
  id: string;
  title: string;
  paneType?: string;
  pipeId: string | null;
  layerId: string | null;
  active: boolean;
  index: number | null;
  size?: Pane["size"];
}

export interface PipeInfo {
  kind: "pipe";
  id: string;
  label: string;
  title: string;
  flowAxis: "x" | "y";
  flow: "scroll" | "tabs";
  root: boolean;
  active: boolean;
  parentId: string | null;
  layerId: string | null;
  children: string[];
  gap: number | null;
  stripPosition: string;
  maxLength: string | null;
  defaultLength: string;
  minLength: string | null;
  newPaneType: string;
  size?: Pipe["size"];
}

export interface LayerInfo {
  kind: "layer";
  id: string;
  rootId: string;
  rootTitle: string | null;
  active: boolean;
  visible: boolean;
  detached: boolean;
  name?: string;
  opacity: number;
  pointerEvents: "auto" | "none";
  interactive: boolean;
  activePaneId: string | null;
  index: number;
}

export interface ShellLayerPatch {
  visible?: boolean;
  index?: number;
  name?: string | null;
  opacity?: number | null;
  pointerEvents?: "auto" | "none";
}

export interface ShellPipePatch {
  label?: string | null;
  color?: string | null;
  gap?: number | null;
  flow?: "scroll" | "tabs" | null;
  stripPosition?: StripPosition | null;
  maxLength?: MaxLength | null;
  defaultLength?: DefaultLength | null;
  minLength?: MinLength | null;
  newPaneType?: string | null;
  size?: Pane["size"] | null;
}

export type ShellConsoleKind = "log" | "info" | "warn" | "error" | "debug" | "table" | "result" | "text";

export interface ShellConsoleEntry {
  kind: ShellConsoleKind;
  values: unknown[];
}

/** Host actions exposed to evaluated code as `niri.*` and to completion. */
export interface ShellHost {
  kinds: readonly string[];
  /** Optional action ids for `niri.action.run(...)` completion. */
  actions?: readonly string[];
  addPane(kind?: string, options?: ShellPaneOptions): string | null;
  addPipe(kind?: string, options?: Omit<ShellPaneOptions, "pipeId">): string | null;
  runAction(actionId: string): boolean;
  closeAll(): void;
  /** Optional live document snapshot for structured search/read primitives. */
  getDoc?(): LayoutDoc | null;
  /** Optional command dispatcher for activate/close/set primitives. */
  dispatch?(commands: readonly LayoutCommand[]): boolean | void;
}

export interface ShellState {
  code: string;
  runtime: ShellRuntimeId;
  output: string;
  running: boolean;
  /** Optional structured transcript for the interactive console inspector. */
  entries?: ShellConsoleEntry[];
}

export interface ShellStateStore {
  get(paneId: string): ShellState | undefined;
  set(paneId: string, state: ShellState): void;
  delete(paneId: string): void;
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
