export { ShellApiError, createNiriShellApi, type NiriShellApi } from "./api.ts";
export {
  entriesToText,
  formatShellValue,
  inspectOwnProperties,
  createInspectorSession,
  type InspectorProperty,
  type InspectorSession,
  type InspectResult,
  type ShellAbortSignal,
} from "./inspector.ts";
export {
  runBrowserCode,
  runBrowserCodeEntries,
  runShellCode,
  runShellCodeEntries,
  type BrowserRunOptions,
} from "./runner.ts";
export { createMemoryShellStateStore } from "./state.ts";
export { shouldSmartRunCode } from "./smart-run.ts";
export {
  getShellCompletions,
  type ShellCompletionOption,
  type ShellCompletionResult,
} from "./completions.ts";
export {
  collectLauncherItems,
  createShellSession,
  fuzzyScore,
  searchLauncherItems,
  type CollectLauncherItemsOptions,
  type LauncherItem,
  type LauncherItemKind,
  type ShellExecuteResult,
  type ShellSession,
  type ShellSessionOptions,
} from "./launcher.ts";
export type {
  ShellBridge,
  ShellBridgeRequest,
  ShellBridgeResult,
  ShellConsoleEntry,
  ShellConsoleKind,
  ShellHost,
  ShellI18n,
  ShellLayerPatch,
  ShellPaneOptions,
  ShellPipePatch,
  ShellRuntimeId,
  ShellState,
  ShellStateStore,
  ShellTargetPattern,
  PaneInfo,
  PaneSearchQuery,
  PipeInfo,
  PipeSearchQuery,
  LayerInfo,
  LayerSearchQuery,
} from "./types.ts";
