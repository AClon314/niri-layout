import { describe, expect, test } from "bun:test";
import {
  BRANCH_FORMAT,
  BRANCH_VERSION,
  DEFAULT_BRANCH_MAX_BYTES,
  DEFAULT_BRANCH_MAX_DEPTH,
  DEFAULT_BRANCH_MAX_NODES,
  LAYOUT_VERSION,
  applyCommand,
  createHistory,
  createLayout,
  describeCommand,
  deserialize,
  isHistoryNeutralCommand,
  parseBranchPayload,
  planBranchImport,
  remapBranchIds,
  serialize,
  serializeBranch,
  validate,
  validateBranchPayload,
  validateCommand,
  type BranchPayload,
  type BranchValidationOptions,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function sourceDoc(): LayoutDoc {
  return createLayout({
    ui: { theme: "warm", flush: true },
    resizeMode: "resize",
    titleDoubleClick: "web",
    singleTabsBar: true,
    layers: [
      {
        id: "L",
        activePaneId: "a",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          gap: 8,
          stripPosition: "top",
          children: [
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              size: 260,
              crossSize: "fit",
              minSize: 100,
              flow: "tabs",
              gap: 12,
              stripPosition: "left",
              maxLength: "80%",
              minLength: "120px",
              defaultLength: "fit",
              newPaneType: "code",
              label: "Editors",
              color: "teal",
              children: [
                {
                  kind: "pane",
                  id: "a",
                  title: "A",
                  paneType: "code",
                  minWidth: 80,
                  minHeight: 60,
                  size: 200,
                  crossSize: "300px",
                },
                {
                  kind: "pane",
                  id: "b",
                  title: "B",
                  paneType: "shell",
                  size: "fit",
                  crossSize: "fill",
                },
              ],
            },
            {
              kind: "pipe",
              id: "other",
              flowAxis: "y",
              label: "Other",
              children: [{ kind: "pane", id: "c", title: "C" }],
            },
          ],
        },
      },
    ],
  });
}

function targetDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            {
              kind: "pipe",
              id: "p1",
              flowAxis: "y",
              label: "P1",
              children: [
                { kind: "pane", id: "a" },
                { kind: "pane", id: "b" },
              ],
            },
            {
              kind: "pipe",
              id: "p2",
              flowAxis: "y",
              label: "P2",
              children: [{ kind: "pane", id: "c" }],
            },
          ],
        },
      },
    ],
  });
}

function branchPayload(nodeId = "col"): BranchPayload {
  const payload = serializeBranch(sourceDoc(), nodeId);
  if (!payload) throw new Error(`missing ${nodeId}`);
  return payload;
}

function rawBranch(nodeId = "col"): Record<string, any> {
  return JSON.parse(JSON.stringify(branchPayload(nodeId))) as Record<string, any>;
}

function expectInvalid(
  raw: unknown,
  pattern: RegExp,
  options?: BranchValidationOptions,
): void {
  const result = validateBranchPayload(raw, options);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toMatch(pattern);
}

function newBranchNodes(): Record<"branch" | "x" | "y", LayoutNode> {
  return {
    branch: {
      kind: "pipe",
      id: "branch",
      flowAxis: "y",
      label: "Branch",
      children: ["x", "y"],
    },
    x: { kind: "pane", id: "x", title: "X" },
    y: { kind: "pane", id: "y", title: "Y" },
  };
}

function insertBranch(
  overrides: {
    parentId?: string;
    index?: number;
    rootId?: string;
    nodes?: unknown;
  } = {},
): LayoutCommand {
  return {
    type: "insert-branch",
    parentId: overrides.parentId ?? "p1",
    index: overrides.index ?? 0,
    rootId: overrides.rootId ?? "branch",
    nodes: ("nodes" in overrides ? overrides.nodes : newBranchNodes()) as Record<
    string,
    LayoutNode
  >,
  };
}

describe("branch payload serialization", () => {
  test("pane branch preserves pane fields and excludes document state", () => {
    const doc = sourceDoc();
    const payload = serializeBranch(doc, "a");
    expect(payload).not.toBeNull();
    expect(payload!).toEqual({
      format: BRANCH_FORMAT,
      version: BRANCH_VERSION,
      layoutVersion: LAYOUT_VERSION,
      rootKind: "pane",
      rootId: "a",
      nodes: {
        a: {
          kind: "pane",
          id: "a",
          title: "A",
          paneType: "code",
          minWidth: 80,
          minHeight: 60,
          size: 200,
          crossSize: "300px",
        },
      },
    });
    expect(payload!.version).toBe(1);
    expect(payload!.layoutVersion).toBe("0.1.0");
    expect(payload!).not.toHaveProperty("layers");
    expect(payload!).not.toHaveProperty("ui");
    expect(payload!).not.toHaveProperty("resizeMode");
    expect(payload!.nodes).not.toHaveProperty("b");
    const text = JSON.stringify(payload);
    expect(text).not.toContain('"layers"');
    expect(text).not.toContain('"ui"');
    expect(text).not.toContain('"theme"');
    expect(text).not.toContain('"resizeMode"');
    expect(serializeBranch(doc, "ghost")).toBeNull();
  });

  test("nested pipe branch preserves traits/size/crossSize and deep-copies children", () => {
    const doc = sourceDoc();
    const payload = serializeBranch(doc, "col")!;
    expect(Object.keys(payload.nodes)).toEqual(["a", "b", "col"]);
    expect(payload.rootKind).toBe("pipe");
    expect(payload.nodes.col).toEqual({
      kind: "pipe",
      id: "col",
      flowAxis: "y",
      children: ["a", "b"],
      flow: "tabs",
      size: 260,
      crossSize: "fit",
      minSize: 100,
      label: "Editors",
      color: "teal",
      gap: 12,
      stripPosition: "left",
      maxLength: "80%",
      defaultLength: "fit",
      minLength: "120px",
      newPaneType: "code",
    });
    expect(payload.nodes).not.toHaveProperty("c");
    expect(payload.nodes).not.toHaveProperty("other");

    const text = JSON.stringify(payload);
    (payload.nodes.col as Pipe).children.push("mutated");
    expect((doc.nodes.col as Pipe).children).toEqual(["a", "b"]);

    const parsed = parseBranchPayload(text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload).toEqual({
        ...payload,
        nodes: { ...payload.nodes, col: { ...(payload.nodes.col as Pipe), children: ["a", "b"] } },
      });
    }
  });

  test("LayoutDoc serialization roundtrip with ui stays valid", () => {
    const doc = sourceDoc();
    const text = serialize(doc);
    expect(JSON.parse(text).ui).toEqual({ theme: "warm", flush: true });
    expect(validate(JSON.parse(text)).ok).toBe(true);
    const restored = deserialize(text);
    expect(restored.errors).toEqual([]);
    expect(restored.doc.ui).toEqual({ theme: "warm", flush: true });
    expect(serialize(restored.doc)).toBe(text);
    expect(validate(restored.doc).ok).toBe(true);
  });
});

describe("branch payload validation", () => {
  test("parse rejects non-strings, malformed JSON and oversized text", () => {
    expect(parseBranchPayload("{broken").ok).toBe(false);
    const broken = parseBranchPayload("{broken");
    if (!broken.ok) expect(broken.error).toMatch(/JSON/);
    const notString = parseBranchPayload(42 as unknown as string);
    expect(notString.ok).toBe(false);
    if (!notString.ok) expect(notString.error).toMatch(/string/);

    const text = JSON.stringify(branchPayload());
    const tooLarge = parseBranchPayload(text, { maxBytes: 16 });
    expect(tooLarge.ok).toBe(false);
    if (!tooLarge.ok) expect(tooLarge.error).toMatch(/too large|maxBytes/);
    expect(parseBranchPayload(text, { maxBytes: text.length * 4 }).ok).toBe(true);
    expect(DEFAULT_BRANCH_MAX_BYTES).toBe(1024 * 1024);
    expect(DEFAULT_BRANCH_MAX_NODES).toBe(2000);
    expect(DEFAULT_BRANCH_MAX_DEPTH).toBe(128);
  });

  test("rejects wrong envelope fields and unknown/top-level global fields", () => {
    expectInvalid(null, /object/);
    expectInvalid([], /object/);

    const format = rawBranch();
    format.format = "niri-layout/other";
    expectInvalid(format, /format/);

    const version = rawBranch();
    version.version = 2;
    expectInvalid(version, /version/);

    const layoutVersion = rawBranch();
    layoutVersion.layoutVersion = "9.9.9";
    expectInvalid(layoutVersion, /layoutVersion/);

    const rootKind = rawBranch();
    rootKind.rootKind = "widget";
    expectInvalid(rootKind, /rootKind/);

    const mismatch = rawBranch();
    mismatch.rootKind = "pane";
    expectInvalid(mismatch, /rootKind/);

    const extra = rawBranch();
    extra.extra = true;
    expectInvalid(extra, /extra.*unknown field/);

    const layers = rawBranch();
    layers.layers = [];
    expectInvalid(layers, /layers/);

    const ui = rawBranch();
    ui.ui = { theme: "day" };
    expectInvalid(ui, /ui/);

    const global = rawBranch();
    global.resizeMode = "resize";
    expectInvalid(global, /resizeMode/);

    const emptyNodes = rawBranch();
    emptyNodes.nodes = {};
    expectInvalid(emptyNodes, /at least one node/);

    const unknownRoot = rawBranch();
    unknownRoot.rootId = "ghost";
    expectInvalid(unknownRoot, /unknown node/);
  });

  test("rejects unknown node fields, global fields and invalid field values", () => {
    const unknownPane = rawBranch();
    unknownPane.nodes.a.bogus = 1;
    expectInvalid(unknownPane, /bogus.*unknown field/);

    const globalPane = rawBranch();
    globalPane.nodes.a.resizeMode = "resize";
    expectInvalid(globalPane, /global document property/);

    const uiPane = rawBranch();
    uiPane.nodes.a.ui = { theme: "day" };
    expectInvalid(uiPane, /global document property/);

    const layerPipe = rawBranch();
    layerPipe.nodes.col.visible = false;
    expectInvalid(layerPipe, /visible.*unknown field/);

    const badSize = rawBranch();
    badSize.nodes.a.size = -1;
    expectInvalid(badSize, /size/);

    const badTitle = rawBranch();
    badTitle.nodes.a.title = 7;
    expectInvalid(badTitle, /title/);

    const badLabel = rawBranch();
    badLabel.nodes.col.label = "";
    expectInvalid(badLabel, /label/);

    const missingLabel = rawBranch();
    delete missingLabel.nodes.col.label;
    expectInvalid(missingLabel, /label/);

    const badAxis = rawBranch();
    badAxis.nodes.col.flowAxis = "z";
    expectInvalid(badAxis, /flowAxis/);

    const badId = rawBranch();
    badId.nodes.a.id = "other";
    expectInvalid(badId, /id/);

    const undefinedValue = rawBranch();
    undefinedValue.nodes.a.title = undefined;
    expectInvalid(undefinedValue, /JSON value/);
  });

  test("rejects dangling, duplicate, cyclic, shared and unreachable references", () => {
    const dangling = rawBranch();
    dangling.nodes.col.children.push("ghost");
    expectInvalid(dangling, /unknown node ghost/);

    const duplicateChild = rawBranch();
    duplicateChild.nodes.col.children.push("a");
    expectInvalid(duplicateChild, /duplicate child a/);

    const rootCycle = rawBranch();
    rootCycle.nodes.col.children.push("col");
    expectInvalid(rootCycle, /cycle|parent/);

    const nonRootCycle = rawBranch("root");
    nonRootCycle.nodes.col.children.push("other");
    expectInvalid(nonRootCycle, /multiple parents|cycle/);

    const sharedChild = rawBranch("root");
    sharedChild.nodes.other.children.push("a");
    expectInvalid(sharedChild, /multiple parents/);

    const unreachable = rawBranch();
    unreachable.nodes.ghost = { kind: "pane", id: "ghost" };
    expectInvalid(unreachable, /not reachable/);
  });

  test("rejects prototype pollution keys", () => {
    const text = JSON.stringify(branchPayload("a"));
    const topPolluted = JSON.parse(
      text.replace("{", '{"__proto__":{"polluted":true},'),
    ) as unknown;
    expectInvalid(topPolluted, /forbidden key/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const nodePolluted = JSON.parse(
      text.replace('"a":{"kind"', '"a":{"__proto__":{"polluted":true},"kind"'),
    ) as unknown;
    expectInvalid(nodePolluted, /forbidden key/);

    const constructorPolluted = JSON.parse(
      text.replace("{", '{"constructor":{"prototype":{"polluted":true}},'),
    ) as unknown;
    expectInvalid(constructorPolluted, /forbidden key/);

    const mapPolluted = JSON.parse(
      text.replace(
        '"nodes":{',
        '"nodes":{"__proto__":{"kind":"pane","id":"evil"},',
      ),
    ) as unknown;
    expectInvalid(mapPolluted, /forbidden key/);

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test("enforces maxNodes and maxDepth limits", () => {
    const raw = rawBranch();
    expectInvalid(raw, /maxNodes/, { maxNodes: 2 });
    expectInvalid(raw, /maxDepth/, { maxDepth: 1 });
    const parsed = parseBranchPayload(JSON.stringify(raw), { maxNodes: 2 });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toMatch(/maxNodes/);
    expect(validateBranchPayload(raw, { maxNodes: 3, maxDepth: 2 }).ok).toBe(true);
  });
});

describe("branch remap and import plan", () => {
  test("remapBranchIds avoids existing ids deterministically and rewrites children", () => {
    const target = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "import-pipe-1",
            flowAxis: "x",
            label: "niri",
            children: [
              {
                kind: "pipe",
                id: "import-pipe-2",
                flowAxis: "y",
                label: "Existing",
                children: [{ kind: "pane", id: "import-pane-1", title: "E" }],
              },
            ],
          },
        },
      ],
    });
    const payload = branchPayload("col");
    const snapshot = JSON.stringify(payload);
    const remapped = remapBranchIds(target, payload);
    expect(remapped.rootId).toBe("import-pipe-3");
    expect(remapped.focusPaneId).toBe("import-pane-2");
    expect(Object.keys(remapped.nodes)).toEqual([
      "import-pipe-3",
      "import-pane-2",
      "import-pane-3",
    ]);
    const remappedRoot = remapped.nodes["import-pipe-3"] as Pipe;
    expect(remappedRoot.id).toBe("import-pipe-3");
    expect(remappedRoot.children).toEqual(["import-pane-2", "import-pane-3"]);
    expect(remappedRoot).toEqual({
      ...(payload.nodes.col as Pipe),
      id: "import-pipe-3",
      children: ["import-pane-2", "import-pane-3"],
    });
    expect(remapped.nodes["import-pane-2"]).toEqual({
      ...(payload.nodes.a as Pane),
      id: "import-pane-2",
    });
    expect(remapped.nodes["import-pane-3"]).toEqual({
      ...(payload.nodes.b as Pane),
      id: "import-pane-3",
    });
    for (const id of Object.keys(remapped.nodes)) {
      expect(target.nodes[id]).toBeUndefined();
    }
    expect(JSON.stringify(payload)).toBe(snapshot);
    expect(remapBranchIds(target, payload)).toEqual(remapped);

    const panePayload = branchPayload("a");
    const paneRemapped = remapBranchIds(target, panePayload);
    expect(paneRemapped.rootId).toBe("import-pane-2");
    expect(paneRemapped.focusPaneId).toBe("import-pane-2");
    expect(Object.keys(paneRemapped.nodes)).toEqual(["import-pane-2"]);
    expect(paneRemapped.nodes["import-pane-2"]).toEqual({
      ...(panePayload.nodes.a as Pane),
      id: "import-pane-2",
    });
  });

  test("remapBranchIds and planBranchImport honor reservedIds iterables", () => {
    const target = targetDoc();
    const payload = branchPayload("col");
    const reserved = new Set([
      "import-pipe-1",
      "import-pipe-2",
      "import-pane-1",
    ]);
    const remapped = remapBranchIds(target, payload, { reservedIds: reserved });
    expect(remapped.rootId).toBe("import-pipe-3");
    expect(remapped.focusPaneId).toBe("import-pane-2");
    expect(Object.keys(remapped.nodes)).toEqual([
      "import-pipe-3",
      "import-pane-2",
      "import-pane-3",
    ]);
    for (const id of Object.keys(remapped.nodes)) {
      expect(reserved.has(id)).toBe(false);
      expect(target.nodes[id]).toBeUndefined();
    }
    // An arbitrary iterable (not just a Set) works as well.
    const fromArray = remapBranchIds(target, payload, {
      reservedIds: ["import-pipe-1", "import-pane-1"],
    });
    expect(fromArray.rootId).toBe("import-pipe-2");
    expect(fromArray.focusPaneId).toBe("import-pane-2");

    const plan = planBranchImport(target, payload, {
      parentId: "root",
      reservedIds: reserved,
    });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.rootId).toBe("import-pipe-3");
    expect(plan.focusPaneId).toBe("import-pane-2");
    const history = createHistory(target);
    expect(history.applyBatch(plan.commands)).toBe(true);
    expect(validate(history.doc).ok).toBe(true);
    for (const id of Object.keys((plan.commands[0] as { nodes: Record<string, LayoutNode> }).nodes)) {
      expect(reserved.has(id)).toBe(false);
    }
  });

  test("planBranchImport plans commands and history batch undo/redo is exact", () => {
    const target = sourceDoc();
    const payload = branchPayload("col");
    const plan = planBranchImport(target, payload, { parentId: "other", index: 0 });
    expect(plan).not.toBeNull();
    if (!plan) return;
    expect(plan.rootId).toBe("import-pipe-1");
    expect(plan.focusPaneId).toBe("import-pane-1");
    expect(plan.commands.map((command) => command.type)).toEqual([
      "insert-branch",
      "focus-pane",
    ]);
    const insert = plan.commands[0]!;
    expect(insert.type).toBe("insert-branch");
    if (insert.type !== "insert-branch") return;
    expect(insert.parentId).toBe("other");
    expect(insert.index).toBe(0);
    expect(validateCommand(target, insert)).toBeNull();
    expect(describeCommand(insert)).toContain("insert-branch");
    expect(isHistoryNeutralCommand(insert)).toBe(false);

    const history = createHistory(target);
    expect(history.applyBatch(plan.commands)).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(validate(history.doc).ok).toBe(true);
    expect(history.doc).not.toBe(target);
    expect((history.doc.nodes.other as Pipe).children).toEqual([plan.rootId, "c"]);
    expect(history.doc.layers[0]!.activePaneId).toBe(plan.focusPaneId);
    expect(history.doc.activeLayerId).toBe("L");
    const inserted = history.doc.nodes[plan.rootId] as Pipe;
    expect(inserted.children).toEqual(["import-pane-1", "import-pane-2"]);
    expect(history.doc.nodes["import-pane-1"]).toMatchObject({
      kind: "pane",
      id: "import-pane-1",
      title: "A",
      paneType: "code",
    });
    expect(history.doc.nodes["import-pane-2"]).toMatchObject({
      kind: "pane",
      id: "import-pane-2",
      title: "B",
      paneType: "shell",
    });
    const appliedText = serialize(history.doc);

    // Original document is untouched.
    expect((target.nodes.other as Pipe).children).toEqual(["c"]);
    expect(target.nodes["import-pipe-1"]).toBeUndefined();

    expect(history.applyBatch(plan.commands)).toBe(false);
    expect(history.entries).toHaveLength(1);

    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(target);
    expect(history.canRedo).toBe(true);
    expect(history.redo()).toBe(true);
    expect(serialize(history.doc)).toBe(appliedText);
    expect((history.doc.nodes.other as Pipe).children).toEqual([plan.rootId, "c"]);
    expect(history.doc.layers[0]!.activePaneId).toBe(plan.focusPaneId);
    expect(history.doc.nodes["import-pane-1"]).toMatchObject({ id: "import-pane-1", title: "A" });
  });

  test("planBranchImport handles pane roots, empty pipes, clamping and invalid targets", () => {
    const target = targetDoc();
    const panePlan = planBranchImport(target, branchPayload("a"), {
      parentId: "root",
      index: 1,
    });
    expect(panePlan).not.toBeNull();
    if (!panePlan) return;
    expect(panePlan.rootId).toBe("import-pane-1");
    expect(panePlan.focusPaneId).toBe(panePlan.rootId);
    expect(panePlan.commands.map((command) => command.type)).toEqual([
      "insert-branch",
      "focus-pane",
    ]);
    const paneHistory = createHistory(target);
    expect(paneHistory.applyBatch(panePlan.commands)).toBe(true);
    expect((paneHistory.doc.nodes.root as Pipe).children).toEqual([
      "p1",
      panePlan.rootId,
      "p2",
    ]);
    expect(paneHistory.doc.layers[0]!.activePaneId).toBe("import-pane-1");

    const emptySource = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pipe", id: "empty", flowAxis: "y", label: "Empty", children: [] },
            ],
          },
        },
      ],
    });
    const emptyPayload = serializeBranch(emptySource, "empty")!;
    const emptyPlan = planBranchImport(target, emptyPayload, {
      parentId: "p2",
      index: 99,
    });
    expect(emptyPlan).not.toBeNull();
    if (!emptyPlan) return;
    expect(emptyPlan.focusPaneId).toBeNull();
    expect(emptyPlan.commands.map((command) => command.type)).toEqual(["insert-branch"]);
    const emptyInsert = emptyPlan.commands[0]!;
    if (emptyInsert.type !== "insert-branch") return;
    expect(emptyInsert.index).toBe((target.nodes.p2 as Pipe).children.length);
    expect(validateCommand(target, emptyInsert)).toBeNull();

    const lowPlan = planBranchImport(target, emptyPayload, { parentId: "p2", index: -4 });
    expect(lowPlan).not.toBeNull();
    if (lowPlan) {
      const lowInsert = lowPlan.commands[0]!;
      expect(lowInsert.type === "insert-branch" ? lowInsert.index : -1).toBe(0);
    }
    const defaultPlan = planBranchImport(target, emptyPayload, { parentId: "p2" });
    expect(defaultPlan).not.toBeNull();
    if (defaultPlan) {
      const defaultInsert = defaultPlan.commands[0]!;
      expect(defaultInsert.type === "insert-branch" ? defaultInsert.index : -1).toBe(1);
    }

    expect(planBranchImport(target, branchPayload("a"), { parentId: "a" })).toBeNull();
    expect(planBranchImport(target, branchPayload("a"), { parentId: "ghost" })).toBeNull();
    const badPayload = { ...branchPayload("a"), format: "bad" } as unknown as BranchPayload;
    expect(planBranchImport(target, badPayload, { parentId: "p1" })).toBeNull();
  });
});

describe("insert-branch command", () => {
  test("validates and inserts at index boundaries", () => {
    const doc = targetDoc();
    const start = insertBranch({ index: 0 });
    expect(validateCommand(doc, start)).toBeNull();
    const applied = applyCommand(doc, start);
    expect(applied).not.toBe(doc);
    expect(validate(applied).ok).toBe(true);
    expect((applied.nodes.p1 as Pipe).children).toEqual(["branch", "a", "b"]);
    expect(applied.nodes.branch).toEqual(newBranchNodes().branch);
    expect(applied.nodes.x).toEqual(newBranchNodes().x);
    expect(applied.nodes.y).toEqual(newBranchNodes().y);
    expect((doc.nodes.p1 as Pipe).children).toEqual(["a", "b"]);
    expect(doc.nodes.branch).toBeUndefined();

    const end = insertBranch({ index: 2 });
    expect(validateCommand(doc, end)).toBeNull();
    const appliedEnd = applyCommand(doc, end);
    expect((appliedEnd.nodes.p1 as Pipe).children).toEqual(["a", "b", "branch"]);

    const focusTemplate = createLayout({
      ui: { theme: "night" },
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [{ kind: "pipe", id: "empty", flowAxis: "y", label: "Empty", children: [] }],
          },
        },
      ],
    });
    const insertedIntoEmpty = applyCommand(
      focusTemplate,
      insertBranch({ parentId: "empty", index: 0 }),
    );
    expect(insertedIntoEmpty.ui).toBe(focusTemplate.ui);
    expect(insertedIntoEmpty.layers[0]!.activePaneId).toBe("x");
    expect(validate(insertedIntoEmpty).ok).toBe(true);
  });

  test("rejects invalid commands and returns the same document reference", () => {
    const doc = targetDoc();
    const collisionNodes: Record<string, LayoutNode> = {
      a: { kind: "pane", id: "a" },
    };
    const duplicateNodes: Record<string, LayoutNode> = {
      branch: { ...(newBranchNodes().branch as Pipe), children: ["x", "x"] },
      x: newBranchNodes().x,
    };
    const danglingNodes: Record<string, LayoutNode> = {
      branch: { ...(newBranchNodes().branch as Pipe), children: ["x", "ghost"] },
      x: newBranchNodes().x,
    };
    const cycleNodes: Record<string, LayoutNode> = {
      branch: { ...(newBranchNodes().branch as Pipe), children: ["branch"] },
    };
    const badFieldNodes: Record<string, LayoutNode> = {
      branch: { ...(newBranchNodes().branch as Pipe), children: ["x"] },
      x: { ...(newBranchNodes().x as Pane), bogus: true } as unknown as LayoutNode,
    };
    const missingLabelNodes: Record<string, LayoutNode> = {
      branch: { kind: "pipe", id: "branch", flowAxis: "y", children: ["x"] },
      x: newBranchNodes().x,
    };

    const cases: Array<[string, LayoutCommand]> = [
      ["unknown parent", insertBranch({ parentId: "ghost" })],
      ["pane parent", insertBranch({ parentId: "a" })],
      ["negative index", insertBranch({ index: -1 })],
      ["out of range index", insertBranch({ index: 3 })],
      ["fractional index", insertBranch({ index: 0.5 })],
      ["nan index", insertBranch({ index: Number.NaN })],
      ["missing root", insertBranch({ rootId: "ghost" })],
      ["node id collision", insertBranch({ rootId: "a", nodes: collisionNodes })],
      ["duplicate child", insertBranch({ nodes: duplicateNodes })],
      ["dangling child", insertBranch({ nodes: danglingNodes })],
      ["cycle", insertBranch({ nodes: cycleNodes })],
      ["unknown node field", insertBranch({ nodes: badFieldNodes })],
      ["missing pipe label", insertBranch({ nodes: missingLabelNodes })],
      ["nodes array", insertBranch({ nodes: [] })],
      ["nodes null", insertBranch({ nodes: null })],
      ["nodes undefined", insertBranch({ nodes: undefined })],
    ];
    for (const [label, command] of cases) {
      const reason = validateCommand(doc, command);
      expect(reason, label).not.toBeNull();
      if (reason) expect(reason, label).toContain("insert-branch");
      expect(applyCommand(doc, command), label).toBe(doc);
    }

    const once = applyCommand(doc, insertBranch({ index: 0 }));
    expect(once).not.toBe(doc);
    expect(applyCommand(once, insertBranch({ index: 0 }))).toBe(once);
  });

  test("insert-branch participates in undo/redo history with exact ids", () => {
    const doc = targetDoc();
    const command = insertBranch({ index: 1 });
    expect(isHistoryNeutralCommand(command)).toBe(false);
    const history = createHistory(doc);
    expect(history.apply(command)).toBe(true);
    expect(history.entries).toHaveLength(1);
    expect(describeCommand(command)).toContain("branch");
    const appliedText = serialize(history.doc);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "branch", "b"]);
    expect((history.doc.nodes.branch as Pipe).children).toEqual(["x", "y"]);

    expect(history.undo()).toBe(true);
    expect(history.doc).toBe(doc);
    expect(history.doc.nodes.branch).toBeUndefined();

    expect(history.redo()).toBe(true);
    expect(serialize(history.doc)).toBe(appliedText);
    expect((history.doc.nodes.p1 as Pipe).children).toEqual(["a", "branch", "b"]);
    expect((history.doc.nodes.branch as Pipe).children).toEqual(["x", "y"]);
  });
});
