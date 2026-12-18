import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  DEFAULT_WORK_AREA,
  FLOATING_VERSION,
  applyFloatingCommand,
  applyFloatingCommands,
  clampFloatingRect,
  createFloatingDoc,
  deserializeFloatingDoc,
  describeFloatingCommand,
  emptyFloatingDoc,
  getFloatingWindow,
  isFloatingFocusCommand,
  moveFloatingRect,
  nextFloatingWindowId,
  repairFloatingDoc,
  resizeFloatingRect,
  resolveFloatingGeometry,
  resolveFloatingSnapTarget,
  serializeFloatingDoc,
  topmostFocusableWindow,
  validateFloatingCommand,
  validateFloatingDoc,
  type FloatingCommand,
  type FloatingDoc,
  type FloatingWindow,
} from "../src/index.ts";
import { createFloatingFocusArbiter } from "../src/dom.ts";

const rect = { x: 20, y: 30, width: 300, height: 200 };

function win(
  id: string,
  overrides: Partial<FloatingWindow> = {},
): FloatingWindow {
  return {
    id,
    title: `Window ${id}`,
    bounds: { ...rect, ...(overrides.bounds ?? {}) },
    ...overrides,
  };
}

function sampleDoc(): FloatingDoc {
  return createFloatingDoc([
    win("a", { bounds: { x: 10, y: 20, width: 320, height: 220 } }),
    win("b", {
      title: "Second",
      paneType: "list",
      paneRef: { paneId: "list-1" },
      bounds: { x: 80, y: 90, width: 360, height: 260 },
      minSize: { width: 200, height: 140 },
    }),
    win("c", {
      title: "Third",
      state: "minimized",
      bounds: { x: 200, y: 120, width: 280, height: 180 },
    }),
  ]);
}

describe("@niri-layout/floating model", () => {
  test("create/empty/next id and normalization", () => {
    expect(emptyFloatingDoc()).toEqual({
      version: FLOATING_VERSION,
      windows: [],
      focusedId: null,
    });
    const doc = createFloatingDoc([
      win("float-2", { state: "normal" }),
      win("float-7"),
      win("float-2"),
      { id: "bad", bounds: { x: 0, y: 0, width: 0, height: 10 } },
    ]);
    expect(doc.windows.map((window) => window.id)).toEqual(["float-2", "float-7"]);
    expect(doc.windows[0]?.state).toBeUndefined();
    expect(doc.focusedId).toBe("float-7");
    expect(nextFloatingWindowId(doc)).toBe("float-8");
    expect(nextFloatingWindowId(doc, "win")).toBe("win-1");

    const minimizedTop = createFloatingDoc([
      win("one"),
      win("two", { state: "minimized" }),
    ]);
    expect(minimizedTop.focusedId).toBe("one");
    expect(createFloatingDoc([win("one")], { focusedId: null }).focusedId).toBeNull();
    expect(createFloatingDoc([win("one")], { focusedId: "missing" }).focusedId).toBe("one");
    expect(
      createFloatingDoc([win("one", { state: "minimized" })], { focusedId: "one" }).focusedId,
    ).toBeNull();
  });

  test("validate accepts valid docs and reports structural errors", () => {
    const doc = sampleDoc();
    expect(validateFloatingDoc(doc)).toEqual({ ok: true, errors: [] });
    const raw = JSON.parse(serializeFloatingDoc(doc)) as Record<string, unknown>;
    expect(validateFloatingDoc({ ...raw, version: "9.9.9" }).errors).toContain(
      `version: expected ${FLOATING_VERSION}, got 9.9.9`,
    );
    expect(validateFloatingDoc({ ...raw, extra: true }).errors).toContain("extra: unknown field");
    const duplicate = {
      version: FLOATING_VERSION,
      windows: [win("a"), win("a")],
      focusedId: "a",
    };
    expect(validateFloatingDoc(duplicate).errors.some((e) => e.includes("duplicate window id"))).toBe(true);
    expect(
      validateFloatingDoc({
        version: FLOATING_VERSION,
        windows: [win("a", { bounds: { x: 0, y: 0, width: -1, height: 10 } })],
        focusedId: null,
      }).errors.some((e) => e.includes("bounds")),
    ).toBe(true);
    expect(
      validateFloatingDoc({
        version: FLOATING_VERSION,
        windows: [win("a", { state: "minimized" })],
        focusedId: "a",
      }).errors.some((e) => e.includes("is minimized")),
    ).toBe(true);
    expect(
      validateFloatingDoc({
        version: FLOATING_VERSION,
        windows: [win("a", { paneType: "" })],
        focusedId: "missing",
      }).errors.some((e) => e.includes("focusedId: unknown window")),
    ).toBe(true);
    expect(
      validateFloatingDoc({
        version: FLOATING_VERSION,
        windows: [{ ...win("a"), surprise: 1 }],
        focusedId: null,
      }).errors.some((e) => e.includes("unknown field")),
    ).toBe(true);
  });

  test("serialize is deterministic and round-trips through deserialize/repair", () => {
    const doc = sampleDoc();
    const serialized = serializeFloatingDoc(doc);
    expect(serialized).toBe(serializeFloatingDoc(doc));
    const parsed = deserializeFloatingDoc(serialized);
    expect(parsed.errors).toEqual([]);
    expect(parsed.doc).toEqual(doc);
    expect(serializeFloatingDoc(parsed.doc)).toBe(serialized);

    const broken = deserializeFloatingDoc("{not json");
    expect(broken.errors[0]).toStartWith("parse:");
    expect(broken.doc).toEqual(emptyFloatingDoc());

    const repaired = repairFloatingDoc({
      version: "old",
      legacy: true,
      windows: [
        { ...win("keep"), bounds: { x: 1, y: 2, width: 100, height: 80 }, unknown: "drop" },
        { id: "", bounds: rect },
        { ...win("keep"), bounds: rect },
        { ...win("badrect"), bounds: { x: "x", y: 0, width: 0, height: -2 } },
        { ...win("min"), state: "minimized" },
      ],
      focusedId: "min",
    });
    expect(repaired.version).toBe(FLOATING_VERSION);
    expect(repaired.windows.map((window) => window.id)).toEqual(["keep", "badrect", "min"]);
    expect(repaired.windows[0]?.bounds).toEqual({ x: 1, y: 2, width: 100, height: 80 });
    expect("unknown" in (repaired.windows[0] as unknown as Record<string, unknown>)).toBe(false);
    expect(repaired.windows[1]?.bounds).toEqual({ x: 0, y: 0, width: 360, height: 260 });
    expect(repaired.focusedId).toBe("badrect");
    expect(repairFloatingDoc({ version: FLOATING_VERSION, windows: [win("a")], focusedId: null }).focusedId).toBeNull();
    expect(repairFloatingDoc(null)).toEqual(emptyFloatingDoc());
  });
});

describe("@niri-layout/floating commands", () => {
  test("add/focus/blur keep z order and focus invariants", () => {
    let doc = emptyFloatingDoc();
    const add = (window: FloatingWindow): FloatingCommand => ({ type: "add-window", window });
    doc = applyFloatingCommand(doc, add(win("a")));
    expect(doc.focusedId).toBe("a");
    doc = applyFloatingCommand(doc, add(win("b")));
    expect(doc.windows.map((w) => w.id)).toEqual(["a", "b"]);
    expect(doc.focusedId).toBe("b");

    // Duplicate id is invalid and returns the same reference.
    const duplicate = applyFloatingCommand(doc, add(win("b")));
    expect(duplicate).toBe(doc);

    // Adding a minimized window does not steal focus.
    doc = applyFloatingCommand(doc, add(win("m", { state: "minimized" })));
    expect(doc.windows.map((w) => w.id)).toEqual(["a", "b", "m"]);
    expect(doc.focusedId).toBe("b");

    // Focus raises the window and restores minimized windows.
    const focusedA = applyFloatingCommand(doc, { type: "focus-window", windowId: "a" });
    expect(focusedA.windows.map((w) => w.id)).toEqual(["b", "m", "a"]);
    expect(focusedA.focusedId).toBe("a");
    expect(applyFloatingCommand(focusedA, { type: "focus-window", windowId: "a" })).toBe(focusedA);

    const restoredM = applyFloatingCommand(focusedA, { type: "focus-window", windowId: "m" });
    expect(restoredM.focusedId).toBe("m");
    expect(getFloatingWindow(restoredM, "m")?.state).toBeUndefined();
    expect(restoredM.windows.map((w) => w.id)).toEqual(["b", "a", "m"]);

    expect(applyFloatingCommand(restoredM, { type: "blur-window" }).focusedId).toBeNull();
    const blurred = applyFloatingCommand(restoredM, { type: "blur-window" });
    expect(applyFloatingCommand(blurred, { type: "blur-window" })).toBe(blurred);
    expect(applyFloatingCommand(restoredM, { type: "blur-window", windowId: "a" })).toBe(restoredM);
    expect(applyFloatingCommand(restoredM, { type: "blur-window", windowId: "m" }).focusedId).toBeNull();
  });

  test("minimize/maximize/restore/remove and fallback focus", () => {
    let doc = sampleDoc();
    expect(doc.focusedId).toBe("b");
    // Minimize focused b -> topmost remaining non-minimized is a.
    doc = applyFloatingCommand(doc, { type: "set-window-state", windowId: "b", state: "minimized" });
    expect(doc.focusedId).toBe("a");
    expect(getFloatingWindow(doc, "b")?.state).toBe("minimized");
    // Restoring does not steal focus.
    doc = applyFloatingCommand(doc, { type: "set-window-state", windowId: "b", state: "normal" });
    expect(doc.focusedId).toBe("a");
    expect(getFloatingWindow(doc, "b")?.state).toBeUndefined();
    // Maximize keeps stored normal bounds.
    doc = applyFloatingCommand(doc, { type: "set-window-state", windowId: "a", state: "maximized" });
    expect(getFloatingWindow(doc, "a")?.state).toBe("maximized");
    expect(getFloatingWindow(doc, "a")?.bounds).toEqual(
      sampleDoc().windows.find((w) => w.id === "a")!.bounds,
    );
    expect(
      applyFloatingCommand(doc, { type: "set-window-state", windowId: "a", state: "maximized" }),
    ).toBe(doc);
    // Minimizing the focused maximized window falls back to b.
    const minimized = applyFloatingCommand(doc, {
      type: "set-window-state",
      windowId: "a",
      state: "minimized",
    });
    expect(minimized.focusedId).toBe("b");
    // Removing focused b falls back to topmost remaining normal/visible (a is minimized, c minimized) -> null.
    const removed = applyFloatingCommand(minimized, { type: "remove-window", windowId: "b" });
    expect(removed.focusedId).toBeNull();
    expect(removed.windows.map((w) => w.id)).toEqual(["a", "c"]);

    const stable = sampleDoc();
    const removedOther = applyFloatingCommand(stable, { type: "remove-window", windowId: "c" });
    expect(removedOther.focusedId).toBe("b");
    expect(applyFloatingCommand(stable, { type: "remove-window", windowId: "nope" })).toBe(stable);
    expect(topmostFocusableWindow(sampleDoc().windows)).toBe("b");
  });

  test("stack reorder, bounds, update and invalid commands", () => {
    const base = sampleDoc();
    const moved = applyFloatingCommand(base, {
      type: "move-window-in-stack",
      windowId: "a",
      index: 2,
    });
    expect(moved.windows.map((w) => w.id)).toEqual(["b", "c", "a"]);
    expect(moved.focusedId).toBe("b");
    expect(
      applyFloatingCommand(base, { type: "move-window-in-stack", windowId: "a", index: 0 }),
    ).toBe(base);
    expect(validateFloatingCommand(base, { type: "move-window-in-stack", windowId: "a", index: 3 })).toContain("index");

    const bounds = { x: 40, y: 50, width: 420, height: 280 };
    const resized = applyFloatingCommand(base, { type: "set-window-bounds", windowId: "b", bounds });
    expect(getFloatingWindow(resized, "b")?.bounds).toEqual(bounds);
    expect(
      applyFloatingCommand(resized, { type: "set-window-bounds", windowId: "b", bounds }),
    ).toBe(resized);
    expect(
      validateFloatingCommand(base, {
        type: "set-window-bounds",
        windowId: "b",
        bounds: { x: 0, y: 0, width: 0, height: 10 },
      }),
    ).toContain("bounds");

    const patched = applyFloatingCommand(base, {
      type: "update-window",
      windowId: "b",
      patch: {
        title: null,
        paneType: "graph",
        paneRef: null,
        minSize: null,
        resizable: false,
        draggable: false,
        workAreaId: "left",
      },
    });
    const b = getFloatingWindow(patched, "b")!;
    expect(b.title).toBeUndefined();
    expect(b.paneType).toBe("graph");
    expect(b.paneRef).toBeUndefined();
    expect(b.minSize).toBeUndefined();
    expect(b.resizable).toBe(false);
    expect(b.draggable).toBe(false);
    expect(b.workAreaId).toBe("left");
    expect(
      applyFloatingCommand(patched, {
        type: "update-window",
        windowId: "b",
        patch: { title: null, paneType: "graph", paneRef: null, minSize: null, resizable: false, draggable: false, workAreaId: "left" },
      }),
    ).toBe(patched);
    expect(validateFloatingCommand(base, {
      type: "update-window",
      windowId: "b",
      patch: { minSize: { width: 0, height: 10 } },
    })).toContain("minSize");
    expect(validateFloatingCommand(base, {
      type: "update-window",
      windowId: "b",
      patch: { bogus: true } as unknown as Record<string, never>,
    })).toContain("unknown patch");

    expect(validateFloatingCommand(base, { type: "focus-window", windowId: "nope" })).toContain(
      "unknown window",
    );
    expect(isFloatingFocusCommand({ type: "focus-window", windowId: "a" })).toBe(true);
    expect(isFloatingFocusCommand({ type: "blur-window" })).toBe(true);
    expect(isFloatingFocusCommand({ type: "remove-window", windowId: "a" })).toBe(false);

    const batch = applyFloatingCommands(base, [
      { type: "add-window", window: win("d") },
      { type: "remove-window", windowId: "missing" },
      { type: "focus-window", windowId: "a" },
    ]);
    expect(batch.applied).toHaveLength(2);
    expect(batch.rejected).toHaveLength(1);
    expect(batch.doc.windows.map((w) => w.id)).toEqual(["b", "c", "d", "a"]);
    expect(batch.doc.focusedId).toBe("a");
    expect(describeFloatingCommand({ type: "focus-window", windowId: "a" })).toBe("focus-window a");
  });

  test("random command sequences preserve floating invariants", () => {
    const ids = ["a", "b", "c", "d"] as const;
    const rectGen = fc.record({
      x: fc.integer({ min: -100, max: 600 }),
      y: fc.integer({ min: -100, max: 500 }),
      width: fc.integer({ min: 20, max: 900 }),
      height: fc.integer({ min: 20, max: 700 }),
    });
    const commandGen = fc.oneof(
      fc.constant<FloatingCommand>({ type: "blur-window" }),
      fc.record({
        kind: fc.constant("focus-window" as const),
        id: fc.constantFrom(...ids),
      }).map(({ id }): FloatingCommand => ({ type: "focus-window", windowId: id })),
      fc.record({
        kind: fc.constant("remove-window" as const),
        id: fc.constantFrom(...ids),
      }).map(({ id }): FloatingCommand => ({ type: "remove-window", windowId: id })),
      fc.record({
        kind: fc.constant("add-window" as const),
        id: fc.constantFrom(...ids),
        bounds: rectGen,
        minimized: fc.boolean(),
      }).map(({ id, bounds, minimized }): FloatingCommand => ({
        type: "add-window",
        window: {
          id,
          bounds,
          ...(minimized ? { state: "minimized" as const } : {}),
        },
      })),
      fc.record({
        kind: fc.constant("state" as const),
        id: fc.constantFrom(...ids),
        state: fc.constantFrom("normal" as const, "minimized" as const, "maximized" as const),
      }).map(({ id, state }): FloatingCommand => ({
        type: "set-window-state",
        windowId: id,
        state,
      })),
      fc.record({
        kind: fc.constant("bounds" as const),
        id: fc.constantFrom(...ids),
        bounds: rectGen,
      }).map(({ id, bounds }): FloatingCommand => ({
        type: "set-window-bounds",
        windowId: id,
        bounds,
      })),
      fc.record({
        kind: fc.constant("stack" as const),
        id: fc.constantFrom(...ids),
        index: fc.integer({ min: -1, max: 4 }),
      }).map(({ id, index }): FloatingCommand => ({
        type: "move-window-in-stack",
        windowId: id,
        index,
      })),
    );
    fc.assert(
      fc.property(
        fc.array(commandGen, { minLength: 1, maxLength: 40 }),
        (commands) => {
          let doc = sampleDoc();
          for (const command of commands) {
            const before = doc;
            const invalid = validateFloatingCommand(doc, command) !== null;
            const next = applyFloatingCommand(doc, command);
            if (invalid) expect(next).toBe(before);
            if (next === before) continue;
            doc = next;
            const idsSeen = doc.windows.map((window) => window.id);
            expect(new Set(idsSeen).size).toBe(idsSeen.length);
            expect(validateFloatingDoc(doc).errors).toEqual([]);
            if (doc.focusedId !== null) {
              const focused = getFloatingWindow(doc, doc.focusedId);
              expect(focused).not.toBeNull();
              expect(focused?.state).not.toBe("minimized");
            }
          }
        },
      ),
      { numRuns: 80, seed: 42 },
    );
  });
});

describe("@niri-layout/floating geometry", () => {
  const area = { id: "main", x: 100, y: 50, width: 1000, height: 600 };

  test("clamp/move/maximize/minimize/resolve geometry", () => {
    const doc = createFloatingDoc(
      [
        win("normal", { bounds: { x: 0, y: 0, width: 400, height: 300 } }),
        win("max", {
          state: "maximized",
          bounds: { x: 180, y: 90, width: 300, height: 200 },
        }),
        win("min", {
          state: "minimized",
          bounds: { x: 200, y: 100, width: 320, height: 240 },
        }),
        win("named", {
          bounds: { x: 10, y: 10, width: 200, height: 150 },
          workAreaId: "side",
        }),
      ],
      { focusedId: "max" },
    );
    const geometry = resolveFloatingGeometry(doc, {
      workAreas: [area, { id: "side", x: 0, y: 0, width: 500, height: 400 }],
      minWidth: 200,
      minHeight: 150,
    });
    expect(geometry.focusedId).toBe("max");
    const normal = geometry.byId.normal!;
    expect(normal.rect).toEqual({ x: 100, y: 50, width: 400, height: 300 });
    expect(normal.visible).toBe(true);
    expect(normal.focused).toBe(false);
    expect(normal.z).toBe(1);
    const maximized = geometry.byId.max!;
    expect(maximized.rect).toEqual({ x: 100, y: 50, width: 1000, height: 600 });
    expect(maximized.normalBounds).toEqual({ x: 180, y: 90, width: 300, height: 200 });
    expect(maximized.focused).toBe(true);
    expect(maximized.z).toBe(2);
    const minimized = geometry.byId.min!;
    expect(minimized.visible).toBe(false);
    expect(minimized.state).toBe("minimized");
    expect(minimized.rect).toEqual({ x: 200, y: 100, width: 320, height: 240 });
    expect(geometry.byId.named?.rect).toEqual({ x: 10, y: 10, width: 200, height: 150 });
    expect(geometry.byId.named?.workArea).toEqual({ id: "side", x: 0, y: 0, width: 500, height: 400 });

    const viaResolver = resolveFloatingGeometry(doc, {
      getWorkArea: () => ({ x: 0, y: 0, width: 800, height: 500 }),
    });
    expect(viaResolver.byId.normal?.rect).toEqual({ x: 0, y: 0, width: 400, height: 300 });
    expect(viaResolver.byId.max?.rect).toEqual({ x: 0, y: 0, width: 800, height: 500 });

    expect(
      clampFloatingRect(
        { x: -100, y: 900, width: 50, height: 2000 },
        area,
        { width: 200, height: 150 },
      ),
    ).toEqual({ x: 100, y: 50, width: 200, height: 600 });
    expect(
      clampFloatingRect(
        { x: 950, y: 700, width: 120, height: 80 },
        area,
        { width: 180, height: 120 },
      ),
    ).toEqual({ x: 920, y: 530, width: 180, height: 120 });
    expect(
      moveFloatingRect(
        { x: 110, y: 60, width: 300, height: 200 },
        1000,
        1000,
        area,
        { width: 150, height: 120 },
      ),
    ).toEqual({ x: 800, y: 450, width: 300, height: 200 });
    expect(resolveFloatingGeometry(emptyFloatingDoc()).boxes).toEqual([]);
    expect(resolveFloatingGeometry(emptyFloatingDoc(), { workAreas: [area] }).boxes).toEqual([]);
  });

  test("resize handles clamp to work area and minimum size", () => {
    const start = { x: 300, y: 200, width: 300, height: 200 };
    const min = { width: 180, height: 140 };
    expect(resizeFloatingRect(start, "e", 200, 0, area, min)).toEqual({
      x: 300,
      y: 200,
      width: 500,
      height: 200,
    });
    expect(resizeFloatingRect(start, "w", 500, 0, area, min)).toEqual({
      x: 420,
      y: 200,
      width: 180,
      height: 200,
    });
    expect(resizeFloatingRect(start, "w", -400, 0, area, min)).toEqual({
      x: 100,
      y: 200,
      width: 500,
      height: 200,
    });
    expect(resizeFloatingRect(start, "se", 2000, 2000, area, min)).toEqual({
      x: 300,
      y: 200,
      width: 800,
      height: 450,
    });
    expect(resizeFloatingRect(start, "nw", -500, -500, area, min)).toEqual({
      x: 100,
      y: 50,
      width: 500,
      height: 350,
    });
    expect(resizeFloatingRect(start, "ne", 100, 300, area, min)).toEqual({
      x: 300,
      y: 260,
      width: 400,
      height: 140,
    });
    expect(resizeFloatingRect(start, "sw", -500, 0, area, min)).toEqual({
      x: 100,
      y: 200,
      width: 500,
      height: 200,
    });
    // Work area smaller than minSize clamps to work area.
    expect(
      resizeFloatingRect(
        { x: 0, y: 0, width: 600, height: 400 },
        "e",
        100,
        0,
        { x: 0, y: 0, width: 500, height: 400 },
        { width: 2000, height: 2000 },
      ),
    ).toEqual({ x: 0, y: 0, width: 500, height: 400 });
  });

  test("snap targets resolve edges with top priority and can be disabled by threshold", () => {
    expect(resolveFloatingSnapTarget({ x: 105, y: 300 }, area, 14)).toEqual({
      zone: "left",
      rect: { x: 100, y: 50, width: 500, height: 600 },
      state: "normal",
    });
    expect(resolveFloatingSnapTarget({ x: 1095, y: 300 }, area, 14)).toEqual({
      zone: "right",
      rect: { x: 600, y: 50, width: 500, height: 600 },
      state: "normal",
    });
    expect(resolveFloatingSnapTarget({ x: 500, y: 60 }, area, 14)).toEqual({
      zone: "top",
      rect: { x: 100, y: 50, width: 1000, height: 600 },
      state: "maximized",
    });
    expect(resolveFloatingSnapTarget({ x: 105, y: 55 }, area, 14)?.zone).toBe("top");
    expect(resolveFloatingSnapTarget({ x: 500, y: 300 }, area, 14)).toBeNull();
    expect(resolveFloatingSnapTarget({ x: -20, y: 300 }, area, 14)).toBeNull();
    expect(resolveFloatingSnapTarget({ x: 105, y: 300 }, area, 2)).toBeNull();
    expect(resolveFloatingSnapTarget({ x: Number.NaN, y: 300 }, area, 14)).toBeNull();
    expect(DEFAULT_WORK_AREA.width).toBeGreaterThan(0);
  });
});

describe("floating focus arbiter", () => {
  test("toggles layout exclusive input and reports surface changes", () => {
    const exclusive: boolean[] = [];
    const changes: string[] = [];
    const arbiter = createFloatingFocusArbiter({
      setLayoutInputExclusive(enabled) {
        exclusive.push(enabled);
      },
      onChange(surface) {
        changes.push(surface);
      },
    });
    expect(arbiter.surface).toBe("layout");
    arbiter.focusLayout();
    expect(exclusive).toEqual([]);
    arbiter.focusFloating("a");
    expect(arbiter.surface).toBe("floating");
    expect(exclusive).toEqual([true]);
    arbiter.focusFloating("b");
    expect(exclusive).toEqual([true]);
    arbiter.focusLayout();
    expect(arbiter.surface).toBe("layout");
    expect(exclusive).toEqual([true, false]);
    arbiter.focusFloating("b");
    expect(exclusive).toEqual([true, false, true]);
    arbiter.focusFloating(null);
    expect(arbiter.surface).toBe("layout");
    expect(exclusive).toEqual([true, false, true, false]);
    arbiter.focusFloating("b");
    arbiter.destroy();
    expect(arbiter.surface).toBe("layout");
    expect(exclusive).toEqual([true, false, true, false, true, false]);
    expect(changes).toEqual([
      "floating",
      "layout",
      "floating",
      "layout",
      "floating",
      "layout",
    ]);
  });
});
