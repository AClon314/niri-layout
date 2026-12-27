/**
 * Fresh plugin entry point. Bundled as a single IIFE and evaluated inside
 * Fresh's sandboxed plugin runtime, where `getEditor` and `registerHandler`
 * are injected globals. Optional runtime globals configure the initial demo
 * scenario, locale and theme.
 */
import type { FreshRegisterHandler } from "@niri-layout/fresh";
import {
  registerNiriFreshPlugin,
  type FreshDemoEditorLike,
  type FreshDemoLocale,
  type FreshDemoPluginDefaults,
  type FreshDemoScenario,
  type FreshDemoTheme,
} from "./index.ts";

declare const getEditor: (() => FreshDemoEditorLike) | undefined;
declare const registerHandler: FreshRegisterHandler | undefined;
declare const NIRI_LAYOUT_FRESH_SCENARIO: unknown;
declare const NIRI_LAYOUT_FRESH_LANG: unknown;
declare const NIRI_LAYOUT_FRESH_THEME: unknown;

function readScenario(): FreshDemoScenario | undefined {
  if (typeof NIRI_LAYOUT_FRESH_SCENARIO === "undefined") return undefined;
  if (NIRI_LAYOUT_FRESH_SCENARIO === "code-graph") return "code-graph";
  if (NIRI_LAYOUT_FRESH_SCENARIO === "blender") return "blender";
  return undefined;
}

function readLocale(): FreshDemoLocale | undefined {
  if (typeof NIRI_LAYOUT_FRESH_LANG === "undefined") return undefined;
  if (NIRI_LAYOUT_FRESH_LANG === "en_US") return "en_US";
  if (NIRI_LAYOUT_FRESH_LANG === "zh_CN") return "zh_CN";
  return undefined;
}

function readTheme(): FreshDemoTheme | undefined {
  if (typeof NIRI_LAYOUT_FRESH_THEME === "undefined") return undefined;
  if (NIRI_LAYOUT_FRESH_THEME === "day") return "day";
  if (NIRI_LAYOUT_FRESH_THEME === "night") return "night";
  if (NIRI_LAYOUT_FRESH_THEME === "warm") return "warm";
  return undefined;
}

if (typeof getEditor === "function" && typeof registerHandler === "function") {
  const defaults: FreshDemoPluginDefaults = {};
  const scenario = readScenario();
  if (scenario !== undefined) defaults.scenario = scenario;
  const locale = readLocale();
  if (locale !== undefined) defaults.locale = locale;
  const theme = readTheme();
  if (theme !== undefined) defaults.theme = theme;
  const editor = getEditor();
  if (editor) registerNiriFreshPlugin(editor, registerHandler, defaults);
}
