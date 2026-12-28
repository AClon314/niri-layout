import { describe, expect, test } from "bun:test";
import { createAnsiInputParser, parseAnsiInput } from "../src/input/index.ts";
import type { TermEvent } from "../src/types.ts";

function mergeAdjacentText(events: TermEvent[]): TermEvent[] {
  const merged: TermEvent[] = [];
  for (const event of events) {
    const previous = merged[merged.length - 1];
    if (event.type === "text" && previous?.type === "text") {
      merged[merged.length - 1] = { type: "text", text: previous.text + event.text };
    } else {
      merged.push(event);
    }
  }
  return merged;
}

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
  });

  test("parses legacy X10 mouse", () => {
    const x10 =
      "\u001b[M" +
      String.fromCharCode(32) +
      String.fromCharCode(37) +
      String.fromCharCode(38);
    expect(parseAnsiInput(x10)).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);
    const wheel =
      "\u001b[M" + String.fromCharCode(96) + String.fromCharCode(33) + String.fromCharCode(33);
    expect(parseAnsiInput(wheel)).toEqual([
      { type: "pointer", kind: "wheel", col: 0, row: 0, button: "none", deltaY: -1 },
    ]);
  });

  test("parses CSI/SS3/xterm modified keys and tilde keys", () => {
    expect(parseAnsiInput("\u001b[A")).toEqual([{ type: "key", key: "up" }]);
    expect(parseAnsiInput("\u001b[B")).toEqual([{ type: "key", key: "down" }]);
    expect(parseAnsiInput("\u001b[C")).toEqual([{ type: "key", key: "right" }]);
    expect(parseAnsiInput("\u001b[D")).toEqual([{ type: "key", key: "left" }]);
    expect(parseAnsiInput("\u001b[1;5C")).toEqual([{ type: "key", key: "right", ctrl: true }]);
    expect(parseAnsiInput("\u001b[1;2A")).toEqual([{ type: "key", key: "up", shift: true }]);
    expect(parseAnsiInput("\u001b[1;3D")).toEqual([{ type: "key", key: "left", alt: true }]);
    expect(parseAnsiInput("\u001b[H")).toEqual([{ type: "key", key: "home" }]);
    expect(parseAnsiInput("\u001b[1;5F")).toEqual([{ type: "key", key: "end", ctrl: true }]);
    expect(parseAnsiInput("\u001b[5~")).toEqual([{ type: "key", key: "pageup" }]);
    expect(parseAnsiInput("\u001b[6~")).toEqual([{ type: "key", key: "pagedown" }]);
    expect(parseAnsiInput("\u001b[2~")).toEqual([{ type: "key", key: "insert" }]);
    expect(parseAnsiInput("\u001b[3~")).toEqual([{ type: "key", key: "delete" }]);
    expect(parseAnsiInput("\u001b[3;5~")).toEqual([{ type: "key", key: "delete", ctrl: true }]);
    expect(parseAnsiInput("\u001b[15~")).toEqual([{ type: "key", key: "f5" }]);
    expect(parseAnsiInput("\u001b[24~")).toEqual([{ type: "key", key: "f12" }]);
    expect(parseAnsiInput("\u001bOP")).toEqual([{ type: "key", key: "f1" }]);
    expect(parseAnsiInput("\u001bOS")).toEqual([{ type: "key", key: "f4" }]);
    expect(parseAnsiInput("\u001bOA")).toEqual([{ type: "key", key: "up" }]);
    expect(parseAnsiInput("\u001b[Z")).toEqual([{ type: "key", key: "tab", shift: true }]);
  });

  test("parses CSI-u, Kitty shifted/base modifiers, event phases and modifyOtherKeys", () => {
    expect(parseAnsiInput("\u001b[97;5u")).toEqual([{ type: "key", key: "a", ctrl: true }]);
    expect(parseAnsiInput("\u001b[13;2u")).toEqual([
      { type: "key", key: "enter", shift: true },
    ]);
    expect(parseAnsiInput("\u001b[97u")).toEqual([{ type: "text", text: "a" }]);

    // Kitty: 97 (a) with shifted 65 (A) and base layout 97 (a), shift modifier.
    expect(parseAnsiInput("\u001b[97:65:97;2u")).toEqual([
      { type: "key", key: "a", shift: true, shiftedKey: "A", baseKey: "a" },
    ]);
    expect(parseAnsiInput("\u001b[97:65:97;2:1u")).toEqual([
      {
        type: "key",
        key: "a",
        shift: true,
        shiftedKey: "A",
        baseKey: "a",
        eventType: "press",
      },
    ]);
    expect(parseAnsiInput("\u001b[97;1:2u")).toEqual([
      { type: "key", key: "a", eventType: "repeat" },
    ]);
    expect(parseAnsiInput("\u001b[97;1:3u")).toEqual([
      { type: "key", key: "a", eventType: "release" },
    ]);
    expect(parseAnsiInput("\u001b[13;1:3u")).toEqual([
      { type: "key", key: "enter", eventType: "release" },
    ]);
    // Legacy third-parameter event type is tolerated too.
    expect(parseAnsiInput("\u001b[97;1;3u")).toEqual([
      { type: "key", key: "a", eventType: "release" },
    ]);

    // xterm modifyOtherKeys: CSI 27 ; modifiers ; codepoint ~
    expect(parseAnsiInput("\u001b[27;5;97~")).toEqual([
      { type: "key", key: "a", ctrl: true },
    ]);
    expect(parseAnsiInput("\u001b[27;2;65~")).toEqual([
      { type: "key", key: "A", shift: true },
    ]);
  });

  test("parses plain text, control bytes, paste, focus and skips OSC/DCS/APC", () => {
    expect(parseAnsiInput("\u0003")).toEqual([{ type: "key", key: "c", ctrl: true }]);
    expect(parseAnsiInput("\u001a")).toEqual([{ type: "key", key: "z", ctrl: true }]);
    expect(parseAnsiInput("\r\n\t\u007f\u001b")).toEqual([
      { type: "key", key: "enter" },
      { type: "key", key: "enter" },
      { type: "key", key: "tab" },
      { type: "key", key: "backspace" },
      { type: "key", key: "escape" },
    ]);
    expect(parseAnsiInput("你好abc")).toEqual([{ type: "text", text: "你好abc" }]);
    expect(parseAnsiInput("\u001bx")).toEqual([{ type: "key", key: "x", alt: true }]);
    expect(parseAnsiInput("\u001b中")).toEqual([{ type: "key", key: "中", alt: true }]);
    expect(parseAnsiInput("\u001b[200~paste 文本\u001b[201~")).toEqual([
      { type: "text", text: "paste 文本" },
    ]);
    expect(parseAnsiInput("\u001b[I\u001b[O")).toEqual([
      { type: "focus", focused: true },
      { type: "focus", focused: false },
    ]);
    expect(parseAnsiInput("\u001b[?25h")).toEqual([]);
    expect(
      mergeAdjacentText(parseAnsiInput("a\u001b]11;rgb:0000/0000/0000\u0007b")),
    ).toEqual([{ type: "text", text: "ab" }]);
    expect(
      mergeAdjacentText(parseAnsiInput("a\u001b]0;title\u001b\\b")),
    ).toEqual([{ type: "text", text: "ab" }]);
    expect(
      mergeAdjacentText(parseAnsiInput("a\u001bP1;2qpayload\u001b\\b")),
    ).toEqual([{ type: "text", text: "ab" }]);
    expect(
      mergeAdjacentText(parseAnsiInput("a\u001b_Ga=T;abc\u001b\\b")),
    ).toEqual([{ type: "text", text: "ab" }]);
  });
});

describe("streaming parser", () => {
  test("buffers incomplete sequences across chunks and flushes trailing escape", () => {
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

  test("buffers legacy X10 mouse and control strings split across chunks", () => {
    const x10 =
      "\u001b[M" + String.fromCharCode(32) + String.fromCharCode(37) + String.fromCharCode(38);
    const parser = createAnsiInputParser();
    expect(parser.feed(x10.slice(0, 4))).toEqual([]);
    expect(parser.feed(x10.slice(4))).toEqual([
      { type: "pointer", kind: "down", col: 4, row: 5, button: "left" },
    ]);

    const dcs = "x\u001bP1;2qdata\u001b\\y";
    parser.reset();
    let collected: TermEvent[] = [];
    for (const ch of dcs) collected = collected.concat(parser.feed(ch));
    collected = collected.concat(parser.flush());
    expect(mergeAdjacentText(collected)).toEqual([{ type: "text", text: "xy" }]);
    expect(parser.pending).toBe("");
  });

  test("arbitrary 1-byte and 2-byte chunk splits match whole-buffer parsing", () => {
    const x10 =
      "\u001b[M" + String.fromCharCode(34) + String.fromCharCode(40) + String.fromCharCode(41);
    const fullInput =
      "hi 你好" +
      "\u001b[<0;5;6M" +
      "\u001b[<32;7;8M" +
      "\u001b[<0;7;8m" +
      x10 +
      "\u001b[97:65:97;2:1u" +
      "\u001b[97;1:2u" +
      "\u001b[97;1:3u" +
      "\u001b[27;5;97~" +
      "\u001b[200~paste 中文\u001b[201~" +
      "\u001b[I\u001b[O" +
      "\u001b]0;title\u0007" +
      "\u001bP1;2qpayload\u001b\\" +
      "\u001b_Ga=T;AAAA\u001b\\" +
      "\u001b[1;5C" +
      "\u001b[15~" +
      "\u001bx" +
      "\r\n" +
      "end";
    const expected = mergeAdjacentText(parseAnsiInput(fullInput));
    for (const step of [1, 2]) {
      const parser = createAnsiInputParser();
      let events: TermEvent[] = [];
      for (let i = 0; i < fullInput.length; i += step) {
        events = events.concat(parser.feed(fullInput.slice(i, i + step)));
      }
      events = events.concat(parser.flush());
      expect(mergeAdjacentText(events)).toEqual(expected);
      expect(parser.pending).toBe("");
    }
  });
});
