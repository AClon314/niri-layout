import { describe, expect, test } from "bun:test";
import { pipeHueColor } from "@niri-layout/core";
import {
  mixRgb,
  oklchToRgb,
  parseOklchColor,
  resolvePipeAccentRgb,
  resolveTuiTheme,
  rgbToAnsi256,
} from "@niri-layout/tui";

describe("OKLCH → sRGB math", () => {
  test("maps achromatic endpoints and clamps into 0..255", () => {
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

  test("parseOklchColor handles standard CSS and autoPipeIdentity var syntax", () => {
    expect(parseOklchColor("oklch(1 0 0)")).toEqual([255, 255, 255]);
    expect(parseOklchColor("oklch(0 0 0)")).toEqual([0, 0, 0]);
    expect(parseOklchColor("oklch(0.57 0.15 250)")).toEqual(oklchToRgb(0.57, 0.15, 250));
    expect(parseOklchColor("oklch(57% 15% 250 / 0.5)")).toEqual(oklchToRgb(0.57, 0.06, 250));
    const pipeCss = pipeHueColor(120);
    expect(parseOklchColor(pipeCss)).toEqual(oklchToRgb(0.57, 0.15, 120));
    expect(parseOklchColor("oklch(var(--_nl-group-l, 0.76) var(--_nl-group-c, 0.145) 30)")).toEqual(
      oklchToRgb(0.76, 0.145, 30),
    );
    expect(parseOklchColor("not-a-color")).toBeNull();
    expect(parseOklchColor("oklch(0.5 0.1)")).toBeNull();
  });

  test("mixRgb blends and clamps t", () => {
    expect(mixRgb([0, 0, 0], [255, 255, 255], 0)).toEqual([0, 0, 0]);
    expect(mixRgb([0, 0, 0], [255, 255, 255], 1)).toEqual([255, 255, 255]);
    expect(mixRgb([0, 0, 0], [100, 200, 50], 0.5)).toEqual([50, 100, 25]);
    expect(mixRgb([10, 20, 30], [200, 200, 200], 2)).toEqual([200, 200, 200]);
  });

  test("rgbToAnsi256 maps cubes and grayscale ramp", () => {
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

describe("built-in themes", () => {
  test("resolveTuiTheme resolves auto and exposes complete palettes", () => {
    expect(resolveTuiTheme("auto", true).name).toBe("night");
    expect(resolveTuiTheme("auto", false).name).toBe("day");
    expect(resolveTuiTheme("warm").name).toBe("warm");
    const day = resolveTuiTheme("day");
    const night = resolveTuiTheme("night");
    const warm = resolveTuiTheme("warm");
    expect(day.bg).toEqual([255, 255, 255]);
    expect(night.bg).toEqual([0, 0, 0]);
    expect(warm.bg).not.toEqual([255, 255, 255]);
    for (const theme of [day, night, warm]) {
      for (const key of [
        "bg",
        "surface",
        "paneBg",
        "paneBgActive",
        "fg",
        "muted",
        "border",
        "borderActive",
        "accent",
        "exclusive",
        "stripBg",
        "tabBg",
        "tabActiveBg",
        "tabActiveFg",
        "danger",
        "warn",
        "ok",
        "shadow",
        "overlayBg",
        "overlayBorder",
      ] as const) {
        expect(theme[key]).toHaveLength(3);
      }
      expect(theme.groupL).toBeGreaterThan(0);
      expect(theme.groupC).toBeGreaterThan(0);
    }
  });

  test("resolvePipeAccentRgb parses OKLCH and falls back to theme accent", () => {
    const theme = resolveTuiTheme("night");
    expect(resolvePipeAccentRgb(pipeHueColor(250), theme)).toEqual(
      oklchToRgb(theme.groupL, theme.groupC, 250),
    );
    expect(resolvePipeAccentRgb(undefined, theme)).toEqual(theme.accent);
    expect(resolvePipeAccentRgb("not-a-color", theme)).toEqual(theme.accent);
    expect(resolvePipeAccentRgb("blue", theme)).not.toEqual(theme.accent);
  });
});
