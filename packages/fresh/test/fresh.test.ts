import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { createLayout, type LayoutDoc } from "@niri-layout/core";
import {
  CellGrid,
  charDisplayWidth,
  mountTuiLayout,
  stringDisplayWidth,
  type TuiFrame,
  type TuiHitTarget,
  type TuiLayoutHandle,
  type TuiStyledRun,
} from "@niri-layout/tui";
import {
  DEFAULT_FRESH_MODE_BINDINGS,
  freshKeySpec,
  freshKeyToTuiEvent,
  freshMouseClickToTuiEvent,
  freshMouseScrollToTuiEvent,
  mountTuiInFresh,
  parseFreshModifiers,
  tuiFrameToFreshEntries,
  utf8ByteOffsetToDisplayCol,
  type FreshClickTracker,
  type FreshCreateVirtualBufferOptions,
  type FreshEditorLike,
  type FreshMouseClickEvent,
  type FreshScreenSize,
  type FreshSessionHandle,
  type FreshTextPropertyEntry,
  type FreshViewportInfo,
  type FreshViewportSize,
  type FreshVirtualBufferResult,
  type TuiAppLike,
} from "../src/index.ts";

// ---------------------------------------------------------------------------
// Mock Fresh runtime
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

function twoPaneDoc(flow: "scroll" | "tabs" = "scroll"): LayoutDoc {
  return createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          flow,
          children: [
            { kind: "pane", id: "p1", title: "Alpha", size: 400 },
            { kind: "pane", id: "p2", title: "Beta", size: 400 },
          ],
        },
      },
    ],
  });
}

interface IntegrationSetupOptions {
  flow?: "scroll" | "tabs";
  onClose?: () => void;
}

interface IntegrationSetup {
  editor: MockFreshEditor;
  app: TuiLayoutHandle;
  session: FreshSessionHandle;
  buffer: MockBuffer;
}

async function setupIntegration(options: IntegrationSetupOptions = {}): Promise<IntegrationSetup> {
  const editor = new MockFreshEditor();
  const app = mountTuiLayout({
    doc: twoPaneDoc(options.flow ?? "scroll"),
    cols: 120,
    rows: 36,
    capabilities: { pointer: "click" },
    now: () => 0,
  });
  let clickClock = 0;
  const session = await mountTuiInFresh({
    editor,
    registerHandler: (name, fn) => editor.registerHandler(name, fn),
    app,
    now: () => {
      clickClock += 1000;
      return clickClock;
    },
    ...(options.onClose ? { onClose: options.onClose } : {}),
  });
  const buffer = editor.buffers.get(session.bufferId);
  if (!buffer) throw new Error("mock buffer not created");
  return { editor, app, session, buffer };
}

function findPoint(
  session: FreshSessionHandle,
  app: TuiLayoutHandle,
  predicate: (hit: TuiHitTarget) => boolean,
  preferRight = false,
): { col: number; row: number } {
  session.refresh();
  const result = app.getLastRender();
  if (!result) throw new Error("TUI render missing");
  for (const target of result.hitMap.all().filter(predicate)) {
    const x0 = Math.max(0, target.rect.x);
    const y0 = Math.max(0, target.rect.y);
    const x1 = Math.min(result.grid.cols - 1, target.rect.x + target.rect.width - 1);
    const y1 = Math.min(result.grid.rows - 1, target.rect.y + target.rect.height - 1);
    for (let row = y0; row <= y1; row += 1) {
      if (preferRight) {
        for (let col = x1; col >= x0; col -= 1) {
          const hit = result.hitMap.hitTest(col, row);
          if (hit && predicate(hit)) return { col, row };
        }
      } else {
        for (let col = x0; col <= x1; col += 1) {
          const hit = result.hitMap.hitTest(col, row);
          if (hit && predicate(hit)) return { col, row };
        }
      }
    }
  }
  throw new Error("TUI hit target not found");
}

function clickAt(
  session: FreshSessionHandle,
  editor: MockFreshEditor,
  point: { col: number; row: number },
  options: { button?: string; modifiers?: string } = {},
): void {
  const line = session.getLineTexts()[point.row] ?? "";
  const bufferCol = displayColToByteOffset(line, point.col);
  const payload: FreshMouseClickEvent = {
    buffer_id: session.bufferId,
    buffer_row: point.row,
    buffer_col: bufferCol,
    column: point.col,
    row: point.row,
    button: options.button ?? "left",
    modifiers: options.modifiers ?? "",
    content_x: 0,
    content_y: 0,
  };
  editor.fire("mouse_click", payload);
}

function freshClick(
  session: FreshSessionHandle,
  editor: MockFreshEditor,
  app: TuiLayoutHandle,
  predicate: (hit: TuiHitTarget) => boolean,
  options: { button?: string; modifiers?: string; preferRight?: boolean } = {},
): { col: number; row: number } {
  const point = findPoint(session, app, predicate, options.preferRight === true);
  clickAt(session, editor, point, options);
  return point;
}

// ---------------------------------------------------------------------------
// Frame / UTF-8 conversion
// ---------------------------------------------------------------------------

describe("utf8ByteOffsetToDisplayCol", () => {
  test("handles ASCII, box drawing, CJK, emoji and out-of-bounds offsets", () => {
    expect(utf8ByteOffsetToDisplayCol("abc", -5)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("abc", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("abc", 1)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("abc", 3)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("abc", 99)).toBe(3);

    // Box drawing: 3-byte code points, 1 display cell each.
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 3)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 6)).toBe(2);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 9)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("╔═╗", 4)).toBe(1);

    // CJK: 3-byte code points, 2 display cells each.
    expect(utf8ByteOffsetToDisplayCol("图层面板", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 3)).toBe(2);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 6)).toBe(4);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 12)).toBe(8);
    expect(utf8ByteOffsetToDisplayCol("图层面板", 99)).toBe(8);
    // Mid-character byte offset rounds down to the previous glyph boundary.
    expect(utf8ByteOffsetToDisplayCol("图层面板", 4)).toBe(2);

    // Emoji: 4-byte code point, 2 display cells.
    expect(utf8ByteOffsetToDisplayCol("a😀b", 0)).toBe(0);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 1)).toBe(1);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 5)).toBe(3);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 6)).toBe(4);
    expect(utf8ByteOffsetToDisplayCol("a😀b", 3)).toBe(1);
  });
});

describe("tuiFrameToFreshEntries", () => {
  test("maps RGB colors, flags, links and dim fallback into Fresh styles", () => {
    const frame: TuiFrame = {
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
    const dimEntry = entries[2]!;
    expect(dimEntry.text).toBe("dim");
    expect(dimEntry.style?.fg).toBeDefined();
    expect(dimEntry.style?.fg).not.toEqual([255, 255, 255]);
    expect(dimEntry.style?.fg).toEqual([128, 128, 128]);
    expect(entries[3]).toEqual({ text: "!" });
    expect(entries[4]).toEqual({ text: "\n" });
  });

  test("keeps lineTexts parity and explicit newline entries for wide glyph rows", () => {
    const grid = new CellGrid(6, 2);
    grid.text(0, 0, "中文", { fg: [1, 2, 3], bold: true });
    grid.text(0, 1, "abc");
    const frame = grid.toFrame();
    const { entries, lineTexts } = tuiFrameToFreshEntries(frame);
    expect(lineTexts).toEqual(["中文  ", "abc   "]);
    expect(entries.filter((entry) => entry.text === "\n").length).toBe(frame.rows);
    expect(entries.map((entry) => entry.text).join("")).toBe(`${lineTexts.join("\n")}\n`);
    expect(entries[0]?.style?.fg).toEqual([1, 2, 3]);
    expect(entries[0]?.style?.bold).toBe(true);
    const row1Newline = entries.findIndex((entry) => entry.text === "\n");
    expect(row1Newline).toBeGreaterThan(0);
    expect(entries[row1Newline]).toEqual({ text: "\n" });
  });
});

// ---------------------------------------------------------------------------
// Fresh input translation
// ---------------------------------------------------------------------------

describe("Fresh input translation", () => {
  test("parseFreshModifiers parses plus/comma strings and aliases", () => {
    expect(parseFreshModifiers(undefined)).toEqual({
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
    expect(parseFreshModifiers("")).toEqual({
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
    expect(parseFreshModifiers("ctrl+shift")).toEqual({
      ctrl: true,
      alt: false,
      shift: true,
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
    expect(parseFreshModifiers("none")).toEqual({
      ctrl: false,
      alt: false,
      shift: false,
      meta: false,
    });
  });

  test("freshMouseClickToTuiEvent converts UTF-8 byte columns to CJK display columns", () => {
    const lines = ["a图层面板"];
    // 'a' (1 byte) + '图' (3) + '层' (3) = 7 bytes -> display col 1 + 2 + 2 = 5.
    const event = freshMouseClickToTuiEvent(
      {
        buffer_row: 0,
        buffer_col: 7,
        button: "left",
        modifiers: "ctrl+shift",
      },
      lines,
    );
    expect(event).toEqual({
      type: "pointer",
      kind: "click",
      col: 5,
      row: 0,
      button: "left",
      ctrl: true,
      shift: true,
    });
    expect(event?.alt).toBeUndefined();
    expect(event?.meta).toBeUndefined();

    const right = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 1, button: "right", modifiers: "" },
      lines,
    );
    expect(right).toEqual({
      type: "pointer",
      kind: "click",
      col: 1,
      row: 0,
      button: "right",
    });
  });

  test("freshMouseClickToTuiEvent rejects invalid rows and detects double clicks", () => {
    expect(
      freshMouseClickToTuiEvent({ buffer_row: null, buffer_col: 0 }, ["abc"]),
    ).toBeNull();
    expect(
      freshMouseClickToTuiEvent({ buffer_row: 5, buffer_col: 0 }, ["abc"]),
    ).toBeNull();
    expect(
      freshMouseClickToTuiEvent({ buffer_row: -1, buffer_col: 0 }, ["abc"]),
    ).toBeNull();
    expect(freshMouseClickToTuiEvent({ buffer_row: 0, buffer_col: 0 }, [])).toBeNull();

    let now = 1000;
    const tracker: FreshClickTracker = {
      lastKey: "",
      lastAt: 0,
      now: () => now,
      doubleClickMs: 300,
    };
    const first = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 1, button: "left" },
      ["abc"],
      tracker,
    );
    expect(first?.kind).toBe("click");
    now = 1100;
    const second = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 1, button: "left" },
      ["abc"],
      tracker,
    );
    expect(second?.kind).toBe("double-click");
    // Tracker resets after a double-click.
    now = 1150;
    const third = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 1, button: "left" },
      ["abc"],
      tracker,
    );
    expect(third?.kind).toBe("click");
    // Different location is never a double-click.
    now = 1200;
    const other = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 2, button: "left" },
      ["abc"],
      tracker,
    );
    expect(other?.kind).toBe("click");
    // Too late after the interval is a single click.
    now = 2000;
    const late = freshMouseClickToTuiEvent(
      { buffer_row: 0, buffer_col: 2, button: "left" },
      ["abc"],
      tracker,
    );
    expect(late?.kind).toBe("click");
  });

  test("freshMouseScrollToTuiEvent maps delta, direction, CJK columns and modifiers", () => {
    const lines = ["a图层面板"];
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

    const cjk = freshMouseScrollToTuiEvent(
      {
        buffer_row: 0,
        buffer_col: 7,
        direction: "up",
        modifiers: "ctrl+alt",
      },
      lines,
    );
    expect(cjk).toEqual({
      type: "pointer",
      kind: "wheel",
      col: 5,
      row: 0,
      button: "none",
      deltaY: -1,
      ctrl: true,
      alt: true,
    });

    const horizontal = freshMouseScrollToTuiEvent(
      { buffer_id: 7, delta: 2, direction: "right", col: 1, row: 0 },
      lines,
    );
    expect(horizontal?.deltaX).toBe(2);
    expect(horizontal?.deltaY).toBeUndefined();

    const down = freshMouseScrollToTuiEvent(
      { buffer_id: 7, direction: "down", modifiers: "shift", col: 1, row: 0 },
      lines,
    );
    expect(down?.deltaY).toBe(1);
    expect(down?.shift).toBe(true);

    expect(freshMouseScrollToTuiEvent({ buffer_id: 7, delta: 0 }, lines)).toBeNull();
    expect(freshMouseScrollToTuiEvent({ buffer_id: 7 }, lines)).toBeNull();
  });

  test("freshKeyToTuiEvent maps Fresh key specs to TUI key events", () => {
    expect(freshKeyToTuiEvent("Return")).toEqual({ type: "key", key: "Enter" });
    expect(freshKeyToTuiEvent("Enter")).toEqual({ type: "key", key: "Enter" });
    expect(freshKeyToTuiEvent("Esc")).toEqual({ type: "key", key: "Escape" });
    expect(freshKeyToTuiEvent("Escape")).toEqual({ type: "key", key: "Escape" });
    expect(freshKeyToTuiEvent("Tab")).toEqual({ type: "key", key: "Tab" });
    expect(freshKeyToTuiEvent("BackTab")).toEqual({
      type: "key",
      key: "Tab",
      shift: true,
    });
    expect(freshKeyToTuiEvent("Shift+Tab")).toEqual({
      type: "key",
      key: "Tab",
      shift: true,
    });
    expect(freshKeyToTuiEvent("Backspace")).toEqual({ type: "key", key: "Backspace" });
    expect(freshKeyToTuiEvent("Delete")).toEqual({ type: "key", key: "Delete" });
    expect(freshKeyToTuiEvent("Up")).toEqual({ type: "key", key: "ArrowUp" });
    expect(freshKeyToTuiEvent("Down")).toEqual({ type: "key", key: "ArrowDown" });
    expect(freshKeyToTuiEvent("Left")).toEqual({ type: "key", key: "ArrowLeft" });
    expect(freshKeyToTuiEvent("Right")).toEqual({ type: "key", key: "ArrowRight" });
    expect(freshKeyToTuiEvent("PageUp")).toEqual({ type: "key", key: "PageUp" });
    expect(freshKeyToTuiEvent("PageDown")).toEqual({ type: "key", key: "PageDown" });
    expect(freshKeyToTuiEvent("Home")).toEqual({ type: "key", key: "Home" });
    expect(freshKeyToTuiEvent("End")).toEqual({ type: "key", key: "End" });
    expect(freshKeyToTuiEvent("F1")).toEqual({ type: "key", key: "F1" });
    expect(freshKeyToTuiEvent("F2")).toEqual({ type: "key", key: "F2" });
    expect(freshKeyToTuiEvent("Space")).toEqual({ type: "key", key: " " });
    expect(freshKeyToTuiEvent("Alt+h")).toEqual({
      type: "key",
      key: "h",
      alt: true,
    });
    expect(freshKeyToTuiEvent("Alt+Shift+h")).toEqual({
      type: "key",
      key: "h",
      alt: true,
      shift: true,
    });
    expect(freshKeyToTuiEvent("Ctrl+Enter")).toEqual({
      type: "key",
      key: "Enter",
      ctrl: true,
    });
    expect(freshKeyToTuiEvent("Ctrl+p")).toEqual({
      type: "key",
      key: "p",
      ctrl: true,
    });
    expect(freshKeyToTuiEvent("C-S-Left")).toEqual({
      type: "key",
      key: "ArrowLeft",
      ctrl: true,
      shift: true,
    });
    expect(freshKeyToTuiEvent("Alt++")).toEqual({
      type: "key",
      key: "+",
      alt: true,
    });
    expect(freshKeyToTuiEvent("Alt+Minus")).toEqual({
      type: "key",
      key: "-",
      alt: true,
    });
    expect(freshKeyToTuiEvent("Ctrl+Space")).toEqual({
      type: "key",
      key: " ",
      ctrl: true,
    });
    expect(freshKeyToTuiEvent("Meta+d")).toEqual({
      type: "key",
      key: "d",
      meta: true,
    });
    expect(freshKeyToTuiEvent("h")).toEqual({ type: "key", key: "h" });
    expect(freshKeyToTuiEvent("?")).toEqual({ type: "key", key: "?" });
    expect(freshKeyToTuiEvent("+")).toEqual({ type: "key", key: "+" });
    expect(freshKeyToTuiEvent("-")).toEqual({ type: "key", key: "-" });
    expect(freshKeyToTuiEvent("A")).toEqual({ type: "key", key: "A" });
  });

  test("freshKeySpec converts logical specs to Fresh 0.5.13 compact chords", () => {
    expect(freshKeySpec("Alt+t")).toBe("A-t");
    expect(freshKeySpec("Alt+Shift+l")).toBe("A-S-l");
    expect(freshKeySpec("Ctrl+Shift+Enter")).toBe("C-S-Enter");
    expect(freshKeySpec("Ctrl+Space")).toBe("C-Space");
    expect(freshKeySpec("Alt+Minus")).toBe("A-Minus");
    expect(freshKeySpec("Alt++")).toBe("A-Plus");
    expect(freshKeySpec("Meta+d")).toBe("M-d");
    expect(freshKeySpec("Alt+Left")).toBe("A-Left");
    expect(freshKeySpec("BackTab")).toBe("BackTab");
    expect(freshKeySpec("F1")).toBe("F1");
    expect(freshKeySpec("?")).toBe("?");
    expect(freshKeySpec("A")).toBe("A");
    // Already-compact specs remain valid and idempotent.
    expect(freshKeySpec("C-S-Left")).toBe("C-S-Left");
    expect(freshKeySpec(freshKeySpec("Alt+Shift+h"))).toBe("A-S-h");
    expect(freshKeyToTuiEvent("A-S-l")).toEqual({
      type: "key",
      key: "l",
      alt: true,
      shift: true,
    });
  });

  test("DEFAULT_FRESH_MODE_BINDINGS covers core navigation, shortcuts and printable input", () => {
    const byKey = new Map(DEFAULT_FRESH_MODE_BINDINGS.map((binding) => [binding.freshKey, binding]));
    expect(byKey.get("Up")?.event.key).toBe("ArrowUp");
    expect(byKey.get("Return")?.event.key).toBe("Enter");
    expect(byKey.get("Esc")?.event.key).toBe("Escape");
    expect(byKey.get("BackTab")?.event).toEqual({ type: "key", key: "Tab", shift: true });
    expect(byKey.get("Space")?.event.key).toBe(" ");
    expect(byKey.get("F1")?.event.key).toBe("F1");
    expect(byKey.get("F2")?.event.key).toBe("F2");
    expect(byKey.get("?")?.event.key).toBe("?");
    expect(byKey.get("p")?.event.key).toBe("p");
    expect(byKey.get("Alt+t")?.event).toEqual({ type: "key", key: "t", alt: true });
    expect(byKey.get("Alt+Shift+h")?.event).toEqual({
      type: "key",
      key: "h",
      alt: true,
      shift: true,
    });
    expect(byKey.get("Alt+q")?.event.key).toBe("q");
    expect(byKey.get("Alt+s")?.event.key).toBe("s");
    expect(byKey.get("Alt+Shift+l")?.event).toMatchObject({
      key: "l",
      alt: true,
      shift: true,
    });
    expect(byKey.get("Alt+/")?.event).toEqual({ type: "key", key: "/", alt: true });
    expect(byKey.get("Alt+1")?.event).toEqual({ type: "key", key: "1", alt: true });
    expect(byKey.get("Ctrl+Shift+Enter")?.event).toEqual({
      type: "key",
      key: "Enter",
      ctrl: true,
      shift: true,
    });
    expect(byKey.get("Ctrl+Enter")?.event).toEqual({
      type: "key",
      key: "Enter",
      ctrl: true,
    });
    expect(byKey.get("Ctrl+Space")?.event).toEqual({
      type: "key",
      key: " ",
      ctrl: true,
    });
    expect(byKey.get("0")?.event.key).toBe("0");
    expect(byKey.get("z")?.event.key).toBe("z");
    expect(byKey.get("Z")?.event.key).toBe("Z");
    expect(byKey.get("/")?.event.key).toBe("/");
    expect(byKey.get("[")?.event.key).toBe("[");
    expect(byKey.get("Alt+Left")?.event).toEqual({
      type: "key",
      key: "ArrowLeft",
      alt: true,
    });

    const suffixes = DEFAULT_FRESH_MODE_BINDINGS.map((binding) => binding.suffix);
    expect(new Set(suffixes).size).toBe(suffixes.length);
    expect(
      DEFAULT_FRESH_MODE_BINDINGS.every(
        (binding) => binding.freshKey.length > 0 && binding.suffix.length > 0 && binding.event.type === "key",
      ),
    ).toBe(true);
    expect(byKey.get("Alt+Minus")?.event.key).toBe("-");
    expect(byKey.get("Alt+Plus")?.event.key).toBe("+");
  });
});

// ---------------------------------------------------------------------------
// Full Fresh mount integration
// ---------------------------------------------------------------------------

describe("mountTuiInFresh integration", () => {
  test("opens a virtual buffer and focuses panes / switches tabs via UTF-8 mouse clicks", async () => {
    const { editor, app, session, buffer } = await setupIntegration({ flow: "tabs" });
    expect(session.bufferId).toBe(7);
    expect(session.splitId).toBe(11);
    expect(session.isClosed()).toBe(false);
    expect(buffer.name).toBe("*niri-layout*");
    expect(buffer.mode).toBe("niri-layout-mode");
    expect(editor.modes.has("niri-layout-mode")).toBe(true);
    const modeKeys = (editor.modes.get("niri-layout-mode") ?? []).map((entry) => entry[0] ?? "");
    expect(modeKeys).toContain("A-t");
    expect(modeKeys).toContain("C-S-Enter");
    expect(modeKeys).toContain("C-Space");
    expect(modeKeys.every((key) => !/^(Alt|Ctrl|Shift|Meta)\+/.test(key))).toBe(true);
    expect(new Set(modeKeys).size).toBe(modeKeys.length);
    expect(buffer.writes).toBe(0);
    expect(session.getLineTexts().length).toBe(36);
    expect(buffer.content).toContain("Alpha");
    expect(buffer.content).toContain("Beta");

    const activePane = (): string | null => app.getDoc().layers[0]?.activePaneId ?? null;
    expect(activePane()).toBe("p1");

    // Switch active tab via the strip tab (tabs mode only paints the active pane).
    freshClick(session, editor, app, (hit) => hit.kind === "strip-tab" && hit.nodeId === "p2");
    expect(activePane()).toBe("p2");
    expect(buffer.writes).toBeGreaterThan(0);

    freshClick(session, editor, app, (hit) => hit.kind === "strip-tab" && hit.nodeId === "p1");
    expect(activePane()).toBe("p1");
  });

  test("opens Settings via click, closes via Esc, and handles Layers overlay clicks", async () => {
    const { editor, app, session, buffer } = await setupIntegration({ flow: "scroll" });

    freshClick(
      session,
      editor,
      app,
      (hit) =>
        hit.kind === "strip-settings" &&
        (hit.pipeId === "root" || hit.nodeId === "root"),
    );
    expect(app.overlays.getSettingsState().open).toBe(true);
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(app.overlays.getSettingsState().open).toBe(false);
    const writesAfterSettings = buffer.writes;

    // Layers overlay: open, then click its close hit target through the Fresh click path.
    app.overlays.openLayers();
    session.refresh();
    expect(app.overlays.isLayersOpen()).toBe(true);
    expect(buffer.writes).toBe(writesAfterSettings + 1);

    freshClick(
      session,
      editor,
      app,
      (hit) => hit.kind === "overlay" && hit.action === "layers-close",
    );
    expect(app.overlays.isLayersOpen()).toBe(false);
    expect(buffer.writes).toBeGreaterThan(writesAfterSettings + 1);
  });

  test("supports two-step Pick then Drop with Fresh mouse clicks", async () => {
    const { editor, app, session } = await setupIntegration({ flow: "scroll" });
    expect(editor.invokeKey("p")).toBe(true);
    expect(app.controls.getPickedNodeId()).toBe("p1");

    freshClick(
      session,
      editor,
      app,
      (hit) => hit.kind === "pane-body" && hit.paneId === "p2",
      { preferRight: true },
    );
    expect(app.controls.getPickedNodeId()).toBeNull();

    const root = app.getDoc().nodes.root;
    expect(root?.kind === "pipe" ? root.children : []).toEqual(["p2", "p1"]);
  });

  test("dispatches Fresh mode key handlers for Alt+T, F1/Esc help and undo", async () => {
    const { editor, app, session, buffer } = await setupIntegration({ flow: "scroll" });
    const paneCount = (): number =>
      Object.values(app.getDoc().nodes).filter((node) => node.kind === "pane").length;
    const before = paneCount();
    const writesBefore = buffer.writes;

    expect(editor.invokeKey("A-t")).toBe(true);
    expect(paneCount()).toBe(before + 1);
    expect(buffer.writes).toBe(writesBefore + 1);

    expect(editor.invokeKey("F1")).toBe(true);
    expect(app.overlays.isHelpOpen()).toBe(true);
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(app.overlays.isHelpOpen()).toBe(false);

    expect(editor.invokeKey("?")).toBe(true);
    expect(app.overlays.isHelpOpen()).toBe(true);
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(app.overlays.isHelpOpen()).toBe(false);

    expect(editor.invokeKey("A-z")).toBe(true);
    expect(paneCount()).toBe(before);
    expect(session.isClosed()).toBe(false);
  });

  test("handles Fresh resize and mouse_scroll events", async () => {
    const { editor, app, session, buffer } = await setupIntegration({ flow: "scroll" });
    expect(session.getLineTexts().length).toBe(36);

    editor.fire("resize", { width: 80, height: 20 });
    expect(session.getLineTexts().length).toBe(20);
    expect(buffer.content).toContain("Alpha");
    expect(buffer.entries.filter((entry) => entry.text === "\n").length).toBe(20);

    // Alternate cols/rows aliases and minimum clamping (minRows=12, minCols=40).
    editor.fire("resize", { cols: 12, rows: 4 });
    expect(session.getLineTexts().length).toBe(12);
    expect(buffer.entries.filter((entry) => entry.text === "\n").length).toBe(12);

    const writesBeforeWheel = buffer.writes;
    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId,
      delta: 3,
      col: 10,
      row: 5,
    });
    expect(buffer.writes).toBe(writesBeforeWheel + 1);

    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId,
      buffer_row: 4,
      buffer_col: 4,
      direction: "up",
      modifiers: "ctrl",
    });
    expect(buffer.writes).toBe(writesBeforeWheel + 2);

    // Scroll events for another buffer are ignored.
    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId + 100,
      delta: 1,
      col: 1,
      row: 1,
    });
    expect(buffer.writes).toBe(writesBeforeWheel + 2);
    expect(app.getDoc().layers.length).toBe(1);
  });

  test("handles async dispatchEvent settle and skips writes after close", async () => {
    class AsyncApp implements TuiAppLike {
      lastCols = 60;
      lastRows = 14;
      content = "boot";
      destroyed = false;
      pendingResolve: ((handled: boolean) => void) | null = null;
      resizes: FreshViewportSize[] = [];

      render(): TuiFrame {
        const lines: TuiStyledRun[][] = [];
        for (let y = 0; y < this.lastRows; y += 1) {
          lines.push([{ text: y === 0 ? this.content : "" }]);
        }
        return { cols: this.lastCols, rows: this.lastRows, lines };
      }

      dispatchEvent(event: { type: string; key?: string }): Promise<boolean> {
        if (event.type === "key") this.content = `key:${event.key ?? ""}`;
        else this.content = "clicked";
        return new Promise<boolean>((resolve) => {
          this.pendingResolve = (handled) => {
            this.pendingResolve = null;
            resolve(handled);
          };
        });
      }

      resize(cols: number, rows: number): void {
        this.lastCols = cols;
        this.lastRows = rows;
        this.resizes.push({ cols, rows });
      }

      destroy(): void {
        this.destroyed = true;
      }

      hasPending(): boolean {
        return this.pendingResolve !== null;
      }

      resolvePending(handled: boolean): void {
        const resolve = this.pendingResolve;
        if (!resolve) throw new Error("no pending async dispatch");
        this.pendingResolve = null;
        resolve(handled);
      }
    }

    const editor = new MockFreshEditor();
    editor.viewport = { width: 60, height: 14, topLine: 0, leftColumn: 0 };
    const app = new AsyncApp();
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
    expect(buffer.writes).toBe(0);
    expect(session.getLineTexts()[0]).toContain("boot");

    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: 0,
      column: 0,
      row: 0,
      button: "left",
      modifiers: "",
    });
    expect(app.hasPending()).toBe(true);
    expect(buffer.writes).toBe(0);
    app.resolvePending(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(buffer.writes).toBe(1);
    expect(session.getLineTexts()[0]).toContain("clicked");

    // Start another async dispatch, then close before it settles.
    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: 1,
      column: 1,
      row: 0,
      button: "left",
      modifiers: "",
    });
    const writesBeforeClose = buffer.writes;
    expect(app.hasPending()).toBe(true);
    editor.fire("buffer_closed", { buffer_id: session.bufferId });
    expect(session.isClosed()).toBe(true);
    expect(app.destroyed).toBe(true);
    expect(closeCalls).toBe(1);
    app.resolvePending(true);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(buffer.writes).toBe(writesBeforeClose);

    // No further writes or dispatches after close.
    expect(session.refresh()).toBe(false);
    expect(session.dispatchEvent({ type: "key", key: "x" })).toBe(false);
    editor.fire("resize", { width: 80, height: 20 });
    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId,
      delta: 2,
      col: 0,
      row: 0,
    });
    expect(editor.invokeKey("A-t")).toBe(false);
    expect(buffer.writes).toBe(writesBeforeClose);
    expect(closeCalls).toBe(1);
  });

  test("falls back to the default viewport size and clamps minimums", async () => {
    class RecordingApp implements TuiAppLike {
      lastCols = 1;
      lastRows = 1;
      destroyed = false;
      resizes: FreshViewportSize[] = [];
      constructor(private label: string) {}
      render(): TuiFrame {
        const lines: TuiStyledRun[][] = [];
        for (let y = 0; y < this.lastRows; y += 1) {
          lines.push([{ text: y === 0 ? this.label : "" }]);
        }
        return { cols: this.lastCols, rows: this.lastRows, lines };
      }
      dispatchEvent(): boolean {
        return false;
      }
      resize(cols: number, rows: number): void {
        this.lastCols = cols;
        this.lastRows = rows;
        this.resizes.push({ cols, rows });
      }
      destroy(): void {
        this.destroyed = true;
      }
    }

    const editorA = new MockFreshEditor();
    editorA.viewport = null;
    editorA.screen = null;
    let factorySizeA: FreshViewportSize | undefined;
    const appA = new RecordingApp("fallback");
    const sessionA = await mountTuiInFresh({
      editor: editorA,
      registerHandler: (name, fn) => editorA.registerHandler(name, fn),
      createApp: (size) => {
        factorySizeA = size;
        return appA;
      },
      minCols: 40,
      minRows: 12,
    });
    expect(factorySizeA).toEqual({ cols: 120, rows: 36 });
    expect(sessionA.getLineTexts().length).toBe(36);
    expect(sessionA.getLineTexts()[0]).toContain("fallback");
    expect(editorA.buffers.get(sessionA.bufferId)?.writes).toBe(0);

    sessionA.resize(10, 2);
    expect(sessionA.getLineTexts().length).toBe(12);
    sessionA.resize(80, 24);
    expect(sessionA.getLineTexts().length).toBe(24);
    sessionA.destroy();
    expect(sessionA.isClosed()).toBe(true);
    expect(appA.destroyed).toBe(true);
    expect(editorA.closeCalls).toBe(1);

    // getScreenSize() supplies the initial size when getViewport() returns null.
    const editorB = new MockFreshEditor();
    editorB.viewport = null;
    editorB.screen = { width: 70, height: 16 };
    let factorySizeB: FreshViewportSize | undefined;
    const appB = new RecordingApp("screen");
    const sessionB = await mountTuiInFresh({
      editor: editorB,
      registerHandler: (name, fn) => editorB.registerHandler(name, fn),
      createApp: (size) => {
        factorySizeB = size;
        return appB;
      },
    });
    expect(factorySizeB).toEqual({ cols: 70, rows: 16 });
    expect(sessionB.getLineTexts().length).toBe(16);
    // Viewport smaller than minimums is clamped.
    editorB.viewport = { width: 20, height: 5, topLine: 0, leftColumn: 0 };
    sessionB.resize(20, 5);
    expect(sessionB.getLineTexts().length).toBe(12);
  });

  test("uses Fresh inner viewport dimensions exactly (no extra gutter subtraction)", async () => {
    const editor = new MockFreshEditor();
    editor.screen = { width: 120, height: 38 };
    editor.viewport = { width: 119, height: 35, topLine: 0, leftColumn: 0 };
    let factorySize: FreshViewportSize | undefined;
    const session = await mountTuiInFresh({
      editor,
      registerHandler: (name, fn) => editor.registerHandler(name, fn),
      createApp: (size) => {
        factorySize = size;
        return mountTuiLayout({
          doc: twoPaneDoc(),
          cols: size.cols,
          rows: size.rows,
          capabilities: { pointer: "click" },
          now: () => 0,
        });
      },
    });
    expect(factorySize).toEqual({ cols: 119, rows: 35 });
    expect(session.getLineTexts()).toHaveLength(35);
    for (const line of session.getLineTexts()) {
      expect(stringDisplayWidth(line)).toBe(119);
    }
    session.destroy();
  });

  test("closes on buffer_closed for matching id only and tears down listeners", async () => {
    let closeCalls = 0;
    const { editor, app, session, buffer } = await setupIntegration({
      flow: "scroll",
      onClose: () => {
        closeCalls += 1;
      },
    });
    expect(editor.eventListeners.get("mouse_click")?.size ?? 0).toBeGreaterThan(0);

    editor.fire("buffer_closed", { buffer_id: session.bufferId + 99 });
    expect(session.isClosed()).toBe(false);
    expect(closeCalls).toBe(0);

    editor.fire("buffer_closed", { bufferId: session.bufferId });
    expect(session.isClosed()).toBe(true);
    expect(closeCalls).toBe(1);
    expect(app.getLastRender()).toBeNull();
    expect(editor.eventListeners.get("mouse_click")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("mouse_scroll")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("resize")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("buffer_closed")?.size ?? 0).toBe(0);

    const frozenWrites = buffer.writes;
    const frozenLines = session.getLineTexts();
    const line = frozenLines[0] ?? "";
    editor.fire("mouse_click", {
      buffer_id: session.bufferId,
      buffer_row: 0,
      buffer_col: displayColToByteOffset(line, 1),
      column: 1,
      row: 0,
      button: "left",
      modifiers: "",
    });
    editor.fire("resize", { width: 80, height: 20 });
    editor.fire("mouse_scroll", {
      buffer_id: session.bufferId,
      delta: 2,
      col: 0,
      row: 0,
    });
    expect(editor.invokeKey("A-t")).toBe(false);
    expect(session.refresh()).toBe(false);
    expect(session.dispatchEvent({ type: "key", key: "x" })).toBe(false);
    session.resize(90, 30);
    expect(buffer.writes).toBe(frozenWrites);
    expect(session.getLineTexts()).toEqual(frozenLines);
    expect(closeCalls).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Boundary check
// ---------------------------------------------------------------------------

describe("QuickJS / zero-dependency boundary", () => {
  test("packages/fresh/src has no Node/browser globals or external imports", () => {
    const forbidden: Array<[string, RegExp]> = [
      ["node: import", /node:/],
      ["process global", /\bprocess\b/],
      ["Buffer global", /\bBuffer\b/],
      ["TextEncoder global", /\bTextEncoder\b/],
      ["window global", /\bwindow\b/],
      ["document global", /\bdocument\b/],
      ["setTimeout global", /\bsetTimeout\b/],
      ["setInterval global", /\bsetInterval\b/],
    ];
    const entries = readdirSync(new URL("../src", import.meta.url), { withFileTypes: true });
    const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(new URL(`../src/${file.name}`, import.meta.url), "utf8");
      for (const [label, pattern] of forbidden) {
        expect(pattern.test(text), `${file.name}: forbidden ${label}`).toBe(false);
      }
      const sources = [...text.matchAll(/from\s+["']([^"']+)["']/g)].map(
        (match) => match[1] ?? "",
      );
      for (const source of sources) {
        const allowed =
          source.startsWith(".") ||
          source === "@niri-layout/tui" ||
          source === "@niri-layout/core";
        expect(allowed, `${file.name}: unexpected import ${source}`).toBe(true);
      }
    }
  });
});
