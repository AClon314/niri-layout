import { describe, expect, test } from "bun:test";
import {
  CellGrid,
  charDisplayWidth,
  padDisplay,
  sliceDisplay,
  stringDisplayWidth,
  truncateDisplay,
  wrapDisplay,
} from "@niri-layout/tui";

describe("Unicode display width", () => {
  test("classifies ASCII, controls, combining marks, CJK, Hangul and emoji", () => {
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
  });

  test("stringDisplayWidth iterates code points and ignores combining marks", () => {
    expect(stringDisplayWidth("hello")).toBe(5);
    expect(stringDisplayWidth("你好")).toBe(4);
    expect(stringDisplayWidth("한글")).toBe(4);
    expect(stringDisplayWidth("e\u0301")).toBe(1);
    expect(stringDisplayWidth("a中😀")).toBe(5);
  });

  test("sliceDisplay respects wide characters at both boundaries", () => {
    expect(sliceDisplay("abcdef", 0, 3)).toBe("abc");
    expect(sliceDisplay("abcdef", 2, 2)).toBe("cd");
    expect(sliceDisplay("a中b", 1, 2)).toBe("中");
    expect(sliceDisplay("a中b", 0, 1)).toBe("a");
    expect(sliceDisplay("中a", 0, 1)).toBe("");
    expect(sliceDisplay("中a", 1, 2)).toBe("a");
  });

  test("truncateDisplay appends ellipsis and never splits wide glyphs", () => {
    expect(truncateDisplay("abcdef", 6)).toBe("abcdef");
    expect(truncateDisplay("abcdef", 4)).toBe("abc…");
    expect(truncateDisplay("中文测试", 4)).toBe("中…");
    expect(truncateDisplay("中文测试", 4, "...")).toBe("...");
    expect(truncateDisplay("中文", 1)).toBe("…");
    expect(truncateDisplay("abc", 0)).toBe("");
  });

  test("padDisplay supports left/right/center padding", () => {
    expect(padDisplay("ab", 5)).toBe("ab   ");
    expect(padDisplay("ab", 5, "right")).toBe("   ab");
    expect(padDisplay("ab", 5, "center")).toBe(" ab  ");
    expect(padDisplay("中", 4, "right")).toBe("  中");
    expect(padDisplay("abcd", 2)).toBe("abcd");
  });

  test("wrapDisplay wraps by display columns and explicit newlines", () => {
    expect(wrapDisplay("abcdef", 3)).toEqual(["abc", "def"]);
    expect(wrapDisplay("中文测试", 4)).toEqual(["中文", "测试"]);
    expect(wrapDisplay("a\nb", 5)).toEqual(["a", "b"]);
    expect(wrapDisplay("a中b", 3)).toEqual(["a中", "b"]);
    expect(wrapDisplay("", 4)).toEqual([""]);
  });

  test("CellGrid cleans up split wide glyph halves on overwrite", () => {
    const grid = new CellGrid(6, 2);
    grid.putChar(0, 0, "中", {});
    grid.putChar(2, 0, "文", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe("中文");

    // Overwrite the right half of 中 with an ASCII letter.
    grid.putChar(1, 0, "x", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe(" x文");

    // Overwrite the left half of 文: its continuation placeholder is cleared.
    grid.putChar(2, 0, "y", {});
    expect(grid.toPlainText().split("\n")[0]!.trimEnd()).toBe(" xy");

    // Writing a wide glyph over a wide glyph cleans both sides.
    grid.putChar(0, 1, "你", {});
    grid.putChar(0, 1, "好", {});
    expect(grid.toPlainText().split("\n")[1]!.trimEnd()).toBe("好");
  });
});
