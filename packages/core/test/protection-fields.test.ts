import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  clone,
  createLayout,
  createPane,
  createPipe,
  createStack,
  remapBranchIds,
  repair,
  resolveNodeFloatable,
  resolveNodePopoutable,
  resolvePaneFloatable,
  resolvePanePopoutable,
  resolvePipeFloatable,
  resolvePipePopoutable,
  serialize,
  serializeBranch,
  validate,
  validateBranchPayload,
  validateCommand,
  type LayoutDoc,
  type Pane,
  type Pipe,
} from "../src/index.ts";

function protectedDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "root",
          children: [
            {
              kind: "pipe",
              id: "p1",
              flowAxis: "y",
              floatable: false,
              children: [{ id: "a" }],
            },
            {
              kind: "pipe",
              id: "p2",
              flowAxis: "y",
              popoutable: false,
              children: [{ id: "b" }],
            },
            {
              kind: "pipe",
              id: "p3",
              flowAxis: "y",
              ungroupable: false,
              children: [{ id: "c" }, { id: "c2" }],
            },
            {
              kind: "pipe",
              id: "p4",
              flowAxis: "y",
              children: [{ id: "d", floatable: false }, { id: "e", popoutable: false }],
            },
            { id: "plain" },
          ],
        },
      },
    ],
  });
}

describe("floatable/popoutable protection fields", () => {
  test("resolvers, factories, validation/repair/serialize canonicalize false-only", () => {
    expect(resolvePaneFloatable(undefined)).toBe(true);
    expect(resolvePaneFloatable({ floatable: false })).toBe(false);
    expect(resolvePanePopoutable({ popoutable: false })).toBe(false);
    expect(resolvePipeFloatable({ floatable: false })).toBe(false);
    expect(resolvePipePopoutable({ popoutable: false })).toBe(false);

    const omitted = createPane({ id: "a", floatable: true, popoutable: true });
    expect("floatable" in omitted).toBe(false);
    expect("popoutable" in omitted).toBe(false);
    const locked = createPane({ id: "b", floatable: false, popoutable: false });
    expect(locked.floatable).toBe(false);
    expect(locked.popoutable).toBe(false);
    const bad = createPane({ id: "c", floatable: "no" as never, popoutable: 1 as never });
    expect("floatable" in bad).toBe(false);
    expect("popoutable" in bad).toBe(false);

    const pipe = createPipe({ id: "p", flowAxis: "x", floatable: false, popoutable: false });
    expect(pipe.floatable).toBe(false);
    expect(pipe.popoutable).toBe(false);
    const pipeTrue = createPipe({ id: "q", flowAxis: "x", floatable: true, popoutable: true });
    expect("floatable" in pipeTrue).toBe(false);
    expect("popoutable" in pipeTrue).toBe(false);

    const doc = protectedDoc();
    expect(validate(doc).ok).toBe(true);
    expect((doc.nodes.a as Pane).floatable).toBeUndefined();
    expect((doc.nodes.d as Pane).floatable).toBe(false);

    const raw = JSON.parse(serialize(doc)) as {
      nodes: Record<string, Record<string, unknown>>;
    };
    raw.nodes.a!.floatable = true;
    raw.nodes.a!.popoutable = true;
    expect(validate(raw).ok).toBe(true);
    const repaired = repair(raw);
    expect("floatable" in (repaired.nodes.a as Pane)).toBe(false);
    expect("popoutable" in (repaired.nodes.a as Pane)).toBe(false);
    expect((repaired.nodes.d as Pane).floatable).toBe(false);

    raw.nodes.d!.floatable = "false";
    raw.nodes.p1!.popoutable = 3;
    const badResult = validate(raw);
    expect(badResult.ok).toBe(false);
    expect(badResult.errors.join("\n")).toContain("nodes.d.floatable: expected boolean");
    expect(badResult.errors.join("\n")).toContain("nodes.p1.popoutable: expected boolean");
    const repairedBad = repair(raw);
    expect("floatable" in (repairedBad.nodes.d as Pane)).toBe(false);
    expect("popoutable" in (repairedBad.nodes.p1 as Pipe)).toBe(false);
  });

  test("strict branch serialization/validation/remap preserves false protection fields", () => {
    const doc = protectedDoc();
    const payload = serializeBranch(doc, "p4")!;
    expect((payload.nodes.d as Pane).floatable).toBe(false);
    expect((payload.nodes.e as Pane).popoutable).toBe(false);
    expect(validateBranchPayload(payload).ok).toBe(true);
    const remapped = remapBranchIds(doc, payload);
    expect(Object.values(remapped.nodes).some((node) => node.kind === "pane" && node.floatable === false)).toBe(true);
    expect(Object.values(remapped.nodes).some((node) => node.kind === "pane" && node.popoutable === false)).toBe(true);

    const pipePayload = serializeBranch(doc, "p1")!;
    expect((pipePayload.nodes.p1 as Pipe).floatable).toBe(false);
    expect(validateBranchPayload(pipePayload).ok).toBe(true);

    const bad = structuredClone(pipePayload) as unknown as {
      nodes: Record<string, Record<string, unknown>>;
    };
    bad.nodes.p1!.floatable = "false";
    expect(validateBranchPayload(bad).ok).toBe(false);

    const rawTrue = structuredClone(pipePayload) as unknown as {
      nodes: Record<string, Record<string, unknown>>;
    };
    rawTrue.nodes.p1!.floatable = true;
    const parsed = validateBranchPayload(rawTrue);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect("floatable" in (parsed.payload.nodes.p1 as Pipe)).toBe(false);
    }
  });

  test("node resolvers propagate own, ancestor and descendant protection (including ungroupable)", () => {
    const doc = protectedDoc();
    // Own/ancestor floatable.
    expect(resolveNodeFloatable(doc, "p1")).toBe(false);
    expect(resolveNodeFloatable(doc, "a")).toBe(false);
    expect(resolveNodeFloatable(doc, "p2")).toBe(true);
    expect(resolveNodePopoutable(doc, "p2")).toBe(false);
    expect(resolveNodePopoutable(doc, "b")).toBe(false);
    expect(resolveNodeFloatable(doc, "p2")).toBe(true);
    expect(resolveNodePopoutable(doc, "p1")).toBe(true);
    // Ancestor pipe ungroupable blocks both protections.
    expect(resolveNodeFloatable(doc, "c")).toBe(false);
    expect(resolveNodePopoutable(doc, "c")).toBe(false);
    // Descendant protection blocks protecting a containing pipe.
    expect(resolveNodeFloatable(doc, "p4")).toBe(false);
    expect(resolveNodePopoutable(doc, "p4")).toBe(false);
    // Sibling protection does not leak onto plain panes.
    expect(resolveNodeFloatable(doc, "d")).toBe(false);
    expect(resolveNodePopoutable(doc, "d")).toBe(true);
    expect(resolveNodeFloatable(doc, "e")).toBe(true);
    expect(resolveNodePopoutable(doc, "e")).toBe(false);
    expect(resolveNodeFloatable(doc, "plain")).toBe(true);
    expect(resolveNodePopoutable(doc, "plain")).toBe(true);

    const nested = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "outer",
                flowAxis: "y",
                ungroupable: false,
                children: [
                  {
                    kind: "pipe",
                    id: "inner",
                    flowAxis: "x",
                    children: [{ id: "leaf" }],
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(resolveNodeFloatable(nested, "inner")).toBe(false);
    expect(resolveNodeFloatable(nested, "leaf")).toBe(false);
    expect(resolveNodePopoutable(nested, "leaf")).toBe(false);
  });

  test("ungroupable commands allow in-pipe reorder/resize and strictly block escape/removal", () => {
    const doc = protectedDoc();
    // Reorder inside protected pipe is allowed.
    expect(
      validateCommand(doc, { type: "move-pane", paneId: "c", parentId: "p3", index: 1 }),
    ).toBeNull();
    expect(
      validateCommand(doc, { type: "resize-node", nodeId: "c", size: 120 }),
    ).toBeNull();
    expect(
      validateCommand(doc, {
        type: "resize-nodes",
        sizes: [{ nodeId: "c", size: 100 }, { nodeId: "c2", size: 140 }],
      }),
    ).toBeNull();
    expect(
      validateCommand(doc, {
        type: "resize-pair",
        firstId: "c",
        firstSize: 120,
        secondId: "c2",
        secondSize: 160,
      }),
    ).toBeNull();
    expect(validateCommand(doc, { type: "set-node-size", nodeId: "c", size: "fill" })).toBeNull();

    // Moving out / wrapping / grouping out is blocked.
    expect(validateCommand(doc, { type: "move-pane", paneId: "c", parentId: "root" })).toBe(
      "move-pane: source pipe does not allow moving children out",
    );
    expect(
      validateCommand(doc, {
        type: "wrap-pane",
        paneId: "c",
        pipe: createPipe({ id: "wrap", flowAxis: "x" }),
        parentId: "root",
      }),
    ).toBe("wrap-pane: source pipe does not allow moving children out");
    expect(
      validateCommand(doc, {
        type: "group-panes",
        paneIds: ["c", "plain"],
        pipe: createPipe({ id: "grp", flowAxis: "y" }),
        parentId: "root",
      }),
    ).toBe("group-panes: source pipe does not allow moving children out");
    expect(validateCommand(doc, { type: "remove-pipe", pipeId: "p3" })).toBe(
      "remove-pipe: pipe is not ungroupable",
    );
    expect(validateCommand(doc, { type: "dissolve-pipe", pipeId: "p3" })).toBe(
      "dissolve-pipe: pipe is not ungroupable",
    );

    // Nested child under a protected ancestor cannot move out, but can reorder.
    const nested = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "outer",
                flowAxis: "y",
                ungroupable: false,
                children: [
                  { kind: "pipe", id: "inner", flowAxis: "x", children: [{ id: "leaf" }] },
                  { id: "sibling" },
                ],
              },
              { id: "outside" },
            ],
          },
        },
      ],
    });
    expect(
      validateCommand(nested, { type: "move-pane", paneId: "leaf", parentId: "root" }),
    ).toBe("move-pane: source pipe does not allow moving children out");
    expect(
      validateCommand(nested, { type: "move-pipe", pipeId: "inner", parentId: "root" }),
    ).toBe("move-pipe: source pipe does not allow moving children out");
    expect(
      validateCommand(nested, { type: "move-pane", paneId: "leaf", parentId: "inner", index: 0 }),
    ).toBeNull();
  });

  test("remove-stack/remove-stack-item block non-closeable panes (and protected pipes)", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "stack",
                id: "s1",
                items: [
                  { id: "i1", node: { id: "p1", closeable: false } },
                  { id: "i2", node: { id: "p2" } },
                ],
              },
              {
                kind: "stack",
                id: "s2",
                items: [
                  { id: "i3", node: { id: "p3" } },
                  {
                    id: "i4",
                    node: {
                      kind: "pipe",
                      id: "locked",
                      flowAxis: "x",
                      ungroupable: false,
                      children: [{ id: "lp" }],
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(validate(doc).ok).toBe(true);
    expect(validateCommand(doc, { type: "remove-stack", stackId: "s1" })).toBe(
      "remove-stack: stack contains a non-closeable pane",
    );
    expect(validateCommand(doc, { type: "remove-stack-item", stackId: "s1", itemId: "i1" })).toBe(
      "remove-stack-item: item contains a non-closeable pane",
    );
    expect(validateCommand(doc, { type: "remove-stack-item", stackId: "s1", itemId: "i2" })).toBeNull();
    expect(validateCommand(doc, { type: "remove-stack", stackId: "s2" })).toBe(
      "remove-stack: stack contains a protected pipe",
    );
    expect(validateCommand(doc, { type: "remove-stack-item", stackId: "s2", itemId: "i4" })).toBe(
      "remove-stack-item: item contains a protected pipe",
    );
    // Applying rejected commands keeps the same doc reference.
    expect(applyCommand(doc, { type: "remove-stack", stackId: "s1" })).toBe(doc);
  });

  test("set-pipe-traits toggles floatable/popoutable canonically", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ id: "p" }] },
        },
      ],
    });
    const locked = applyCommand(doc, {
      type: "set-pipe-traits",
      pipeId: "root",
      patches: [
        { trait: "floatable", value: false },
        { trait: "popoutable", value: false },
      ],
    });
    expect((locked.nodes.root as Pipe).floatable).toBe(false);
    expect((locked.nodes.root as Pipe).popoutable).toBe(false);
    const unchanged = applyCommand(locked, {
      type: "set-pipe-traits",
      pipeId: "root",
      patches: [{ trait: "floatable", value: false }],
    });
    expect(unchanged).toBe(locked);
    const cleared = applyCommand(locked, {
      type: "set-pipe-traits",
      pipeId: "root",
      patches: [
        { trait: "floatable", value: null },
        { trait: "popoutable", value: true },
      ],
    });
    expect("floatable" in (cleared.nodes.root as Pipe)).toBe(false);
    expect("popoutable" in (cleared.nodes.root as Pipe)).toBe(false);
  });

  test("clone preserves protection and stack helper imports still work", () => {
    const doc = protectedDoc();
    const copied = clone(doc);
    expect((copied.nodes.p1 as Pipe).floatable).toBe(false);
    expect((copied.nodes.p2 as Pipe).popoutable).toBe(false);
    expect((copied.nodes.d as Pane).floatable).toBe(false);
    const stack = createStack("s", [], {});
    expect(stack.kind).toBe("stack");
  });
});
