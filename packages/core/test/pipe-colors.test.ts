import { describe, expect, test } from "bun:test";
import {
  PIPE_HUE_COLOR_KEYS,
  autoPipeIdentity,
  createLayout,
  pipeHueColor,
  pipeHueColorKey,
  pipeHueFromId,
  siblingPipeLabels,
} from "../src/index.ts";

const ZH_NAMES = ["红", "橙", "黄", "绿", "青", "蓝", "紫"];

describe("deterministic pipe hue colors and names", () => {
  test("pipeHueFromId is stable and maps to theme-token OKLCH hue color", () => {
    const hueA = pipeHueFromId("pipe-alpha");
    const hueB = pipeHueFromId("pipe-alpha");
    expect(hueA).toBe(hueB);
    expect(hueA).toBeGreaterThanOrEqual(0);
    expect(hueA).toBeLessThan(360);
    expect(pipeHueColor(hueA)).toBe(
      `oklch(var(--_nl-group-l, 0.57) var(--_nl-group-c, 0.15) ${Math.round(hueA * 10) / 10})`,
    );
    expect(pipeHueColorKey(0)).toBe("red");
    expect(pipeHueColorKey(345)).toBe("red");
    expect(pipeHueColorKey(35)).toBe("orange");
    expect(pipeHueColorKey(80)).toBe("yellow");
    expect(pipeHueColorKey(130)).toBe("green");
    expect(pipeHueColorKey(180)).toBe("cyan");
    expect(pipeHueColorKey(240)).toBe("blue");
    expect(pipeHueColorKey(300)).toBe("purple");
  });

  test("autoPipeIdentity names the pipe after the id hue color", () => {
    for (const id of ["pipe-a", "pipe-b", "pipe-c", "wrap-17", "grp-x9"]) {
      const identity = autoPipeIdentity({ id, colorNames: ZH_NAMES });
      const hue = pipeHueFromId(id);
      expect(identity.hue).toBe(hue);
      expect(identity.color).toBe(pipeHueColor(hue));
      const key = pipeHueColorKey(hue);
      const index = PIPE_HUE_COLOR_KEYS.indexOf(key);
      expect(identity.label).toBe(ZH_NAMES[index]!);
      expect(identity.colorKey).toBe(key);
    }
  });

  test("colliding color names walk the whole vocabulary, then append numbers", () => {
    const id = "pipe-collision-seed";
    const first = autoPipeIdentity({ id, colorNames: ZH_NAMES });
    const firstIndex = ZH_NAMES.indexOf(first.label);
    expect(firstIndex).toBeGreaterThanOrEqual(0);
    // Next color word in cyclic order is picked on collision.
    const nextName = ZH_NAMES[(firstIndex + 1) % ZH_NAMES.length]!;
    const second = autoPipeIdentity({
      id,
      colorNames: ZH_NAMES,
      takenLabels: [first.label],
    });
    expect(second.label).toBe(nextName);
    expect(second.label).not.toBe(first.label);
    // Once all seven color words are occupied: baseName1..9, then baseName10.
    const allColors = new Set(ZH_NAMES);
    const suffixed = autoPipeIdentity({
      id,
      colorNames: ZH_NAMES,
      takenLabels: allColors,
    });
    expect(suffixed.label).toBe(`${first.label}1`);
    const upToNine = new Set([
      ...allColors,
      ...Array.from({ length: 9 }, (_, index) => `${first.label}${index + 1}`),
    ]);
    const tenth = autoPipeIdentity({ id, colorNames: ZH_NAMES, takenLabels: upToNine });
    expect(tenth.label).toBe(`${first.label}10`);
    expect(tenth.color).toBe(first.color);
  });

  test("siblingPipeLabels only lists direct child pipes and respects excludeId", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pipe", id: "p1", flowAxis: "y", label: "红", children: [] },
              { kind: "pipe", id: "p2", flowAxis: "y", label: "蓝", children: [
                { kind: "pipe", id: "nested", flowAxis: "y", label: "紫", children: [] },
              ] },
              { kind: "pane", id: "pane", title: "pane" },
            ],
          },
        },
      ],
    });
    expect(siblingPipeLabels(doc, "root").sort()).toEqual(["红", "蓝"].sort());
    expect(siblingPipeLabels(doc, "root", "p1")).toEqual(["蓝"]);
    expect(siblingPipeLabels(doc, "p2")).toEqual(["紫"]);
  });
});
