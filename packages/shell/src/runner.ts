import { createI18n } from "@niri-layout/i18n";
import { createNiriShellApi, type NiriShellApi } from "./api.ts";
import { entriesToText, formatShellValue, type ShellAbortSignal } from "./inspector.ts";
import type {
  ShellBridge,
  ShellBridgeResult,
  ShellConsoleEntry,
  ShellHost,
  ShellI18n,
  ShellRuntimeId,
} from "./types.ts";

export { createNiriShellApi, formatShellValue };
export type { NiriShellApi };

const defaultRunnerI18n = createI18n();

export interface BrowserRunOptions {
  signal?: ShellAbortSignal;
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...values: unknown[]) => Promise<unknown>;

/**
 * Execute browser JS and capture structured console entries. Returns raw
 * values so the shell can render an interactive lazy inspector; getters are
 * never evaluated by the renderer.
 */
export async function runBrowserCodeEntries(
  code: string,
  niri: NiriShellApi,
  options: BrowserRunOptions = {},
): Promise<ShellConsoleEntry[]> {
  if (options.signal?.aborted) {
    return [{ kind: "text", values: ["(cancelled)"] }];
  }
  const entries: ShellConsoleEntry[] = [];
  const push = (kind: ShellConsoleEntry["kind"], args: unknown[]): void => {
    entries.push({ kind, values: [...args] });
  };
  const sink = (...args: unknown[]): void => push("log", args);
  const fakeConsole = {
    log: (...args: unknown[]) => push("log", args),
    info: (...args: unknown[]) => push("info", args),
    warn: (...args: unknown[]) => push("warn", args),
    error: (...args: unknown[]) => push("error", args),
    debug: (...args: unknown[]) => push("debug", args),
    table: (...args: unknown[]) => push("table", args),
  };
  // Expression-first, like a real JS/DevTools console: `1 + 1`, top-level
  // await and `niri.pane.add(...)` display their value without requiring an
  // explicit `return`. Program bodies (multi-statement code / explicit return)
  // compile cleanly through the fallback form.
  let fn: (...values: unknown[]) => Promise<unknown>;
  try {
    fn = new AsyncFunction(
      "console",
      "print",
      "niri",
      `return await (\n${code}\n);`,
    ) as (...values: unknown[]) => Promise<unknown>;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    fn = new AsyncFunction("console", "print", "niri", code);
  }
  const result = await fn(fakeConsole, sink, niri);
  if (result !== undefined) entries.push({ kind: "result", values: [result] });
  return entries;
}

export async function runBrowserCode(
  code: string,
  niri: NiriShellApi,
  options: BrowserRunOptions = {},
): Promise<string> {
  return entriesToText(await runBrowserCodeEntries(code, niri, options));
}

export async function runShellCodeEntries(
  runtime: ShellRuntimeId,
  code: string,
  host: ShellHost,
  i18n?: ShellI18n,
  options: BrowserRunOptions = {},
): Promise<ShellConsoleEntry[]> {
  const active = i18n ?? defaultRunnerI18n;
  if (runtime === "browser") {
    return await runBrowserCodeEntries(code, createNiriShellApi(host, active), options);
  }
  const bridge = (globalThis as { __niriShellBridge?: ShellBridge }).__niriShellBridge;
  if (!bridge) {
    const text =
      `${active.t("shell.bridge.missing", { runtime })}\n` +
      "Inject window.__niriShellBridge = { run: async ({ runtime, code }) => ({ output, error }) } " +
      "from your host (Node/Bun worker, native shell, or dev server) to execute this runtime.";
    return [{ kind: "text", values: [text] }];
  }
  const result: ShellBridgeResult = await bridge.run({ runtime, code, timeoutMs: 10_000 });
  const text = result.error ? `${result.output}${result.output ? "\n" : ""}${result.error}` : result.output;
  return [{ kind: "text", values: [text] }];
}

export async function runShellCode(
  runtime: ShellRuntimeId,
  code: string,
  host: ShellHost,
  i18n?: ShellI18n,
  options: BrowserRunOptions = {},
): Promise<string> {
  return entriesToText(await runShellCodeEntries(runtime, code, host, i18n, options));
}
