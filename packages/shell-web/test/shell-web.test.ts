import { describe, expect, test } from "bun:test";
import { zh_CN, createI18n } from "@niri-layout/i18n";
import {
  createMemoryShellStateStore,
  createNiriShellApi,
  formatShellValue,
  runBrowserCode,
  runShellCode,
  type ShellHost,
} from "../src/index.ts";

function makeHost(): ShellHost & { closed: number; actionsSeen: string[] } {
  const host = {
    kinds: ["graph", "blank"],
    actions: ["help", "theme"],
    closed: 0,
    actionsSeen: [] as string[],
    addPane(kind = "list") {
      return `${kind}-1`;
    },
    addPipe() {
      return "pipe-1";
    },
    runAction(actionId: string) {
      host.actionsSeen.push(actionId);
      return true;
    },
    closeAll() {
      host.closed++;
    },
  };
  return host;
}

describe("@niri-layout/shell-web runtime", () => {
  test("formats primitive, error and circular values", () => {
    expect(formatShellValue(undefined)).toBe("undefined");
    expect(formatShellValue(null)).toBe("null");
    expect(formatShellValue(42)).toBe("42");
    expect(formatShellValue("hello")).toBe("hello");
    expect(formatShellValue({ a: 1 })).toContain('"a": 1');
    const cycle: { self?: unknown } = {};
    cycle.self = cycle;
    expect(formatShellValue(cycle)).toContain("[Circular]");
    expect(formatShellValue(new RangeError("nope"))).toContain("RangeError: nope");
  });

  test("state store isolates entries by pane id and deletes cleanly", () => {
    const store = createMemoryShellStateStore();
    const state = { code: "return 1", runtime: "browser" as const, output: "", running: false };
    store.set("a", state);
    expect(store.get("a")).toBe(state);
    expect(store.get("b")).toBeUndefined();
    store.delete("a");
    expect(store.get("a")).toBeUndefined();
  });

  test("browser runner captures console, awaits promises and exposes niri host API", async () => {
    const host = makeHost();
    const api = createNiriShellApi(host);
    const output = await runBrowserCode(
      `console.log("kind", niri.kinds.length);
       await Promise.resolve();
       const id = niri.addPane("blank", { title: "x" });
       niri.runAction("help");
       print(id);`,
      api,
    );
    expect(output).toBe("kind 2\nblank-1");
    expect(host.actionsSeen).toEqual(["help"]);
  });

  test("omitted kind is forwarded as undefined so the host resolves newPaneType", () => {
    const seen: Array<string | undefined> = [];
    const host: ShellHost = {
      kinds: ["shell"],
      addPane(kind) {
        seen.push(kind);
        return "resolved";
      },
      addPipe(kind) {
        seen.push(kind);
        return "pipe";
      },
      runAction() {
        return true;
      },
      closeAll() {},
    };
    const api = createNiriShellApi(host);
    expect(api.addPane()).toBe("resolved");
    expect(api.addPipe()).toBe("pipe");
    expect(seen).toEqual([undefined, undefined]);
  });

  test("missing bridge yields actionable message; bridge errors append to output", async () => {
    const host = makeHost();
    const missing = await runShellCode("nodejs", "return 1", host);
    expect(missing).toContain("No nodejs bridge");
    const scope = globalThis as { window?: { __niriShellBridge?: unknown } };
    const previous = scope.window;
    scope.window = {
      __niriShellBridge: {
        async run() {
          return { output: "partial", error: "boom" };
        },
      },
    };
    try {
      const result = await runShellCode("nodejs", "return 1", host);
      expect(result).toBe("partial\nboom");
    } finally {
      if (previous === undefined) delete scope.window;
      else scope.window = previous;
    }
  });
});


describe("@niri-layout/shell-web i18n", () => {
  test("runner accepts injected translator for bridge errors", async () => {
    const host = makeHost();
    const i18n = createI18n({ locale: "zh_CN", catalogs: { zh_CN } });
    const missing = await runShellCode("bun", "return 1", host, i18n);
    expect(missing).toContain("没有 bun 桥接");
  });
});
