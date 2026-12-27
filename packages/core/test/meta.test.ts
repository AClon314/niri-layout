import { describe, expect, test } from "bun:test";
import {
  DEFAULT_PANE_CLOSEABLE,
  DEFAULT_PIPE_UNGROUPABLE,
  applyCommand,
  closePipeChildrenCommands,
  createHistory,
  createLayout,
  createPane,
  createPipe,
  createStack,
  describeCommand,
  isHiddenCommand,
  isHiddenId,
  parseBranchPayload,
  planBranchImport,
  preserveHiddenEntities,
  remapBranchIds,
  repair,
  resolvePaneCloseable,
  resolvePipeUngroupable,
  serialize,
  serializeBranch,
  stripHiddenFromDoc,
  validate,
  validateBranchPayload,
  validateCommand,
  type LayoutDoc,
  type Pane,
  type Pipe,
  type StackNode,
} from "../src/index.ts";

function protectedDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "layer1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            {
              kind: "pipe",
              id: "locked",
              flowAxis: "y",
              label: "Locked",
              ungroupable: false,
              children: [
                { id: "lp1", title: "Locked 1" },
                { id: "lp2", title: "Locked 2" },
              ],
            },
            {
              kind: "pipe",
              id: "normal",
              flowAxis: "y",
              label: "Normal",
              children: [
                { id: "np1", title: "Normal 1" },
                { id: "np2", title: "Pinned", closeable: false },
              ],
            },
            { id: "p3", title: "Free" },
            { id: "p4", title: "Fixed", closeable: false },
          ],
        },
      },
    ],
  });
}

describe("Pipe.ungroupable", () => {
  test("defaults, resolver, createPipe, validate, serialize and repair", () => {
    expect(DEFAULT_PIPE_UNGROUPABLE).toBe(true);
    expect(resolvePipeUngroupable(undefined)).toBe(true);
    expect(resolvePipeUngroupable(null)).toBe(true);
    expect(resolvePipeUngroupable({})).toBe(true);
    expect(resolvePipeUngroupable({ ungroupable: true })).toBe(true);
    expect(resolvePipeUngroupable({ ungroupable: false })).toBe(false);

    const omitted = createPipe({ id: "g1", flowAxis: "x", ungroupable: true });
    expect("ungroupable" in omitted).toBe(false);
    expect(resolvePipeUngroupable(omitted)).toBe(true);

    const locked = createPipe({ id: "g2", flowAxis: "x", ungroupable: false });
    expect(locked.ungroupable).toBe(false);
    expect(resolvePipeUngroupable(locked)).toBe(false);

    const invalid = createPipe({ id: "g3", flowAxis: "x", ungroupable: "no" as never });
    expect("ungroupable" in invalid).toBe(false);

    const doc = protectedDoc();
    expect(validate(doc).ok).toBe(true);
    expect((doc.nodes.locked as Pipe).ungroupable).toBe(false);
    expect("ungroupable" in (doc.nodes.normal as Pipe)).toBe(false);

    // Explicit `true` is valid in schema validate, but omitted on serialize/repair.
    const rawTrue = JSON.parse(serialize(doc)) as Record<string, any>;
    rawTrue.nodes.normal.ungroupable = true;
    expect(validate(rawTrue).ok).toBe(true);
    const repairedTrue = repair(rawTrue);
    expect("ungroupable" in (repairedTrue.nodes.normal as Pipe)).toBe(false);
    expect((repairedTrue.nodes.locked as Pipe).ungroupable).toBe(false);

    const serializedDirect = JSON.parse(serialize(rawTrue as LayoutDoc)) as Record<string, any>;
    expect("ungroupable" in serializedDirect.nodes.normal).toBe(false);
    expect(serializedDirect.nodes.locked.ungroupable).toBe(false);

    // Non-boolean rejected by validate and stripped by repair.
    const rawBad = JSON.parse(serialize(doc)) as Record<string, any>;
    rawBad.nodes.locked.ungroupable = "false";
    const badRes = validate(rawBad);
    expect(badRes.ok).toBe(false);
    expect(badRes.errors.join("\n")).toContain("nodes.locked.ungroupable: expected boolean");
    expect("ungroupable" in (repair(rawBad).nodes.locked as Pipe)).toBe(false);
  });

  test("blocks dissolve-pipe, remove-pipe, moving children out, wrap-pane, group-panes; allows in-pipe reorder", () => {
    const doc = protectedDoc();

    expect(validateCommand(doc, { type: "dissolve-pipe", pipeId: "locked" })).toBe(
      "dissolve-pipe: pipe is not ungroupable",
    );
    expect(applyCommand(doc, { type: "dissolve-pipe", pipeId: "locked" })).toBe(doc);

    expect(validateCommand(doc, { type: "remove-pipe", pipeId: "locked" })).toBe(
      "remove-pipe: pipe is not ungroupable",
    );
    expect(applyCommand(doc, { type: "remove-pipe", pipeId: "locked" })).toBe(doc);

    // Moving child out to another pipe is blocked.
    expect(
      validateCommand(doc, { type: "move-pane", paneId: "lp1", parentId: "root", index: 0 }),
    ).toBe("move-pane: source pipe does not allow moving children out");
    expect(
      applyCommand(doc, { type: "move-pane", paneId: "lp1", parentId: "root", index: 0 }),
    ).toBe(doc);

    // Reordering inside the SAME ungroupable:false pipe IS allowed.
    expect(
      validateCommand(doc, { type: "move-pane", paneId: "lp1", parentId: "locked", index: 1 }),
    ).toBeNull();
    const reordered = applyCommand(doc, {
      type: "move-pane",
      paneId: "lp1",
      parentId: "locked",
      index: 1,
    });
    expect((reordered.nodes.locked as Pipe).children).toEqual(["lp2", "lp1"]);

    // wrap-pane out of an ungroupable:false pipe is blocked.
    expect(
      validateCommand(doc, {
        type: "wrap-pane",
        paneId: "lp1",
        pipe: createPipe({ id: "wrap1", flowAxis: "x" }),
        parentId: "root",
      }),
    ).toBe("wrap-pane: source pipe does not allow moving children out");
    expect(
      applyCommand(doc, {
        type: "wrap-pane",
        paneId: "lp1",
        pipe: createPipe({ id: "wrap1", flowAxis: "x" }),
        parentId: "root",
      }),
    ).toBe(doc);

    // group-panes with any pane from an ungroupable:false pipe is blocked.
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["lp1", "p3"],
        pipe: createPipe({ id: "grp1", flowAxis: "y" }),
        parentId: "root",
      }),
    ).toBe("group-panes: source pipe does not allow moving children out");
    expect(
      applyCommand(doc, {
        type: "group-panes",
        paneIds: ["lp1", "p3"],
        pipe: createPipe({ id: "grp1", flowAxis: "y" }),
        parentId: "root",
      }),
    ).toBe(doc);

    // Removing a closeable pane from a 2-child ungroupable:false pipe keeps the pipe intact (no auto-ungroup).
    const afterRemove = applyCommand(doc, { type: "remove-pane", paneId: "lp1" });
    expect(afterRemove.nodes.locked).toBeDefined();
    expect((afterRemove.nodes.locked as Pipe).children).toEqual(["lp2"]);
    expect(validate(afterRemove).ok).toBe(true);
  });

  test("move-pipe respects parent ungroupable (blocks out, allows same-pipe reorder and moving whole locked pipe)", () => {
    const doc = createLayout({
      layers: [
        {
          id: "layer1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "lockedOuter",
                flowAxis: "y",
                ungroupable: false,
                children: [
                  {
                    kind: "pipe",
                    id: "childPipeA",
                    flowAxis: "x",
                    children: [{ id: "a1" }],
                  },
                  {
                    kind: "pipe",
                    id: "childPipeB",
                    flowAxis: "x",
                    children: [{ id: "b1" }],
                  },
                ],
              },
              { id: "other" },
            ],
          },
        },
      ],
    });

    // Moving childPipeA out of lockedOuter is rejected.
    expect(
      validateCommand(doc, { type: "move-pipe", pipeId: "childPipeA", parentId: "root" }),
    ).toBe("move-pipe: source pipe does not allow moving children out");

    // Reordering childPipeA inside lockedOuter is allowed.
    expect(
      validateCommand(doc, {
        type: "move-pipe",
        pipeId: "childPipeA",
        parentId: "lockedOuter",
        index: 1,
      }),
    ).toBeNull();
    const reordered = applyCommand(doc, {
      type: "move-pipe",
      pipeId: "childPipeA",
      parentId: "lockedOuter",
      index: 1,
    });
    expect((reordered.nodes.lockedOuter as Pipe).children).toEqual(["childPipeB", "childPipeA"]);

    // Moving lockedOuter itself within root (root is ungroupable) is allowed.
    const movedWhole = applyCommand(doc, {
      type: "move-pipe",
      pipeId: "lockedOuter",
      parentId: "root",
      index: 1,
    });
    expect((movedWhole.nodes.root as Pipe).children).toEqual(["other", "lockedOuter"]);
  });

  test("set-pipe-traits toggles ungroupable, rejects inherit and invalid values, and round-trips through branch protocol", () => {
    const doc = protectedDoc();

    // Reject inherit on non-inherited property.
    expect(
      validateCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "locked",
        patches: [{ trait: "ungroupable", inherit: true } as never],
      }),
    ).toBe("set-pipe-traits: ungroupable cannot inherit");

    // Reject invalid value.
    expect(
      validateCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "locked",
        patches: [{ trait: "ungroupable", value: "no" as never }],
      }),
    ).toBe("set-pipe-traits: ungroupable must be boolean or null");

    // No-op returns exact same doc reference.
    expect(
      applyCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "locked",
        patches: [{ trait: "ungroupable", value: false }],
      }),
    ).toBe(doc);
    expect(
      applyCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "normal",
        patches: [{ trait: "ungroupable", value: true }],
      }),
    ).toBe(doc);
    expect(
      applyCommand(doc, {
        type: "set-pipe-traits",
        pipeId: "normal",
        patches: [{ trait: "ungroupable", value: null }],
      }),
    ).toBe(doc);

    // Toggle false -> true (deletes field), then null resets.
    const unlocked = applyCommand(doc, {
      type: "set-pipe-traits",
      pipeId: "locked",
      patches: [{ trait: "ungroupable", value: true }],
    });
    expect("ungroupable" in (unlocked.nodes.locked as Pipe)).toBe(false);
    expect(validateCommand(unlocked, { type: "dissolve-pipe", pipeId: "locked" })).toBeNull();

    const relocked = applyCommand(unlocked, {
      type: "set-pipe-traits",
      pipeId: "locked",
      patches: [{ trait: "ungroupable", value: false }],
    });
    expect((relocked.nodes.locked as Pipe).ungroupable).toBe(false);

    const resetViaNull = applyCommand(relocked, {
      type: "set-pipe-traits",
      pipeId: "locked",
      patches: [{ trait: "ungroupable", value: null }],
    });
    expect("ungroupable" in (resetViaNull.nodes.locked as Pipe)).toBe(false);

    // Branch round-trip preserves ungroupable: false and rejects invalid values.
    const payload = serializeBranch(doc, "locked")!;
    expect((payload.nodes.locked as Pipe).ungroupable).toBe(false);
    const parsed = parseBranchPayload(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect((parsed.payload.nodes.locked as Pipe).ungroupable).toBe(false);
      const remapped = remapBranchIds(doc, parsed.payload);
      expect((remapped.nodes[remapped.rootId] as Pipe).ungroupable).toBe(false);
      const plan = planBranchImport(doc, parsed.payload, { parentId: "root" })!;
      const imported = applyCommand(doc, plan.commands[0]!);
      expect((imported.nodes[plan.rootId] as Pipe).ungroupable).toBe(false);
    }

    const badPayload = JSON.parse(JSON.stringify(payload)) as Record<string, any>;
    badPayload.nodes.locked.ungroupable = 123;
    expect(validateBranchPayload(badPayload).ok).toBe(false);
  });
});

describe("Pane.closeable", () => {
  test("defaults, resolver, createPane, validate, serialize, repair and branch round-trip", () => {
    expect(DEFAULT_PANE_CLOSEABLE).toBe(true);
    expect(resolvePaneCloseable(undefined)).toBe(true);
    expect(resolvePaneCloseable(null)).toBe(true);
    expect(resolvePaneCloseable({})).toBe(true);
    expect(resolvePaneCloseable({ closeable: true })).toBe(true);
    expect(resolvePaneCloseable({ closeable: false })).toBe(false);

    const omitted = createPane({ id: "a", closeable: true });
    expect("closeable" in omitted).toBe(false);
    const locked = createPane({ id: "b", closeable: false });
    expect(locked.closeable).toBe(false);
    const bad = createPane({ id: "c", closeable: "no" as never });
    expect("closeable" in bad).toBe(false);

    const doc = protectedDoc();
    expect((doc.nodes.p4 as Pane).closeable).toBe(false);
    expect("closeable" in (doc.nodes.p3 as Pane)).toBe(false);

    // Explicit `true` accepted by validate, omitted on serialize/repair.
    const rawTrue = JSON.parse(serialize(doc)) as Record<string, any>;
    rawTrue.nodes.p3.closeable = true;
    expect(validate(rawTrue).ok).toBe(true);
    expect("closeable" in (repair(rawTrue).nodes.p3 as Pane)).toBe(false);
    const serializedDirect = JSON.parse(serialize(rawTrue as LayoutDoc)) as Record<string, any>;
    expect("closeable" in serializedDirect.nodes.p3).toBe(false);
    expect(serializedDirect.nodes.p4.closeable).toBe(false);

    // Non-boolean rejected by validate and dropped by repair.
    const rawBad = JSON.parse(serialize(doc)) as Record<string, any>;
    rawBad.nodes.p4.closeable = null;
    const res = validate(rawBad);
    expect(res.ok).toBe(false);
    expect(res.errors.join("\n")).toContain("nodes.p4.closeable: expected boolean");
    expect("closeable" in (repair(rawBad).nodes.p4 as Pane)).toBe(false);

    // Branch round-trip preserves closeable: false and rejects invalid values.
    const payload = serializeBranch(doc, "p4")!;
    expect((payload.nodes.p4 as Pane).closeable).toBe(false);
    const parsed = parseBranchPayload(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const remapped = remapBranchIds(doc, parsed.payload);
      expect((remapped.nodes[remapped.rootId] as Pane).closeable).toBe(false);
    }
    const badPayload = JSON.parse(JSON.stringify(payload)) as Record<string, any>;
    badPayload.nodes.p4.closeable = "no";
    expect(validateBranchPayload(badPayload).ok).toBe(false);
  });

  test("blocks remove-pane and remove-pipe of ancestor; set-pane-closeable toggles and is undoable; closePipeChildrenCommands skips protected items", () => {
    const doc = protectedDoc();

    // remove-pane blocked on closeable: false.
    expect(validateCommand(doc, { type: "remove-pane", paneId: "p4" })).toBe(
      "remove-pane: pane is not closeable",
    );
    expect(applyCommand(doc, { type: "remove-pane", paneId: "p4" })).toBe(doc);

    // remove-pipe blocked when descendant pane has closeable: false (even if pipe itself is ungroupable).
    expect(validateCommand(doc, { type: "remove-pipe", pipeId: "normal" })).toBe(
      "remove-pipe: pipe contains a non-closeable pane",
    );
    expect(applyCommand(doc, { type: "remove-pipe", pipeId: "normal" })).toBe(doc);

    // closePipeChildrenCommands skips non-closeable panes, ungroupable:false pipes, and pipes containing non-closeable panes.
    const rootClose = closePipeChildrenCommands(doc, "root");
    expect(rootClose).toEqual([{ type: "remove-pane", paneId: "p3" }]);

    const normalClose = closePipeChildrenCommands(doc, "normal");
    expect(normalClose).toEqual([{ type: "remove-pane", paneId: "np1" }]);

    // set-pane-closeable validation, describe, no-op, toggle, undo/redo.
    expect(
      validateCommand(doc, { type: "set-pane-closeable", paneId: "missing", closeable: false }),
    ).toBe("set-pane-closeable: unknown pane missing");
    expect(
      validateCommand(doc, { type: "set-pane-closeable", paneId: "root", closeable: false }),
    ).toBe("set-pane-closeable: unknown pane root");
    expect(
      validateCommand(doc, { type: "set-pane-closeable", paneId: "p3", closeable: "no" as never }),
    ).toBe("set-pane-closeable: closeable must be boolean");
    expect(describeCommand({ type: "set-pane-closeable", paneId: "p3", closeable: false })).toBe(
      "set-pane-closeable p3 false",
    );

    // No-op returns exact same doc reference.
    expect(applyCommand(doc, { type: "set-pane-closeable", paneId: "p3", closeable: true })).toBe(
      doc,
    );
    expect(applyCommand(doc, { type: "set-pane-closeable", paneId: "p4", closeable: false })).toBe(
      doc,
    );

    const history = createHistory(doc);
    expect(history.apply({ type: "set-pane-closeable", paneId: "p4", closeable: true })).toBe(true);
    expect("closeable" in (history.doc.nodes.p4 as Pane)).toBe(false);
    expect(validateCommand(history.doc, { type: "remove-pane", paneId: "p4" })).toBeNull();
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.p4 as Pane).closeable).toBe(false);
    expect(history.redo()).toBe(true);
    expect("closeable" in (history.doc.nodes.p4 as Pane)).toBe(false);
  });
});

describe("_ hidden prefix helpers", () => {
  test("isHiddenId detects leading underscore", () => {
    expect(isHiddenId("_hud")).toBe(true);
    expect(isHiddenId("_")).toBe(true);
    expect(isHiddenId("_pane1")).toBe(true);
    expect(isHiddenId("hud")).toBe(false);
    expect(isHiddenId("a_b")).toBe(false);
    expect(isHiddenId("")).toBe(false);
    expect(isHiddenId(null)).toBe(false);
    expect(isHiddenId(undefined)).toBe(false);
  });

  test("stripHiddenFromDoc returns same ref when clean, strips _ layers/items/overlays/nodes, and guards 0-layer docs", () => {
    const clean = createLayout({
      layers: [
        {
          id: "main",
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ id: "p1" }] },
        },
      ],
    });
    expect(stripHiddenFromDoc(clean)).toBe(clean);

    // Degenerate doc with ONLY _ layers: never produces 0 layers.
    const onlyHidden = createLayout({
      layers: [
        {
          id: "_only",
          root: { kind: "pipe", id: "_r", flowAxis: "x", children: [{ id: "_p" }] },
        },
      ],
    });
    expect(stripHiddenFromDoc(onlyHidden)).toBe(onlyHidden);

    // Rich doc with _ layer, _ stack item, _ Pane.stackId, _ child pane, and non-root pipe emptied by stripping.
    let doc = createLayout({
      layers: [
        {
          id: "main",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [
              { id: "p1" },
              { id: "_ghostPane" },
              {
                kind: "pipe",
                id: "onlyHiddenGroup",
                flowAxis: "y",
                children: [{ id: "_innerHidden" }],
              },
              {
                kind: "stack",
                id: "s1",
                activeItemId: "_sItem",
                items: [
                  {
                    id: "visItem",
                    node: { kind: "pipe", id: "sp1", flowAxis: "x", children: [{ id: "spPane" }] },
                  },
                  {
                    id: "_sItem",
                    node: { kind: "pipe", id: "sp2", flowAxis: "x", children: [{ id: "spHiddenPane" }] },
                  },
                ],
              },
            ],
          },
          activePaneId: "_ghostPane",
        },
        {
          id: "_hud",
          root: {
            kind: "pipe",
            id: "_hudRoot",
            flowAxis: "x",
            children: [{ id: "hudContentPane" }],
          },
          activePaneId: "hudContentPane",
        },
      ],
      activeLayerId: "_hud",
    });

    // Attach a _-prefixed overlay stack to p1.
    doc = applyCommand(doc, {
      type: "insert-stack",
      parentId: "p1",
      stack: createStack("_overlayStack", [{ id: "ovItem", nodeId: "ovPipe" }]),
      nodes: {
        ovPipe: createPipe({ id: "ovPipe", flowAxis: "x", children: ["ovPane"] }),
        ovPane: createPane({ id: "ovPane" }),
      },
    });
    expect((doc.nodes.p1 as Pane).stackId).toBe("_overlayStack");

    const stripped = stripHiddenFromDoc(doc);
    expect(stripped).not.toBe(doc);
    expect(validate(stripped).ok).toBe(true);
    expect(stripped.layers.map((l) => l.id)).toEqual(["main"]);
    expect(stripped.activeLayerId).toBe("main");
    expect(stripped.layers[0]!.activePaneId).toBe("p1");

    // _ layer and its exclusive subtree removed.
    expect(stripped.nodes._hudRoot).toBeUndefined();
    expect(stripped.nodes.hudContentPane).toBeUndefined();

    // _ child pane and emptied non-root pipe removed.
    expect(stripped.nodes._ghostPane).toBeUndefined();
    expect(stripped.nodes._innerHidden).toBeUndefined();
    expect(stripped.nodes.onlyHiddenGroup).toBeUndefined();
    expect((stripped.nodes.r1 as Pipe).children).toEqual(["p1", "s1"]);

    // _ stack item and its exclusive subtree removed, activeItemId repaired.
    const stack = stripped.nodes.s1 as StackNode;
    expect(stack.items.map((item) => item.id)).toEqual(["visItem"]);
    expect(stack.activeItemId).toBe("visItem");
    expect(stripped.nodes.sp2).toBeUndefined();
    expect(stripped.nodes.spHiddenPane).toBeUndefined();

    // _ Pane.stackId cleared and overlay subtree removed.
    expect((stripped.nodes.p1 as Pane).stackId).toBeUndefined();
    expect(stripped.nodes._overlayStack).toBeUndefined();
    expect(stripped.nodes.ovPipe).toBeUndefined();
    expect(stripped.nodes.ovPane).toBeUndefined();
  });

  test("preserveHiddenEntities preserves _ layers at relative z-position and _ children/items/overlays", () => {
    const cleanTarget = createLayout({
      layers: [
        { id: "l1", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ id: "p1" }] } },
      ],
    });
    const cleanSource = createLayout({
      layers: [
        { id: "l1", root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ id: "p1" }, { id: "p2" }] } },
      ],
    });
    expect(preserveHiddenEntities(cleanTarget, cleanSource)).toBe(cleanTarget);

    // Target has l1, stale _oldHud, l2. Source has l1, _midHud (moved), l2, _topHud, plus _child in r1 and _sItem in s1.
    const target = createLayout({
      layers: [
        {
          id: "l1",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [
              { id: "p1" },
              {
                kind: "stack",
                id: "s1",
                items: [
                  {
                    id: "item1",
                    node: { kind: "pipe", id: "sp1", flowAxis: "x", children: [{ id: "spPane1" }] },
                  },
                ],
              },
            ],
          },
        },
        {
          id: "_oldHud",
          root: { kind: "pipe", id: "_oldRoot", flowAxis: "x", children: [{ id: "_oldPane" }] },
        },
        {
          id: "l2",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ id: "p2" }] },
        },
      ],
      activeLayerId: "l1",
    });

    let source = createLayout({
      layers: [
        {
          id: "l1",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [
              { id: "p1" },
              { id: "_inlineGhost" },
              {
                kind: "stack",
                id: "s1",
                items: [
                  {
                    id: "item1",
                    node: { kind: "pipe", id: "sp1", flowAxis: "x", children: [{ id: "spPane1" }] },
                  },
                  {
                    id: "_stackOverlay",
                    node: { kind: "pipe", id: "sp2", flowAxis: "x", children: [{ id: "spPane2" }] },
                  },
                ],
              },
              { id: "pExtra" },
            ],
          },
        },
        {
          id: "_midHud",
          world: { x: 120, y: 40 },
          root: { kind: "pipe", id: "_midRoot", flowAxis: "x", children: [{ id: "midPane" }] },
        },
        {
          id: "l2",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ id: "p2" }] },
        },
        {
          id: "_topHud",
          follow: false,
          root: { kind: "pipe", id: "_topRoot", flowAxis: "x", children: [{ id: "topPane" }] },
        },
      ],
      activeLayerId: "l1",
    });
    source = applyCommand(source, {
      type: "insert-stack",
      parentId: "p1",
      stack: createStack("_p1Overlay", [{ id: "ov", nodeId: "ovNode" }]),
      nodes: { ovNode: createPane({ id: "ovNode" }) },
    });

    const merged = preserveHiddenEntities(target, source);
    expect(validate(merged).ok).toBe(true);

    // Layer z-order preserved: l1, _midHud, l2, _topHud (stale _oldHud dropped).
    expect(merged.layers.map((l) => l.id)).toEqual(["l1", "_midHud", "l2", "_topHud"]);
    expect(merged.layers[1]!.world).toEqual({ x: 120, y: 40 });
    expect(merged.layers[3]!.follow).toBe(false);
    expect(merged.nodes._oldRoot).toBeUndefined();
    expect(merged.nodes.pExtra).toBeUndefined();

    // _inlineGhost preserved at relative position in surviving pipe r1.
    expect((merged.nodes.r1 as Pipe).children).toEqual(["p1", "_inlineGhost", "s1"]);
    // _stackOverlay preserved in surviving stack s1.
    expect((merged.nodes.s1 as StackNode).items.map((item) => item.id)).toEqual([
      "item1",
      "_stackOverlay",
    ]);
    // _p1Overlay preserved on surviving pane p1.
    expect((merged.nodes.p1 as Pane).stackId).toBe("_p1Overlay");
    expect(merged.nodes.ovNode).toBeDefined();
  });

  test("isHiddenCommand classifies hidden vs non-hidden and global commands accurately", () => {
    const doc = createLayout({
      layers: [
        {
          id: "main",
          root: {
            kind: "pipe",
            id: "r1",
            flowAxis: "x",
            children: [
              { id: "p1" },
              { id: "_ghost" },
              {
                kind: "stack",
                id: "s1",
                items: [
                  { id: "normItem", node: { id: "normInStack" } },
                  { id: "_hidItem", node: { id: "hidInStack" } },
                ],
              },
            ],
          },
        },
        {
          id: "_hud",
          root: {
            kind: "pipe",
            id: "_hudRoot",
            flowAxis: "x",
            children: [{ id: "hudPane" }],
          },
        },
      ],
      activeLayerId: "main",
    });

    // Layer commands
    expect(isHiddenCommand(doc, { type: "set-layer-world", layerId: "_hud", world: { x: 10, y: 20 } })).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-layer-visible", layerId: "_hud", visible: false })).toBe(true);
    expect(isHiddenCommand(doc, { type: "move-layer", layerId: "_hud", index: 0 })).toBe(true);
    expect(isHiddenCommand(doc, { type: "remove-layer", layerId: "_hud" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "focus-layer", layerId: "_hud" })).toBe(true);
    expect(
      isHiddenCommand(doc, {
        type: "insert-layer",
        layer: { id: "_hud2", rootId: "_r2", activePaneId: null },
        nodes: { _r2: createPipe({ id: "_r2", flowAxis: "x" }) },
      }),
    ).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-layer-world", layerId: "main", world: { x: 10, y: 20 } })).toBe(false);

    // Stack item commands
    expect(isHiddenCommand(doc, { type: "set-stack-item", stackId: "s1", itemId: "_hidItem", patch: { visible: false } })).toBe(true);
    expect(isHiddenCommand(doc, { type: "remove-stack-item", stackId: "s1", itemId: "_hidItem" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "move-stack-item", stackId: "s1", itemId: "_hidItem", index: 0 })).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-stack-item", stackId: "s1", itemId: "normItem", patch: { visible: false } })).toBe(false);

    // Node commands inside _ layer, _ stack item, or directly _-prefixed
    expect(isHiddenCommand(doc, { type: "resize-node", nodeId: "hudPane", size: 300 })).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-node-size", nodeId: "hudPane", size: "fill" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-pane-closeable", paneId: "hudPane", closeable: false })).toBe(true);
    expect(isHiddenCommand(doc, { type: "set-pipe-traits", pipeId: "_hudRoot", patches: [{ trait: "flow", value: "tabs" }] })).toBe(true);
    expect(isHiddenCommand(doc, { type: "focus-pane", paneId: "hudPane" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "insert-pane", pane: createPane({ id: "hp2" }), parentId: "_hudRoot" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "insert-pane", pane: createPane({ id: "_g2" }), parentId: "r1" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "remove-pane", paneId: "_ghost" })).toBe(true);
    expect(isHiddenCommand(doc, { type: "resize-node", nodeId: "hidInStack", size: 200 })).toBe(true);

    // Non-hidden & mixed commands return false
    expect(isHiddenCommand(doc, { type: "resize-node", nodeId: "p1", size: 300 })).toBe(false);
    expect(isHiddenCommand(doc, { type: "move-pane", paneId: "p1", parentId: "_hudRoot" })).toBe(false);
    expect(isHiddenCommand(doc, { type: "move-pane", paneId: "hudPane", parentId: "r1" })).toBe(false);
    expect(isHiddenCommand(doc, { type: "resize-nodes", sizes: [{ nodeId: "hudPane", size: 200 }, { nodeId: "p1", size: 200 }] })).toBe(false);
    expect(isHiddenCommand(doc, { type: "group-layers", layerIds: ["main", "_hud"], groupLayerId: "_grp", stackId: "_stk" })).toBe(false);

    // Globals and reset-layout always return false
    expect(isHiddenCommand(doc, { type: "reset-layout", doc })).toBe(false);
    expect(isHiddenCommand(doc, { type: "set-resize-mode", mode: "split" })).toBe(false);
    expect(isHiddenCommand(doc, { type: "set-ui-preferences", patch: { theme: "night" } })).toBe(false);
  });
});

describe("LayoutHistory syncHidden", () => {
  function baseDoc(): LayoutDoc {
    return createLayout({
      layers: [
        {
          id: "main",
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ id: "p1" }] },
        },
      ],
    });
  }

  test("default syncHidden=false keeps _ mutations out of undo/redo and preserves _ state across undo/redo/discardLast", () => {
    const history = createHistory(baseDoc());
    expect(history.syncHidden).toBe(false);

    // 1. Apply normal command (pushed to undo).
    expect(
      history.apply({
        type: "insert-pane",
        pane: createPane({ id: "p2" }),
        parentId: "r1",
      }),
    ).toBe(true);
    expect(history.entries.length).toBe(1);

    // 2. Apply _ layer insertion & move (excluded from undo).
    expect(
      history.apply({
        type: "insert-layer",
        layer: { id: "_hud", rootId: "_hudRoot", activePaneId: "hudP1" },
        nodes: {
          _hudRoot: createPipe({ id: "_hudRoot", flowAxis: "x", children: ["hudP1"] }),
          hudP1: createPane({ id: "hudP1" }),
        },
      }),
    ).toBe(true);
    expect(
      history.apply({ type: "set-layer-world", layerId: "_hud", world: { x: 50, y: 80 } }),
    ).toBe(true);
    expect(history.entries.length).toBe(1);

    // 3. Undo removes p2, but preserves _hud at world (50, 80)!
    expect(history.undo()).toBe(true);
    expect((history.doc.nodes.r1 as Pipe).children).toEqual(["p1"]);
    expect(history.doc.layers.map((l) => l.id)).toEqual(["main", "_hud"]);
    expect(history.doc.layers[1]!.world).toEqual({ x: 50, y: 80 });
    expect(history.canRedo).toBe(true);

    // 4. Hidden mutation while redo stack is non-empty does NOT clear redo!
    expect(
      history.apply({ type: "set-layer-world", layerId: "_hud", world: { x: 200, y: 300 } }),
    ).toBe(true);
    expect(history.canRedo).toBe(true);

    // 5. Redo restores p2 while keeping _hud at world (200, 300)!
    expect(history.redo()).toBe(true);
    expect((history.doc.nodes.r1 as Pipe).children).toEqual(["p1", "p2"]);
    expect(history.doc.layers[1]!.world).toEqual({ x: 200, y: 300 });

    // 6. Mixed batch applies both normal and hidden commands, records 1 undo step,
    //    and discardLast() rolls back only the normal command while keeping hidden state!
    expect(
      history.applyBatch([
        { type: "insert-pane", pane: createPane({ id: "p3" }), parentId: "r1" },
        { type: "set-layer-world", layerId: "_hud", world: { x: 400, y: 500 } },
      ]),
    ).toBe(true);
    expect(history.entries.length).toBe(2);
    expect(history.discardLast()).toBe(true);
    expect((history.doc.nodes.r1 as Pipe).children).toEqual(["p1", "p2"]);
    expect(history.doc.layers[1]!.world).toEqual({ x: 400, y: 500 });
    expect(history.canRedo).toBe(false);

    // 7. Hidden-only batch (where later command depends on earlier _ layer) creates 0 undo entries.
    expect(
      history.applyBatch([
        {
          type: "insert-layer",
          layer: { id: "_hud2", rootId: "_hud2Root", activePaneId: null },
          nodes: { _hud2Root: createPipe({ id: "_hud2Root", flowAxis: "x" }) },
        },
        { type: "insert-pane", pane: createPane({ id: "h2p1" }), parentId: "_hud2Root" },
      ]),
    ).toBe(true);
    expect(history.entries.length).toBe(1);
    expect(history.doc.layers.map((l) => l.id)).toEqual(["main", "_hud", "_hud2"]);
    expect((history.doc.nodes._hud2Root as Pipe).children).toEqual(["h2p1"]);
  });

  test("setSyncHidden(true) records _ mutations in undo/redo and rolls them back on undo/discardLast", () => {
    const history = createHistory(baseDoc());
    history.setSyncHidden(true);
    expect(history.syncHidden).toBe(true);

    expect(
      history.apply({
        type: "insert-layer",
        layer: { id: "_hud", rootId: "_hudRoot", activePaneId: "hudP1" },
        nodes: {
          _hudRoot: createPipe({ id: "_hudRoot", flowAxis: "x", children: ["hudP1"] }),
          hudP1: createPane({ id: "hudP1" }),
        },
      }),
    ).toBe(true);
    expect(history.entries.length).toBe(1);

    expect(
      history.apply({ type: "set-layer-world", layerId: "_hud", world: { x: 99, y: 77 } }),
    ).toBe(true);
    expect(history.entries.length).toBe(2);

    // Undo rolls back world change on _hud.
    expect(history.undo()).toBe(true);
    expect(history.doc.layers[1]!.world).toBeUndefined();

    // Second undo removes _hud completely.
    expect(history.undo()).toBe(true);
    expect(history.doc.layers.map((l) => l.id)).toEqual(["main"]);

    // Redo restores _hud and then its world position.
    expect(history.redo()).toBe(true);
    expect(history.doc.layers.map((l) => l.id)).toEqual(["main", "_hud"]);
    expect(history.redo()).toBe(true);
    expect(history.doc.layers[1]!.world).toEqual({ x: 99, y: 77 });

    // discardLast rolls back _hud world change without preserving it.
    expect(history.discardLast()).toBe(true);
    expect(history.doc.layers[1]!.world).toBeUndefined();

    // Constructor option { syncHidden: true } works too.
    const synced = createHistory(baseDoc(), { syncHidden: true });
    expect(synced.syncHidden).toBe(true);
    expect(
      synced.apply({
        type: "insert-pane",
        pane: createPane({ id: "_ghost" }),
        parentId: "r1",
      }),
    ).toBe(true);
    expect(synced.entries.length).toBe(1);
    expect(synced.undo()).toBe(true);
    expect(synced.doc.nodes._ghost).toBeUndefined();
  });
});
