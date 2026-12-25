export { createTextareaEditor, shouldSmartRunCode } from "./editor.ts";
export { ShellApiError } from "./api.ts";
export {
  createNiriShellApi,
  formatShellValue,
  runBrowserCode,
  runBrowserCodeEntries,
  runShellCode,
  runShellCodeEntries,
} from "./runner.ts";
export { mountShellPane } from "./shell.ts";
export { createMemoryShellStateStore } from "./state.ts";
export { ensureShellStyles, SHELL_STYLES } from "./styles.ts";
export {
  createInspectorSession,
  entriesToText,
  inspectOwnProperties,
  type InspectorProperty,
  type InspectorSession,
  type InspectResult,
} from "./inspector.ts";
export type {
  MountShellPaneOptions,
  ShellBridge,
  ShellBridgeRequest,
  ShellBridgeResult,
  ShellEditor,
  ShellEditorLoader,
  ShellI18n,
  ShellEditorOptions,
  ShellHost,
  ShellPaneOptions,
  ShellRuntimeId,
  ShellState,
  ShellStateStore,
  ShellConsoleEntry,
  ShellConsoleKind,
  ShellTargetPattern,
  PaneSearchQuery,
  PipeSearchQuery,
  LayerSearchQuery,
  PaneInfo,
  PipeInfo,
  LayerInfo,
  ShellPipePatch,
  ShellLayerPatch,
} from "./types.ts";
