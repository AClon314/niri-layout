import { describe, expect, test } from "bun:test";
import {
  CellGrid,
  blitGrid,
  charDisplayWidth,
  graphemeDisplayWidth,
  mergeStyles,
  mixRgb,
  normalizeStyle,
  oklchToRgb,
  padDisplay,
  parseOklchColor,
  resetWidthCaches,
  rgbToAnsi256,
  sliceDisplay,
  stringDisplayWidth,
  styleEqual,
  truncateDisplay,
  wrapDisplay,
} from "../src/index.ts";
import {
  ANSI_BEGIN_SYNC_OUTPUT,
  ANSI_DISABLE_BRACKETED_PASTE,
  ANSI_DISABLE_FOCUS_EVENTS,
  ANSI_DISABLE_KITTY_KEYBOARD,
  ANSI_DISABLE_MODIFY_OTHER_KEYS,
  ANSI_DISABLE_MOUSE_SGR,
  ANSI_ENABLE_BRACKETED_PASTE,
  ANSI_ENABLE_FOCUS_EVENTS,
  ANSI_ENABLE_KITTY_KEYBOARD,
  ANSI_ENABLE_MODIFY_OTHER_KEYS,
  ANSI_ENABLE_MOUSE_BUTTON_MOTION,
  ANSI_ENABLE_MOUSE_SGR,
  ANSI_END_SYNC_OUTPUT,
  ANSI_ENTER_ALT_SCREEN,
  ANSI_LEAVE_ALT_SCREEN,
  ANSI_QUERY_KITTY_KEYBOARD,
  frameToAnsi,
} from "../src/ansi/index.ts";
import type { TermFrame } from "../src/types.ts";

function sampleFrame(): TermFrame {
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

describe("Unicode display width", () => {
  test("ASCII fast path, controls, combining marks, CJK, Hangul and emoji", () => {
    expect(charDisplayWidth(0x41)).toBe(1);
    expect(charDisplayWidth(0x7e)).toBe(1);
    expect(charDisplayWidth(0x09)).toBe(0);
    expect(charDisplayWidth(0x7f)).toBe(0);
    expect(charDisplayWidth(0x0301)).toBe(0);
    expect(charDisplayWidth(0xfe0f)).toBe(0);
    expect(charDisplayWidth(0x200d)).toBe(0);
    expect(charDisplayWidth(0x4e2d)).toBe(2);
    expect(charDisplayWidth(0x3042)).toBe(2);
    expect(charDisplayWidth(0x30a2)).toBe(2);
    expect(charDisplayWidth(0xac00)).toBe(2);
    expect(charDisplayWidth(0xff21)).toBe(2);
    expect(charDisplayWidth(0x1f600)).toBe(2);
    expect(charDisplayWidth(0x1f680)).toBe(2);
    expect(charDisplayWidth(Number.NaN)).toBe(0);
    expect(charDisplayWidth(-1)).toBe(0);
    expect(charDisplayWidth(0x110000)).toBe(0);

    expect(stringDisplayWidth("hello")).toBe(5);
    expect(stringDisplayWidth("你好")).toBe(4);
    expect(stringDisplayWidth("한글")).toBe(4);
    expect(stringDisplayWidth("e\u0301")).toBe(1);
    expect(stringDisplayWidth("a中😀")).toBe(5);
    expect(stringDisplayWidth("")).toBe(0);
  });

  test("bounded cache returns stable results across >4096 distinct strings", () => {
    resetWidthCaches();
    for (let i = 0; i < 5000; i += 1) {
      const text = `s${i}中`;
      expect(stringDisplayWidth(text)).toBe(`${i}`.length + 1 + 2);
    }
    // Previously cached entries still compute correctly after eviction.
    expect(stringDisplayWidth("s0中")).toBe(2 + 2);
    expect(stringDisplayWidth("hello")).toBe(5);
    resetWidthCaches();
  });

  test("grapheme width handles combining and optional Segmenter emoji clusters", () => {
    expect(graphemeDisplayWidth("e\u0301")).toBe(1);
    expect(graphemeDisplayWidth("中")).toBe(2);
    expect(graphemeDisplayWidth("")).toBe(0);
    const hasSegmenter =
      typeof Intl !== "undefined" &&
      typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter === "function";
    const cluster = "👨‍👩‍👧";
    if (hasSegmenter) {
      expect(stringDisplayWidth(cluster)).toBe(2);
    } else {
      expect(stringDisplayWidth(cluster)).toBeGreaterThanOrEqual(2);
    }
  });

  test("slice/truncate/pad/wrap respect wide glyphs", () => {
    expect(sliceDisplay("abcdef", 0, 3)).toBe("abc");
    expect(sliceDisplay("abcdef", 2, 2)).toBe("cd");
    expect(sliceDisplay("a中b", 1, 2)).toBe("中");
    expect(sliceDisplay("a中b", 0, 1)).toBe("a");
    expect(sliceDisplay("中a", 0, 1)).toBe("");
    expect(sliceDisplay("中a", 1, 2)).toBe("a");

    expect(truncateDisplay("abcdef", 6)).toBe("abcdef");
    expect(truncateDisplay("abcdef", 4)).toBe("abc…");
    expect(truncateDisplay("中文测试", 4)).toBe("中…");
    expect(truncateDisplay("中文测试", 4, "...")).toBe("...");
    expect(truncateDisplay("中文", 1)).toBe("…");
    expect(truncateDisplay("abc", 0)).toBe("");

    expect(padDisplay("ab", 5)).toBe("ab   ");
    expect(padDisplay("ab", 5, "right")).toBe("   ab");
    expect(padDisplay("ab", 5, "center")).toBe(" ab  ");
    expect(padDisplay("中", 4, "right")).toBe("  中");
    expect(padDisplay("abcd", 2)).toBe("abcd");

    expect(wrapDisplay("abcdef", 3)).toEqual(["abc", "def"]);
    expect(wrapDisplay("中文测试", 4)).toEqual(["中文", "测试"]);
    expect(wrapDisplay("a\nb", 5)).toEqual(["a", "b"]);
    expect(wrapDisplay("a中b", 3)).toEqual(["a中", "b"]);
    expect(wrapDisplay("", 4)).toEqual([""]);
  });
});

describe("OKLCH → sRGB color math", () => {
  test("maps achromatic endpoints and clamps", () => {
    expect(oklchToRgb(0, 0, 0)).toEqual([0, 0, 0]);
    expect(oklchToRgb(1, 0, 0)).toEqual([255, 255, 255]);
    const color = oklchToRgb(0.57, 0.15, 250);
    expect(color).toHaveLength(3);
    for (const channel of color) {
      expect(Number.isInteger(channel)).toBe(true);
      expect(channel).toBeGreaterThanOrEqual(0);
      expect(channel).toBeLessThanOrEqual(255);
    }
    expect(color[2]).toBeGreaterThan(color[0]);
  });

  test("parseOklchColor handles standard CSS, var syntax, alpha and invalid input", () => {
    expect(parseOklchColor("oklch(1 0 0)")).toEqual([255, 255, 255]);
    expect(parseOklchColor("oklch(0 0 0)")).toEqual([0, 0, 0]);
    expect(parseOklchColor("oklch(0.57 0.15 250)")).toEqual(oklchToRgb(0.57, 0.15, 250));
    expect(parseOklchColor("oklch(57% 15% 250 / 0.5)")).toEqual(oklchToRgb(0.57, 0.06, 250));
    expect(parseOklchColor("oklch(var(--_nl-group-l, 0.76) var(--_nl-group-c, 0.145) 30)")).toEqual(
      oklchToRgb(0.76, 0.145, 30),
    );
    expect(parseOklchColor("oklch(0.5 0.1 0.25turn)")).toEqual(oklchToRgb(0.5, 0.1, 90));
    expect(parseOklchColor("not-a-color")).toBeNull();
    expect(parseOklchColor("oklch(0.5 0.1)")).toBeNull();
    expect(parseOklchColor(undefined as unknown as string)).toBeNull();
  });

  test("mixRgb and rgbToAnsi256", () => {
    expect(mixRgb([0, 0, 0], [255, 255, 255], 0)).toEqual([0, 0, 0]);
    expect(mixRgb([0, 0, 0], [255, 255, 255], 1)).toEqual([255, 255, 255]);
    expect(mixRgb([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
    expect(mixRgb([10, 20, 30], [200, 200, 200], 2)).toEqual([200, 200, 200]);
    expect(mixRgb([10, 20, 30], [200, 200, 200], Number.NaN)).toEqual([10, 20, 30]);

    expect(rgbToAnsi256([0, 0, 0])).toBe(16);
    expect(rgbToAnsi256([255, 255, 255])).toBe(231);
    expect(rgbToAnsi256([255, 0, 0])).toBe(196);
    expect(rgbToAnsi256([0, 255, 0])).toBe(46);
    expect(rgbToAnsi256([0, 0, 255])).toBe(21);
    const gray = rgbToAnsi256([128, 128, 128]);
    expect(gray).toBeGreaterThanOrEqual(232);
    expect(gray).toBeLessThanOrEqual(255);
  });
});

describe("CellGrid, styles and blitGrid", () => {
  test("clips nested draws with withClip", () => {
    const grid = new CellGrid(8, 3);
    grid.fill({ x: 0, y: 0, width: 8, height: 3 }, ".", {});
    grid.withClip({ x: 1, y: 1, width: 4, height: 1 }, () => {
      grid.text(0, 1, "ABCDEFGH", {});
      grid.withClip({ x: 2, y: 1, width: 2, height: 1 }, () => {
        grid.text(0, 1, "12345678", {});
      });
    });
    const lines = grid.toPlainText().split("\n");
    expect(lines[0]).toBe("........");
    expect(lines[1]).toBe(".B34E...");
    expect(lines[2]).toBe("........");
  });

  test("cleans up split wide glyph halves on overwrite", () => {
    const grid = new CellGrid(6, 2);
    grid.putChar(0, 0, "中", {});
    grid.putChar(2, 0, "文", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe("中文");
    grid.putChar(1, 0, "x", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe(" x文");
    grid.putChar(2, 0, "y", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe(" xy");
    grid.putChar(0, 1, "你", {});
    grid.putChar(0, 1, "好", {});
    expect(grid.toPlainText().split("\n")[1]!.trimEnd()).toBe("好");
  });

  test("box kinds, opacity and frame coalescing/dirty rows", () => {
    for (const [kind, chars] of [
      ["single", ["┌", "┐", "└", "┘"]],
      ["double", ["╔", "╗", "╚", "╝"]],
      ["rounded", ["╭", "╮", "╰", "╯"]],
      ["heavy", ["┏", "┓", "┗", "┛"]],
      ["ascii", ["+", "+", "+", "+"]],
    ] as const) {
      const grid = new CellGrid(6, 4);
      grid.box({ x: 0, y: 0, width: 5, height: 3 }, {}, kind);
      const lines = grid.toPlainText().split("\n");
      expect(lines[0]![0]).toBe(chars[0]);
      expect(lines[0]![4]).toBe(chars[1]);
      expect(lines[2]![0]).toBe(chars[2]);
      expect(lines[2]![4]).toBe(chars[3]);
    }

    const opacityGrid = new CellGrid(2, 1);
    opacityGrid.putChar(0, 0, "x", { fg: [255, 255, 255], bg: [0, 0, 0] });
    opacityGrid.applyOpacity({ x: 0, y: 0, width: 1, height: 1 }, 0.5, [128, 128, 128]);
    const run = opacityGrid.toFrame().lines[0]![0]!;
    expect(run.fg).toEqual([192, 192, 192]);
    expect(run.bg).toEqual([64, 64, 64]);

    const grid = new CellGrid(5, 1);
    const red = { fg: [255, 0, 0] as const };
    grid.fill({ x: 0, y: 0, width: 5, height: 1 }, " ", red);
    grid.text(0, 0, "a中b", red, 5);
    const frame = grid.toFrame();
    expect(frame.lines[0]).toHaveLength(1);
    expect(frame.lines[0]![0]!.text).toBe("a中b ");
    expect(frame.lines[0]![0]!.fg).toEqual([255, 0, 0]);
    grid.putChar(4, 0, "z", { fg: [0, 0, 255] });
    const split = grid.toFrame();
    expect(split.lines[0]).toHaveLength(2);
    expect(split.lines[0]![0]!.text).toBe("a中b");
    expect(split.lines[0]![1]!.fg).toEqual([0, 0, 255]);

    const previous = new CellGrid(4, 3);
    previous.text(0, 0, "abcd", {});
    const next = new CellGrid(4, 3);
    next.text(0, 0, "abcd", {});
    next.text(0, 2, "xy", {});
    expect(next.toFrame(previous).dirtyRows).toEqual([2]);
    expect(previous.toFrame(previous).dirtyRows).toEqual([]);
    expect(new CellGrid(2, 2).toFrame(previous).dirtyRows).toEqual([0, 1]);
  });

  test("mergeStyles/normalizeStyle/styleEqual", () => {
    const base = normalizeStyle({ fg: [1, 2, 3], bold: true, url: "" });
    expect(base).toEqual({ fg: [1, 2, 3], bold: true });
    const merged = mergeStyles(base, { bg: [4, 5, 6], italic: true });
    expect(merged).toEqual({ fg: [1, 2, 3], bold: true, bg: [4, 5, 6], italic: true });
    expect(styleEqual(base, { fg: [1, 2, 3], bold: true })).toBe(true);
    expect(styleEqual(base, { fg: [1, 2, 4], bold: true })).toBe(false);
  });

  test("blitGrid copies styles into a clipped target region", () => {
    const source = new CellGrid(4, 2);
    source.fill({ x: 0, y: 0, width: 4, height: 2 }, "x", { bg: [10, 20, 30] });
    source.text(0, 0, "ABCD", { fg: [255, 0, 0] }, 4);
    const target = new CellGrid(8, 4);
    target.fill({ x: 0, y: 0, width: 8, height: 4 }, ".", {});
    blitGrid(target, source, 2, 1, { x: 2, y: 1, width: 2, height: 2 });
    const lines = target.toPlainText().split("\n");
    expect(lines[0]).toBe("........");
    expect(lines[1]).toBe("..AB....");
    expect(lines[2]).toBe("..xx....");
    expect(lines[3]).toBe("........");

    const frame = target.toFrame();
    const runsRow1 = frame.lines[1]!;
    const redRun = runsRow1.find((run) => run.text === "AB");
    expect(redRun?.fg).toEqual([255, 0, 0]);
    const bgDotRun = runsRow1.find((run) => run.text.startsWith(".."));
    expect(bgDotRun?.bg).toBeUndefined();
  });
});

describe("frameToAnsi and protocol constants", () => {
  test("emits synchronized update markers and truecolor SGR diffs", () => {
    const out = frameToAnsi(sampleFrame(), { truecolor: true });
    expect(out.startsWith(ANSI_BEGIN_SYNC_OUTPUT)).toBe(true);
    expect(out.endsWith(ANSI_END_SYNC_OUTPUT)).toBe(true);
    expect(out).toContain("\u001b[1;1H");
    expect(out).toContain("\u001b[2;1H");
    expect(out).toContain("38;2;255;0;0");
    expect(out).toContain("48;2;0;0;0");
    expect(out).toContain("38;2;0;0;255");
    expect(out).toContain("1;38;2;255;0;0");
    expect(out).toContain("ab");
  });

  test("supports 256-color fallback, sync disabling and diffOnly", () => {
    const out = frameToAnsi(sampleFrame(), { truecolor: false, syncUpdate: false });
    expect(out.includes("?2026h")).toBe(false);
    expect(out).toContain("38;5;");
    expect(out).toContain("48;5;");
    expect(out).toContain("38;5;196");

    const frame = sampleFrame();
    const diff = frameToAnsi(frame, { truecolor: true, diffOnly: true });
    expect(diff.includes("\u001b[1;1H")).toBe(false);
    expect(diff).toContain("\u001b[2;1H");
    expect(diff).toContain("xyz");
    expect(diff.includes("abc")).toBe(false);

    const full = frameToAnsi(frame, { truecolor: true, diffOnly: false });
    expect(full).toContain("\u001b[1;1H");
    expect(full).toContain("ab");
  });

  test("emits OSC 8 hyperlinks and cursor state", () => {
    const frame: TermFrame = {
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

  test("exports protocol constants", () => {
    expect(ANSI_ENTER_ALT_SCREEN).toContain("?1049h");
    expect(ANSI_LEAVE_ALT_SCREEN).toContain("?1049l");
    expect(ANSI_ENABLE_MOUSE_SGR).toContain("?1003h");
    expect(ANSI_ENABLE_MOUSE_SGR).toContain("?1006h");
    expect(ANSI_DISABLE_MOUSE_SGR).toContain("?1006l");
    expect(ANSI_ENABLE_MOUSE_BUTTON_MOTION).toBe("\u001b[?1000h\u001b[?1002h\u001b[?1006h");
    expect(ANSI_BEGIN_SYNC_OUTPUT).toBe("\u001b[?2026h");
    expect(ANSI_END_SYNC_OUTPUT).toBe("\u001b[?2026l");
    expect(ANSI_ENABLE_KITTY_KEYBOARD).toBe("\u001b[>7u");
    expect(ANSI_DISABLE_KITTY_KEYBOARD).toBe("\u001b[<u");
    expect(ANSI_QUERY_KITTY_KEYBOARD).toBe("\u001b[?u");
    expect(ANSI_ENABLE_MODIFY_OTHER_KEYS).toBe("\u001b[>4;2m");
    expect(ANSI_DISABLE_MODIFY_OTHER_KEYS).toBe("\u001b[>4;0m");
    expect(ANSI_ENABLE_BRACKETED_PASTE).toBe("\u001b[?2004h");
    expect(ANSI_DISABLE_BRACKETED_PASTE).toBe("\u001b[?2004l");
    expect(ANSI_ENABLE_FOCUS_EVENTS).toBe("\u001b[?1004h");
    expect(ANSI_DISABLE_FOCUS_EVENTS).toBe("\u001b[?1004l");
  });
});
