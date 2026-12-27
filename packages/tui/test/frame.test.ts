import { describe, expect, test } from "bun:test";
import { CellGrid } from "@niri-layout/tui";

describe("CellGrid", () => {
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

  test("draws all box kinds and handles degenerate sizes", () => {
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
    const thin = new CellGrid(4, 4);
    thin.box({ x: 0, y: 0, width: 1, height: 3 }, {}, "single");
    expect(thin.toPlainText().split("\n")[1]![0]).toBe("│");
    const wide = new CellGrid(4, 4);
    wide.box({ x: 0, y: 0, width: 4, height: 1 }, {}, "single");
    expect(wide.toPlainText().split("\n")[0]).toBe("────");
  });

  test("applyOpacity blends fg/bg toward the backdrop", () => {
    const grid = new CellGrid(2, 1);
    grid.putChar(0, 0, "x", { fg: [255, 255, 255], bg: [0, 0, 0] });
    grid.applyOpacity({ x: 0, y: 0, width: 1, height: 1 }, 0.5, [128, 128, 128]);
    const frame = grid.toFrame();
    const run = frame.lines[0]![0]!;
    expect(run.fg).toEqual([192, 192, 192]);
    expect(run.bg).toEqual([64, 64, 64]);
  });

  test("toFrame coalesces equal styles and skips continuation cells", () => {
    const grid = new CellGrid(5, 1);
    const red = { fg: [255, 0, 0] as const };
    grid.fill({ x: 0, y: 0, width: 5, height: 1 }, " ", red);
    grid.text(0, 0, "a中b", red, 5);
    const frame = grid.toFrame();
    const runs = frame.lines[0]!;
    expect(runs).toHaveLength(1);
    expect(runs[0]!.text).toBe("a中b ");
    expect(runs[0]!.fg).toEqual([255, 0, 0]);

    grid.putChar(4, 0, "z", { fg: [0, 0, 255] });
    const split = grid.toFrame();
    expect(split.lines[0]).toHaveLength(2);
    expect(split.lines[0]![0]!.text).toBe("a中b");
    expect(split.lines[0]![1]!.fg).toEqual([0, 0, 255]);
  });

  test("toFrame computes dirtyRows against the previous grid", () => {
    const previous = new CellGrid(4, 3);
    previous.text(0, 0, "abcd", {});
    const next = new CellGrid(4, 3);
    next.text(0, 0, "abcd", {});
    next.text(0, 2, "xy", {});
    const frame = next.toFrame(previous);
    expect(frame.dirtyRows).toEqual([2]);
    expect(next.toFrame(previous).dirtyRows).toEqual([2]);
    expect(previous.toFrame(previous).dirtyRows).toEqual([]);
    const resized = new CellGrid(2, 2).toFrame(previous);
    expect(resized.dirtyRows).toEqual([0, 1]);
    expect(next.toFrame().dirtyRows).toBeUndefined();
  });

  test("toPlainText emits wide glyphs once and preserves cols", () => {
    const grid = new CellGrid(4, 1);
    grid.text(0, 0, "中a", {});
    expect(grid.toPlainText()).toBe("中a ");
  });
});
