import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

function freshAdapterFiles(): string[] {
  return readdirSync(join(packageRoot, "src/adapters/fresh"))
    .filter((name) => name.endsWith(".ts"))
    .map((name) => `src/adapters/fresh/${name}`);
}

const sandboxedSources = [
  "src/index.ts",
  "src/types.ts",
  "src/width.ts",
  "src/color.ts",
  "src/frame.ts",
  "src/ansi/index.ts",
  "src/image/index.ts",
  "src/input/index.ts",
  "src/gestures/index.ts",
  "src/adapters/xterm.ts",
  ...freshAdapterFiles(),
];

const sandboxEntries = [
  "src/index.ts",
  "src/ansi/index.ts",
  "src/image/index.ts",
  "src/input/index.ts",
  "src/gestures/index.ts",
  "src/adapters/xterm.ts",
  "src/adapters/fresh/index.ts",
];

describe("QuickJS / zero-global source boundary", () => {
  test("core/ansi/image/input/gestures/xterm/fresh sources use no host globals or external imports", () => {
    const forbidden: Array<[string, RegExp]> = [
      ["node: import", /node:/],
      ["process global", /\bprocess\b/],
      ["Buffer global", /\bBuffer\b/],
      ["window global", /\bwindow\b/],
      ["document global", /\bdocument\b/],
      ["setTimeout global", /\bsetTimeout\b/],
      ["setInterval global", /\bsetInterval\b/],
      ["niri-layout import", /@niri-layout\//],
    ];
    expect(sandboxedSources.length).toBeGreaterThanOrEqual(14);
    for (const relative of sandboxedSources) {
      const text = readFileSync(join(packageRoot, relative), "utf8");
      for (const [label, pattern] of forbidden) {
        expect(pattern.test(text), `${relative}: forbidden ${label}`).toBe(false);
      }
      const sources = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map(
        (match) => match[1] ?? "",
      );
      for (const source of sources) {
        expect(
          source.startsWith("."),
          `${relative}: unexpected non-relative import ${source}`,
        ).toBe(true);
      }
    }
  });
});

async function bundleEntry(relative: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(packageRoot, relative)],
    format: "cjs",
    target: "browser",
    write: false,
  } as Parameters<typeof Bun.build>[0]);
  expect(result.success, `build failed for ${relative}`).toBe(true);
  const output = result.outputs[0];
  if (!output) throw new Error(`missing bundle output for ${relative}`);
  return await output.text();
}

function runSandboxed(code: string): Record<string, any> {
  const module = { exports: {} as Record<string, any> };
  const factory = new Function(
    "exports",
    "module",
    "require",
    "window",
    "document",
    "process",
    "Buffer",
    "setTimeout",
    "setInterval",
    `"use strict";\n${code}`,
  );
  factory(
    module.exports,
    module,
    () => {
      throw new Error("require is unavailable in sandbox");
    },
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
  );
  return module.exports;
}

describe("sandboxed runtime execution", () => {
  test(
    "bundled core/ansi/image/input/gestures/xterm/fresh run with shadowed host globals",
    async () => {
      const bundles = await Promise.all(sandboxEntries.map((entry) => bundleEntry(entry)));
      const loaded = new Map<string, Record<string, any>>();
      for (let i = 0; i < sandboxEntries.length; i += 1) {
        loaded.set(sandboxEntries[i]!, runSandboxed(bundles[i]!));
      }

      // Core primitives.
      const core = loaded.get("src/index.ts")!;
      expect(typeof core.stringDisplayWidth).toBe("function");
      expect(core.stringDisplayWidth("你好a")).toBe(5);
      expect(core.oklchToRgb(1, 0, 0)).toEqual([255, 255, 255]);
      const grid = new core.CellGrid(4, 2);
      grid.text(0, 0, "中a", { fg: [1, 2, 3] });
      expect(grid.toPlainText().split("\n")[0]).toBe("中a ");

      // ANSI renderer/constants.
      const ansi = loaded.get("src/ansi/index.ts")!;
      const ansiOut = ansi.frameToAnsi(
        { cols: 1, rows: 1, lines: [[{ text: "ok" }]] },
        { syncUpdate: false },
      );
      expect(ansiOut).toContain("ok");
      expect(ansi.ANSI_ENABLE_MOUSE_SGR).toContain("?1006h");
      expect(ansi.ANSI_QUERY_SIXEL_COLORS).toBe("\u001b[?2;1;0S");

      // Image encoders + half-block.
      const image = loaded.get("src/image/index.ts")!;
      expect(image.encodeBase64(new Uint8Array([102, 111, 111]))).toBe("Zm9v");
      const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]);
      const imageInput = { width: 1, height: 2, data: rgba };
      expect(image.encodeKittyImage(imageInput)).toContain("f=32");
      expect(image.encodeSixelImage(imageInput)).toBe("\u001bPq".concat(
        image.encodeSixelImage(imageInput).slice(3),
      ));
      const imageGrid = new core.CellGrid(1, 1);
      image.renderHalfBlockImage(imageGrid, imageInput, { x: 0, y: 0, width: 1, height: 1 });
      expect(imageGrid.toPlainText()).toBe("▀");

      const iterm = image.encodeITerm2Image(new Uint8Array([137, 80, 78, 71]), {
        name: "x.png",
        st: "st",
      });
      expect(iterm).toContain("1337;File=inline=1;size=4;");
      expect(iterm.endsWith("\u001b\\")).toBe(true);

      const symbolRect = { x: 0, y: 0, width: 1, height: 1 };
      for (const [mode, expected] of [
        ["quadrant", "█"],
        ["sextant", "█"],
        ["braille", "\u28ff"],
      ]) {
        const symbolGrid = new core.CellGrid(1, 1);
        image.renderSymbolImage(
          symbolGrid,
          { width: 2, height: 4, data: new Uint8Array(32).fill(255) },
          symbolRect,
          { mode },
        );
        expect(symbolGrid.toPlainText()).toBe(expected);
      }

      const cache = image.createKittyImageCache();
      const first = cache.place("k", imageInput, { cols: 2 });
      expect(first.reused).toBe(false);
      const second = cache.place("k", imageInput, { cols: 3 });
      expect(second.reused).toBe(true);
      expect(second.id).toBe(first.id);
      expect(second.sequence).toContain(`a=p,i=${first.id}`);
      expect(cache.release("k")).toBe(true);
      expect(cache.flushClears()).toContain(`i=${first.id}`);
      expect(cache.clearAll()).toContain("a=d,d=a");

      const caps = image.detectGraphicsCapabilities({ term: "xterm-kitty" });
      expect(caps.preferred).toBe("kitty");
      expect(caps.supported).toContain("halfblock");
      expect(image.detectGraphicsCapabilities({ term: "foot", zellij: "1" }).zellijSixelBroken).toBe(true);

      // Input parser + streaming.
      const input = loaded.get("src/input/index.ts")!;
      expect(input.parseAnsiInput("\u001b[<0;2;3M")).toEqual([
        { type: "pointer", kind: "down", col: 1, row: 2, button: "left" },
      ]);
      const parser = input.createAnsiInputParser();
      expect(parser.feed("\u001b[<0;2")).toEqual([]);
      expect(parser.feed(";3M")).toEqual([
        { type: "pointer", kind: "down", col: 1, row: 2, button: "left" },
      ]);

      // Gestures.
      const gestures = loaded.get("src/gestures/index.ts")!;
      let now = 0;
      const engine = gestures.createPointerGestureEngine({ now: () => now });
      engine.feed({ type: "pointer", kind: "down", col: 1, row: 1, button: "left" });
      const click = engine.feed({ type: "pointer", kind: "up", col: 1, row: 1, button: "left" });
      expect(click[0]?.kind).toBe("click");

      // xterm adapter with a fake host terminal.
      const xterm = loaded.get("src/adapters/xterm.ts")!;
      const xtermWrites: string[] = [];
      const dataListeners: Array<(data: string) => void> = [];
      const resizeListeners: Array<(size: { cols: number; rows: number }) => void> = [];
      const fakeXterm = {
        cols: 20,
        rows: 5,
        write(data: string) {
          xtermWrites.push(data);
          return true;
        },
        onData(listener: (data: string) => void) {
          dataListeners.push(listener);
          return { dispose: () => {} };
        },
        onResize(listener: (size: { cols: number; rows: number }) => void) {
          resizeListeners.push(listener);
          return { dispose: () => {} };
        },
      };
      let xtermText = "init";
      let xtermEvents = 0;
      const fakeApp = {
        render: () => ({ cols: 20, rows: 5, lines: [[{ text: xtermText }]] }),
        handleEvent: (event: { type: string; kind?: string; key?: string }) => {
          xtermEvents += 1;
          xtermText = `${event.type}:${event.kind ?? event.key ?? ""}`;
          return true;
        },
        resize: () => {},
        destroy: () => {},
      };
      const xtermSession = xterm.mountInXterm(fakeXterm, fakeApp, { truecolor: true });
      expect(xtermWrites.join("")).toContain("init");
      for (const listener of dataListeners) listener("\u001b[<0;1;1M");
      expect(xtermEvents).toBe(1);
      expect(xtermWrites.join("")).toContain("pointer:down");
      for (const listener of resizeListeners) listener({ cols: 30, rows: 8 });
      xtermSession.dispose();
      expect(xtermWrites.join("")).toContain("\u001b[?1049l");

      // Fresh adapter pure helpers + mount.
      const fresh = loaded.get("src/adapters/fresh/index.ts")!;
      expect(fresh.utf8ByteOffsetToDisplayCol("中文", 3)).toBe(2);
      expect(fresh.freshKeySpec("Alt+Shift+h")).toBe("A-S-h");
      expect(
        fresh.freshKeyToTuiEvent("C-S-Left"),
      ).toEqual({ type: "key", key: "ArrowLeft", ctrl: true, shift: true });
      expect(fresh.tuiFrameToFreshEntries({ cols: 1, rows: 1, lines: [[{ text: "x" }]] }).lineTexts).toEqual(["x"]);
      expect(fresh.translateFreshMouseClick).toBe(fresh.freshMouseClickToTuiEvent);
      expect(fresh.translateFreshMouseScroll).toBe(fresh.freshMouseScrollToTuiEvent);
      expect(typeof fresh.buildDefaultFreshBindings).toBe("function");

      const handlers = new Map<string, (...args: any[]) => unknown>();
      const listeners = new Map<string, Set<string>>();
      let bufferContent = "";
      let closedBuffer = false;
      const fakeEditor = {
        nextId: 3,
        async createVirtualBuffer(opts: { entries?: Array<{ text: string }> }) {
          bufferContent = (opts.entries ?? []).map((entry) => entry.text).join("");
          return { bufferId: 3, splitId: 1 };
        },
        setVirtualBufferContent(_id: number, entries: Array<{ text: string }>) {
          bufferContent = entries.map((entry) => entry.text).join("");
          return true;
        },
        defineMode() {
          return true;
        },
        on(eventName: string, handlerName: string) {
          let set = listeners.get(eventName);
          if (!set) {
            set = new Set();
            listeners.set(eventName, set);
          }
          set.add(handlerName);
        },
        off(eventName: string, handlerName: string) {
          listeners.get(eventName)?.delete(handlerName);
        },
        getViewport: () => ({ width: 40, height: 10, topLine: 0, leftColumn: 0 }),
        getScreenSize: () => ({ width: 40, height: 10 }),
        closeBuffer() {
          closedBuffer = true;
          return true;
        },
      };
      let freshDispatched = 0;
      const freshSession = await fresh.mountTuiInFresh({
        editor: fakeEditor,
        registerHandler: (name: string, fn: (...args: any[]) => unknown) => {
          handlers.set(name, fn);
        },
        createApp: () => ({
          render: () => ({ cols: 40, rows: 10, lines: [[{ text: "sandbox" }]] }),
          dispatchEvent: () => {
            freshDispatched += 1;
            return true;
          },
          resize: () => {},
        }),
        now: () => 0,
      });
      expect(bufferContent).toContain("sandbox");
      const clickHandlerName = [...(listeners.get("mouse_click") ?? [])][0];
      if (!clickHandlerName) throw new Error("missing fresh mouse_click handler");
      handlers.get(clickHandlerName)?.({
        buffer_id: 3,
        buffer_row: 0,
        buffer_col: 0,
        column: 0,
        row: 0,
        button: "left",
        modifiers: "",
      });
      expect(freshDispatched).toBe(1);
      freshSession.destroy();
      expect(closedBuffer).toBe(true);
      expect(freshSession.isClosed()).toBe(true);
    },
    30000,
  );
});
