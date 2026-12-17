import { createI18n } from "@niri-layout/i18n";
import type {
  ShellBridgeResult,
  ShellHost,
  ShellI18n,
  ShellPaneOptions,
  ShellRuntimeId,
} from "./types.ts";

const defaultRunnerI18n = createI18n();

export function formatShellValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "function") return `[Function ${value.name || "anonymous"}]`;
  if (typeof value === "undefined") return "undefined";
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  if (value instanceof Error) return `${value.name}: ${value.message}\n${value.stack ?? ""}`.trim();
  try {
    const seen = new WeakSet<object>();
    return JSON.stringify(
      value,
      (_key, item: unknown) => {
        if (item && typeof item === "object") {
          if (seen.has(item)) return "[Circular]";
          seen.add(item);
        }
        return item;
      },
      2,
    ) ?? String(value);
  } catch {
    return String(value);
  }
}

function formatArgs(args: unknown[]): string {
  return args.map((item) => formatShellValue(item)).join(" ");
}

export interface NiriShellApi {
  kinds: string[];
  addPane(kind?: string, options?: ShellPaneOptions): string;
  addPipe(kind?: string, options?: Omit<ShellPaneOptions, "pipeId">): string;
  runAction(actionId: string): boolean;
  close_all(): void;
  closeAll(): void;
}

export function createNiriShellApi(host?: ShellHost, i18n?: ShellI18n): NiriShellApi {
  const active = i18n ?? defaultRunnerI18n;
  const requireHost = (): ShellHost => {
    if (!host) throw new Error(active.t("shell.errors.noHost"));
    return host;
  };
  return {
    kinds: [...(host?.kinds ?? [])],
    addPane(kind, options: ShellPaneOptions = {}): string {
      // Omitted kind is resolved by the host from the target pipe's inherited
      // newPaneType trait (default JS shell); never hardcode a host kind here.
      const id = requireHost().addPane(kind, options);
      if (!id) {
        throw new Error(active.t("shell.errors.addPaneFailed", { kind: kind ?? "default" }));
      }
      return id;
    },
    addPipe(kind, options: Omit<ShellPaneOptions, "pipeId"> = {}): string {
      const id = requireHost().addPipe(kind, options);
      if (!id) {
        throw new Error(active.t("shell.errors.addPipeFailed", { kind: kind ?? "default" }));
      }
      return id;
    },
    runAction(actionId: string): boolean {
      return requireHost().runAction(actionId);
    },
    close_all(): void {
      requireHost().closeAll();
    },
    closeAll(): void {
      requireHost().closeAll();
    },
  };
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...values: unknown[]) => Promise<unknown>;

export async function runBrowserCode(code: string, niri: NiriShellApi): Promise<string> {
  const lines: string[] = [];
  const sink = (...args: unknown[]): void => {
    lines.push(formatArgs(args));
  };
  const fakeConsole = {
    log: sink,
    info: sink,
    warn: sink,
    error: sink,
    debug: sink,
    table: (value: unknown) => sink(value),
  };
  const fn = new AsyncFunction("console", "print", "niri", code);
  const result = await fn(fakeConsole, sink, niri);
  if (result !== undefined) lines.push(formatShellValue(result));
  return lines.join("\n");
}

export async function runShellCode(
  runtime: ShellRuntimeId,
  code: string,
  host: ShellHost,
  i18n?: ShellI18n,
): Promise<string> {
  const active = i18n ?? defaultRunnerI18n;
  if (runtime === "browser") {
    return await runBrowserCode(code, createNiriShellApi(host, active));
  }
  const bridge = typeof window === "undefined" ? undefined : window.__niriShellBridge;
  if (!bridge) {
    return (
      `${active.t("shell.bridge.missing", { runtime })}\n` +
      "Inject window.__niriShellBridge = { run: async ({ runtime, code }) => ({ output, error }) } " +
      "from your host (Node/Bun worker, native shell, or dev server) to execute this runtime."
    );
  }
  const result: ShellBridgeResult = await bridge.run({ runtime, code, timeoutMs: 10_000 });
  return result.error ? `${result.output}${result.output ? "\n" : ""}${result.error}` : result.output;
}
