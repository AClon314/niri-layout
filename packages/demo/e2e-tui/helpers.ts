import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { TuiTest } from "@microsoft/tui-test";

export const repoRoot = resolve(import.meta.dir, "../../..");

export interface WaitForOptions {
  timeout?: number;
  interval?: number;
  message?: string;
}

/** Poll an assertion/predicate until it succeeds or times out. */
export async function waitFor(
  check: () => boolean | Promise<boolean>,
  options: WaitForOptions = {},
): Promise<void> {
  const timeout = options.timeout ?? 5000;
  const interval = options.interval ?? 50;
  const started = Date.now();
  let lastError: unknown;
  for (;;) {
    try {
      if (await check()) return;
    } catch (error) {
      lastError = error;
    }
    if (Date.now() - started >= timeout) {
      const detail = lastError instanceof Error ? `: ${lastError.message}` : "";
      const reason = options.message ? ` (${options.message})` : "";
      throw new Error(`waitFor timed out after ${timeout}ms${reason}${detail}`);
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, interval));
  }
}

/** Wait for the screen text to satisfy a predicate. */
export async function waitForScreen(
  terminal: TuiTest,
  predicate: (text: string) => boolean,
  options: WaitForOptions = {},
): Promise<string> {
  let matched = "";
  await waitFor(
    async () => {
      const text = await terminal.text();
      if (predicate(text)) {
        matched = text;
        return true;
      }
      return false;
    },
    options,
  );
  return matched;
}

/** Save a PNG screenshot when CAPTURE_TUI_SHOTS is set. */
export async function captureShot(
  terminal: TuiTest,
  filename: string,
): Promise<void> {
  const directory = process.env.CAPTURE_TUI_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await terminal.screenshot(join(directory, filename));
}

/** Launch the standalone ANSI TUI demo CLI in a real PTY. */
export async function launchTuiDemo(
  args: readonly string[] = [],
  size: { cols: number; rows: number } = { cols: 120, rows: 36 },
): Promise<TuiTest> {
  const terminal = TuiTest.ephemeral("niri-tui-e2e");
  await terminal.run(
    process.execPath,
    ["run", "packages/demo/src/tui/cli.ts", ...args],
    { cwd: repoRoot, cols: size.cols, rows: size.rows },
  );
  return terminal;
}
