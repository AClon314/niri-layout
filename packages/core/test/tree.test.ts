import { describe, expect, test } from "bun:test";
import {
  collectActivePathKeys,
  createLayout,
  iterateLayoutTree,
  searchLayoutTreeAsync,
  takeTreePage,
  type LayoutDoc,
  type LayoutTreeRow,
  type Pane,
  type StackNode,
} from "../src/index.ts";

function rowsOf(doc: LayoutDoc, options: Parameters<typeof iterateLayoutTree>[1]): LayoutTreeRow[] {
  return [...iterateLayoutTree(doc, options)];
}

function largeCollapsedDoc(): LayoutDoc {
  const left: Array<{ kind: "pane"; id: string }> = [];
  const right: Array<{ kind: "pane"; id: string }> = [];
  for (let i = 0; i < 1000; i += 1) {
    left.push({ kind: "pane", id: `l${i}` });
    right.push({ kind: "pane", id: `r${i}` });
  }
  return createLayout({
    layers: [{
      id: "L",
      activePaneId: "l0",
      root: {
        kind: "pipe",
        id: "root",
        flowAxis: "x",
        children: [
          { kind: "pipe", id: "left", flowAxis: "y", children: left },
          { kind: "pipe", id: "right", flowAxis: "y", children: right },
        ],
      },
    }],
  });
}

function richTreeDoc(): LayoutDoc {
  const base = createLayout({
    layers: [
      {
        id: "bottom",
        root: {
          kind: "pipe",
          id: "bottom-root",
          flowAxis: "x",
          children: [{ kind: "pane", id: "bottom-pane" }],
        },
      },
      {
        id: "top",
        activePaneId: "leaf",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          ungroupable: false,
          children: [
            { kind: "pane", id: "p", title: "Overlay host", paneType: "graph", closeable: false },
            { kind: "pane", id: "_hiddenPane", title: "Hidden pane" },
            {
              kind: "pipe",
              id: "grp",
              flowAxis: "y",
              label: "Group A",
              ungroupable: false,
              children: [
                { kind: "pipe", id: "inner", flowAxis: "y", label: "Inner", children: [{ kind: "pane", id: "leaf", title: "Leaf" }] },
              ],
            },
            {
              kind: "pipe",
              id: "_hiddenPipe",
              flowAxis: "y",
              label: "Hidden pipe",
              children: [{ kind: "pane", id: "hiddenChild", title: "Hidden child" }],
            },
            {
              kind: "stack",
              id: "st",
              label: "Stack",
              items: [
                { id: "itemA", node: { kind: "pane", id: "a", title: "A" } },
                { id: "itemB", node: { kind: "pipe", id: "stackPipe", flowAxis: "y", children: [{ kind: "pane", id: "b", title: "B" }] } },
                { id: "_hiddenItem", node: { kind: "pane", id: "hiddenItemPane", title: "Hidden item" } },
              ],
            },
          ],
        },
      },
      {
        id: "_hiddenLayer",
        detached: true,
        root: { kind: "pipe", id: "_hiddenRoot", flowAxis: "x", children: [] },
      },
    ],
    activeLayerId: "top",
  });
  const baseStack = base.nodes.st as StackNode;
  const overlayStack: StackNode = {
    kind: "stack",
    id: "ov",
    label: "Overlay stack",
    items: [{ id: "ovItem", nodeId: "ovPane" }],
  };
  return {
    ...base,
    nodes: {
      ...base.nodes,
      st: { ...baseStack, label: "Stack" },
      p: { ...(base.nodes.p as Pane), stackId: "ov" },
      ov: overlayStack,
      ovPane: { kind: "pane", id: "ovPane", title: "Overlay pane", paneType: "iframe" },
    },
  };
}

describe("lazy layout tree iterator", () => {
  test("never descends into collapsed branches of a 2000-node tree", () => {
    const doc = largeCollapsedDoc();
    const globalCollapsed = rowsOf(doc, { scope: { kind: "global-layers" } });
    expect(globalCollapsed.map((row) => row.key)).toEqual(["layer:L"]);
    expect(globalCollapsed[0]).toMatchObject({
      kind: "layer",
      id: "L",
      depth: 0,
      parentKey: null,
      hasChildren: true,
      childCount: 1,
      expanded: false,
    });

    const layerExpanded = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandedIds: new Set(["layer:L"]),
    });
    expect(layerExpanded.map((row) => row.kind)).toEqual(["layer", "pipe"]);
    expect(layerExpanded[1]).toMatchObject({ id: "root", depth: 1, expanded: false });

    const rootExpanded = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandedIds: new Set(["layer:L", "node:root"]),
    });
    expect(rootExpanded.map((row) => row.id)).toEqual(["L", "root", "left", "right"]);
    expect(rootExpanded).toHaveLength(4); // 2000 nested panes stay unvisited
    expect(rootExpanded.every((row) => row.depth <= 2)).toBe(true);

    const tabsCollapsed = rowsOf(doc, { scope: { kind: "pipe-tabs", pipeId: "root" } });
    expect(tabsCollapsed.map((row) => row.id)).toEqual(["left", "right"]);
    expect(tabsCollapsed.every((row) => !row.expanded && row.childCount === 1000)).toBe(true);

    const depthCapped = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandAll: true,
      maxDepth: 1,
    });
    expect(depthCapped.map((row) => row.id)).toEqual(["L", "root"]);
    expect(depthCapped[0]!.expanded).toBe(true);
    expect(depthCapped[1]!.expanded).toBe(false);
  });

  test("takeTreePage pulls pageSize rows, peeks one step and keeps buffered state", () => {
    const doc = createLayout({
      layers: [{
        id: "L",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: Array.from({ length: 12 }, (_, index) => ({
            kind: "pane" as const,
            id: `p${index}`,
            title: `Pane ${index}`,
          })),
        },
      }],
    });
    const generator = iterateLayoutTree(doc, { scope: { kind: "pipe-tabs", pipeId: "root" } });
    let pulls = 0;
    const counting: Iterator<LayoutTreeRow> = {
      next(...args: [] | [undefined]) {
        pulls += 1;
        return args.length === 0 ? generator.next() : generator.next(args[0]);
      },
    };
    const first = takeTreePage(counting, 3);
    expect(first.rows.map((row) => row.id)).toEqual(["p0", "p1", "p2"]);
    expect(first.hasMore).toBe(true);
    expect(pulls).toBe(4); // 3 rows + 1 peek, not the full 12-row tree
    const second = takeTreePage(counting, 3);
    expect(second.rows.map((row) => row.id)).toEqual(["p3", "p4", "p5"]);
    expect(second.hasMore).toBe(true);
    const tail: LayoutTreeRow[] = [...second.rows];
    let page = takeTreePage(counting, 4);
    tail.push(...page.rows);
    expect(page.hasMore).toBe(true);
    page = takeTreePage(counting, 4);
    tail.push(...page.rows);
    expect(page.hasMore).toBe(false);
    expect(tail.map((row) => row.id)).toEqual([
      "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11",
    ]);
    expect(takeTreePage(counting, 0)).toEqual({ rows: [], hasMore: false });
  });

  test("pipe-tabs, pipe-layers and global-layers cover stacks, overlays, hidden ids and metadata", () => {
    const doc = richTreeDoc();

    // pipe-tabs: direct children only, hidden filtered by default.
    const tabs = rowsOf(doc, { scope: { kind: "pipe-tabs", pipeId: "root" } });
    expect(tabs.map((row) => row.kind)).toEqual(["pane", "pipe", "stack"]);
    expect(tabs.map((row) => row.id)).toEqual(["p", "grp", "st"]);
    expect(tabs[0]).toMatchObject({
      key: "node:p",
      label: "Overlay host",
      closeable: false,
      paneId: "p",
      visible: true,
    });
    expect(tabs[1]).toMatchObject({ id: "grp", ungroupable: false });


    const tabsWithHidden = rowsOf(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      expandAll: true,
      showHidden: true,
    });
    const keys = tabsWithHidden.map((row) => row.key);
    expect(keys).toContain("node:_hiddenPane");
    expect(keys).toContain("node:_hiddenPipe");
    expect(keys).toContain("node:_hiddenRoot".replace("_hiddenRoot", "inner"));
    expect(keys).toContain("stack-item:st:itemA");
    expect(keys).toContain("stack-item:st:itemB");
    expect(keys).toContain("stack-item:st:_hiddenItem");
    expect(keys).toContain("node:ov"); // Pane.stackId overlay stack
    expect(keys).toContain("node:ovPane");
    expect(tabsWithHidden.find((row) => row.key === "node:_hiddenPipe")?.hiddenPrefix).toBe(true);
    expect(tabsWithHidden.find((row) => row.key === "stack-item:st:_hiddenItem")?.hiddenPrefix).toBe(true);

    const tabsDefaultExpanded = rowsOf(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      expandAll: true,
    });
    const defaultKeys = tabsDefaultExpanded.map((row) => row.key);
    expect(defaultKeys).not.toContain("node:_hiddenPane");
    expect(defaultKeys).not.toContain("node:_hiddenPipe");
    expect(defaultKeys).not.toContain("stack-item:st:_hiddenItem");
    expect(defaultKeys).toContain("node:ovPane");
    // Stack items render topmost-first (reverse z order).
    const stackItems = tabsDefaultExpanded.filter((row) => row.kind === "stack-item" && row.stackId === "st");
    expect(stackItems.map((row) => row.id)).toEqual(["itemB", "itemA"]);
    expect(stackItems[0]).toMatchObject({ stackId: "st", depth: 1 });
    const itemA = tabsDefaultExpanded.find((row) => row.key === "stack-item:st:itemA")!;
    expect(itemA).toMatchObject({ closeable: true, paneId: "a" });

    // pipe-layers: includes the scoped root pipe row plus nested stack/overlay.
    const pipeLayersCollapsed = rowsOf(doc, { scope: { kind: "pipe-layers", pipeId: "root" } });
    expect(pipeLayersCollapsed).toHaveLength(1);
    expect(pipeLayersCollapsed[0]).toMatchObject({
      key: "node:root",
      kind: "pipe",
      id: "root",
      depth: 0,
      parentKey: null,
      childCount: 5,
    });
    const pipeLayers = rowsOf(doc, {
      scope: { kind: "pipe-layers", pipeId: "root" },
      expandAll: true,
    });
    const pipeKeys = pipeLayers.map((row) => row.key);
    expect(pipeKeys).toContain("node:st");
    expect(pipeKeys).toContain("stack-item:st:itemB");
    expect(pipeKeys).toContain("node:ov");
    expect(pipeKeys).toContain("node:ovPane");

    // global-layers: layers top-to-bottom (reversed doc order), hidden layers omitted.
    const global = rowsOf(doc, { scope: { kind: "global-layers" } });
    expect(global.map((row) => row.key)).toEqual(["layer:top", "layer:bottom"]);
    expect(global[0]).toMatchObject({ active: true, visible: true, depth: 0 });
    expect(global[0]!.parentKey).toBeNull();
    expect(global[1]).toMatchObject({ active: false });

    const globalExpanded = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandAll: true,
    });
    const globalKeys = globalExpanded.map((row) => row.key);
    expect(globalKeys[1]).toBe("node:root");
    expect(globalKeys).toContain("layer:bottom");
    expect(globalKeys).toContain("node:bottom-pane");
    expect(globalKeys).not.toContain("layer:_hiddenLayer");
    // Active path flags mark the active layer/root/path nodes.
    const activeLeaf = globalExpanded.find((row) => row.key === "node:leaf")!;
    expect(activeLeaf.activePath).toBe(true);
    expect(activeLeaf.active).toBe(true);
    expect(globalExpanded.find((row) => row.key === "node:root")?.active).toBe(true);

    const globalHidden = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandAll: true,
      showHidden: true,
    });
    expect(globalHidden.map((row) => row.key)).toContain("layer:_hiddenLayer");
    expect(globalHidden.find((row) => row.key === "layer:_hiddenLayer")?.hiddenPrefix).toBe(true);
  });

  test("active paths and active-layer overrides drive expansion keys", () => {
    const doc = richTreeDoc();
    const globalKeys = collectActivePathKeys(doc, { kind: "global-layers" });
    expect(globalKeys.has("layer:top")).toBe(true);
    expect(globalKeys.has("node:root")).toBe(true);
    expect(globalKeys.has("node:inner")).toBe(true);
    expect(globalKeys.has("node:leaf")).toBe(true);
    const pipeLayersKeys = collectActivePathKeys(doc, { kind: "pipe-layers", pipeId: "root" });
    expect(pipeLayersKeys.has("node:root")).toBe(true);
    expect(pipeLayersKeys.has("node:leaf")).toBe(true);
    const tabsKeys = collectActivePathKeys(doc, { kind: "pipe-tabs", pipeId: "root" });
    expect(tabsKeys.has("node:root")).toBe(false);
    expect(tabsKeys.has("node:inner")).toBe(true);
    expect(tabsKeys.has("node:leaf")).toBe(true);
    expect(collectActivePathKeys(doc, { kind: "pipe-tabs", pipeId: "bottom-root" }).size).toBe(0);

    const overridden = rowsOf(doc, {
      scope: { kind: "global-layers" },
      expandAll: true,
      activeLayerId: "bottom",
      activePaneId: "bottom-pane",
    });
    expect(overridden.find((row) => row.key === "layer:bottom")?.active).toBe(true);
    expect(overridden.find((row) => row.key === "node:bottom-pane")?.active).toBe(true);
    expect(overridden.find((row) => row.key === "layer:top")?.active).toBe(false);
  });

  test("cycle guard keeps corrupted graphs terminate-safe", () => {
    const doc: LayoutDoc = {
      version: "0.1.0",
      layers: [{ id: "L", rootId: "a", activePaneId: null }],
      nodes: {
        a: { kind: "pipe", id: "a", flowAxis: "x", label: "A", children: ["b"] },
        b: { kind: "pipe", id: "b", flowAxis: "y", label: "B", children: ["a"] },
      },
      activeLayerId: "L",
    };
    const rows = rowsOf(doc, { scope: { kind: "global-layers" }, expandAll: true });
    expect(rows.map((row) => row.id)).toEqual(["L", "a", "b"]);
  });
});

describe("cancellable chunked async search", () => {
  function searchDoc(count: number): LayoutDoc {
    return createLayout({
      layers: [{
        id: "L",
        activePaneId: "p0",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: Array.from({ length: count }, (_, index) => ({
            kind: "pane" as const,
            id: `p${index}`,
            title: index % 2 === 0 ? `Match item ${index}` : `Other ${index}`,
            ...(index % 5 === 0 ? { paneType: "graph" } : {}),
          })),
        },
      }],
    });
  }

  test("stops immediately at limit instead of traversing the rest of the tree", async () => {
    const doc = searchDoc(200);
    const result = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "match",
      limit: 3,
      chunkSize: 64,
    });
    expect(result.matches).toHaveLength(3);
    expect(result.matches.map((row) => row.id)).toEqual(["p0", "p2", "p4"]);
    expect(result.visited).toBe(5); // reaches the 3rd match and stops immediately
    expect(result.truncated).toBe(true);
    expect(result.aborted).toBe(false);
  });

  test("matches label, id and paneType tokens and ignores hidden rows by default", async () => {
    const doc = richTreeDoc();
    const byType = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "IFRAME",
      showHidden: false,
    });
    expect(byType.matches.map((row) => row.id)).toContain("ovPane");
    const byId = await searchLayoutTreeAsync(doc, {
      scope: { kind: "global-layers" },
      query: "leaf",
    });
    expect(byId.matches.some((row) => row.id === "leaf")).toBe(true);
    const hidden = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "hidden pane",
    });
    expect(hidden.matches).toHaveLength(0);
    const withHidden = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "hidden pane",
      showHidden: true,
    });
    expect(withHidden.matches.map((row) => row.id)).toContain("_hiddenPane");
    const tokens = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "overlay graph",
    });
    expect(tokens.matches.map((row) => row.id)).toContain("p");
  });

  test("yields between chunks and reports visited/truncated", async () => {
    const doc = searchDoc(150);
    let yields = 0;
    const result = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "does-not-exist",
      limit: 100,
      chunkSize: 10,
      yieldToHost: async () => {
        yields += 1;
      },
    });
    expect(result.matches).toHaveLength(0);
    expect(result.visited).toBe(150);
    expect(result.aborted).toBe(false);
    expect(result.truncated).toBe(false);
    expect(yields).toBeGreaterThan(0);
    expect(yields).toBeLessThanOrEqual(15);

    const capped = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "does-not-exist",
      maxVisited: 25,
      chunkSize: 10,
    });
    expect(capped.visited).toBe(25);
    expect(capped.truncated).toBe(true);
    expect(capped.aborted).toBe(false);
  });

  test("aborts immediately from signal or during a host yield", async () => {
    const doc = searchDoc(500);
    const pre = new AbortController();
    pre.abort();
    const preResult = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "match",
      signal: pre.signal,
    });
    expect(preResult).toMatchObject({ visited: 0, aborted: true, truncated: false });

    const controller = new AbortController();
    let yields = 0;
    const result = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "does-not-exist",
      chunkSize: 12,
      signal: controller.signal,
      yieldToHost: async () => {
        yields += 1;
        controller.abort();
      },
    });
    expect(result.aborted).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.visited).toBe(12);
    expect(yields).toBe(1);

    // Abort during chunk scanning stops before the next row.
    const chunkAbort = new AbortController();
    let checked = 0;
    const signal = {
      get aborted() {
        checked += 1;
        if (checked >= 5) chunkAbort.abort();
        return chunkAbort.signal.aborted;
      },
    } as unknown as AbortSignal;
    const midResult = await searchLayoutTreeAsync(doc, {
      scope: { kind: "pipe-tabs", pipeId: "root" },
      query: "does-not-exist",
      chunkSize: 100,
      signal,
    });
    expect(midResult.aborted).toBe(true);
    expect(midResult.visited).toBeLessThan(10);
  });
});
