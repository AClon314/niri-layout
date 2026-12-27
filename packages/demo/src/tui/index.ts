/**
 * Host-agnostic TUI demo entry: rich mock pane content plus the full demo
 * controller (shared with the ANSI CLI and the Fresh QuickJS plugin). This
 * barrel has zero host/runtime globals.
 */
export { createTuiDemo } from "./demo.ts";
export { renderDemoPaneLines } from "./content.ts";
export type {
  DemoLocale,
  DemoLocalePreference,
  DemoModifierKey,
  TuiDemoHandle,
  TuiDemoOptions,
  TuiDemoStorage,
} from "./demo.ts";
