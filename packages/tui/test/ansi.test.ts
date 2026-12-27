import { describe, expect, test } from "bun:test";
import {
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
  createAnsiInputParser,
  createAnsiTerminalDriver,
  frameToAnsi,
  parseAnsiInput,
} from "@niri-layout/tui/ansi";
import type { TuiFrame } from "@niri-layout/tui";

function sampleFrame(): TuiFrame {
  return {
    cols: 3,
    rows: 2,
    lines: [
      [
        { text: "a", fg: [255, 0, 0], bg: [0, 0, 0], bold: true },
        { text: "b", fg: [255, 0, 0], bg: [0, 0, 0], bold: true },
        { text: "c", fg: [0, 0, 255] },
      ],
      [{ text: "xyz", fg: [0, 255, 0], underline: true }],
    ],
    dirtyRows: [1],
  };
}

describe("frameToAnsi", () => {
  test("emits synchronized update markers and truecolor SGR diffs", () => {
    const out = frameToAnsi(sampleFrame(), { truecolor: true });
    expect(out.startsWith("\u001b[?2026h")).toBe(true);
    expect(out.endsWith("\u001b[?2026l")).toBe(true);
    expect(out).toContain("\u001b[1;1H");
    expect(out).toContain("\u001b[2;1H");
    expect(out).toContain("38;2;255;0;0");
    expect(out).toContain("48;2;0;0;0");
    expect(out).toContain("38;2;0;0;255");
    expect(out).toContain("1;38;2;255;0;0");
    // "ab" share a style: no style escape between them.
    expect(out).toContain("ab");
  });

  test("supports 256-color fallback and disabling sync markers", () => {
    const out = frameToAnsi(sampleFrame(), {
      truecolor: false,
      syncUpdate: false,
    });
    expect(out.includes("?2026h")).toBe(false);
    expect(out).toContain("38;5;");
    expect(out).toContain("48;5;");
    expect(out).toContain("38;5;196");
  });

  test("diffOnly updates only dirty rows", () => {
    const frame = sampleFrame();
    const out = frameToAnsi(frame, { truecolor: true, diffOnly: true });
    expect(out.includes("\u001b[1;1H")).toBe(false);
    expect(out).toContain("\u001b[2;1H");
    expect(out).toContain("xyz");
    expect(out.includes("abc")).toBe(false);

    const full = frameToAnsi(frame, { truecolor: true, diffOnly: false });
    expect(full).toContain("\u001b[1;1H");
    expect(full).toContain("ab");
    expect(full).toContain("c");
  });

  test("emits OSC 8 hyperlinks and cursor state", () => {
    const frame: TuiFrame = {
      cols: 4,
      rows: 1,
      lines: [[{ text: "link", url: "https://example.com", underline: true }]],
      cursor: { col: 2, row: 0, visible: true },
    };
    const out = frameToAnsi(frame, { truecolor: true });
    expect(out).toContain("\u001b]8;;https://example.com\u001b\\");
    expect(out).toContain("\u001b]8;;\u001b\\");
    expect(out).toContain("\u001b[?25h");
    expect(out).toContain("\u001b[1;3H");

    const hidden = frameToAnsi(
      { ...frame, cursor: { col: 0, row: 0, visible: false } },
      { syncUpdate: false },
    );
    expect(hidden).toContain("\u001b[?25l");
  });

  test("exports mouse/alt-screen helper sequences", () => {
    expect(ANSI_ENTER_ALT_SCREEN).toContain("?1049h");
    expect(ANSI_LEAVE_ALT_SCREEN).toContain("?1049l");
    expect(ANSI_ENABLE_MOUSE_SGR).toContain("?1006h");
    expect(ANSI_DISABLE_MOUSE_SGR).toContain("?1006l");
  });
});

describe("parseAnsiInput", () => {
  test("parses SGR 1006 mouse press, drag, release, wheel and modifiers", () => {
    expect(parseAnsiInput("\u001b[<0;5;6M")).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);
    expect(parseAnsiInput("\u001b[<1;2;3M")).toEqual([
      { type: "pointer", kind: "down", col: 1, row: 2, button: "middle" },
    ]);
    expect(parseAnsiInput("\u001b[<2;2;3M")).toEqual([
      { type: "pointer", kind: "down", col: 1, row: 2, button: "right" },
    ]);
    expect(parseAnsiInput("\u001b[<32;7;8M")).toEqual([
      { type: "pointer", kind: "move", col: 6, row: 7, button: "left" },
    ]);
    expect(parseAnsiInput("\u001b[<0;7;8m")).toEqual([
      { type: "pointer", kind: "up", col: 6, row: 7, button: "left" },
    ]);
    expect(parseAnsiInput("\u001b[<64;2;2M")).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaY: -1 },
    ]);
    expect(parseAnsiInput("\u001b[<65;2;2M")).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaY: 1 },
    ]);
    expect(parseAnsiInput("\u001b[<66;2;2M")).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaX: -1 },
    ]);
    expect(parseAnsiInput("\u001b[<67;2;2M")).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaX: 1 },
    ]);
    expect(parseAnsiInput("\u001b[<20;3;4M")).toEqual([
      {
        type: "pointer",
        kind: "down",
        col: 2,
        row: 3,
        button: "left",
        ctrl: true,
        shift: true,
      },
    ]);
    expect(parseAnsiInput("\u001b[<64;5;5M")).toHaveLength(1);
  });

  test("parses CSI/SS3/xterm modified keys and tilde keys", () => {
    expect(parseAnsiInput("\u001b[A")).toEqual([{ type: "key", key: "up" }]);
    expect(parseAnsiInput("\u001b[B")).toEqual([{ type: "key", key: "down" }]);
    expect(parseAnsiInput("\u001b[C")).toEqual([{ type: "key", key: "right" }]);
    expect(parseAnsiInput("\u001b[D")).toEqual([{ type: "key", key: "left" }]);
    expect(parseAnsiInput("\u001b[1;5C")).toEqual([
      { type: "key", key: "right", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001b[1;2A")).toEqual([
      { type: "key", key: "up", shift: true },
    ]);
    expect(parseAnsiInput("\u001b[1;3D")).toEqual([
      { type: "key", key: "left", alt: true },
    ]);
    expect(parseAnsiInput("\u001b[H")).toEqual([{ type: "key", key: "home" }]);
    expect(parseAnsiInput("\u001b[1;5F")).toEqual([
      { type: "key", key: "end", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001b[5~")).toEqual([{ type: "key", key: "pageup" }]);
    expect(parseAnsiInput("\u001b[6~")).toEqual([{ type: "key", key: "pagedown" }]);
    expect(parseAnsiInput("\u001b[2~")).toEqual([{ type: "key", key: "insert" }]);
    expect(parseAnsiInput("\u001b[3~")).toEqual([{ type: "key", key: "delete" }]);
    expect(parseAnsiInput("\u001b[3;5~")).toEqual([
      { type: "key", key: "delete", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001b[1~")).toEqual([{ type: "key", key: "home" }]);
    expect(parseAnsiInput("\u001b[4~")).toEqual([{ type: "key", key: "end" }]);
    expect(parseAnsiInput("\u001b[15~")).toEqual([{ type: "key", key: "f5" }]);
    expect(parseAnsiInput("\u001b[24~")).toEqual([{ type: "key", key: "f12" }]);
    expect(parseAnsiInput("\u001bOP")).toEqual([{ type: "key", key: "f1" }]);
    expect(parseAnsiInput("\u001bOS")).toEqual([{ type: "key", key: "f4" }]);
    expect(parseAnsiInput("\u001bOA")).toEqual([{ type: "key", key: "up" }]);
    expect(parseAnsiInput("\u001b[Z")).toEqual([
      { type: "key", key: "tab", shift: true },
    ]);
  });

  test("parses CSI u, Alt/Ctrl combos, control keys and UTF-8 text", () => {
    expect(parseAnsiInput("\u001b[97;5u")).toEqual([
      { type: "key", key: "a", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001b[13;2u")).toEqual([
      { type: "key", key: "enter", shift: true },
    ]);
    expect(parseAnsiInput("\u001b[97u")).toEqual([{ type: "text", text: "a" }]);
    expect(parseAnsiInput("\u001bx")).toEqual([
      { type: "key", key: "x", alt: true },
    ]);
    expect(parseAnsiInput("\u001b中")).toEqual([
      { type: "key", key: "中", alt: true },
    ]);
    expect(parseAnsiInput("\u0003")).toEqual([
      { type: "key", key: "c", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001a")).toEqual([
      { type: "key", key: "z", ctrl: true },
    ]);
    expect(parseAnsiInput("\r\n\t\u007f\u001b")).toEqual([
      { type: "key", key: "enter" },
      { type: "key", key: "enter" },
      { type: "key", key: "tab" },
      { type: "key", key: "backspace" },
      { type: "key", key: "escape" },
    ]);
    expect(parseAnsiInput("你好abc")).toEqual([
      { type: "text", text: "你好abc" },
    ]);
    expect(parseAnsiInput("a\u0003b")).toEqual([
      { type: "text", text: "a" },
      { type: "key", key: "c", ctrl: true },
      { type: "text", text: "b" },
    ]);
    expect(parseAnsiInput("\u001b[200~paste 文本\u001b[201~")).toEqual([
      { type: "text", text: "paste 文本" },
    ]);
  });

  test("parses focus events and ignores unknown private sequences", () => {
    expect(parseAnsiInput("\u001b[I\u001b[O")).toEqual([
      { type: "focus", focused: true },
      { type: "focus", focused: false },
    ]);
    expect(parseAnsiInput("\u001b[?25h")).toEqual([]);
  });
});

describe("createAnsiTerminalDriver", () => {
  function fakeStreams() {
    const written: string[] = [];
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const input = {
      isTTY: true,
      raw: false,
      encoding: "",
      resumed: false,
      setRawMode(mode: boolean) {
        this.raw = mode;
      },
      setEncoding(enc: string) {
        this.encoding = enc;
      },
      resume() {
        this.resumed = true;
      },
      pause() {
        this.resumed = false;
      },
      on(event: "data", listener: (chunk: string | Uint8Array) => void) {
        listeners.set(event, [...(listeners.get(event) ?? []), listener as (...args: unknown[]) => void]);
      },
      off(event: "data", listener: (chunk: string | Uint8Array) => void) {
        listeners.set(
          event,
          (listeners.get(event) ?? []).filter((item) => item !== (listener as (...args: unknown[]) => void)),
        );
      },
      emitData(chunk: string) {
        for (const listener of listeners.get("data") ?? []) listener(chunk);
      },
    };
    const output = {
      isTTY: true,
      columns: 100,
      rows: 30,
      write(data: string) {
        written.push(data);
      },
      on(_event: "resize", _listener: () => void) {},
      off() {},
    };
    return { input, output, written };
  }

  test("starts raw/alt-screen/mouse, writes frames and restores cleanly on stop", () => {
    const streams = fakeStreams();
    const events: unknown[] = [];
    const sizes: number[][] = [];
    const driver = createAnsiTerminalDriver({
      input: streams.input,
      output: streams.output,
      truecolor: true,
      onInput: (list) => events.push(...list),
      onResize: (cols, rows) => sizes.push([cols, rows]),
    });
    expect(driver.started).toBe(true);
    expect(driver.cols).toBe(100);
    expect(driver.rows).toBe(30);
    expect(streams.input.raw).toBe(true);
    expect(streams.input.resumed).toBe(true);
    expect(streams.input.encoding).toBe("utf8");
    expect(streams.written.join("")).toContain(ANSI_ENTER_ALT_SCREEN);
    expect(streams.written.join("")).toContain(ANSI_ENABLE_MOUSE_SGR);
    expect(sizes).toEqual([[100, 30]]);

    streams.input.emitData("\u001b[<0;4;5M");
    expect(events).toEqual([
      { type: "pointer", kind: "down", col: 3, row: 4, button: "left" },
    ]);

    const before = streams.written.length;
    driver.write(sampleFrame(), { diffOnly: false });
    const frameOut = streams.written.slice(before).join("");
    expect(frameOut).toContain("38;2;0;0;255");

    driver.stop();
    expect(driver.started).toBe(false);
    const tail = streams.written.join("");
    expect(tail).toContain(ANSI_DISABLE_MOUSE_SGR);
    expect(tail).toContain(ANSI_LEAVE_ALT_SCREEN);
    expect(streams.input.raw).toBe(false);
    expect(streams.input.resumed).toBe(false);

    // stop is idempotent and no further writes happen.
    const count = streams.written.length;
    driver.stop();
    expect(streams.written.length).toBe(count);
  });
});


describe("streaming ANSI parser + legacy X10 mouse", () => {
  test("buffers incomplete SGR 1006 mouse sequence across chunk boundaries", () => {
    const parser = createAnsiInputParser();
    expect(parser.feed("\u001b[<0;")).toEqual([]);
    expect(parser.pending.length).toBeGreaterThan(0);
    expect(parser.feed("5;6")).toEqual([]);
    expect(parser.feed("M")).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);
    expect(parser.pending).toBe("");
    expect(parser.feed("hello")).toEqual([{ type: "text", text: "hello" }]);
    expect(parser.feed("\u001b")).toEqual([]);
    expect(parser.flush()).toEqual([{ type: "key", key: "escape" }]);
  });

  test("parses legacy X10/normal mouse CSI M cb cx cy (and split chunks)", () => {
    const x10 = "\u001b[M" + String.fromCharCode(32) + String.fromCharCode(37) + String.fromCharCode(38);
    expect(parseAnsiInput(x10)).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);
    const parser = createAnsiInputParser();
    const first = parser.feed(x10.slice(0, 4));
    expect(first).toEqual([]);
    expect(parser.feed(x10.slice(4))).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);
    // Wheel up legacy: cb = 32 + 64 -> raw 96; col 1 row 1.
    const wheel = "\u001b[M" + String.fromCharCode(96) + String.fromCharCode(33) + String.fromCharCode(33);
    expect(parseAnsiInput(wheel)).toEqual([
      { type: "pointer", kind: "wheel", col: 0, row: 0, button: "none", deltaY: -1 },
    ]);
  });

  test("terminal driver keeps split mouse chunks across data events", () => {
    const written: string[] = [];
    const listeners: Array<(chunk: string) => void> = [];
    const input = {
      isTTY: true,
      setRawMode() {},
      setEncoding() {},
      resume() {},
      pause() {},
      on(_event: "data", listener: (chunk: string) => void) {
        listeners.push(listener);
      },
      off() {},
    };
    const output = {
      isTTY: true,
      columns: 80,
      rows: 24,
      write(data: string) {
        written.push(data);
      },
      on() {},
      off() {},
    };
    const events: unknown[] = [];
    const driver = createAnsiTerminalDriver({
      input,
      output,
      onInput: (list) => events.push(...list),
    });
    for (const listener of listeners) listener("\u001b[<64;2");
    expect(events).toEqual([]);
    for (const listener of listeners) listener(";2M");
    expect(events).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaY: -1 },
    ]);
    driver.stop();
    void written;
  });
});
