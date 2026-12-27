import { afterEach, describe, expect, test } from "bun:test";
import {
  applyCommand,
  createLayout,
  isDocDragBackend,
  resolveDragBackend,
  validateCommand,
  type LayoutCommand,
  type Pipe,
} from "@niri-layout/core";
import {
  resolveEffectiveDragBackend,
  type DragBackendEnvironmentSource,
} from "@niri-layout/dom";
import {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  DRAG_BACKEND_PREFERENCES,
  isChromiumMobileEnvironment,
  nextDragBackendPreference,
  selectDragBackendForEnvironment,
} from "../src/dragBackend.ts";
import { createDemoHistory } from "../src/demoHistory.ts";

const DESKTOP_CHROME: DragBackendEnvironmentSource = {
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  platform: "Linux x86_64",
  maxTouchPoints: 0,
};
const DESKTOP_FIREFOX: DragBackendEnvironmentSource = {
  userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0",
  platform: "Linux x86_64",
  maxTouchPoints: 0,
};
const ANDROID_CHROME: DragBackendEnvironmentSource = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
  platform: "Linux armv8l",
  maxTouchPoints: 5,
};
const ANDROID_FIREFOX: DragBackendEnvironmentSource = {
  userAgent: "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0",
  platform: "Linux armv8l",
  maxTouchPoints: 5,
};

const rootPipeOf = (doc: { layers: readonly { rootId: string }[]; nodes: Record<string, unknown> }): Pipe =>
  doc.nodes[doc.layers[0]!.rootId] as Pipe;

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");

afterEach(() => {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
  }
});

describe("demo drag backend pure helpers", () => {
  test("environment defaults: Chromium mobile is pointer, everything else native", () => {
    expect(selectDragBackendForEnvironment(DESKTOP_CHROME)).toBe("native");
    expect(selectDragBackendForEnvironment(DESKTOP_FIREFOX)).toBe("native");
    expect(selectDragBackendForEnvironment(ANDROID_FIREFOX)).toBe("native");
    expect(selectDragBackendForEnvironment(ANDROID_CHROME)).toBe("pointer");
    // iPadOS Chrome reports a desktop Macintosh UA plus touch points.
    expect(
      selectDragBackendForEnvironment({
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.0.0 Safari/604.1",
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe("pointer");

    expect(isChromiumMobileEnvironment(ANDROID_CHROME)).toBe(true);
    expect(isChromiumMobileEnvironment(ANDROID_FIREFOX)).toBe(false);
    expect(isChromiumMobileEnvironment(DESKTOP_CHROME)).toBe(false);
  });

  test("default environment source reads navigator (no localStorage involved)", () => {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: { userAgent: ANDROID_CHROME.userAgent, platform: "Linux armv8l", maxTouchPoints: 5 },
    });
    expect(selectDragBackendForEnvironment()).toBe("pointer");
    expect(isChromiumMobileEnvironment()).toBe(true);

    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      writable: true,
      value: { userAgent: DESKTOP_CHROME.userAgent, platform: "Linux x86_64", maxTouchPoints: 0 },
    });
    expect(selectDragBackendForEnvironment()).toBe("native");
    expect(isChromiumMobileEnvironment()).toBe(false);
  });

  test("preference cycle and bug URLs stay stable", () => {
    expect(DRAG_BACKEND_PREFERENCES).toEqual(["auto", "pointer", "native"]);
    expect(nextDragBackendPreference("auto")).toBe("pointer");
    expect(nextDragBackendPreference("pointer")).toBe("native");
    expect(nextDragBackendPreference("native")).toBe("auto");
    expect(CHROMIUM_MOBILE_DND_BUG_URL).toBe(
      "https://issues.chromium.org/issues/363930156",
    );
    expect(CHROMIUM_MOBILE_DND_BUG_FORM_URL).toContain(
      "https://issues.chromium.org/issues/new",
    );
  });

  test("doc dragBackend defaults to auto, validates and clears on auto", () => {
    const base = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p" }],
          },
        },
      ],
    });
    expect(rootPipeOf(base).dragBackend).toBeUndefined();
    expect(resolveDragBackend(base)).toBe("auto");
    expect(isDocDragBackend("auto")).toBe(true);
    expect(isDocDragBackend("pointer")).toBe(true);
    expect(isDocDragBackend("native")).toBe(true);
    expect(isDocDragBackend("bogus")).toBe(false);

    expect(validateCommand(base, { type: "set-drag-backend", mode: "bogus" as never })).toContain(
      "set-drag-backend",
    );
    const pointer = applyCommand(base, { type: "set-drag-backend", mode: "pointer" });
    expect(rootPipeOf(pointer).dragBackend).toBe("pointer");
    expect(resolveDragBackend(pointer)).toBe("pointer");
    const native = applyCommand(pointer, { type: "set-drag-backend", mode: "native" });
    expect(rootPipeOf(native).dragBackend).toBe("native");
    const auto = applyCommand(native, { type: "set-drag-backend", mode: "auto" });
    expect(rootPipeOf(auto).dragBackend).toBeUndefined();
    expect(resolveDragBackend(auto)).toBe("auto");
    // Same preference is a no-op (same document reference).
    expect(applyCommand(pointer, { type: "set-drag-backend", mode: "pointer" })).toBe(pointer);
  });

  test("effective backend resolves doc override, host fallback and environment", () => {
    const base = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p" }],
          },
        },
      ],
    });
    expect(resolveEffectiveDragBackend(base, undefined, DESKTOP_CHROME)).toBe("native");
    expect(resolveEffectiveDragBackend(base, undefined, ANDROID_CHROME)).toBe("pointer");
    expect(resolveEffectiveDragBackend(base, "pointer", DESKTOP_CHROME)).toBe("pointer");
    expect(resolveEffectiveDragBackend(base, "native", ANDROID_CHROME)).toBe("native");

    const pointer = applyCommand(base, { type: "set-drag-backend", mode: "pointer" });
    expect(resolveEffectiveDragBackend(pointer, "native", DESKTOP_CHROME)).toBe("pointer");
    const native = applyCommand(base, { type: "set-drag-backend", mode: "native" });
    expect(resolveEffectiveDragBackend(native, "pointer", ANDROID_CHROME)).toBe("native");
  });

  test("set-drag-backend is a normal undoable document command", () => {
    const base = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p" }],
          },
        },
      ],
    });
    const history = createDemoHistory(base);
    const command: LayoutCommand = { type: "set-drag-backend", mode: "pointer" };
    expect(history.apply(command, "drag-backend · pointer")).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(rootPipeOf(history.doc).dragBackend).toBe("pointer");
    expect(history.undo()).toBe(true);
    expect(rootPipeOf(history.doc).dragBackend).toBeUndefined();
    expect(history.redo()).toBe(true);
    expect(rootPipeOf(history.doc).dragBackend).toBe("pointer");
    expect(history.apply({ type: "set-drag-backend", mode: "auto" })).toBe(true);
    expect(rootPipeOf(history.doc).dragBackend).toBeUndefined();
  });
});
