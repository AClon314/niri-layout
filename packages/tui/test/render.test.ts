import { describe, expect, test } from "bun:test";
import {
  applyCommands,
  buildSettingsLayoutDoc,
  createLayout,
  createPane,
  createPipe,
  createStack,
  pipeHueColor,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  CellGrid,
  TuiHitMap,
  mixRgb,
  renderLayoutFrame,
  renderLayoutIntoRect,
  stringDisplayWidth,
  renderLayoutToGrid,
  resolveTuiTheme,
  type TuiHitTarget,
} from "@niri-layout/tui";

function hitsByKind(
  targets: readonly TuiHitTarget[],
  kind: TuiHitTarget["kind"],
): TuiHitTarget[] {
  return targets.filter((target) => target.kind === kind);
}

function center(target: TuiHitTarget): { col: number; row: number } {
  return {
    col: target.rect.x + Math.floor(target.rect.width / 2),
    row: target.rect.y + Math.floor(target.rect.height / 2),
  };
}

function simpleDoc(options: {
  stripPosition?: "bottom" | "top" | "left" | "right";
  flow?: "scroll" | "tabs";
  singleTabsBar?: boolean;
  closeable?: boolean;
  paneTitle?: string;
} = {}): LayoutDoc {
  return createLayout({
    ...(options.singleTabsBar ? { singleTabsBar: true } : {}),
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          ...(options.stripPosition ? { stripPosition: options.stripPosition } : {}),
          children: [
            {
              kind: "pane",
              id: "p1",
              title: options.paneTitle ?? "Alpha",
              ...(options.closeable === false ? { closeable: false } : {}),
              size: 400,
            },
            {
              kind: "pipe",
              id: "group",
              flowAxis: "y",
              label: "Group",
              color: pipeHueColor(210),
              flow: options.flow ?? "scroll",
              size: "fill",
              children: [
                { kind: "pane", id: "p2", title: "Beta" },
                { kind: "pane", id: "p3", title: "三" },
              ],
            },
          ],
        },
      },
    ],
  });
}

describe("layout rendering — pipes and panes", () => {
  test("renders scroll pipes, tabs, strips, settings, add and close controls", () => {
    const doc = simpleDoc({ flow: "tabs" });
    const result = renderLayoutToGrid(doc, { cols: 90, rows: 26 });
    const text = result.grid.toPlainText();
    expect(text).toContain("niri");
    expect(text).toContain("⚙");
    expect(text).toContain("[+]");
    expect(text).toContain("Alpha");
    expect(text).toContain("Beta");
    // Tabs flow only paints the active child's body; the inactive tab still
    // appears on the strip.
    expect(text).toContain("id: p2");
    expect(text.includes("id: p3")).toBe(false);
    expect(text).toContain("三");

    const drags = hitsByKind(result.hitMap.all(), "strip-drag");
    expect(drags.length).toBeGreaterThanOrEqual(2);
    expect(drags.some((hit) => hit.pipeId === "root")).toBe(true);
    expect(drags.some((hit) => hit.pipeId === "group")).toBe(true);
    expect(hitsByKind(result.hitMap.all(), "strip-settings").length).toBeGreaterThanOrEqual(2);
    expect(hitsByKind(result.hitMap.all(), "strip-add").length).toBeGreaterThanOrEqual(2);
    const tabs = hitsByKind(result.hitMap.all(), "strip-tab");
    expect(tabs.some((hit) => hit.nodeId === "p1")).toBe(true);
    expect(tabs.some((hit) => hit.nodeId === "p3")).toBe(true);
    const close = hitsByKind(result.hitMap.all(), "strip-tab-close");
    expect(close.some((hit) => hit.nodeId === "p1" && hit.paneId === "p1")).toBe(true);
  });

  test("all four strip positions place the strip and sync pane title bars", () => {
    const positions = ["bottom", "top", "left", "right"] as const;
    const layoutByPosition = new Map<
      (typeof positions)[number],
      { strip: TuiHitTarget; title: TuiHitTarget; body: TuiHitTarget }
    >();
    for (const position of positions) {
      const doc = simpleDoc({ stripPosition: position });
      const result = renderLayoutToGrid(doc, { cols: 100, rows: 32 });
      const all = result.hitMap.all();
      const strip = hitsByKind(all, "strip-drag").find((hit) => hit.pipeId === "root")!;
      const title = hitsByKind(all, "pane-title").find((hit) => hit.paneId === "p1")!;
      const body = hitsByKind(all, "pane-body").find((hit) => hit.paneId === "p1")!;
      expect(strip).toBeDefined();
      expect(title).toBeDefined();
      expect(body).toBeDefined();
      layoutByPosition.set(position, { strip, title, body });
    }
    const top = layoutByPosition.get("top")!;
    const bottom = layoutByPosition.get("bottom")!;
    const left = layoutByPosition.get("left")!;
    const right = layoutByPosition.get("right")!;

    expect(top.strip.rect.y).toBeLessThan(bottom.strip.rect.y);
    expect(top.title.rect.y).toBeLessThan(top.body.rect.y);
    expect(bottom.title.rect.y).toBeGreaterThan(bottom.body.rect.y);
    expect(left.strip.rect.x).toBeLessThan(right.strip.rect.x);
    expect(left.title.rect.x).toBeLessThan(left.body.rect.x);
    expect(right.title.rect.x).toBeGreaterThan(right.body.rect.x);
    expect(left.title.rect.height).toBeGreaterThan(left.title.rect.width);
    // Title hit area reserves one blank row before the rail close control.
    expect(Math.abs(left.body.rect.height - left.title.rect.height)).toBeLessThanOrEqual(2);
  });

  test("vertical strips draw a content-facing accent line instead of a top block", () => {
    for (const position of ["left", "right"] as const) {
      const result = renderLayoutToGrid(simpleDoc({ stripPosition: position }), {
        cols: 100,
        rows: 32,
        theme: "night",
      });
      const lines = result.grid.toPlainText().split("\n");
      const strip = hitsByKind(result.hitMap.all(), "strip-drag").find(
        (hit) => hit.pipeId === "root",
      )!;
      const edgeCol =
        position === "left"
          ? strip.rect.x + strip.rect.width - 1
          : strip.rect.x;
      expect(lines[strip.rect.y]?.[edgeCol]).toBe("│");
      expect(result.grid.toPlainText()).not.toContain("▀");
    }
  });

  test("vertical pane header rails paint a distinct header surface", () => {
    const result = renderLayoutToGrid(simpleDoc({ stripPosition: "left" }), {
      cols: 100,
      rows: 32,
      theme: "night",
    });
    const title = hitsByKind(result.hitMap.all(), "pane-title").find(
      (hit) => hit.paneId === "p1",
    )!;
    const body = hitsByKind(result.hitMap.all(), "pane-body").find(
      (hit) => hit.paneId === "p1",
    )!;
    const frame = result.grid.toFrame();
    const bgAt = (col: number, row: number) => {
      let x = 0;
      for (const run of frame.lines[row] ?? []) {
        const width = stringDisplayWidth(run.text);
        if (col >= x && col < x + width) return run.bg;
        x += width;
      }
      return undefined;
    };
    const titleCol = title.rect.x + Math.max(0, title.rect.width - 1);
    const titleRow = title.rect.y + 2;
    const bodyBg = bgAt(body.rect.x + 1, body.rect.y + 2);
    const titleBg = bgAt(titleCol, titleRow);
    expect(titleBg).toBeDefined();
    expect(titleBg).not.toEqual(bodyBg);
  });

  test("singleTabsBar hides nested pipes' strips", () => {
    const normal = renderLayoutToGrid(simpleDoc(), { cols: 90, rows: 24 });
    const single = renderLayoutToGrid(simpleDoc({ singleTabsBar: true }), { cols: 90, rows: 24 });
    const normalDrags = hitsByKind(normal.hitMap.all(), "strip-drag").map((hit) => hit.pipeId);
    const singleDrags = hitsByKind(single.hitMap.all(), "strip-drag").map((hit) => hit.pipeId);
    expect(new Set(normalDrags)).toEqual(new Set(["root", "group"]));
    expect(new Set(singleDrags)).toEqual(new Set(["root"]));
  });

  test("non-closeable panes omit close buttons", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "open",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "locked", title: "Locked", closeable: false },
              { kind: "pane", id: "open", title: "Open" },
            ],
          },
        },
      ],
    });
    const result = renderLayoutToGrid(doc, { cols: 80, rows: 24 });
    const closes = hitsByKind(result.hitMap.all(), "pane-close").map((hit) => hit.paneId);
    expect(closes).toEqual(["open"]);
    const tabCloses = hitsByKind(result.hitMap.all(), "strip-tab-close").map((hit) => hit.nodeId);
    expect(tabCloses).toEqual(["open"]);
  });

  test("renderPaneLines/renderPaneTitle hooks receive context and CJK content", () => {
    const doc = simpleDoc();
    const seen: { width: number; height: number; active: boolean; paneId: string }[] = [];
    const result = renderLayoutToGrid(doc, {
      cols: 80,
      rows: 24,
      hooks: {
        renderPaneTitle: (ctx) => (ctx.pane.id === "p1" ? "Custom标题" : undefined as unknown as string),
        renderPaneLines: (ctx) => {
          seen.push({
            width: ctx.width,
            height: ctx.height,
            active: ctx.active,
            paneId: ctx.pane.id,
          });
          return [
            [{ text: "你好世界", fg: [255, 0, 0], bold: true }],
            [{ text: `pane:${ctx.pane.id}` }],
          ];
        },
      },
    });
    const text = result.grid.toPlainText();
    expect(text).toContain("Custom标题");
    expect(text).toContain("你好世界");
    expect(text).toContain("pane:p1");
    expect(seen.some((entry) => entry.paneId === "p1" && entry.active)).toBe(true);
    expect(seen.every((entry) => entry.width > 0 && entry.height > 0)).toBe(true);
  });

  test("hit map resolves panes, splitters, strips, and empty canvas top-most", () => {
    const doc = simpleDoc();
    const result = renderLayoutToGrid(doc, { cols: 90, rows: 26 });
    const all = result.hitMap.all();
    const body = hitsByKind(all, "pane-body").find((hit) => hit.paneId === "p1")!;
    const bodyCenter = center(body);
    const bodyHit = result.hitMap.hitTest(bodyCenter.col, bodyCenter.row);
    expect(bodyHit?.kind).toBe("pane-body");
    expect(bodyHit?.paneId).toBe("p1");

    const close = hitsByKind(all, "pane-close").find((hit) => hit.paneId === "p1")!;
    const closeCenter = center(close);
    expect(result.hitMap.hitTest(closeCenter.col, closeCenter.row)?.kind).toBe("pane-close");

    const settings = hitsByKind(all, "strip-settings").find((hit) => hit.pipeId === "root")!;
    const settingsCenter = center(settings);
    expect(result.hitMap.hitTest(settingsCenter.col, settingsCenter.row)?.kind).toBe(
      "strip-settings",
    );

    const add = hitsByKind(all, "strip-add").find((hit) => hit.pipeId === "root")!;
    const addCenter = center(add);
    expect(result.hitMap.hitTest(addCenter.col, addCenter.row)?.kind).toBe("strip-add");

    const tab = hitsByKind(all, "strip-tab").find((hit) => hit.nodeId === "group")!;
    const tabCenter = center(tab);
    expect(result.hitMap.hitTest(tabCenter.col, tabCenter.row)?.kind).toBe("strip-tab");

    expect(hitsByKind(all, "splitter-flow").length).toBeGreaterThan(0);
    expect(hitsByKind(all, "splitter-cross").length).toBeGreaterThan(0);
    const flow = hitsByKind(all, "splitter-flow").find((hit) => hit.pipeId === "root")!;
    const flowCenter = center(flow);
    const flowHit = result.hitMap.hitTest(flowCenter.col, flowCenter.row);
    expect(flowHit?.kind).toBe("splitter-flow");
    expect(flowHit?.pipeId).toBe("root");

    expect(result.hitMap.hitTest(0, 0)?.kind).toBe("empty-canvas");
  });

  test("scrollOffsets shift pipe children and paneScrollOffsets scroll content", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "y",
            children: [
              { kind: "pane", id: "a", title: "A", size: 300 },
              { kind: "pane", id: "b", title: "B", size: 300 },
              { kind: "pane", id: "c", title: "C", size: 300 },
              { kind: "pane", id: "d", title: "D", size: 300 },
            ],
          },
        },
      ],
    });
    const base = renderLayoutToGrid(doc, { cols: 80, rows: 28 });
    const baseB = hitsByKind(base.hitMap.all(), "pane-body").find((hit) => hit.paneId === "b")!;
    const scrolled = renderLayoutToGrid(doc, {
      cols: 80,
      rows: 28,
      scrollOffsets: new Map([["root", 100]]),
    });
    const scrolledB = hitsByKind(scrolled.hitMap.all(), "pane-body").find(
      (hit) => hit.paneId === "b",
    )!;
    expect(scrolledB.rect.y).toBe(baseB.rect.y - 5);

    const content = renderLayoutToGrid(doc, {
      cols: 80,
      rows: 28,
      paneScrollOffsets: new Map([["a", 20]]),
      hooks: {
        renderPaneLines: (ctx) => {
          if (ctx.pane.id !== "a") return undefined;
          return Array.from({ length: 24 }, (_, index) => [
            { text: `row-${index}` },
          ]);
        },
      },
    });
    expect(content.grid.toPlainText()).not.toBe(base.grid.toPlainText());
    expect(content.grid.toPlainText()).toContain("row-1");
    expect(content.grid.toPlainText()).not.toContain("row-0\n");
  });
});

describe("layout rendering — stacks and overlays", () => {
  test("renders top-level StackNode layer groups with z-order, visibility and opacity", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          root: {
            kind: "stack",
            id: "stack-root",
            items: [
              {
                id: "item-a",
                node: {
                  kind: "pipe",
                  id: "pipe-a",
                  flowAxis: "x",
                  children: [{ kind: "pane", id: "a", title: "BottomPane" }],
                },
              },
              {
                id: "item-b",
                node: { kind: "pane", id: "b", title: "HiddenPane" },
                visible: false,
              },
              {
                id: "item-c",
                node: { kind: "pane", id: "c", title: "TopPane" },
                opacity: 0.5,
              },
            ],
          },
        },
      ],
    });
    const result = renderLayoutToGrid(doc, { cols: 80, rows: 24 });
    const text = result.grid.toPlainText();
    // The opaque top pane covers the bottom pane's pixels; z-order is verified
    // by both hit targets existing and the top item winning hit-testing.
    expect(text).toContain("TopPane");
    expect(text.includes("HiddenPane")).toBe(false);
    const bodies = hitsByKind(result.hitMap.all(), "pane-body");
    expect(bodies.some((hit) => hit.paneId === "a")).toBe(true);
    expect(bodies.some((hit) => hit.paneId === "c")).toBe(true);
    expect(bodies.some((hit) => hit.paneId === "b")).toBe(false);
    // Later stack items paint (and hit-test) on top.
    const cBody = bodies.find((hit) => hit.paneId === "c")!;
    const cCenter = center(cBody);
    expect(result.hitMap.hitTest(cCenter.col, cCenter.row)?.paneId).toBe("c");
  });

  test("renders nested StackNode inside a pipe and Pane.stackId overlay stacks", () => {
    const nested = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "nested-pane",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "stack",
                id: "pipe-stack",
                items: [
                  {
                    id: "ni-1",
                    node: { kind: "pane", id: "nested-pane", title: "NestedTop" },
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    const nestedResult = renderLayoutToGrid(nested, { cols: 80, rows: 24 });
    expect(nestedResult.grid.toPlainText()).toContain("NestedTop");
    expect(
      hitsByKind(nestedResult.hitMap.all(), "pane-body").some(
        (hit) => hit.paneId === "nested-pane",
      ),
    ).toBe(true);

    const initial = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "host",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "host", title: "Host", size: 500 }],
          },
        },
      ],
    });
    const withOverlay = applyCommands(initial, [
      {
        type: "insertStack",
        parentId: "host",
        stack: createStack("overlay", []),
      },
      {
        type: "insertStackItem",
        stackId: "overlay",
        item: { id: "ov-item", nodeId: "ov-node", name: "Overlay" },
        nodes: { "ov-node": createPane({ id: "ov-node", title: "OverlayPane" }) },
      },
    ]).doc;
    const overlayResult = renderLayoutToGrid(withOverlay, { cols: 80, rows: 24 });
    const text = overlayResult.grid.toPlainText();
    expect(text).toContain("Host");
    expect(text).toContain("OverlayPane");
    const all = overlayResult.hitMap.all();
    expect(hitsByKind(all, "overlay").some((hit) => hit.nodeId === "overlay")).toBe(true);
    expect(hitsByKind(all, "pane-body").some((hit) => hit.paneId === "ov-node")).toBe(true);
  });
});

describe("layout rendering — windows, follow, opacity, pointer events and hidden ids", () => {
  function windowDoc(state?: "minimized" | "maximized"): LayoutDoc {
    const base = createLayout({
      activeLayerId: "win",
      layers: [
        { id: "base", root: { kind: "pipe", id: "base-root", flowAxis: "x", children: [{ kind: "pane", id: "base-p", title: "BasePane" }] } },
        {
          id: "win",
          name: "Float",
          world: { x: 60, y: 40 },
          window: {
            width: 420,
            height: 300,
            ...(state ? { state } : {}),
          },
          activePaneId: "win-p",
          root: {
            kind: "pipe",
            id: "win-root",
            flowAxis: "y",
            children: [{ kind: "pane", id: "win-p", title: "WindowPane" }],
          },
        },
      ],
    });
    return base;
  }

  test("normal window renders frame, force strip, action buttons and resize handles", () => {
    const doc = windowDoc();
    const result = renderLayoutToGrid(doc, { cols: 100, rows: 32 });
    const text = result.grid.toPlainText();
    expect(text).toContain("WindowPane");
    expect(text).toContain("BasePane");
    expect(text).toContain("_");
    expect(text).toContain("□");
    expect(text).toContain("↙");
    const drags = hitsByKind(result.hitMap.all(), "strip-drag").filter((hit) => hit.layerId === "win");
    expect(drags.length).toBeGreaterThan(0);
    const actions = hitsByKind(result.hitMap.all(), "pane-window-action")
      .filter((hit) => hit.layerId === "win")
      .map((hit) => hit.action);
    expect(new Set(actions)).toEqual(new Set(["minimize", "maximize", "dock", "close"]));
    const resizes = hitsByKind(result.hitMap.all(), "window-resize").map((hit) => hit.action);
    expect(new Set(resizes)).toEqual(new Set(["e", "s", "se"]));
    const se = hitsByKind(result.hitMap.all(), "window-resize").find((hit) => hit.action === "se")!;
    const seCenter = center(se);
    expect(result.hitMap.hitTest(seCenter.col, seCenter.row)).toMatchObject({
      kind: "window-resize",
      action: "se",
      layerId: "win",
    });
  });

  test("window header actions are spaced, sole-pane windows use one ×, multi-pane separates pane close", () => {
    const sole = renderLayoutToGrid(windowDoc(), { cols: 100, rows: 32 });
    const soleText = sole.grid.toPlainText();
    expect(soleText).not.toContain("××");
    expect(soleText).toContain("_ □ ↙ ×");
    expect(
      hitsByKind(sole.hitMap.all(), "pane-close").filter(
        (hit) => hit.layerId === "win",
      ),
    ).toHaveLength(0);
    const soleActions = hitsByKind(sole.hitMap.all(), "pane-window-action")
      .filter((hit) => hit.layerId === "win")
      .sort((a, b) => a.rect.x - b.rect.x);
    for (let index = 1; index < soleActions.length; index += 1) {
      const previous = soleActions[index - 1]!;
      const current = soleActions[index]!;
      expect(current.rect.x).toBeGreaterThanOrEqual(
        previous.rect.x + previous.rect.width + 1,
      );
    }

    const multi = createLayout({
      activeLayerId: "win",
      layers: [
        {
          id: "win",
          name: "Float",
          world: { x: 8, y: 8 },
          window: { width: 500, height: 300 },
          activePaneId: "win-p1",
          root: {
            kind: "pipe",
            id: "win-root",
            flowAxis: "x",
            label: "Float",
            children: [
              { kind: "pane", id: "win-p1", title: "One" },
              { kind: "pane", id: "win-p2", title: "Two" },
            ],
          },
        },
      ],
    });
    const multiResult = renderLayoutToGrid(multi, { cols: 100, rows: 32 });
    const multiText = multiResult.grid.toPlainText();
    expect(multiText).not.toContain("××");
    expect(multiText).toContain("_ □ ↙ × │ ×");
    expect(
      hitsByKind(multiResult.hitMap.all(), "pane-close").filter(
        (hit) => hit.layerId === "win",
      ),
    ).toHaveLength(2);
  });

  test("narrow pane titles always keep one blank cell before the close button", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            label: "niri",
            children: [
              { kind: "pane", id: "p", title: "toolongtitle", size: 120 },
            ],
          },
        },
      ],
    });
    const result = renderLayoutToGrid(doc, { cols: 30, rows: 12 });
    const close = hitsByKind(result.hitMap.all(), "pane-close")[0]!;
    const row = close.rect.y + Math.floor((close.rect.height - 1) / 2);
    const line = result.grid.toPlainText().split("\n")[row]!;
    const closeCol = close.rect.x;
    expect(line[closeCol]).toBe("×");
    expect(line[closeCol - 1]).toBe(" ");
  });

  test("maximized window fills the viewport and hides resize handles; minimized windows dock", () => {
    const maximized = renderLayoutToGrid(windowDoc("maximized"), { cols: 100, rows: 32 });
    expect(maximized.grid.toPlainText()).toContain("❐");
    expect(hitsByKind(maximized.hitMap.all(), "window-resize")).toHaveLength(0);
    const maxBody = hitsByKind(maximized.hitMap.all(), "pane-body").find(
      (hit) => hit.paneId === "win-p",
    )!;
    expect(maxBody.rect.y).toBeLessThan(4);

    const minimized = renderLayoutToGrid(windowDoc("minimized"), { cols: 100, rows: 32 });
    const text = minimized.grid.toPlainText();
    expect(text).toContain("BasePane");
    expect(text.includes("WindowPane")).toBe(false);
    const dock = hitsByKind(minimized.hitMap.all(), "dock-restore");
    expect(dock).toHaveLength(1);
    expect(dock[0]!.layerId).toBe("win");
    const dockCenter = center(dock[0]!);
    expect(minimized.hitMap.hitTest(dockCenter.col, dockCenter.row)?.kind).toBe("dock-restore");
  });

  test("Layer.follow false pins to the viewport while follow true moves with camera", () => {
    const make = (follow?: boolean) =>
      createLayout({
        activeLayerId: "main",
        layers: [
          {
            id: "main",
            ...(follow === undefined ? {} : { follow }),
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p", title: "P" }],
            },
          },
        ],
      });
    const followDoc = make(undefined);
    const pinnedDoc = make(false);
    const baseFollow = hitsByKind(
      renderLayoutToGrid(followDoc, { cols: 80, rows: 24 }).hitMap.all(),
      "pane-body",
    )[0]!;
    const movedFollow = hitsByKind(
      renderLayoutToGrid(followDoc, {
        cols: 80,
        rows: 24,
        camera: { x: 50, y: 40 },
        theme: "day",
      }).hitMap.all(),
      "pane-body",
    )[0]!;
    const basePinned = hitsByKind(
      renderLayoutToGrid(pinnedDoc, { cols: 80, rows: 24 }).hitMap.all(),
      "pane-body",
    )[0]!;
    const movedPinned = hitsByKind(
      renderLayoutToGrid(pinnedDoc, {
        cols: 80,
        rows: 24,
        camera: { x: 50, y: 40 },
      }).hitMap.all(),
      "pane-body",
    )[0]!;
    expect(movedFollow.rect.x).toBeLessThan(baseFollow.rect.x);
    expect(movedFollow.rect.y).toBeLessThan(baseFollow.rect.y);
    expect(movedPinned.rect).toEqual(basePinned.rect);
  });

  test("Layer.opacity blends rendered styles toward the backdrop", () => {
    const make = (opacity?: number) =>
      createLayout({
        activeLayerId: "main",
        layers: [
          {
            id: "main",
            ...(opacity === undefined ? {} : { opacity }),
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p", title: "P" }],
            },
          },
        ],
      });
    const theme = resolveTuiTheme("night");
    const opaque = renderLayoutToGrid(make(), { cols: 60, rows: 20, theme: "night" });
    const transparent = renderLayoutToGrid(make(0), { cols: 60, rows: 20, theme: "night" });
    const half = renderLayoutToGrid(make(0.5), { cols: 60, rows: 20, theme: "night" });
    const allRuns = (frame: typeof opaque.frame) =>
      frame.lines.flatMap((line) => [...line]);
    expect(
      allRuns(opaque.frame).some(
        (run) =>
          run.bg !== undefined &&
          (run.bg[0] !== theme.bg[0] || run.bg[1] !== theme.bg[1] || run.bg[2] !== theme.bg[2]),
      ),
    ).toBe(true);
    for (const run of allRuns(transparent.frame)) {
      if (run.bg) expect(run.bg).toEqual(theme.bg);
    }
    expect(allRuns(half.frame).map((run) => run.bg)).not.toEqual(
      allRuns(opaque.frame).map((run) => run.bg),
    );
    expect(mixRgb(theme.bg, theme.paneBg, 0.5)).toEqual(
      mixRgb(theme.bg, theme.paneBg, 0.5),
    );
  });

  test("pointerEvents none skips hit targets while still rendering", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          pointerEvents: "none",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "LockedPane" }],
          },
        },
        {
          id: "top",
          root: {
            kind: "pipe",
            id: "top-root",
            flowAxis: "y",
            defaultLength: "fit",
            children: [{ kind: "pane", id: "top-p", title: "TopPane" }],
          },
        },
      ],
    });
    const result = renderLayoutToGrid(doc, { cols: 80, rows: 24 });
    // Top layer is active; main is still painted before it.
    expect(result.grid.toPlainText()).toContain("LockedPane");
    const mainHits = result.hitMap
      .all()
      .filter((hit) => hit.layerId === "main" && hit.kind !== "empty-canvas");
    expect(mainHits).toHaveLength(0);
  });

  test("hidden `_` layers and child nodes are filtered unless showHidden is true", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "visible",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "visible", title: "VisiblePane" },
              { kind: "pane", id: "_secret", title: "SecretPane" },
            ],
          },
        },
        {
          id: "_hud",
          root: {
            kind: "pipe",
            id: "_hud-root",
            flowAxis: "y",
            defaultLength: "fit",
            children: [{ kind: "pane", id: "_hud-pane", title: "HudPane" }],
          },
        },
      ],
    });
    const hidden = renderLayoutToGrid(doc, { cols: 80, rows: 24 });
    const hiddenText = hidden.grid.toPlainText();
    expect(hiddenText).toContain("VisiblePane");
    expect(hiddenText.includes("SecretPane")).toBe(false);
    expect(hiddenText.includes("HudPane")).toBe(false);
    expect(
      hidden.hitMap
        .all()
        .some((hit) => hit.nodeId === "_secret" || hit.layerId === "_hud"),
    ).toBe(false);

    const shown = renderLayoutToGrid(doc, { cols: 80, rows: 24, showHidden: true });
    const shownText = shown.grid.toPlainText();
    expect(shownText).toContain("SecretPane");
    expect(shownText).toContain("HudPane");
  });

  test("mod target, drop indicator, picked banner, drag preview and frame diffing", () => {
    const doc = createLayout({
      activeLayerId: "main",
      layers: [
        {
          id: "main",
          activePaneId: "p",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "p", title: "Pane" }],
          },
        },
      ],
    });
    const result = renderLayoutToGrid(doc, {
      cols: 80,
      rows: 24,
      modTargetId: "p",
      dropIndicator: {
        kind: "insert",
        rect: { x: 5, y: 6, width: 20, height: 1 },
        axis: "y",
      },
      pickedNodeId: "p",
      dragPreview: { col: 3, row: 2, label: "drag-me" },
    });
    const text = result.grid.toPlainText();
    expect(text).toContain("◆");
    expect(text).toContain("picked: p");
    expect(text).toContain("━");
    expect(text).toContain("drag-me");
    const row2 = text.split("\n")[2]!;
    expect(row2).toContain("drag-me");

    // Resize crosshair suppresses the redundant floating drag preview badge.
    const resizing = renderLayoutToGrid(doc, {
      cols: 80,
      rows: 24,
      resizeCrosshair: ["p"],
      dragPreview: { col: 3, row: 2, label: "size 999" },
    });
    const resizingText = resizing.grid.toPlainText();
    expect(resizingText).not.toContain("size 999");
    expect(resizingText).toContain("┼");

    const first = renderLayoutFrame(doc, { cols: 50, rows: 16 });
    expect(first.frame.dirtyRows).toBeUndefined();
    const second = renderLayoutFrame(doc, { cols: 50, rows: 16 }, first.grid);
    expect(second.frame.dirtyRows).toEqual([]);
  });
});

describe("TuiHitMap", () => {
  test("resolves top-most first and supports clipping/clear helpers", () => {
    const map = new TuiHitMap();
    map.add({ kind: "empty-canvas", rect: { x: 0, y: 0, width: 10, height: 5 } });
    map.register({
      kind: "pane-body",
      rect: { x: 2, y: 1, width: 4, height: 3 },
      paneId: "p1",
    });
    map.push({
      kind: "splitter-flow",
      rect: { x: 3, y: 1, width: 1, height: 3 },
      pipeId: "root",
    });
    expect(map.size).toBe(3);
    expect(map.hitTest(3, 2)?.kind).toBe("splitter-flow");
    expect(map.hitTest(2, 1)?.kind).toBe("pane-body");
    expect(map.hitTest(0, 0)?.kind).toBe("empty-canvas");
    expect(map.hitTest(99, 99)).toBeNull();
    expect(map.hitTestAll(3, 2).map((hit) => hit.kind)).toEqual([
      "splitter-flow",
      "pane-body",
      "empty-canvas",
    ]);
    expect(map.all()).toHaveLength(3);
    map.clear();
    expect(map.size).toBe(0);
    expect(map.hitTest(3, 2)).toBeNull();
  });
});


describe("renderLayoutIntoRect sub-layout helper", () => {
  test("renders a protected settings LayoutDoc into a translated rect with scoped hits", () => {
    const target = createPipe({
      id: "target",
      flowAxis: "x",
      label: "Target",
      children: [],
    });
    const settingsDoc = buildSettingsLayoutDoc({
      targetPipe: target,
      resolvedFlow: "scroll",
      resolvedStripPosition: "bottom",
      tabs: [
        { id: "tabs", title: "Tabs", size: "fill" },
        { id: "fields", title: "Prefs", size: 0 },
      ],
      activeTabId: "tabs",
    });
    const grid = new CellGrid(60, 24);
    grid.clear();
    const hitMap = new TuiHitMap();
    const rect = { x: 5, y: 3, width: 48, height: 18 };
    renderLayoutIntoRect(
      grid,
      hitMap,
      settingsDoc,
      rect,
      {
        themeOverride: resolveTuiTheme("day", false),
        density: "compact",
        layoutOptions: {
          padding: 0,
          scrollPadding: 0,
          gap: 0,
          headerSize: 20,
          minPaneWidth: 0,
          minPaneHeight: 0,
          minPipeSize: 0,
        },
      },
      "settings",
    );
    const hits = hitMap.all();
    expect(
      hits.every(
        (hit) =>
          hit.rect.x >= rect.x &&
          hit.rect.y >= rect.y &&
          hit.rect.x + hit.rect.width <= rect.x + rect.width &&
          hit.rect.y + hit.rect.height <= rect.y + rect.height,
      ),
    ).toBe(true);
    const tabHits = hits.filter((hit) => hit.action === "settingsTab");
    expect(tabHits.map((hit) => hit.meta?.tab)).toEqual(["tabs", "fields"]);
    expect(tabHits.every((hit) => hit.meta?.scope === "settings" && hit.meta?.subDoc === true)).toBe(true);
    expect(hits.some((hit) => hit.kind === "pane-body" && hit.paneId === "_settings:tabs")).toBe(true);
    expect(
      hits.some(
        (hit) =>
          (hit.kind === "pane-close" || hit.kind === "strip-tab-close") &&
          String(hit.paneId ?? hit.nodeId ?? "").startsWith("_settings"),
      ),
    ).toBe(false);
    expect(hits.some((hit) => hit.kind === "strip-add" && hit.pipeId === "_settings")).toBe(false);
    const text = grid.toPlainText();
    expect(text).toContain("[Tabs]");
    expect(text).toContain("[Prefs]");
  });
});
