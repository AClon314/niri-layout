import { describe, expect, test } from "bun:test";
import { zh_CN, createI18n } from "@niri-layout/i18n";
import {
  createLayout,
  applyCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  createMemoryShellStateStore,
  createNiriShellApi,
  ShellApiError,
  formatShellValue,
  inspectOwnProperties,
  runBrowserCode,
  runBrowserCodeEntries,
  runShellCode,
  shouldSmartRunCode,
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

  test("formatShellValue never invokes accessor getters or proxy get traps", () => {
    let getterCalls = 0;
    const obj = {
      plain: 1,
      get dangerous() {
        getterCalls += 1;
        throw new Error("must not run");
      },
    };
    const text = formatShellValue(obj);
    expect(getterCalls).toBe(0);
    expect(text).toContain('"plain": 1');
    expect(text).toContain('"dangerous": [Getter]');

    let proxyGets = 0;
    const proxy = new Proxy(
      { a: 1, b: { c: 2 } },
      {
        get(_target, key) {
          proxyGets += 1;
          throw new Error(`proxy get ${String(key)} must not run`);
        },
      },
    );
    const proxyText = formatShellValue(proxy);
    expect(proxyGets).toBe(0);
    expect(proxyText).toContain('"a": 1');
  });

  test("inspectOwnProperties skips getters and is cancellable between chunks", async () => {
    let getterCalls = 0;
    const obj: Record<string, unknown> = {
      get dangerous() {
        getterCalls += 1;
        throw new Error("must not run");
      },
    };
    for (let index = 0; index < 80; index += 1) obj[`k${index}`] = index;
    const controller = new AbortController();
    const pending = inspectOwnProperties(obj, controller.signal);
    controller.abort();
    const result = await pending;
    expect(getterCalls).toBe(0);
    expect(result.cancelled).toBe(true);
    expect(result.properties.some((prop) => prop.kind === "getter" && prop.keyLabel === "dangerous")).toBe(true);
    expect(result.properties.length).toBeLessThan(81);

    const complete = await inspectOwnProperties(obj);
    expect(complete.cancelled).toBe(false);
    expect(complete.properties.find((prop) => prop.keyLabel === "dangerous")?.kind).toBe("getter");
    expect(complete.properties.find((prop) => prop.keyLabel === "k0")?.value).toBe(0);
  });

  test("structured runner preserves entries for the lazy inspector", async () => {
    const host = makeHost();
    const entries = await runBrowserCodeEntries(
      'console.log("kind", niri.kinds.length); return { ok: true };',
      createNiriShellApi(host),
    );
    expect(entries.map((entry) => entry.kind)).toEqual(["log", "result"]);
    expect(entries[0]!.values).toEqual(["kind", 2]);
    expect(entries[1]!.values[0]).toEqual({ ok: true });
  });

  test("browser runner is expression-first and smart Enter stays conservative", async () => {
    const host = makeHost();
    const api = createNiriShellApi(host);
    expect(await runBrowserCode("1 + await Promise.resolve(2)", api)).toBe("3");
    const entries = await runBrowserCodeEntries("({ a: 1 })", api);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.kind).toBe("result");
    expect(entries[0]!.values[0]).toEqual({ a: 1 });
    expect(shouldSmartRunCode("1 + 1")).toBe(true);
    expect(shouldSmartRunCode("console.log('ok')")).toBe(true);
    expect(shouldSmartRunCode("const x = 1")).toBe(true);
    expect(shouldSmartRunCode("niri.")).toBe(false);
    expect(shouldSmartRunCode("if (x) {")).toBe(false);
    expect(shouldSmartRunCode("const s = 'unterminated")).toBe(false);
    expect(shouldSmartRunCode("const x = 1\nx + 1")).toBe(false);
    expect(shouldSmartRunCode("   ")).toBe(false);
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
       const added = niri.pane.add("blank", { title: "x" });
       niri.action.run("help");
       print(added.id);`,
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
    expect(api.pane.add()?.id).toBe("resolved");
    expect(api.pipe.add()?.id).toBe("pipe");
    expect(seen).toEqual([undefined, undefined]);
  });

  test("pane/pipe primitives search, activate, set and return structured info", async () => {
    let doc: LayoutDoc = createLayout({
      layers: [{
        id: "layer1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "js shell", paneType: "shell" },
            { kind: "pipe", id: "group", flowAxis: "y", label: "Group", children: [
              { kind: "pane", id: "p2", title: "graph view", paneType: "graph" },
            ] },
          ],
        },
      }],
    });
    const commands: unknown[] = [];
    const host: ShellHost = {
      ...makeHost(),
      getDoc: () => doc,
      dispatch(list) {
        for (const command of list) {
          commands.push(command);
          doc = applyCommand(doc, command);
        }
      },
    };
    const api = createNiriShellApi(host);
    const shells = api.pane.search({ title: /js shell/ });
    expect(shells).toHaveLength(1);
    expect(shells[0]).toMatchObject({ id: "p1", title: "js shell", paneType: "shell" });
    expect(api.pane.search({ type: "graph" }).map((pane) => pane.id)).toEqual(["p2"]);
    expect(api.pipe.search({ label: /Group/i }).map((pipe) => pipe.id)).toEqual(["group"]);
    expect(api.pane.search({ active: true }).map((pane) => pane.id)).toEqual(["p1"]);

    const activated = api.pane.activate({ title: /graph view/ });
    expect(activated).toMatchObject({ id: "p2", active: true });
    expect(commands).toContainEqual({ type: "focus-pane", paneId: "p2" });
    expect(api.pane.get()?.id).toBe("p2");

    const activatedGroup = api.pipe.activate({ label: /Group/i });
    expect(activatedGroup).toMatchObject({ id: "group", active: true });
    expect(commands).toContainEqual({ type: "focus-pane", paneId: "p2" });

    const pipe = api.pipe.set("group", {
      flow: "tabs",
      stripPosition: "top",
      maxLength: "80%",
      defaultLength: "fit",
      minLength: "90px",
      gap: 12,
      newPaneType: "blank",
    });
    expect(pipe).toMatchObject({
      id: "group",
      flow: "tabs",
      stripPosition: "top",
      maxLength: "80%",
      defaultLength: "fit",
      minLength: "90px",
      gap: 12,
      newPaneType: "blank",
    });
    expect(typeof api.help()).toBe("string");
    expect(api.help()).toContain("niri.pane.search");
    expect(api.action.list()).toEqual(["help", "theme"]);
    expect(api.action.run("theme")).toBe(true);

    // Layer primitives expose visibility, filter by it, and support set/reorder.
    doc = createLayout({
      layers: [
        { id: "bottom", root: { kind: "pipe", id: "rb", flowAxis: "x", children: [{ kind: "pane", id: "b" }] } },
        { id: "top", root: { kind: "pipe", id: "rt", flowAxis: "x", children: [{ kind: "pane", id: "t" }] } },
      ],
      activeLayerId: "top",
    });
    expect(api.layer.list().map((layer) => [layer.id, layer.visible])).toEqual([
      ["top", true],
      ["bottom", true],
    ]);
    const hidden = api.layer.set("top", { visible: false, index: 0 });
    expect(hidden).toMatchObject({ id: "top", visible: false, index: 0 });
    expect(doc.activeLayerId).toBe("bottom");
    expect(api.layer.search({ visible: false }).map((layer) => layer.id)).toEqual(["top"]);
    // Activating a hidden layer is a no-op and does not claim active:true.
    expect(api.layer.activate("top")).toMatchObject({ id: "top", visible: false, active: false });
    // Showing does not steal focus.
    expect(api.layer.set("top", { visible: true })).toMatchObject({ visible: true, active: false });
    expect(doc.activeLayerId).toBe("bottom");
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


describe("shell API structured errors, target grammar and de-aliasing", () => {
  test("throws coded ShellApiError for missing host/doc/dispatch/root and failed add", () => {
    const none = createNiriShellApi();
    expect(() => none.pane.add()).toThrow(ShellApiError);
    try {
      none.pane.add();
    } catch (error) {
      expect((error as ShellApiError).code).toBe("no_host");
    }
    const noDoc = createNiriShellApi({
      kinds: ["shell"],
      addPane: () => null,
      addPipe: () => null,
      runAction: () => false,
      closeAll: () => {},
    });
    try {
      noDoc.pane.add();
    } catch (error) {
      const apiError = error as ShellApiError;
      expect(apiError).toBeInstanceOf(ShellApiError);
      expect(apiError.code).toBe("add_pane_failed");
      expect(apiError.details).toEqual({ kind: "default" });
    }
  });

  test("stateful global/sticky regexes and repeated searches are deterministic; legacy aliases are gone", () => {
    const doc: LayoutDoc = createLayout({
      layers: [{
        id: "layer1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "Graph" },
            { kind: "pane", id: "p2", title: "Graph view" },
          ],
        },
      }],
    });
    const commands: unknown[] = [];
    const api = createNiriShellApi({
      kinds: ["shell"],
      addPane: () => "p",
      addPipe: () => "q",
      runAction: () => true,
      closeAll: () => {},
      getDoc: () => doc,
      dispatch: (batch) => {
        commands.push(...batch);
        return true;
      },
    });
    const re = /graph/gi;
    expect(api.pane.search(re).map((pane) => pane.id)).toEqual(["p1", "p2"]);
    expect(api.pane.search(re).map((pane) => pane.id)).toEqual(["p1", "p2"]);
    expect(api.pane.search({ kind: "pane", pipeId: "root" }).map((pane) => pane.id)).toEqual(["p1", "p2"]);
    expect(api.pane.search({ unknownField: "x" } as never)).toEqual([]);
    expect(api.pane.get()?.paneType).toBeUndefined();
    expect("type" in (api.pane.get() ?? {})).toBe(false);
    // Explicit undefined in patch is a no-op; present null clears.
    api.pipe.set("root", { color: undefined } as unknown as Parameters<typeof api.pipe.set>[1]);
    expect(commands).toEqual([]);
    api.pipe.set("root", { color: null });
    expect(commands).toContainEqual({
      type: "set-pipe-traits",
      pipeId: "root",
      patches: [{ trait: "color", value: null }],
    });
    const maybeApi = api as unknown as Record<string, unknown>;
    for (const legacy of ["addPane", "addPipe", "runAction", "close_all", "closeAll"]) {
      expect(maybeApi[legacy]).toBeUndefined();
    }
    expect(api.pipe.closeChildren()).toMatchObject({ id: "root" });
    expect(commands).toContainEqual({ type: "remove-pane", paneId: "p1" });
  });
});
