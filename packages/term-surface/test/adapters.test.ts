import { describe, expect, test } from "bun:test";
import {
  ANSI_CLEAR_SCREEN,
  ANSI_DISABLE_BRACKETED_PASTE,
  ANSI_DISABLE_FOCUS_EVENTS,
  ANSI_DISABLE_KITTY_KEYBOARD,
  ANSI_DISABLE_MOUSE_BUTTON_MOTION,
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_BRACKETED_PASTE,
  ANSI_ENABLE_FOCUS_EVENTS,
  ANSI_ENABLE_KITTY_KEYBOARD,
  ANSI_ENABLE_MOUSE_BUTTON_MOTION,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
} from "../src/ansi/index.ts";
import {
  createAnsiTerminalDriver,
  createNodeTerminalDriver,
  type AnsiInputLike,
  type AnsiOutputLike,
} from "../src/adapters/node.ts";
import {
  mountInXterm,
  type XtermDisposableLike,
  type XtermLike,
} from "../src/adapters/xterm.ts";
import {
  CellGrid,
  charDisplayWidth,
  stringDisplayWidth,
  type TermEvent,
  type TermFrame,
  type TermSurfaceApp,
} from "../src/index.ts";
import {
  DEFAULT_FRESH_MODE_BINDINGS,
  buildDefaultFreshBindings,
  freshKeySpec,
  freshKeyToTuiEvent,
  freshMouseClickToTuiEvent,
  freshMouseScrollToTuiEvent,
  mountTuiInFresh,
  parseFreshModifiers,
  translateFreshMouseClick,
  translateFreshMouseScroll,
  tuiFrameToFreshEntries,
  utf8ByteOffsetToDisplayCol,
  type FreshClickTracker,
  type FreshCreateVirtualBufferOptions,
  type FreshEditorLike,
  type FreshScreenSize,
  type FreshTextPropertyEntry,
  type FreshViewportInfo,
  type FreshViewportSize,
  type FreshVirtualBufferResult,
  type TuiAppLike,
} from "../src/adapters/fresh/index.ts";

function sampleFrame(): TermFrame {
  return {
    cols: 3,
    rows: 1,
    lines: [[{ text: "abc", fg: [0, 0, 255] }]],
  };
}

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
      listeners.set(event, [
        ...(listeners.get(event) ?? []),
        listener as (...args: unknown[]) => void,
      ]);
    },
    off(event: "data", listener: (chunk: string | Uint8Array) => void) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter(
          (item) => item !== (listener as (...args: unknown[]) => void),
        ),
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

describe("Node terminal driver", () => {
  test("starts raw/alt-screen/mouse, writes frames and restores cleanly on stop", () => {
    const streams = fakeStreams();
    const events: TermEvent[] = [];
    const sizes: number[][] = [];
    const driver = createAnsiTerminalDriver({
      input: streams.input,
      output: streams.output,
      env: {},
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
    const started = streams.written.join("");
    expect(started).toContain(ANSI_ENTER_ALT_SCREEN);
    expect(started).toContain(ANSI_ENABLE_MOUSE_SGR);
    expect(sizes).toEqual([[100, 30]]);

    streams.input.emitData("\u001b[<0;4;5M");
    expect(events).toEqual([
      { type: "pointer", kind: "down", col: 3, row: 4, button: "left" },
    ]);

    const before = streams.written.length;
    driver.write(sampleFrame(), { diffOnly: false });
    const frameOut = streams.written.slice(before).join("");
    expect(frameOut).toContain("38;2;0;0;255");
    expect(frameOut).toContain("abc");

    driver.stop();
    expect(driver.started).toBe(false);
    const tail = streams.written.join("");
    expect(tail).toContain(ANSI_DISABLE_MOUSE_SGR);
    expect(tail).toContain(ANSI_LEAVE_ALT_SCREEN);
    expect(streams.input.raw).toBe(false);
    expect(streams.input.resumed).toBe(false);

    const count = streams.written.length;
    driver.stop();
    expect(streams.written.length).toBe(count);
  });

  test("auto mouse mode downgrades to button motion in tmux/zellij/screen", () => {
    for (const env of [
      { TMUX: "/tmp/tmux-1000/default,1,0" },
      { ZELLIJ: "0" },
      { TERM: "screen-256color" },
    ]) {
      const streams = fakeStreams();
      const driver = createNodeTerminalDriver({
        input: streams.input,
        output: streams.output,
        env,
        autoStart: false,
      });
      driver.start();
      const out = streams.written.join("");
      expect(out).toContain(ANSI_ENABLE_MOUSE_BUTTON_MOTION);
      expect(out).not.toContain("\u001b[?1003h");
      driver.stop();
      expect(streams.written.join("")).toContain(ANSI_DISABLE_MOUSE_BUTTON_MOTION);
    }

    const desktop = fakeStreams();
    const desktopDriver = createAnsiTerminalDriver({
      input: desktop.input,
      output: desktop.output,
      env: { TERM: "xterm-256color" },
    });
    const desktopOut = desktop.written.join("");
    expect(desktopOut).toContain(ANSI_ENABLE_MOUSE_SGR);
    expect(desktopOut).toContain("\u001b[?1003h");
    desktopDriver.stop();

    // Explicit modes override auto and mouse:false disables tracking.
    const button = fakeStreams();
    const buttonDriver = createAnsiTerminalDriver({
      input: button.input,
      output: button.output,
      env: {},
      mouseMode: "button",
    });
    expect(button.written.join("")).toContain(ANSI_ENABLE_MOUSE_BUTTON_MOTION);
    expect(button.written.join("")).not.toContain("\u001b[?1003h");
    buttonDriver.stop();

    const disabled = fakeStreams();
    const disabledDriver = createAnsiTerminalDriver({
      input: disabled.input,
      output: disabled.output,
      env: {},
      mouse: false,
    });
    expect(disabled.written.join("")).not.toContain("\u001b[?1000h");
    disabledDriver.stop();
  });

  test("kitty keyboard, bracketed paste and focus events toggle around session", () => {
    const streams = fakeStreams();
    const driver = createAnsiTerminalDriver({
      input: streams.input as AnsiInputLike,
      output: streams.output as AnsiOutputLike,
      env: {},
      kittyKeyboard: true,
      bracketedPaste: true,
      focusEvents: true,
      altScreen: false,
      autoStart: false,
    });
    driver.start();
    const start = streams.written.join("");
    expect(start).not.toContain(ANSI_ENTER_ALT_SCREEN);
    expect(start).toContain(ANSI_ENABLE_KITTY_KEYBOARD);
    expect(start).toContain(ANSI_ENABLE_BRACKETED_PASTE);
    expect(start).toContain(ANSI_ENABLE_FOCUS_EVENTS);
    driver.stop();
    const all = streams.written.join("");
    expect(all).toContain(ANSI_DISABLE_KITTY_KEYBOARD);
    expect(all).toContain(ANSI_DISABLE_BRACKETED_PASTE);
    expect(all).toContain(ANSI_DISABLE_FOCUS_EVENTS);
    expect(all).not.toContain(ANSI_LEAVE_ALT_SCREEN);
  });

  test("buffers split mouse chunks across data events and supports raw writes", () => {
    const streams = fakeStreams();
    const events: TermEvent[] = [];
    const driver = createNodeTerminalDriver({
      input: streams.input,
      output: streams.output,
      env: {},
      onEvents: (list) => events.push(...list),
    });
    streams.input.emitData("\u001b[<64;2");
    expect(events).toEqual([]);
    streams.input.emitData(";2M");
    expect(events).toEqual([
      { type: "pointer", kind: "wheel", col: 1, row: 1, button: "none", deltaY: -1 },
    ]);
    driver.writeRaw("RAW");
    expect(streams.written[streams.written.length - 1]).toBe("RAW");
    driver.dispose();
  });
});

describe("xterm.js adapter", () => {
  class FakeXterm implements XtermLike {
    cols = 40;
    rows = 10;
    writes: string[] = [];
    dataListeners = new Set<(data: string) => void>();
    resizeListeners = new Set<(size: { cols: number; rows: number }) => void>();
    focused = false;

    write(data: string): boolean {
      this.writes.push(data);
      return true;
    }

    onData(listener: (data: string) => void): XtermDisposableLike {
      this.dataListeners.add(listener);
      return { dispose: () => this.dataListeners.delete(listener) };
    }

    onResize(listener: (size: { cols: number; rows: number }) => void): XtermDisposableLike {
      this.resizeListeners.add(listener);
      return { dispose: () => this.resizeListeners.delete(listener) };
    }

    focus(): void {
      this.focused = true;
    }

    emitData(data: string): void {
      for (const listener of [...this.dataListeners]) listener(data);
    }

    emitResize(cols: number, rows: number): void {
      for (const listener of [...this.resizeListeners]) listener({ cols, rows });
    }

    output(): string {
      return this.writes.join("");
    }
  }

  class FakeApp implements TermSurfaceApp {
    cols = 0;
    rows = 0;
    text = "boot";
    events: TermEvent[] = [];
    resizes: Array<[number, number]> = [];
    destroyed = false;

    render(): TermFrame {
      return {
        cols: this.cols,
        rows: this.rows,
        lines: [[{ text: `state:${this.text}`, fg: [1, 2, 3] }]],
      };
    }

    handleEvent(event: TermEvent): boolean {
      this.events.push(event);
      if (event.type === "text") this.text = event.text;
      else if (event.type === "pointer") this.text = `${event.kind}@${event.col},${event.row}`;
      else if (event.type === "key") this.text = `key:${event.key}`;
      return true;
    }

    resize(cols: number, rows: number): void {
      this.cols = cols;
      this.rows = rows;
      this.resizes.push([cols, rows]);
    }

    destroy(): void {
      this.destroyed = true;
    }
  }

  test("mounts, enters/restores modes, parses input, handles resize and disposes", () => {
    const term = new FakeXterm();
    const app = new FakeApp();
    const session = mountInXterm(term, app, { truecolor: true, focus: true });
    expect(app.resizes[0]).toEqual([40, 10]);
    const initial = term.output();
    expect(initial).toContain(ANSI_ENTER_ALT_SCREEN);
    expect(initial).toContain(ANSI_CLEAR_SCREEN);
    expect(initial).toContain(ANSI_ENABLE_MOUSE_SGR);
    expect(initial).toContain(ANSI_ENABLE_BRACKETED_PASTE);
    expect(initial).toContain("38;2;1;2;3");
    expect(initial).toContain("state:boot");
    expect(term.focused).toBe(true);
    expect(session.disposed).toBe(false);
    expect(session.cols).toBe(40);
    expect(session.rows).toBe(10);

    const beforeClick = term.writes.length;
    term.emitData("\u001b[<0;4;5M");
    expect(app.events).toEqual([
      { type: "pointer", kind: "down", col: 3, row: 4, button: "left" },
    ]);
    const clickOut = term.writes.slice(beforeClick).join("");
    expect(clickOut).toContain("state:down@3,4");

    term.emitData("hi");
    expect(app.events[app.events.length - 1]).toEqual({ type: "text", text: "hi" });
    expect(term.output()).toContain("state:hi");

    term.emitResize(80, 24);
    expect(app.resizes).toContainEqual([80, 24]);
    expect(session.cols).toBe(80);
    expect(session.rows).toBe(24);
    expect(term.output()).toContain("state:hi");

    session.refresh();
    session.write(sampleFrame());
    expect(term.output()).toContain("abc");

    const beforeDispose = term.writes.length;
    session.dispose();
    expect(session.disposed).toBe(true);
    expect(app.destroyed).toBe(true);
    expect(term.dataListeners.size).toBe(0);
    expect(term.resizeListeners.size).toBe(0);
    const tail = term.writes.slice(beforeDispose).join("");
    expect(tail).toContain(ANSI_DISABLE_BRACKETED_PASTE);
    expect(tail).toContain(ANSI_DISABLE_MOUSE_SGR);
    expect(tail).toContain(ANSI_LEAVE_ALT_SCREEN);
    expect(tail).toContain("\u001b[?25h");

    // No further writes or dispatches after dispose.
    const writesAfter = term.writes.length;
    term.emitData("ignored");
    session.dispose();
    session.refresh();
    expect(term.writes.length).toBe(writesAfter);
    expect(app.events.length).toBe(2);
  });

  test("supports configurable modes, mouse mode and resize handle method", () => {
    const term = new FakeXterm();
    const app = new FakeApp();
    const session = mountInXterm(term, app, {
      altScreen: false,
      mouseMode: "button",
      bracketedPaste: false,
      focusEvents: true,
      kittyKeyboard: true,
      destroyApp: false,
    });
    const out = term.output();
    expect(out).not.toContain(ANSI_ENTER_ALT_SCREEN);
    expect(out).toContain(ANSI_ENABLE_MOUSE_BUTTON_MOTION);
    expect(out).toContain(ANSI_ENABLE_FOCUS_EVENTS);
    expect(out).toContain(ANSI_ENABLE_KITTY_KEYBOARD);
    expect(out).not.toContain(ANSI_ENABLE_BRACKETED_PASTE);

    session.resize(30, 12);
    expect(app.resizes[app.resizes.length - 1]).toEqual([30, 12]);
    expect(session.cols).toBe(30);
    expect(session.rows).toBe(12);

    session.dispose();
    expect(app.destroyed).toBe(false);
    expect(term.output()).toContain(ANSI_DISABLE_KITTY_KEYBOARD);
    expect(term.output()).toContain(ANSI_DISABLE_FOCUS_EVENTS);
    expect(term.output()).not.toContain(ANSI_LEAVE_ALT_SCREEN);
  });
});

/* ------------------------------------------------------------------------- */
/* Fresh adapter                                                             */
/* ------------------------------------------------------------------------- */

interface MockBuffer {
  name: string;
  mode: string | undefined;
  entries: FreshTextPropertyEntry[];
  content: string;
  closed: boolean;
  writes: number;
}

class MockFreshEditor implements FreshEditorLike {
  handlers = new Map<string, (...args: any[]) => unknown>();
  eventListeners = new Map<string, Set<string>>();
  modes = new Map<string, string[][]>();
  buffers = new Map<number, MockBuffer>();
  nextId = 7;
  viewport: FreshViewportInfo | null = { width: 120, height: 36, topLine: 0, leftColumn: 0 };
  screen: FreshScreenSize | null = { width: 120, height: 36 };
  activeBufferId: number | null = 0;
  closeCalls = 0;
  statusCalls: string[] = [];

  async createVirtualBuffer(
    opts: FreshCreateVirtualBufferOptions,
  ): Promise<FreshVirtualBufferResult> {
    const id = this.nextId;
    this.nextId += 1;
    const entries = opts.entries ? [...opts.entries] : [];
    this.buffers.set(id, {
      name: opts.name,
      mode: opts.mode,
      entries,
      content: entries.map((entry) => entry.text).join(""),
      closed: false,
      writes: 0,
    });
    this.activeBufferId = id;
    return { bufferId: id, splitId: 11 };
  }

  setVirtualBufferContent(bufferId: number, entries: FreshTextPropertyEntry[]): boolean {
    const buffer = this.buffers.get(bufferId);
    if (!buffer || buffer.closed) return false;
    buffer.entries = entries;
    buffer.content = entries.map((entry) => entry.text).join("");
    buffer.writes += 1;
    return true;
  }

  defineMode(
    name: string,
    bindingsArr: string[][],
    _readOnly?: boolean,
    _allowTextInput?: boolean,
    _inheritNormalBindings?: boolean,
    _holdKeys?: boolean,
  ): boolean {
    this.modes.set(name, bindingsArr);
    return true;
  }

  on(eventName: string, handlerName: string): void {
    let set = this.eventListeners.get(eventName);
    if (!set) {
      set = new Set();
      this.eventListeners.set(eventName, set);
    }
    set.add(handlerName);
  }

  off(eventName: string, handlerName: string): void {
    this.eventListeners.get(eventName)?.delete(handlerName);
  }

  getViewport(): FreshViewportInfo | null {
    return this.viewport;
  }

  getScreenSize(): FreshScreenSize | null {
    return this.screen;
  }

  getActiveBufferId(): number | null {
    return this.activeBufferId;
  }

  setStatus(message: string): void {
    this.statusCalls.push(message);
  }

  closeBuffer(bufferId: number, _force?: boolean | null): boolean {
    this.closeCalls += 1;
    const buffer = this.buffers.get(bufferId);
    if (buffer) buffer.closed = true;
    this.fire("buffer_closed", { buffer_id: bufferId });
    return true;
  }

  registerHandler(name: string, fn: (...args: any[]) => unknown): void {
    this.handlers.set(name, fn);
  }

  fire(eventName: string, payload: unknown): void {
    const names = [...(this.eventListeners.get(eventName) ?? [])];
    for (const name of names) this.handlers.get(name)?.(payload);
  }

  bindingFor(mode: string, freshKey: string): string | undefined {
    return this.modes.get(mode)?.find(([key]) => key === freshKey)?.[1];
  }

  invokeKey(freshKey: string, mode = "niri-layout-mode"): unknown {
    const command = this.bindingFor(mode, freshKey);
    if (!command) throw new Error(`missing Fresh key binding: ${freshKey}`);
    const handler = this.handlers.get(command);
    if (!handler) throw new Error(`missing Fresh handler: ${command}`);
    return handler();
  }
}

function utf8ByteLength(cp: number): number {
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

function displayColToByteOffset(line: string, displayCol: number): number {
  let bytes = 0;
  let col = 0;
  if (displayCol <= 0) return 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const width = charDisplayWidth(cp);
    if (col + width > displayCol) break;
    bytes += utf8ByteLength(cp);
    col += width;
    if (col >= displayCol) break;
  }
  return bytes;
}

describe("Fresh adapter pure helpers", () => {
  test("utf8ByteOffsetToDisplayCol handles ASCII, box drawing, CJK, emoji and bounds", () => {
    expect(utf8ByteOffsetToDisplayCol("abc", -5)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("abc", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("abc", 1)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("abc", 3)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("abc", 99)).toBe(3);

    expect(utf8ByteOffsetToDisplayCol("╔═╗", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 3)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 6)).toBe(2);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 9)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 4)).toBe(1);

    expect(utf8ByteOffsetToDisplayCol("图层面板", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 3)).toBe(2);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 6)).toBe(4);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 12)).toBe(8);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 99)).toBe(8);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 4)).toBe(2);

    expect(utf8ByteOffsetToDisplayCol("a😀b", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 1)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 5)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 6)).toBe(4);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 3)).toBe(1);
  });

  test("tuiFrameToFreshEntries maps styles, links, dim and newlines", () => {
    const frame: TermFrame = {
      cols: 12,
      rows: 2,
      lines: [
        [
          {
            text: "Hi",
            fg: [255, 0, 0],
            bg: [1, 2, 3],
            bold: true,
            italic: true,
            underline: true,
            strikethrough: true,
            reverse: true,
            url: "https://example.test",
          },
        ],
        [{ text: "dim", fg: [255, 255, 255], bg: [0, 0, 0], dim: true }, { text: "!" }],
      ],
    };
    const { entries, lineTexts } = tuiFrameToFreshEntries(frame);
    expect(lineTexts).toEqual(["Hi", "dim!"]);
    expect(entries.length).toBe(5);
    expect(entries[0]).toEqual({
      text: "Hi",
      style: {
        fg: [255, 0, 0],
        bg: [1, 2, 3],
        bold: true,
        italic: true,
        underline: true,
        strikethrough: true,
        reversed: true,
        url: "https://example.test",
      },
    });
    expect(entries[1]).toEqual({ text: "\n" });
    expect(entries[2]?.style?.fg).toEqual([128, 128, 128]);
    expect(entries[3]).toEqual({ text: "!" });
    expect(entries[4]).toEqual({ text: "\n" });

    const grid = new CellGrid(6, 2);
    grid.text(0, 0, "中文", { fg: [1, 2, 3], bold: true });
    grid.text(0, 1, "abc");
    const wide = tuiFrameToFreshEntries(grid.toFrame());
    expect(wide.lineTexts).toEqual(["中文  ", "abc   "]);
    expect(wide.entries.filter((entry) => entry.text === "\n").length).toBe(2);
    expect(wide.entries[0]?.style?.fg).toEqual([1, 2, 3]);
    expect(wide.entries[0]?.style?.bold).toBe(true);
  });

  test("Fresh input translation and aliases", () => {
    expect(parseFreshModifiers(undefined)).toEqual({
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
    expect(parseFreshModifiers("ctrl, alt")).toEqual({
      ctrl: true,
      alt: true,
      shift: false,
      meta: false,
    });
    expect(parseFreshModifiers("Control+Option+Shift+Super")).toEqual({
      ctrl: true,
      alt: true,
      shift: true,
      meta: true,
    });

    const lines = ["a图层面板"];
    const click = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 7, button: "left", modifiers: "ctrl+shift" },
      lines,
    );
    expect(click).toEqual({
      type: "pointer",
      kind: "click",
      col: 5,
      row: 0,
      button: "left",
      ctrl: true,
      shift: true,
    });
    expect(click?.alt).toBeUndefined();
    expect(click?.meta).toBeUndefined();
    expect(translateFreshMouseClick).toBe(freshMouseClickToTuiEvent);
    expect(translateFreshMouseScroll).toBe(freshMouseScrollToTuiEvent);
    expect(
      freshMouseClickToTuiEvent({ buffer_row: null, buffer_col: 0 }, ["abc"]),
    ).toBeNull();
    expect(freshMouseClickToTuiEvent({ buffer_row: 5, buffer_col: 0 }, ["abc"])).toBeNull();
    expect(freshMouseClickToTuiEvent({ buffer_row: -1, buffer_col: 0 }, ["abc"])).toBeNull();
    expect(freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 0 }, [])).toBeNull();

    let now = 1000;
    const tracker: FreshClickTracker = {
      lastKey: "",
      lastAt: 0,
      now: () => now,
      doubleClickMs: 300,
    };
    expect(
      freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 1, button: "left" }, ["abc"], tracker)
        ?.kind,
    ).toBe("click");
    now = 1100;
    expect(
      freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 1, button: "left" }, ["abc"], tracker)
        ?.kind,
    ).toBe("double-click");
    now = 1150;
    expect(
      freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 1, button: "left" }, ["abc"], tracker)
        ?.kind,
    ).toBe("click");
    now = 2000;
    expect(
      freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 1, button: "left" }, ["abc"], tracker)
        ?.kind,
    ).toBe("click");

    const wheel = freshMouseScrollToTuiEvent(
      { buffer_id: 7, delta: 3, col: 2, row: 0 },
      lines,
    );
    expect(wheel).toEqual({
      type: "pointer",
      kind: "wheel",
      col: 2,
      row: 0,
      button: "none",
      deltaY: 3,
    });
    expect(
      freshMouseScrollToTuiEvent(
        { buffer_row: 0, buffer_col: 7, direction: "up", modifiers: "ctrl+alt" },
        lines,
      ),
    ).toEqual({
      type: "pointer",
      kind: "wheel",
      col: 5,
      row: 0,
      button: "none",
      deltaY: -1,
      ctrl: true,
      alt: true,
    });
    expect(freshMouseScrollToTuiEvent({ buffer_id: 7, delta: 2, direction: "right", col: 1, row: 0 }, lines)?.deltaX).toBe(2);
    expect(freshMouseScrollToTuiEvent({ buffer_id: 7, delta: 0 }, lines)).toBeNull();

    expect(freshKeyToTuiEvent("Return")).toEqual({ type: "key", key: "Enter" });
    expect(freshKeyToTuiEvent("Esc")).toEqual({ type: "key", key: "Escape" });
    expect(freshKeyToTuiEvent("BackTab")).toEqual({ type: "key", key: "Tab", shift: true });
    expect(freshKeyToTuiEvent("Up")).toEqual({ type: "key", key: "ArrowUp" });
    expect(freshKeyToTuiEvent("Space")).toEqual({ type: "key", key: " " });
    expect(freshKeyToTuiEvent("Alt+Shift+h")).toEqual({
      type: "key",
      key: "h",
      alt: true,
      shift: true,
    });
    expect(freshKeyToTuiEvent("C-S-Left")).toEqual({
      type: "key",
      key: "ArrowLeft",
      ctrl: true,
      shift: true,
    });
    expect(freshKeyToTuiEvent("Alt++")).toEqual({ type: "key", key: "+", alt: true });
    expect(freshKeyToTuiEvent("Meta+d")).toEqual({ type: "key", key: "d", meta: true });

    expect(freshKeySpec("Alt+t")).toBe("A-t");
    expect(freshKeySpec("Alt+Shift+l")).toBe("A-S-l");
    expect(freshKeySpec("Ctrl+Shift+Enter")).toBe("C-S-Enter");
    expect(freshKeySpec("Ctrl+Space")).toBe("C-Space");
    expect(freshKeySpec("Alt+Minus")).toBe("A-Minus");
    expect(freshKeySpec("Alt++")).toBe("A-Plus");
    expect(freshKeySpec("Meta+d")).toBe("M-d");
    expect(freshKeySpec("BackTab")).toBe("BackTab");
    expect(freshKeySpec(freshKeySpec("Alt+Shift+h"))).toBe("A-S-h");

    const byKey = new Map(DEFAULT_FRESH_MODE_BINDINGS.map((b) => [b.freshKey, b]));
    expect(byKey.get("Up")?.event.key).toBe("ArrowUp");
    expect(byKey.get("Alt+t")?.event).toEqual({ type: "key", key: "t", alt: true });
    expect(byKey.get("Alt+Shift+h")?.event).toEqual({
      type: "key",
      key: "h",
      alt: true,
      shift: true,
    });
    expect(byKey.get("Ctrl+Shift+Enter")?.event).toEqual({
      type: "key",
      key: "Enter",
      ctrl: true,
      shift: true,
    });
    expect(byKey.get("?")?.event.key).toBe("?");
    const suffixes = DEFAULT_FRESH_MODE_BINDINGS.map((b) => b.suffix);
    expect(new Set(suffixes).size).toBe(suffixes.length);
    const rebuilt = buildDefaultFreshBindings();
    expect([...rebuilt]).toEqual([...DEFAULT_FRESH_MODE_BINDINGS]);
    expect(rebuilt).not.toBe(DEFAULT_FRESH_MODE_BINDINGS);
  });
});

class MockFreshApp implements TuiAppLike {
  cols = 60;
  rows = 14;
  content = "boot";
  events: TermEvent[] = [];
  writes = 0;
  destroyed = false;
  resizes: FreshViewportSize[] = [];
  pending: ((handled: boolean) => void) | null = null;
  asyncMode = false;

  render(): TermFrame {
    const lines = [];
    for (let y = 0; y < this.rows; y += 1) {
      lines.push([{ text: y === 0 ? this.content : `row-${y}` }]);
    }
    return { cols: this.cols, rows: this.rows, lines };
  }

  dispatchEvent(event: TermEvent): boolean | Promise<boolean> {
    this.events.push(event);
    this.writes += 1;
    if (event.type === "text") this.content = `text:${event.text}`;
    else if (event.type === "key") this.content = `key:${event.key}`;
    else if (event.type === "resize") this.content = `resize:${event.cols}x${event.rows}`;
    else if (event.type === "pointer") this.content = `${event.kind}@${event.col},${event.row}`;
    else this.content = event.type;
    if (this.asyncMode) {
      return new Promise<boolean>((resolve) => {
        this.pending = (handled) => {
          this.pending = null;
          resolve(handled);
        };
      });
    }
    return true;
  }

  resize(cols: number, rows: number): void {
    this.cols = cols;
    this.rows = rows;
    this.resizes.push({ cols, rows });
  }

  destroy(): void {
    this.destroyed = true;
  }
}

describe("mountTuiInFresh", () => {
  test("opens virtual buffer, mode bindings and dispatches mouse/key/resize events", async () => {
    const editor = new MockFreshEditor();
    const app = new MockFreshApp();
    const session = await mountTuiInFresh({
      editor,
      registerHandler: (name, fn) => editor.registerHandler(name, fn),
      app,
      now: () => 1000,
    });
    expect(session.bufferId).toBe(7);
    expect(session.splitId).toBe(11);
    expect(session.isClosed()).toBe(false);
    const buffer = editor.buffers.get(session.bufferId)!;
    expect(buffer.name).toBe("*niri-layout*");
    expect(buffer.mode).toBe("niri-layout-mode");
    expect(buffer.writes).toBe(0);
    expect(buffer.content).toContain("boot");
    expect(session.getLineTexts().length).toBe(36);
    expect(app.resizes[0]).toEqual({ cols: 120, rows: 36 });
    expect(app.resizes[app.resizes.length - 1]).toEqual({ cols: 120, rows: 36 });
    expect(editor.modes.has("niri-layout-mode")).toBe(true);
    const modeKeys = (editor.modes.get("niri-layout-mode") ?? []).map((entry) => entry[0] ?? "");
    expect(modeKeys).toContain("A-t");
    expect(modeKeys).toContain("C-S-Enter");
    expect(modeKeys).toContain("C-Space");
    expect(modeKeys.every((key) => !/^(Alt|Ctrl|Shift|Meta)\+/.test(key))).toBe(true);
    expect(new Set(modeKeys).size).toBe(modeKeys.length);

    // Mode key invokes dispatch + re-render.
    expect(editor.invokeKey("A-t")).toBe(true);
    expect(app.events[app.events.length - 1]).toEqual({ type: "key", key: "t", alt: true });
    expect(buffer.writes).toBe(1);
    expect(buffer.content).toContain("key:t");

    // Mouse click translates UTF-8 byte column to display column.
    const line = session.getLineTexts()[0] ?? "";
    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: displayColToByteOffset(line, 2),
      column: 2,
      row: 0,
      button: "left",
      modifiers: "ctrl",
    });
    expect(app.events[app.events.length - 1]).toEqual({
      type: "pointer",
      kind: "click",
      col: 2,
      row: 0,
      button: "left",
      ctrl: true,
    });
    expect(buffer.writes).toBe(2);

    // Other buffer ids are ignored.
    editor.fire("mouse_click", {
      buffer_id: session.bufferId + 99,
      buffer_row: 0,
      buffer_col: 0,
      button: "left",
    });
    expect(buffer.writes).toBe(2);

    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId,
      delta: 3,
      col: 4,
      row: 1,
    });
    expect(app.events[app.events.length - 1]).toEqual({
      type: "pointer",
      kind: "wheel",
      col: 4,
      row: 1,
      button: "none",
      deltaY: 3,
    });
    expect(buffer.writes).toBe(3);

    // Resize updates app and line count; aliases + min clamping apply.
    editor.fire("resize", { width: 80, height: 20 });
    expect(session.getLineTexts().length).toBe(20);
    expect(app.resizes[app.resizes.length - 1]).toEqual({ cols: 80, rows: 20 });
    editor.fire("resize", { cols: 12, rows: 4 });
    expect(session.getLineTexts().length).toBe(12);
    expect(app.resizes[app.resizes.length - 1]).toEqual({ cols: 40, rows: 12 });

    session.resize(70, 22);
    expect(session.getLineTexts().length).toBe(22);
    expect(session.refresh()).toBe(true);
    const emit = app.dispatchEvent({ type: "focus", focused: true });
    expect(emit).toBe(true);

    // cleanup on destroy closes buffer, removes listeners and destroys app.
    session.destroy();
    expect(session.isClosed()).toBe(true);
    expect(app.destroyed).toBe(true);
    expect(editor.closeCalls).toBe(1);
    expect(session.refresh()).toBe(false);
    expect(session.dispatchEvent({ type: "key", key: "x" })).toBe(false);
    expect(editor.eventListeners.get("mouse_click")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("mouse_scroll")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("resize")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("buffer_closed")?.size ?? 0).toBe(0);
    expect(editor.invokeKey("A-t")).toBe(false);
  });

  test("handles async dispatch settle, close-before-settle and buffer_closed", async () => {
    const editor = new MockFreshEditor();
    const app = new MockFreshApp();
    app.asyncMode = true;
    let closeCalls = 0;
    const session = await mountTuiInFresh({
      editor,
      registerHandler: (name, fn) => editor.registerHandler(name, fn),
      app,
      now: () => 1000,
      onClose: () => {
        closeCalls += 1;
      },
    });
    const buffer = editor.buffers.get(session.bufferId)!;
    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: 0,
      column: 0,
      row: 0,
      button: "left",
      modifiers: "",
    });
    expect(app.pending).not.toBeNull();
    expect(buffer.writes).toBe(0);
    app.pending?.(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(buffer.writes).toBe(1);
    expect(buffer.content).toContain("click@0,0");

    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: 1,
      column: 1,
      row: 0,
      button: "left",
      modifiers: "",
    });
    expect(app.pending).not.toBeNull();
    const writesBeforeClose = buffer.writes;
    editor.fire("buffer_closed", { bufferId: session.bufferId });
    expect(session.isClosed()).toBe(true);
    expect(app.destroyed).toBe(true);
    expect(closeCalls).toBe(1);
    app.pending?.(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(buffer.writes).toBe(writesBeforeClose);
    expect(session.dispatchEvent({ type: "key", key: "x" })).toBe(false);
  });

  test("falls back to default viewport, clamps minimums and supports createApp + TermSurfaceApp", async () => {
    const editor = new MockFreshEditor();
    editor.viewport = null;
    editor.screen = null;
    let factorySize: FreshViewportSize | undefined;
    const app = new MockFreshApp();
    const session = await mountTuiInFresh({
      editor,
      registerHandler: (name, fn) => editor.registerHandler(name, fn),
      createApp: (size) => {
        factorySize = size;
        return app;
      },
      minCols: 40,
      minRows: 12,
    });
    expect(factorySize).toEqual({ cols: 120, rows: 36 });
    expect(session.getLineTexts().length).toBe(36);
    session.resize(10, 2);
    expect(session.getLineTexts().length).toBe(12);
    session.destroy();
    expect(editor.closeCalls).toBe(1);

    // TermSurfaceApp (`handleEvent` + optional resize) works via the union.
    const editor2 = new MockFreshEditor();
    editor2.viewport = { width: 119, height: 35, topLine: 0, leftColumn: 0 };
    let surfaceEvents = 0;
    const surface: TermSurfaceApp = {
      render: () => ({ cols: 119, rows: 35, lines: [[{ text: "surface" }]] }),
      handleEvent: () => {
        surfaceEvents += 1;
        return true;
      },
    };
    const session2 = await mountTuiInFresh({
      editor: editor2,
      registerHandler: (name, fn) => editor2.registerHandler(name, fn),
      app: surface,
    });
    expect(session2.getLineTexts()[0]).toContain("surface");
    expect(stringDisplayWidth(session2.getLineTexts()[0] ?? "")).toBeGreaterThan(0);
    session2.dispatchEvent({ type: "key", key: "x" });
    expect(surfaceEvents).toBe(1);
    session2.destroy();
    expect(editor2.closeCalls).toBe(1);
    expect(session2.isClosed()).toBe(true);
  });
});
