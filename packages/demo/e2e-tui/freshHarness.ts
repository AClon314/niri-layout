import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { TuiTest } from "@microsoft/tui-test";

import { repoRoot } from "./helpers.ts";

export const freshBundlePath = join(
  repoRoot,
  "packages/demo/dist-fresh/niri-layout.js",
);
export const FRESH_OPEN_COMMAND = "Niri Layout: Open Demo";

export interface FreshFixture {
  root: string;
  workspace: string;
  configDir: string;
  xdg: string;
}

/** Resolve a usable Fresh binary: FRESH_BIN, PATH `fresh`, or ~/.pixi/bin/fresh. */
export function resolveFreshBinary(): string | null {
  const candidates: string[] = [];
  if (process.env.FRESH_BIN) candidates.push(process.env.FRESH_BIN);
  candidates.push("fresh", join(homedir(), ".pixi", "bin", "fresh"));
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    try {
      const result = spawnSync(candidate, ["--version"], {
        encoding: "utf8",
        timeout: 5000,
      });
      if (result.status === 0) {
        const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
        if (output.toLowerCase().includes("fresh")) return candidate;
      }
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export const freshBin = resolveFreshBinary();

export function ensureFreshBundle(): string {
  if (!existsSync(freshBundlePath)) {
    const result = spawnSync(process.execPath, ["run", "fresh:build"], {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 120_000,
    });
    if (result.status !== 0) {
      throw new Error(
        `bun run fresh:build failed: ${result.stderr ?? result.stdout ?? ""}`,
      );
    }
  }
  return readFileSync(freshBundlePath, "utf8");
}

function writeInit(configDir: string): void {
  writeFileSync(
    join(configDir, "init.ts"),
    `const editor = getEditor();
let tries = 0;
const timer = editor.setInterval(100, "test_open_niri");
registerHandler("test_open_niri", async () => {
  tries += 1;
  if (tries > 50) {
    editor.clearInterval(timer);
    return;
  }
  try {
    await editor.runCommand(${JSON.stringify(FRESH_OPEN_COMMAND)});
    editor.clearInterval(timer);
  } catch {
    // Plugin commands load after init.ts; retry until they exist.
  }
});
`,
  );
}

/** Isolated XDG profile + workspace, so reruns never touch the real Fresh. */
export function createFreshFixture(): FreshFixture {
  const bundle = ensureFreshBundle();
  const root = mkdtempSync(join(tmpdir(), "niri-layout-fresh-e2e-"));
  const xdg = join(root, "xdg");
  const configDir = join(xdg, "fresh");
  const workspace = join(root, "workspace");
  mkdirSync(join(workspace), { recursive: true });
  mkdirSync(join(configDir, "plugins"), { recursive: true });
  writeFileSync(join(workspace, "README.md"), "# fixture\n");
  writeFileSync(join(configDir, "plugins", "niri-layout.ts"), bundle);
  writeInit(configDir);
  return { root, workspace, configDir, xdg };
}

export async function launchFresh(
  fixture: FreshFixture,
  options: { env?: Record<string, string> } = {},
): Promise<TuiTest> {
  if (freshBin === null) {
    throw new Error("Fresh binary is not available");
  }
  const terminal = TuiTest.ephemeral("niri-layout-fresh-e2e");
  await terminal.run(freshBin, ["README.md"], {
    cwd: fixture.workspace,
    env: {
      XDG_CONFIG_HOME: fixture.xdg,
      XDG_DATA_HOME: join(fixture.root, "data"),
      XDG_STATE_HOME: join(fixture.root, "state"),
      XDG_CACHE_HOME: join(fixture.root, "cache"),
      HOME: fixture.root,
      TERM: "xterm-256color",
      COLORTERM: "truecolor",
      ...options.env,
    },
    cols: 120,
    rows: 38,
  });
  return terminal;
}

export function cleanupFresh(fixture: FreshFixture): void {
  rmSync(fixture.root, { recursive: true, force: true });
}

/** Read Fresh warning logs (e.g. invalid keybinding specs). */
export function freshWarnings(fixture: FreshFixture): string {
  const logsDir = join(fixture.root, "state", "fresh", "logs");
  if (!existsSync(logsDir)) return "";
  const parts: string[] = [];
  for (const entry of readdirSync(logsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith("warnings")) continue;
    parts.push(readFileSync(join(logsDir, entry.name), "utf8"));
  }
  return parts.join("\n");
}

/** Wait for the demo virtual buffer to finish opening and settle focus. */
export async function waitForFreshDemo(terminal: TuiTest): Promise<void> {
  await terminal.getByText("Scenario: code-graph").first().expect({ timeout: 20_000 });
  await terminal.getByText("graph · call graph").first().expect({ timeout: 10_000 });
  // The demo is opened from init.ts asynchronously; let Fresh settle focus so
  // the next keyboard chord reaches the custom mode buffer.
  await terminal.waitIdle({ timeout: 1500 }).catch(() => undefined);
}
