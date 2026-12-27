/**
 * Programmatic Fresh host plugin helper for the niri-layout TUI demo.
 *
 * Pure host wiring: no runtime globals, no timers, no Node/browser APIs.
 * `plugin.ts` is the IIFE entry that feeds Fresh's injected editor and
 * handler bridge into `registerNiriFreshPlugin`.
 */
import {
  mountTuiInFresh,
  type FreshEditorLike,
  type FreshRegisterHandler,
  type FreshSessionHandle,
} from "@niri-layout/fresh";
import { createTuiDemo, type TuiDemoHandle } from "../tui/demo.ts";

export type FreshDemoScenario = "code-graph" | "blender";
export type FreshDemoLocale = "en_US" | "zh_CN";
export type FreshDemoTheme = "day" | "night" | "warm";

export interface FreshDemoBufferInfo {
  id: number;
  name?: string;
  is_virtual?: boolean;
  isVirtual?: boolean;
}

export interface FreshDemoEditorLike extends FreshEditorLike {
  registerCommand(
    name: string,
    description: string,
    handlerName: string,
    context?: string | null,
  ): unknown;
  showBuffer?(bufferId: number): boolean;
  listBuffers?(): ReadonlyArray<FreshDemoBufferInfo>;
  getActiveBufferId?(): number | null | undefined;
  setStatus?(message: string): void;
}

export interface FreshDemoPluginDefaults {
  scenario?: FreshDemoScenario;
  locale?: FreshDemoLocale;
  theme?: FreshDemoTheme;
}

export interface FreshDemoActiveSession {
  readonly bufferId: number;
  scenario: FreshDemoScenario;
  locale: FreshDemoLocale;
  theme: FreshDemoTheme;
  readonly demo: TuiDemoHandle;
  readonly session: FreshSessionHandle;
  getLineTexts(): readonly string[];
}

export interface FreshDemoPluginHandle {
  readonly commandNames: readonly string[];
  openDemo(scenario?: FreshDemoScenario): Promise<boolean>;
  toggleLanguage(): boolean;
  cycleTheme(): boolean;
  getActiveSession(): FreshDemoActiveSession | null;
  destroy(): void;
}

const DEFAULT_SCENARIO: FreshDemoScenario = "code-graph";
const DEFAULT_LOCALE: FreshDemoLocale = "en_US";
const DEFAULT_THEME: FreshDemoTheme = "night";
const BUFFER_NAME = "*niri-layout*";
const MODE_NAME = "niri-layout-demo";
const HANDLER_PREFIX = "niri_layout_demo";

export const FRESH_DEMO_COMMANDS = {
  open: "Niri Layout: Open Demo",
  openBlender: "Niri Layout: Open Demo (Blender)",
  toggleLanguage: "Niri Layout: Toggle Language",
  cycleTheme: "Niri Layout: Cycle Theme",
} as const;

const COMMAND_NAMES: readonly string[] = [
  FRESH_DEMO_COMMANDS.open,
  FRESH_DEMO_COMMANDS.openBlender,
  FRESH_DEMO_COMMANDS.toggleLanguage,
  FRESH_DEMO_COMMANDS.cycleTheme,
];

const COMMAND_HANDLERS = {
  open: `${HANDLER_PREFIX}_command_open`,
  openBlender: `${HANDLER_PREFIX}_command_open_blender`,
  toggleLanguage: `${HANDLER_PREFIX}_command_toggle_language`,
  cycleTheme: `${HANDLER_PREFIX}_command_cycle_theme`,
} as const;

const THEME_CYCLE: readonly FreshDemoTheme[] = ["day", "night", "warm"];

function resolveScenario(
  value: unknown,
  fallback: FreshDemoScenario,
): FreshDemoScenario {
  return value === "code-graph" || value === "blender" ? value : fallback;
}

function resolveLocale(value: unknown, fallback: FreshDemoLocale): FreshDemoLocale {
  return value === "en_US" || value === "zh_CN" ? value : fallback;
}

function resolveTheme(value: unknown, fallback: FreshDemoTheme): FreshDemoTheme {
  return value === "day" || value === "night" || value === "warm" ? value : fallback;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "unknown error";
}

/**
 * Register the niri-layout demo commands and virtual-buffer host wiring on a
 * Fresh editor. Keeps at most one live demo session; re-opening focuses and
 * (when requested) switches the scenario of the existing buffer.
 */
export function registerNiriFreshPlugin(
  editor: FreshDemoEditorLike,
  registerHandler: FreshRegisterHandler,
  defaults: FreshDemoPluginDefaults = {},
): FreshDemoPluginHandle {
  const defaultScenario = resolveScenario(defaults.scenario, DEFAULT_SCENARIO);
  const defaultLocale = resolveLocale(defaults.locale, DEFAULT_LOCALE);
  const defaultTheme = resolveTheme(defaults.theme, DEFAULT_THEME);

  let active: FreshDemoActiveSession | null = null;
  let opening: Promise<boolean> | null = null;

  const isAlive = (session: FreshDemoActiveSession | null): session is FreshDemoActiveSession =>
    session !== null && !session.session.isClosed();

  const notify = (message: string): void => {
    editor.setStatus?.(message);
  };

  const activeTarget = (): FreshDemoActiveSession | null => {
    if (!isAlive(active)) return null;
    const activeBufferId = editor.getActiveBufferId?.();
    if (typeof activeBufferId === "number" && activeBufferId !== active.bufferId) {
      return null;
    }
    return active;
  };

  const closeStaleBuffers = (): void => {
    const list = editor.listBuffers?.();
    if (!Array.isArray(list)) return;
    for (const info of list) {
      if (!info || typeof info.id !== "number") continue;
      if (info.name !== BUFFER_NAME) continue;
      if (info.is_virtual === false || info.isVirtual === false) continue;
      if (active && info.id === active.bufferId) continue;
      try {
        editor.closeBuffer?.(info.id, true);
      } catch {
        // Ignore stale-buffer cleanup errors from the host.
      }
    }
  };

  const openInternal = async (
    requestedScenario?: FreshDemoScenario,
  ): Promise<boolean> => {
    const scenario = resolveScenario(requestedScenario ?? defaultScenario, defaultScenario);
    const existing = isAlive(active) ? active : null;
    if (existing) {
      try {
        if (existing.scenario !== scenario) {
          existing.demo.switchScenario(scenario);
          existing.scenario = scenario;
        }
        editor.showBuffer?.(existing.bufferId);
        existing.session.refresh();
        notify(`Niri Layout: ${scenario} (${existing.locale}, ${existing.theme})`);
        return true;
      } catch (error) {
        notify(`Niri Layout: focus failed: ${errorMessage(error)}`);
        return false;
      }
    }

    active = null;
    closeStaleBuffers();

    const sessionLocale = defaultLocale;
    const sessionTheme = defaultTheme;
    let createdDemo: TuiDemoHandle | null = null;
    let mounted: FreshSessionHandle;
    try {
      mounted = await mountTuiInFresh({
        editor,
        registerHandler,
        bufferName: BUFFER_NAME,
        modeName: MODE_NAME,
        handlerPrefix: HANDLER_PREFIX,
        createApp: ({ cols, rows }) => {
          const demo = createTuiDemo({
            cols,
            rows,
            scenario,
            theme: sessionTheme,
            locale: sessionLocale,
            capabilities: { pointer: "click", wheelModifiers: false, truecolor: true },
            onToast: (message) => editor.setStatus?.(message),
            onQuit: () => {
              const current = active;
              if (current === null || current.demo !== demo) return;
              if (!current.session.isClosed()) {
                try {
                  current.session.destroy();
                } catch {
                  // Ignore host teardown errors during quit.
                }
              }
            },
          });
          createdDemo = demo;
          return demo;
        },
        onClose: () => {
          if (active !== null && active.demo === createdDemo) active = null;
        },
      });
    } catch (error) {
      notify(`Niri Layout: failed to open: ${errorMessage(error)}`);
      return false;
    }

    const demo = createdDemo as TuiDemoHandle | null;
    if (demo === null) {
      notify("Niri Layout: failed to create demo app");
      try {
        mounted.destroy();
      } catch {
        // Ignore host teardown errors after a failed app factory.
      }
      return false;
    }
    if (mounted.isClosed()) {
      notify("Niri Layout: buffer closed during open");
      return false;
    }

    active = {
      bufferId: mounted.bufferId,
      scenario,
      locale: sessionLocale,
      theme: sessionTheme,
      demo,
      session: mounted,
      getLineTexts: () => mounted.getLineTexts(),
    };
    notify(`Niri Layout: ${scenario} (${sessionLocale}, ${sessionTheme})`);
    return true;
  };

  const openDemo = (scenario?: FreshDemoScenario): Promise<boolean> => {
    if (opening !== null) return opening;
    opening = openInternal(scenario)
      .catch((error: unknown) => {
        notify(`Niri Layout: failed to open: ${errorMessage(error)}`);
        return false;
      })
      .finally(() => {
        opening = null;
      });
    return opening;
  };

  const toggleLanguage = (): boolean => {
    const target = activeTarget();
    if (target === null) {
      notify("Niri Layout: no active niri-layout buffer");
      return false;
    }
    const next: FreshDemoLocale = target.locale === "zh_CN" ? "en_US" : "zh_CN";
    try {
      target.demo.setLocale(next);
      target.locale = next;
      target.session.refresh();
      notify(`Niri Layout: language ${next}`);
      return true;
    } catch (error) {
      notify(`Niri Layout: language switch failed: ${errorMessage(error)}`);
      return false;
    }
  };

  const cycleTheme = (): boolean => {
    const target = activeTarget();
    if (target === null) {
      notify("Niri Layout: no active niri-layout buffer");
      return false;
    }
    const currentIndex = THEME_CYCLE.indexOf(target.theme);
    const next = THEME_CYCLE[(currentIndex + 1) % THEME_CYCLE.length] ?? "day";
    try {
      target.demo.getLayoutHandle().controls.setTheme(next);
      target.theme = next;
      target.session.refresh();
      notify(`Niri Layout: theme ${next}`);
      return true;
    } catch (error) {
      notify(`Niri Layout: theme switch failed: ${errorMessage(error)}`);
      return false;
    }
  };

  registerHandler(COMMAND_HANDLERS.open, () => openDemo());
  registerHandler(COMMAND_HANDLERS.openBlender, () => openDemo("blender"));
  registerHandler(COMMAND_HANDLERS.toggleLanguage, () => toggleLanguage());
  registerHandler(COMMAND_HANDLERS.cycleTheme, () => cycleTheme());

  if (typeof editor.registerCommand === "function") {
    editor.registerCommand(
      FRESH_DEMO_COMMANDS.open,
      "Open the niri-layout demo in a virtual buffer",
      COMMAND_HANDLERS.open,
      null,
    );
    editor.registerCommand(
      FRESH_DEMO_COMMANDS.openBlender,
      "Open the niri-layout Blender demo scenario",
      COMMAND_HANDLERS.openBlender,
      null,
    );
    editor.registerCommand(
      FRESH_DEMO_COMMANDS.toggleLanguage,
      "Toggle language on the active niri-layout buffer",
      COMMAND_HANDLERS.toggleLanguage,
      null,
    );
    editor.registerCommand(
      FRESH_DEMO_COMMANDS.cycleTheme,
      "Cycle the theme on the active niri-layout buffer",
      COMMAND_HANDLERS.cycleTheme,
      null,
    );
  }

  return {
    commandNames: COMMAND_NAMES,
    openDemo,
    toggleLanguage,
    cycleTheme,
    getActiveSession: () => (isAlive(active) ? active : null),
    destroy: () => {
      const current = active;
      active = null;
      if (current !== null && !current.session.isClosed()) {
        try {
          current.session.destroy();
        } catch {
          // Ignore host teardown errors during plugin destroy.
        }
      }
    },
  };
}
