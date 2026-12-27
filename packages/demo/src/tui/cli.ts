#!/usr/bin/env bun
/**
 * Independent terminal runner for the host-agnostic TUI demo.
 * Only this module touches process streams, raw mode and ANSI terminal
 * escape sequences; the demo itself stays pure/portable.
 */
import { activeLayer } from "@niri-layout/core";
import {
  createAnsiTerminalDriver,
  frameToAnsi,
  parseAnsiInput,
} from "@niri-layout/tui/ansi";
import type {
  TuiDensityName,
  TuiEvent,
  TuiThemeName,
} from "@niri-layout/tui";
import type { AnsiInputLike } from "@niri-layout/tui/ansi";
import type { ScenarioId } from "../shared/index.ts";
import { createTuiDemo, type DemoLocale, type TuiDemoHandle } from "./index.ts";

interface CliOptions {
  interactive: boolean;
  snapshot: boolean;
  help: boolean;
  scenario?: ScenarioId;
  theme?: TuiThemeName;
  density?: TuiDensityName;
  locale?: DemoLocale;
  cols?: number;
  rows?: number;
}

const USAGE = `niri-layout TUI demo

Usage:
  bun run packages/demo/src/tui/cli.ts [options]

Options:
  --interactive                 Run the live terminal UI (default on a TTY)
  --snapshot | --script         Render one frame to stdout and exit
  --scenario=code-graph|blender Demo scenario
  --theme=day|night|warm        Color theme
  --density=compact|default|touch  Spacing density
  --lang=en_US|zh_CN            Interface language
  --cols=N --rows=N             Terminal size
  --help                        Show this help

Interactive keys: Alt+P launcher · Alt+V float · Alt+Shift+L layers ·
Alt+S settings · F1 help · Ctrl+Shift+Enter exclusive · q / Ctrl+C quit.
`;

function parsePositiveInt(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`invalid ${name}: ${raw}`);
  }
  return Math.max(1, Math.floor(value));
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    interactive: false,
    snapshot: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--interactive" || arg === "-i") {
      options.interactive = true;
      continue;
    }
    if (arg === "--snapshot" || arg === "--script") {
      options.snapshot = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument: ${arg}`);
    }
    const eq = arg.indexOf("=");
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    const inlineValue = eq >= 0 ? arg.slice(eq + 1) : undefined;
    const readValue = (): string => {
      if (inlineValue !== undefined) return inlineValue;
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) {
        throw new Error(`missing value for ${name}`);
      }
      index += 1;
      return next;
    };
    switch (name) {
      case "--scenario": {
        const value = readValue();
        if (value !== "code-graph" && value !== "blender") {
          throw new Error(`invalid scenario: ${value}`);
        }
        options.scenario = value;
        break;
      }
      case "--theme": {
        const value = readValue();
        if (value === "auto" || value === "day" || value === "night" || value === "warm") {
          if (value !== "auto") options.theme = value;
        } else {
          throw new Error(`invalid theme: ${value}`);
        }
        break;
      }
      case "--density": {
        const value = readValue();
        if (value === "auto") {
          // Auto density resolves through the demo default.
        } else if (value === "compact" || value === "default" || value === "touch") {
          options.density = value;
        } else {
          throw new Error(`invalid density: ${value}`);
        }
        break;
      }
      case "--lang":
      case "--locale": {
        const value = readValue();
        if (value === "en_US" || value === "zh_CN") options.locale = value;
        else if (value === "auto") {
          // Auto locale resolves to en_US in this host-agnostic runner.
        } else {
          throw new Error(`invalid language: ${value}`);
        }
        break;
      }
      case "--cols":
        options.cols = parsePositiveInt("cols", readValue());
        break;
      case "--rows":
        options.rows = parsePositiveInt("rows", readValue());
        break;
      default:
        throw new Error(`unknown option: ${name}`);
    }
  }
  return options;
}

function main(): void {
  let parsed: CliOptions;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exitCode = 1;
    return;
  }
  if (parsed.help) {
    process.stdout.write(USAGE);
    return;
  }

  const cols = parsed.cols ?? process.stdout.columns ?? 100;
  const rows = parsed.rows ?? process.stdout.rows ?? 30;
  const isTty = Boolean(process.stdout.isTTY);
  const runSnapshot = parsed.snapshot || (!parsed.interactive && !isTty);

  if (runSnapshot) {
    const demo = createTuiDemo({
      cols,
      rows,
      ...(parsed.scenario ? { scenario: parsed.scenario } : {}),
      ...(parsed.theme ? { theme: parsed.theme } : {}),
      ...(parsed.density ? { density: parsed.density } : {}),
      ...(parsed.locale ? { locale: parsed.locale } : {}),
      capabilities: { pointer: "full", wheelModifiers: true, truecolor: true },
    });
    const frame = demo.render();
    const ansi = frameToAnsi(frame, { truecolor: true, diffOnly: false, syncUpdate: false });
    // Convert cursor-addressed row jumps into real newlines so piped/scrollback
    // snapshots render line-by-line in any terminal or log viewer.
    const lines = ansi
      .replace(/^\u001b\[1;1H/, "")
      .replace(/\u001b\[\d+;1H/g, "\n");
    process.stdout.write(`${lines}\n`);
    demo.destroy();
    return;
  }

  let demo: TuiDemoHandle | null = null;
  let exiting = false;
  const driver = createAnsiTerminalDriver({
    input: process.stdin as unknown as AnsiInputLike,
    output: process.stdout,
    altScreen: true,
    mouse: true,
    truecolor: true,
    diffOnly: true,
    syncUpdate: true,
    autoStart: false,
    onData: (data: string) => {
      for (const event of parseAnsiInput(data)) handleEvent(event);
    },
    onResize: (nextCols: number, nextRows: number) => {
      demo?.resize(nextCols, nextRows);
    },
  });

  const quit = (): void => {
    if (exiting) return;
    exiting = true;
    try {
      demo?.destroy();
    } catch {
      // ignore teardown errors
    }
    demo = null;
    try {
      driver.stop();
    } catch {
      // ignore terminal restore errors
    }
    process.exit(0);
  };

  const handleEvent = (event: TuiEvent): void => {
    if (exiting || !demo) return;
    const isPlainQuitKey =
      (event.type === "key" &&
        !event.ctrl &&
        !event.alt &&
        !event.meta &&
        !event.shift &&
        event.key.toLowerCase() === "q") ||
      (event.type === "text" && event.text === "q");
    if (event.type === "key" && event.ctrl === true && event.key.toLowerCase() === "c") {
      quit();
      return;
    }
    if (isPlainQuitKey) {
      const doc = demo.getDoc();
      const layer = activeLayer(doc);
      const pane = layer?.activePaneId ? doc.nodes[layer.activePaneId] : undefined;
      const shellFocused = pane?.kind === "pane" && pane.paneType === "shell";
      const handle = demo.getLayoutHandle();
      const overlayOpen =
        handle.overlays.getSettingsState().open ||
        handle.overlays.isLayersOpen() ||
        handle.overlays.isHelpOpen() ||
        demo.isLauncherOpen();
      if (!shellFocused && !overlayOpen) {
        quit();
        return;
      }
    }
    demo.dispatchEvent(event);
  };

  demo = createTuiDemo({
    cols: driver.cols,
    rows: driver.rows,
    ...(parsed.scenario ? { scenario: parsed.scenario } : {}),
    ...(parsed.theme ? { theme: parsed.theme } : {}),
    ...(parsed.density ? { density: parsed.density } : {}),
    ...(parsed.locale ? { locale: parsed.locale } : {}),
    capabilities: { pointer: "full", wheelModifiers: true, truecolor: true },
    onRender: (frame) => {
      if (driver.started) driver.write(frame);
    },
    onQuit: () => quit(),
  });

  process.on("SIGINT", () => quit());
  process.on("uncaughtException", (error) => {
    try {
      driver.stop();
    } catch {
      // ignore
    }
    process.stderr.write(`${error.stack ?? String(error)}\n`);
    process.exit(1);
  });
  driver.start();
  if (demo) {
    driver.write(demo.render(), { diffOnly: false });
  }
}

main();
