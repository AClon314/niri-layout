import { describe, expect, test } from "bun:test";
import {
  DEFAULT_UI_PREFERENCES,
  applyCommand,
  clone,
  createHistory,
  createLayout,
  describeCommand,
  isHistoryNeutralCommand,
  preserveUiPreferences,
  repair,
  resolveUiPreferences,
  serialize,
  validate,
  validateCommand,
  type LayoutCommand,
  type LayoutDoc,
  type Pipe,
  type UiPreferences,
} from "../src/index.ts";

function uiDoc(ui?: UiPreferences): LayoutDoc {
  return createLayout({
    ...(ui === undefined ? {} : { ui }),
    layers: [{
      id: "L",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "p1", flowAxis: "y", children: [{ kind: "pane", id: "a" }, { kind: "pane", id: "b" }] },
          { kind: "pipe", id: "p2", flowAxis: "y", children: [{ kind: "pane", id: "c" }] },
        ],
      },
    }],
  });
}

const setUi = (patch: Partial<UiPreferences>): LayoutCommand => ({
  type: "set-ui-preferences",
  patch,
});
const insertX: LayoutCommand = {
  type: "insert-pane",
  pane: { kind: "pane", id: "x" },
  parentId: "p1",
  index: 0,
};
const focusB: LayoutCommand = { type: "focus-pane", paneId: "b" };

describe("ui preferences schema", () => {
  test("defaults and resolveUiPreferences", () => {
    const doc = uiDoc();
    expect(doc.ui).toBeUndefined();
    expect(DEFAULT_UI_PREFERENCES).toEqual({
      theme: "auto",
      density: "auto",
      dragPreview: "label",
      shellEditor: "auto",
      flush: false,
      fullPage: false,
    });
    expect(resolveUiPreferences(doc)).toEqual(DEFAULT_UI_PREFERENCES);
    expect(resolveUiPreferences(doc)).not.toBe(DEFAULT_UI_PREFERENCES);

    const full = uiDoc({
      theme: "night",
      density: "touch",
      dragPreview: "element",
      shellEditor: "plain",
      flush: true,
      fullPage: true,
    });
    expect(full.ui).toEqual({
      theme: "night",
      density: "touch",
      dragPreview: "element",
      shellEditor: "plain",
      flush: true,
      fullPage: true,
    });
    expect(full.ui).toEqual(resolveUiPreferences(full));
  });

  test("create drops invalid/unknown subfields and keeps stable key order", () => {
    const doc = createLayout({
      ui: {
        fullPage: true,
        bogus: "ignored",
        theme: "warm",
        density: "bogus",
        flush: false,
        shellEditor: "nope",
      } as unknown as UiPreferences,
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }],
    });
    expect(doc.ui).toEqual({ theme: "warm", flush: false, fullPage: true });
    expect(Object.keys(doc.ui!)).toEqual(["theme", "flush", "fullPage"]);
    expect(validate(doc).ok).toBe(true);
  });

  test("validate reports ui.<key> errors and rejects non-object ui", () => {
    const doc = uiDoc({ theme: "night" });
    const invalid = {
      ...doc,
      ui: {
        theme: "bogus",
        density: 7,
        dragPreview: "element",
        shellEditor: "plain",
        flush: "yes",
        fullPage: null,
        unknown: true,
      },
    };
    const errors = validate(invalid).errors;
    expect(errors).toContain('ui.theme: expected "auto" | "day" | "night" | "warm"');
    expect(errors).toContain('ui.density: expected "auto" | "compact" | "default" | "touch"');
    expect(errors).toContain("ui.flush: expected boolean");
    expect(errors).toContain("ui.fullPage: expected boolean");
    expect(errors.some((error) => error.includes("ui.dragPreview"))).toBe(false);
    expect(errors.some((error) => error.includes("ui.shellEditor"))).toBe(false);
    // Unknown keys follow the existing strict schema strategy: ignored by
    // validate, dropped by repair/serialize.
    expect(errors.some((error) => error.includes("unknown"))).toBe(false);

    expect(validate({ ...doc, ui: [] }).errors).toContain("ui: expected an object");
    expect(validate({ ...doc, ui: "night" }).errors).toContain("ui: expected an object");
  });

  test("repair drops invalid ui subfields while preserving valid siblings", () => {
    const doc = uiDoc({ theme: "night", density: "compact", flush: true });
    const raw = JSON.parse(serialize(doc)) as Record<string, unknown>;
    raw.ui = {
      theme: "bogus",
      density: "compact",
      dragPreview: "element",
      shellEditor: 5,
      flush: true,
      fullPage: "yes",
      extra: "drop",
    };
    const repaired = repair(raw);
    expect(repaired.ui).toEqual({ density: "compact", dragPreview: "element", flush: true });
    expect(Object.keys(repaired.ui!)).toEqual(["density", "dragPreview", "flush"]);
    expect(serialize(repaired)).toContain('"ui":{"density":"compact","dragPreview":"element","flush":true}');
    expect(repair({ ...raw, ui: "nope" }).ui).toBeUndefined();
    expect(repair({ ...raw, ui: [] }).ui).toBeUndefined();
  });

  test("ui is forbidden on nodes and dropped by repair", () => {
    const doc = uiDoc({ theme: "day" });
    const root = doc.nodes.root!;
    const withNodeUi = {
      ...doc,
      nodes: {
        ...doc.nodes,
        root: { ...root, ui: { theme: "night" } } as never,
      },
    };
    expect(validate(withNodeUi).errors).toContain(
      "nodes.root.ui: ui is a global document property",
    );
    const repaired = repair(withNodeUi);
    expect((repaired.nodes.root as unknown as { ui?: unknown }).ui).toBeUndefined();
  });

  test("clone/serialize/roundtrip preserve only set fields in stable order", () => {
    const doc = uiDoc({ shellEditor: "plain", theme: "night" });
    const text = serialize(doc);
    expect(text).toContain('"ui":{"theme":"night","shellEditor":"plain"}');
    expect(text).not.toContain('"density"');
    const roundtrip = repair(JSON.parse(text) as unknown);
    expect(roundtrip.ui).toEqual({ theme: "night", shellEditor: "plain" });
    expect(Object.keys(roundtrip.ui!)).toEqual(["theme", "shellEditor"]);
    expect(serialize(roundtrip)).toBe(text);

    const copy = clone(doc);
    expect(copy.ui).toEqual(doc.ui);
    expect(copy.ui).not.toBe(doc.ui);
    copy.ui!.theme = "day";
    expect(doc.ui!.theme).toBe("night");

    const partial = uiDoc({ flush: true });
    expect(serialize(partial)).toContain('"ui":{"flush":true}');
    expect(validate(partial).ok).toBe(true);
  });
});

describe("set-ui-preferences command", () => {
  test("isHistoryNeutralCommand marks only set-ui-preferences", () => {
    expect(isHistoryNeutralCommand(setUi({ theme: "night" }))).toBe(true);
    expect(isHistoryNeutralCommand(insertX)).toBe(false);
    expect(isHistoryNeutralCommand(focusB)).toBe(false);
    expect(isHistoryNeutralCommand({ type: "set-resize-mode", mode: "resize" })).toBe(false);
  });

  test("validate rejects non-objects, unknown keys, explicit undefined and bad values", () => {
    const doc = uiDoc();
    expect(validateCommand(doc, { type: "set-ui-preferences", patch: null as never })).toContain(
      "patch must be an object",
    );
    expect(validateCommand(doc, { type: "set-ui-preferences", patch: [] as never })).toContain(
      "patch must be an object",
    );
    expect(validateCommand(doc, { type: "set-ui-preferences", patch: "night" as never })).toContain(
      "patch must be an object",
    );
    expect(validateCommand(doc, setUi({ theme: "night", bogus: true } as never))).toContain(
      "unknown key bogus",
    );
    expect(validateCommand(doc, setUi({ theme: undefined } as never))).toContain(
      "theme must not be undefined",
    );
    expect(validateCommand(doc, setUi({ theme: "bogus" } as never))).toContain(
      'theme expected "auto" | "day" | "night" | "warm"',
    );
    expect(validateCommand(doc, setUi({ density: "bogus" } as never))).toContain("density");
    expect(validateCommand(doc, setUi({ dragPreview: "bogus" } as never))).toContain("dragPreview");
    expect(validateCommand(doc, setUi({ shellEditor: "bogus" } as never))).toContain("shellEditor");
    expect(validateCommand(doc, setUi({ flush: "yes" } as never))).toContain("flush");
    expect(validateCommand(doc, setUi({ fullPage: 1 } as never))).toContain("fullPage");
    expect(validateCommand(doc, setUi({}))).toBeNull();
  });

  test("apply merges, returns same ref on no change, and canonicalizes defaults", () => {
    const initial = uiDoc();
    expect(applyCommand(initial, setUi({ theme: "auto", flush: false }))).toBe(initial);
    expect(applyCommand(initial, setUi({}))).toBe(initial);

    const night = applyCommand(initial, setUi({ flush: true, theme: "night" }));
    expect(night).not.toBe(initial);
    expect(night.ui).toEqual({ theme: "night", flush: true });
    expect(Object.keys(night.ui!)).toEqual(["theme", "flush"]);
    expect(applyCommand(night, setUi({ theme: "night", flush: true }))).toBe(night);
    expect(applyCommand(night, setUi({}))).toBe(night);

    const merged = applyCommand(night, setUi({ density: "compact", dragPreview: "element" }));
    expect(merged.ui).toEqual({
      theme: "night",
      density: "compact",
      dragPreview: "element",
      flush: true,
    });
    expect(Object.keys(merged.ui!)).toEqual(["theme", "density", "dragPreview", "flush"]);

    const resetTheme = applyCommand(merged, setUi({ theme: "auto" }));
    expect(resetTheme.ui).toEqual({
      density: "compact",
      dragPreview: "element",
      flush: true,
    });

    const cleared = applyCommand(
      resetTheme,
      setUi({ density: "auto", dragPreview: "label", flush: false }),
    );
    expect(cleared.ui).toBeUndefined();
    expect(cleared).toEqual(initial);

    // Invalid commands are rejected by applyCommand as no-ops.
    expect(applyCommand(initial, setUi({ bogus: true } as never))).toBe(initial);
    expect(applyCommand(initial, setUi({ theme: undefined } as never))).toBe(initial);
  });

  test("describeCommand is friendly and stable", () => {
    expect(describeCommand(setUi({ flush: true, theme: "night" }))).toBe(
      "set-ui-preferences theme=night flush=true",
    );
    expect(describeCommand(setUi({}))).toBe("set-ui-preferences");
  });
});

describe("preserveUiPreferences", () => {
  test("keeps source ui reference and removes ui when source has none", () => {
    const plain = uiDoc();
    const night = uiDoc({ theme: "night" });
    const day = uiDoc({ theme: "day" });

    expect(preserveUiPreferences(plain, plain)).toBe(plain);
    expect(preserveUiPreferences(night, night)).toBe(night);

    const added = preserveUiPreferences(plain, night);
    expect(added).not.toBe(plain);
    expect(added.ui).toBe(night.ui);
    expect(plain.ui).toBeUndefined();

    const removed = preserveUiPreferences(night, plain);
    expect(removed).not.toBe(night);
    expect(removed.ui).toBeUndefined();
    expect(night.ui).toEqual({ theme: "night" });

    const swapped = preserveUiPreferences(day, night);
    expect(swapped.ui).toBe(night.ui);
    expect(day.ui).toEqual({ theme: "day" });
  });
});

describe("history with neutral ui commands", () => {
  test("neutral command applies without pushing undo or clearing redo", () => {
    const initial = uiDoc();
    const history = createHistory(initial);
    expect(history.apply(insertX)).toBe(true);
    expect(history.entries).toHaveLength(1);

    expect(history.apply(setUi({ theme: "night" }))).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night" });
    expect(history.entries).toHaveLength(1);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.entries[0]!.command).toEqual(insertX);

    // No-op neutral command returns false and changes nothing.
    expect(history.apply(setUi({ theme: "night" }))).toBe(false);
    expect(history.apply(setUi({ theme: "auto" }))).toBe(true);
    expect(history.doc.ui).toBeUndefined();
    expect(history.entries).toHaveLength(1);

    history.apply(setUi({ density: "compact" }));
    expect(history.undo()).toBe(true);
    expect(history.doc.ui).toEqual({ density: "compact" });
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "b"]);
    expect(history.canRedo).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.futureEntries).toHaveLength(1);

    // Neutral commands do not clear redo and are not recorded.
    expect(history.apply(setUi({ theme: "night" }))).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night", density: "compact" });
    expect(history.canRedo).toBe(true);
    expect(history.entries).toHaveLength(0);
    expect(history.futureEntries).toHaveLength(1);

    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.doc.ui).toEqual({ theme: "night", density: "compact" });
    expect(history.canRedo).toBe(false);
    expect(history.entries).toHaveLength(1);
  });

  test("layout undo/redo preserves current ui after later ui changes", () => {
    const initial = uiDoc();
    const history = createHistory(initial);
    history.apply(insertX);
    history.apply(setUi({ theme: "night", flush: true }));
    const afterUi = history.doc;
    expect(history.entries).toHaveLength(1);

    expect(history.undo()).toBe(true);
    expect(history.doc.ui).toBe(afterUi.ui);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "b"]);
    expect(history.doc.ui).toEqual({ theme: "night", flush: true });

    expect(history.redo()).toBe(true);
    expect(history.doc.ui).toBe(afterUi.ui);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
  });

  test("mixed batch excludes neutral commands from replay and preserves ui across undo/redo", () => {
    const initial = uiDoc();
    const history = createHistory(initial);
    expect(
      history.applyBatch([
        setUi({ theme: "night" }),
        insertX,
        setUi({ flush: true }),
        focusB,
      ]),
    ).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.commands).toEqual([insertX, focusB]);
    expect(history.entries[0]!.command).toEqual(insertX);
    expect(history.doc.ui).toEqual({ theme: "night", flush: true });
    expect(history.doc.layers[0]!.activePaneId).toBe("b");

    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "b"]);
    expect(history.doc.ui).toEqual({ theme: "night", flush: true });
    expect(history.canRedo).toBe(true);

    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.doc.layers[0]!.activePaneId).toBe("b");
    expect(history.doc.ui).toEqual({ theme: "night", flush: true });
  });

  test("batch of only neutral commands applies without history or clearing redo", () => {
    const history = createHistory(uiDoc());
    history.apply(insertX);
    history.undo();
    expect(history.canRedo).toBe(true);
    expect(history.applyBatch([setUi({ theme: "night" })])).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night" });
    expect(history.entries).toHaveLength(0);
    expect(history.futureEntries).toHaveLength(1);
    expect(history.canRedo).toBe(true);
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["x", "a", "b"]);
    expect(history.doc.ui).toEqual({ theme: "night" });
  });

  test("focus recording semantics remain unchanged alongside neutral commands", () => {
    const history = createHistory(uiDoc(), { recordFocus: false });
    expect(history.applyBatch([focusB, setUi({ theme: "night" }), insertX])).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(history.entries[0]!.commands).toEqual([insertX]);
    expect(history.doc.ui).toEqual({ theme: "night" });
    expect(history.undo()).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night" });
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "b"]);
    expect(history.entries).toHaveLength(0);

    // Recorded focus still creates an entry and restores focus on undo.
    const recorded = createHistory(uiDoc());
    expect(recorded.apply(focusB)).toBe(true);
    expect(recorded.entries).toHaveLength(1);
    expect(recorded.undo()).toBe(true);
    expect(recorded.doc.layers[0]!.activePaneId).toBe("a");
  });

  test("redo uses current ui even for reset-layout replay; reset replaces whole doc", () => {
    const initial = uiDoc();
    const replacement = createLayout({
      ui: { theme: "day" },
      layers: [{
        id: "R",
        root: { kind: "pipe", id: "rroot", flowAxis: "x", children: [{ kind: "pane", id: "r" }] },
      }],
    });
    const history = createHistory(initial);
    expect(history.apply({ type: "reset-layout", doc: replacement })).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "day" });
    expect(history.apply(setUi({ theme: "night" }))).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night" });

    expect(history.undo()).toBe(true);
    expect(history.doc.ui).toEqual({ theme: "night" });
    expect(history.doc.nodes.root).toBeDefined();
    expect(history.doc.nodes.rroot).toBeUndefined();

    expect(history.redo()).toBe(true);
    expect(history.doc.nodes.rroot).toBeDefined();
    expect(history.doc.ui).toEqual({ theme: "night" });

    const resetTarget = createLayout({
      ui: { density: "touch" },
      layers: [{ id: "Z", root: { kind: "pipe", id: "zroot", flowAxis: "x", children: [] } }],
    });
    history.reset(resetTarget);
    expect(history.doc).toBe(resetTarget);
    expect(history.doc.ui).toEqual({ density: "touch" });
    expect(history.entries).toEqual([]);
    expect(history.futureEntries).toEqual([]);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
    expect(history.undo()).toBe(false);
  });
});
