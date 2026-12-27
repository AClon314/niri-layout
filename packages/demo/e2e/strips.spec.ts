import { expect, test, type Browser, type Page } from "@playwright/test";
import { clearLayout, replaceShellCode } from "./helpers.ts";

import { ANDROID_CHROME_USER_AGENT } from "./testEnv.ts";
/**
 * v0.1.0 strip + touch coverage:
 * - every pipe has a default pipeName, rendered as a clickable label button;
 * - the "+" button is pinned (never covered by chips), chips scroll, wheel
 *   scrolls horizontally, active chip auto-scrolls into view;
 * - chip drag reorders within a pipe, joins another pipe, and detaches a pane
 *   into a new pipe when dropped outside the layout;
 * - touch: tap chip, tap "+", swipe strip scroll, long-press chip drag, pane
 *   header drag, splitter resize.
 */

const GRAPH_STRIP = '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip';

interface DocShape {
  children: Record<string, string[]>;
  labels: Record<string, string | undefined>;
  activePane: string | null;
  pipes: number;
}

async function shape(page: Page): Promise<DocShape> {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const children: Record<string, string[]> = {};
    const labels: Record<string, string | undefined> = {};
    let pipes = 0;
    for (const node of Object.values(doc.nodes)) {
      if (node.kind !== "pipe") continue;
      pipes += 1;
      children[node.id] = [...node.children];
      labels[node.id] = node.label;
    }
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId) ?? doc.layers[0];
    return { children, labels, activePane: layer?.activePaneId ?? null, pipes };
  });
}

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(350);
}

test("every pipe has a default pipeName and its label button renames it", async ({ page }) => {
  await open(page);
  const state = await shape(page);
  for (const [id, label] of Object.entries(state.labels)) {
    expect(label, `pipe ${id}`).toBeTruthy();
  }
  // Unlabelled seed pipes got deterministic "Group N" defaults.
  expect(state.labels["pipe-graph"]).toMatch(/^Group \d+$/);
  const label = page.locator(`${GRAPH_STRIP} .nl-pipe-strip-label`);
  await expect(label).toHaveJSProperty("tagName", "BUTTON");
  await expect(label).toHaveAttribute("data-pipe-id", "pipe-graph");

  // pipeName is now a settings tab: clicking it opens the pipe settings.
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect(label).toHaveClass(/is-active/);
  await expect(
    settings.locator('.nl-settings-pane[data-settings-panel="tabs"] .nl-pipe-settings-row'),
  ).toHaveCount(2);
  page.once("dialog", (dialog) => void dialog.accept("Renamed Group"));
  await settings.locator('[data-settings-action="rename"]').click();
  await expect(label).toHaveText("Renamed Group");
  expect((await shape(page)).labels["pipe-graph"]).toBe("Renamed Group");
  // The toolbar Group button was removed; pipeName is configured in the strip.
  await expect(page.locator('#actions button[data-action="group-meta"]')).toHaveCount(0);
  await label.click();
  await expect(settings).toHaveCount(0);
});

test("pinned + is never covered by chips while the strip scrolls", async ({ page }) => {
  await open(page);
  const add = page.locator(`${GRAPH_STRIP} .nl-pipe-strip-add`);
  const before = await add.boundingBox();
  for (let i = 0; i < 14; i += 1) await add.click();
  await page.waitForTimeout(200);

  const report = await page.evaluate(() => {
    const strip = document.querySelector('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip')!;
    const tabs = strip.querySelector<HTMLElement>(".nl-pipe-strip-tabs")!;
    const addEl = strip.querySelector<HTMLElement>(".nl-pipe-strip-add")!;
    const addRect = addEl.getBoundingClientRect();
    const stripRect = strip.getBoundingClientRect();
    const under = document.elementFromPoint(
      addRect.left + addRect.width / 2,
      addRect.top + addRect.height / 2,
    );
    const chips = [...tabs.querySelectorAll<HTMLElement>(".nl-pipe-strip-tab")];
    const chipRects = chips.map((chip) => chip.getBoundingClientRect());
    const active = tabs.querySelector<HTMLElement>(".nl-pipe-strip-tab.is-active")!;
    const tabsRect = tabs.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    return {
      overflow: tabs.scrollWidth > tabs.clientWidth,
      scrollLeft: tabs.scrollLeft,
      addPinned: Math.abs(addRect.right - stripRect.right) < 1.5,
      underAdd: under === addEl || addEl.contains(under),
      chipsOverAdd: chipRects.filter((r) => r.right > addRect.left + 0.5 && r.left < addRect.right).length,
      activeVisible: activeRect.left >= tabsRect.left - 1 && activeRect.right <= tabsRect.right + 1,
      addBg: getComputedStyle(addEl).backgroundColor,
      stripBg: getComputedStyle(strip).backgroundColor,
      children: document.querySelectorAll('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tab').length,
    };
  });
  expect(report.children).toBe(16);
  expect(report.overflow).toBe(true);
  expect(report.scrollLeft).toBeGreaterThan(0);
  expect(report.addPinned).toBe(true);
  expect(report.underAdd).toBe(true);
  expect(report.chipsOverAdd).toBe(0);
  expect(report.activeVisible).toBe(true);
  expect(report.addBg).not.toBe(report.stripBg);

  const after = await add.boundingBox();
  expect(after!.x).toBeCloseTo(before!.x, 0);
  expect(after!.width).toBeCloseTo(before!.width, 0);

  // Vertical wheel scrolls the strip horizontally.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tabs')!.scrollLeft = 0;
  });
  const tabsBox = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tabs`).boundingBox())!;
  await page.mouse.move(tabsBox.x + tabsBox.width / 2, tabsBox.y + tabsBox.height / 2);
  await page.mouse.wheel(0, 140);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tabs')!
            .scrollLeft,
      ),
    )
    .toBeGreaterThan(0);

  // "+" still works after scrolling.
  await add.click();
  await expect.poll(async () => (await shape(page)).children["pipe-graph"]?.length).toBe(17);
});

test("chip drag reorders, joins another pipe, and detaches a pane into a new pipe", async ({ page }) => {
  await open(page);

  // Reorder within the same strip: drag "symbols" before "graph".
  const graph = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="graph"]`).boundingBox())!;
  const symbols = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="symbols"]`).boundingBox())!;
  await page.mouse.move(symbols.x + symbols.width / 2, symbols.y + symbols.height / 2);
  await page.mouse.down();
  await page.mouse.move(graph.x + 8, graph.y + graph.height / 2, { steps: 8 });
  await expect(page.locator(`${GRAPH_STRIP} .nl-drop-line`)).toHaveCount(1);
  await page.mouse.up();
  await expect.poll(async () => (await shape(page)).children["pipe-graph"]).toEqual(["symbols", "graph"]);

  // Join another pipe by dropping a chip on its strip.
  const diag = (await page.locator('.nl-pipe-strip-tab[data-child-id="diagnostics"]').boundingBox())!;
  const targetTabs = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tabs`).boundingBox())!;
  await page.mouse.move(diag.x + diag.width / 2, diag.y + diag.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetTabs.x + targetTabs.width - 4, targetTabs.y + targetTabs.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => (await shape(page)).children["pipe-graph"])
    .toEqual(["symbols", "graph", "diagnostics"]);
  expect((await shape(page)).children["pipe-source"]).toEqual(["source", "imports"]);

  // Detach by dragging a chip outside the layout (onto the toolbar) with
  // drag-out pop-out disabled so the in-layout detach semantics are exercised.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-out-popout", popout: "none" });
    demo.handle.layout.update(demo.history.doc);
  });
  const before = await shape(page);
  // Bring the strip back to the start so the "symbols" chip is visible.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tabs')!.scrollLeft = 0;
  });
  const chip = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="symbols"]`).boundingBox())!;
  await page.mouse.move(chip.x + chip.width / 2, chip.y + chip.height / 2);
  await page.mouse.down();
  await page.mouse.move(60, 40, { steps: 12 });
  await expect(page.locator(".nl-drag-ghost.is-detach")).toHaveCount(1);
  await expect(page.locator(".nl-drag-ghost")).toContainText("new group");
  // dragOutPopout=none keeps in-layout detach semantics (no pop-out cue).
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
  await page.mouse.up();

  await expect.poll(async () => (await shape(page)).pipes).toBe(before.pipes + 1);
  const after = await shape(page);
  expect(after.children["pipe-graph"]).toEqual(["graph", "diagnostics"]);
  expect(after.activePane).toBe("symbols");
  const newPipe = Object.keys(after.children).find((id) => !(id in before.children))!;
  expect(after.children[newPipe]).toEqual(["symbols"]);
  expect(after.labels[newPipe]).toMatch(/^(Red|Orange|Yellow|Green|Cyan|Blue|Purple)\d*$/);
  // The detached group sits right after its source pipe in the root.
  const rootChildren = after.children["root"]!;
  expect(rootChildren.indexOf(newPipe)).toBe(rootChildren.indexOf("pipe-graph") + 1);

  // Undo is a single step (wrap-pane).
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(async () => (await shape(page)).children["pipe-graph"]).toEqual([
    "symbols",
    "graph",
    "diagnostics",
  ]);
});

test("title drag and tab drag share the same targets, ghost style and strip/body drops", async ({
  page,
}) => {
  await open(page);
  const ghostMetrics = async () =>
    page.locator(".nl-drag-ghost").evaluate((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return { height: rect.height, fontSize: style.fontSize, padding: style.padding };
    });

  // Title drag onto another pipe's tabs bar shows the strip insertion line.
  const sourceHeader = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const graphTabs = (await page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-tabs').boundingBox())!;
  await page.mouse.move(sourceHeader.x + 40, sourceHeader.y + sourceHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(sourceHeader.x + 60, sourceHeader.y + sourceHeader.height / 2 + 8, { steps: 3 });
  await page.mouse.move(graphTabs.x + 18, graphTabs.y + graphTabs.height / 2, { steps: 12 });
  const titleGhost = await ghostMetrics();
  await expect(page.locator(".nl-drag-ghost")).not.toHaveClass(/is-chip/);
  await expect(page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-drop-line')).toHaveCount(1);
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveCount(0);
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const graph = doc.nodes["pipe-graph"] as { children: string[] };
      const source = doc.nodes["pipe-source"] as { children: string[] };
      return { graph: graph.children, source: source.children };
    }))
    .toEqual({ graph: ["source", "graph", "symbols"], source: ["diagnostics", "imports"] });
  await page.waitForTimeout(260);

  // Tab(chip) drag onto another pane's upper scroll area uses the same X zones.
  const diagnosticsChip = (await page.locator('.nl-pipe-strip-tab[data-child-id="diagnostics"]').boundingBox())!;
  const graphPane = (await page.locator('.nl-pane[data-pane-id="graph"]').boundingBox())!;
  await page.mouse.move(diagnosticsChip.x + diagnosticsChip.width / 2, diagnosticsChip.y + diagnosticsChip.height / 2);
  await page.mouse.down();
  await page.mouse.move(diagnosticsChip.x + diagnosticsChip.width / 2 + 16, diagnosticsChip.y + 4, { steps: 4 });
  await page.mouse.move(graphPane.x + graphPane.width / 2, graphPane.y + graphPane.height * 0.5, { steps: 12 });
  const chipGhost = await ghostMetrics();
  expect(chipGhost).toEqual(titleGhost);
  await expect(page.locator(".nl-drag-ghost")).not.toHaveClass(/is-chip/);
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveCount(1);
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const panes = new Set(Object.values(doc.nodes).filter((n) => n.kind === "pane").map((n) => n.id));
      const grouped = Object.values(doc.nodes).filter(
        (node) =>
          node.kind === "pipe" &&
          node.children.includes("graph") &&
          node.children.includes("diagnostics"),
      ).length;
      return { grouped, panes: panes.has("diagnostics") };
    }))
    .toEqual({ grouped: 1, panes: true });
});

test("strip + separator shadow appears only when the tabs actually overflow", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+t");
  const pipe = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const strip = pipe.locator(":scope > .nl-pipe-strip");
  const add = strip.locator(".nl-pipe-strip-add");
  await expect(strip).toBeVisible();
  // Wide default column: two chips fit, so no separator shadow yet.
  await expect
    .poll(() => strip.evaluate((element) => element.getAttribute("data-tabs-overflow")))
    .not.toBe("true");
  await expect(add).toHaveCSS("box-shadow", "none");
  for (let index = 0; index < 12; index += 1) {
    await add.click();
  }
  await expect(strip).toHaveAttribute("data-tabs-overflow", "true");
  await expect
    .poll(() => add.evaluate((element) => getComputedStyle(element).boxShadow))
    .not.toBe("none");
});

test("singleton pipe shows its member title but keeps pipeName for when it grows", async ({
  page,
}) => {
  await open(page);
  const rootStrip = '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-strip';
  const rootChip = page.locator(`${rootStrip} .nl-pipe-strip-tab[data-child-id="pipe-rail"]`);
  // pipe-rail is a singleton: parent strip displays the pane title, not Group N.
  await expect(rootChip).toContainText("list · outline");
  const storedLabel = await page.evaluate(() => {
    const pipe = window.__niriDemo.doc().nodes["pipe-rail"] as { label?: string };
    return pipe.label;
  });
  expect(storedLabel).toMatch(/^Group \d+$/);

  // A blank pane added via the JS shell to another singleton pipe follows the
  // same rule; when a second pane joins, the stored pipeName comes back.
  await page.keyboard.press("Alt+R");
  const shellPane = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shellPane.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  await replaceShellCode(page, shellPane, 'return niri.pane.add("blank", { pipeId: "pipe-rail" }).id;');
  await shellPane.locator(".nl-shell-run").click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const pipe = window.__niriDemo.doc().nodes["pipe-rail"] as { children: string[] };
        return pipe.children.length;
      }),
    )
    .toBe(2);

  const rail = page.locator('.nl-pipe[data-node-id="pipe-rail"]');
  await expect(rail.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label")).toHaveText(storedLabel!);
  await expect(rail.locator(":scope > .nl-pipe-strip .nl-pipe-strip-tab")).toHaveCount(2);
  await expect(rail.locator('.nl-pipe-strip-tab[data-child-kind="pane"]').last()).toContainText("blank ·");
  // Parent strip falls back to the remembered pipeName once the pipe has >1 child.
  await expect(rootChip).toContainText(storedLabel!);
});

test("singleton pane has no tabs; joining a second pane forms the group; panes can append into another pipe", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(150);


  const inspect = () =>
    page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId)!;
      const root = doc.nodes[layer.rootId] as { children: string[] };
      const el = document.querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"]');
      const pipes = root.children
        .filter((id) => doc.nodes[id]?.kind === "pipe")
        .map((id) => {
          const pipe = doc.nodes[id] as { flowAxis: string; children: string[]; label?: string };
          const pe = document.querySelector<HTMLElement>(
            `.nl-layer[data-layer-id="workbench"] .nl-pipe[data-node-id="${id}"]`,
          );
          return {
            id,
            flowAxis: pipe.flowAxis,
            children: pipe.children,
            label: pipe.label,
            width: pe?.getBoundingClientRect().width ?? 0,
            strips: pe?.querySelectorAll(":scope > .nl-pipe-strip").length ?? 0,
            chips: pe?.querySelectorAll(":scope > .nl-pipe-strip .nl-pipe-strip-tab").length ?? 0,
          };
        });
      const rootKinds = root.children.map((id) => doc.nodes[id]?.kind ?? null);
      const paneEl = document.querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"] .nl-pane');
      return {
        rootChildren: root.children,
        rootKinds,
        pipes,
        paneWidth: paneEl?.getBoundingClientRect().width ?? 0,
        layerWidth: el?.getBoundingClientRect().width ?? 0,
      };
    });

  // First pane: a direct root pane (no wrapper pipe), half-width column and
  // full 100cqmin height in the landscape viewport.
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(120);
  const one = await inspect();
  expect(one.rootChildren).toHaveLength(1);
  expect(one.rootKinds).toEqual(["pane"]);
  expect(one.pipes).toHaveLength(0);
  const ratio = one.paneWidth / one.layerWidth;
  expect(ratio).toBeGreaterThan(0.45);
  expect(ratio).toBeLessThan(0.52);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const paneId = (doc.nodes.root as { children: string[] }).children[0]!;
      const paneBox = window.__niriDemo.handle.layout.geometry.byId.get(paneId)!;
      const rootBox = window.__niriDemo.handle.layout.geometry.byId.get("root")!;
      return { paneHeight: paneBox.height, innerHeight: rootBox.inner.height };
    }),
  ).toEqual({ paneHeight: expect.any(Number), innerHeight: expect.any(Number) });
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const paneId = (doc.nodes.root as { children: string[] }).children[0]!;
      const paneBox = window.__niriDemo.handle.layout.geometry.byId.get(paneId)!;
      const rootBox = window.__niriDemo.handle.layout.geometry.byId.get("root")!;
      return Math.abs(paneBox.height - rootBox.inner.height) < 1;
    }),
  ).toBe(true);
  // Width is stable: no content-measurement shrink loop.
  await page.waitForTimeout(550);
  const laterWidth = await page.evaluate(
    () =>
      document
        .querySelector<HTMLElement>('.nl-layer[data-layer-id="workbench"] .nl-pane')!
        .getBoundingClientRect().width,
  );
  expect(laterWidth).toBeCloseTo(one.paneWidth, 1);

  // Second pane also appends directly into root — no wrapper pipe or strip.
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(150);
  const two = await inspect();
  expect(two.rootChildren).toHaveLength(2);
  expect(two.rootKinds).toEqual(["pane", "pane"]);
  expect(two.pipes).toHaveLength(0);

  await page.keyboard.press("Alt+q");
  await page.waitForTimeout(150);
  const backToOne = await inspect();
  expect(backToOne.rootChildren).toHaveLength(1);
  expect(backToOne.rootKinds).toEqual(["pane"]);
  expect(backToOne.pipes).toHaveLength(0);

  // Fresh clear: Pipe + still creates an explicit vertical singleton group;
  // adding another pipe gives two independent groups side by side in root.
  await clearLayout(page);
  await page.waitForTimeout(150);
  await page.evaluate(() => window.__niriDemo.runAction("add-pipe"));
  await page.waitForTimeout(150);
  await page.evaluate(() => window.__niriDemo.runAction("add-pipe"));
  await page.waitForTimeout(300);
  const twoPipes = await inspect();
  expect(twoPipes.pipes).toHaveLength(2);
  expect(twoPipes.pipes.map((pipe) => pipe.flowAxis)).toEqual(["y", "y"]);
  expect(twoPipes.pipes[0]!.children).toHaveLength(1);
  expect(twoPipes.pipes[1]!.children).toHaveLength(1);
  expect(twoPipes.pipes[1]!.strips).toBe(0);
  expect(twoPipes.pipes[1]!.width).toBeCloseTo(twoPipes.pipes[0]!.width, 0);

  const source = twoPipes.pipes[1]!;
  const target = twoPipes.pipes[0]!;
  const movedPane = source.children[0]!;
  const header = (await page.locator(`.nl-pane[data-pane-id="${movedPane}"] .nl-pane-header`).boundingBox())!;
  const targetBody = (await page.locator(`.nl-pipe[data-node-id="${target.id}"] .nl-pipe-body`).boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBody.x + targetBody.width / 2, targetBody.y + targetBody.height - 35, { steps: 12 });
  await expect(page.locator(".nl-drop-indicator")).toHaveCount(1);
  await page.mouse.up();

  await expect
    .poll(async () => (await shape(page)).children[target.id])
    .toEqual([...target.children, movedPane]);
  // The emptied singleton source group is pruned; the target now has 2 tabs.
  const after = await inspect();
  expect(after.pipes).toHaveLength(1);
  expect(after.pipes[0]!.id).toBe(target.id);
  expect(after.pipes[0]!.chips).toBe(2);
});

test("drag label ghost follows the current theme instead of a fixed dark chip", async ({ page }) => {
  await open(page);
  const root = page.locator(".nl-root");
  await expect(root).toHaveAttribute("data-theme", "day");
  const startGhost = async () => {
    const header = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
    await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
    await page.mouse.down();
    await page.mouse.move(header.x + header.width / 2 + 12, header.y + header.height / 2 + 8, { steps: 4 });
    const ghost = page.locator(".nl-drag-ghost");
    await expect(ghost).toHaveCount(1);
    return ghost;
  };
  const readThemeProbe = async (theme: string) => {
    await expect(root).toHaveAttribute("data-theme", theme);
    return page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.cssText =
        "position:absolute;left:-9999px;background:var(--layout-tab-active);color:var(--layout-fg)";
      document.querySelector(".nl-root")!.appendChild(probe);
      const style = getComputedStyle(probe);
      const result = { bg: style.backgroundColor, color: style.color };
      probe.remove();
      return result;
    });
  };
  const dayGhost = await startGhost();
  expect(await dayGhost.getAttribute("data-theme")).toBe("day");
  expect(
    await dayGhost.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    }),
  ).toEqual(await readThemeProbe("day"));
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);

  // Cycle Auto -> Day -> Night -> Warm, then drag again: warm surface + ink text.
  const themeButton = page.locator('#actions button[data-action="theme"]');
  for (let i = 0; i < 6 && (await root.getAttribute("data-theme")) !== "warm"; i += 1) {
    await themeButton.click();
    await page.waitForTimeout(140);
  }
  const warmGhost = await startGhost();
  expect(await warmGhost.getAttribute("data-theme")).toBe("warm");
  expect(
    await warmGhost.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    }),
  ).toEqual(await readThemeProbe("warm"));
  await page.keyboard.press("Escape");
});

test("drag hint follows the current theme instead of a fixed dark badge", async ({ page }) => {
  await open(page);
  const root = page.locator(".nl-root");
  await expect(root).toHaveAttribute("data-theme", "day");
  const sourceHeader = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox())!;
  const dragToGroup = async () => {
    await page.mouse.move(sourceHeader.x + 20, sourceHeader.y + sourceHeader.height / 2);
    await page.mouse.down();
    await page.mouse.move(sourceHeader.x + 36, sourceHeader.y + sourceHeader.height / 2 + 6, { steps: 3 });
    await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.78, { steps: 12 });
    const hint = page.locator(".nl-drop-hint");
    await expect(hint).toHaveCount(1);
    return hint;
  };
  const readHintThemeProbe = async (theme: string) => {
    await expect(root).toHaveAttribute("data-theme", theme);
    return page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.cssText =
        "position:absolute;left:-9999px;background:var(--layout-tab-active);color:var(--layout-fg)";
      document.querySelector(".nl-root")!.appendChild(probe);
      const style = getComputedStyle(probe);
      const result = { bg: style.backgroundColor, color: style.color };
      probe.remove();
      return result;
    });
  };
  const dayHint = await dragToGroup();
  expect(await dayHint.getAttribute("data-theme")).toBe("day");
  expect(
    await dayHint.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    }),
  ).toEqual(await readHintThemeProbe("day"));
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-drop-hint")).toHaveCount(0);

  const themeButton = page.locator('#actions button[data-action="theme"]');
  for (let i = 0; i < 6 && (await root.getAttribute("data-theme")) !== "warm"; i += 1) {
    await themeButton.click();
    await page.waitForTimeout(140);
  }
  const warmHint = await dragToGroup();
  expect(await warmHint.getAttribute("data-theme")).toBe("warm");
  expect(
    await warmHint.evaluate((el) => {
      const style = getComputedStyle(el);
      return { bg: style.backgroundColor, color: style.color };
    }),
  ).toEqual(await readHintThemeProbe("warm"));
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-drop-hint")).toHaveCount(0);
});

test("touch: tap, swipe, long-press drag, pane header drag and splitter resize", async ({
  browser,
}: {
  browser: Browser;
}) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
    userAgent: ANDROID_CHROME_USER_AGENT,
  });
  // Each page starts from the seed doc (no cross-page persistence in this test).
  await context.addInitScript(() => {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  const client = await context.newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => {
    await client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
    });
  };
  const tap = async (x: number, y: number) => {
    await touch("touchStart", x, y);
    await page.waitForTimeout(40);
    await touch("touchEnd", 0, 0);
    await page.waitForTimeout(140);
  };

  // Tap a chip → focus that member.
  const symbolChip = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="symbols"]`).boundingBox())!;
  await tap(symbolChip.x + symbolChip.width / 2, symbolChip.y + symbolChip.height / 2);
  expect((await shape(page)).activePane).toBe("symbols");

  // Tap "+" → insert a pane into that pipe.
  const add = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-add`).boundingBox())!;
  await tap(add.x + add.width / 2, add.y + add.height / 2);
  await expect.poll(async () => (await shape(page)).children["pipe-graph"]?.length).toBe(3);

  // Swipe left on a chip scrolls the strip (no focus change, no drag).
  for (let i = 0; i < 8; i += 1) await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-add`).click();
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tabs')!.scrollLeft = 0;
  });
  const swipeChip = (await page.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab`).first().boundingBox())!;
  const sx = swipeChip.x + swipeChip.width / 2;
  const sy = swipeChip.y + swipeChip.height / 2;
  await touch("touchStart", sx, sy);
  for (let i = 1; i <= 4; i += 1) {
    await touch("touchMove", sx - i * 25, sy);
    await page.waitForTimeout(8);
  }
  await touch("touchEnd", 0, 0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector<HTMLElement>('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tabs')!
            .scrollLeft,
      ),
    )
    .toBeGreaterThan(0);

  // Fresh page for the long-press reorder + pane drag (the strip above is long).
  await page.close();
  const page2 = await context.newPage();
  await open(page2);
  const client2 = await context.newCDPSession(page2);
  const touch2 = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => {
    await client2.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
    });
  };
  const g = (await page2.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="graph"]`).boundingBox())!;
  const s = (await page2.locator(`${GRAPH_STRIP} .nl-pipe-strip-tab[data-child-id="symbols"]`).boundingBox())!;
  const hsx = s.x + s.width / 2;
  const hsy = s.y + s.height / 2;
  await touch2("touchStart", hsx, hsy);
  await page2.waitForTimeout(620);
  await expect(page2.locator(".nl-drag-ghost")).toHaveText("list · symbols");
  for (let i = 1; i <= 6; i += 1) {
    await touch2("touchMove", hsx + (g.x + 8 - hsx) * (i / 6), hsy);
    await page2.waitForTimeout(20);
  }
  await touch2("touchEnd", 0, 0);
  await expect
    .poll(async () => {
      const state = await page2.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes["pipe-graph"] as { children: string[] }).children;
      });
      return state;
    })
    .toEqual(["symbols", "graph"]);
  // Let the 150ms layout transition settle before reading pane geometry.
  await page2.waitForTimeout(260);

  // Touch pane header drag moves the pane into another pipe via the outer X
  // edge (inner diamond creates a nested pipe instead).
  const header = (await page2.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const sourcePane = (await page2.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  const hx = header.x + header.width / 2;
  const hy = header.y + header.height / 2;
  const bx = sourcePane.x + sourcePane.width / 2;
  const by = sourcePane.y + sourcePane.height - 8;
  await touch2("touchStart", hx, hy);
  for (let i = 1; i <= 8; i += 1) {
    await touch2("touchMove", hx + (bx - hx) * (i / 8), hy + (by - hy) * (i / 8));
    await page2.waitForTimeout(20);
  }
  await expect(page2.locator(".nl-root.is-dragging")).toHaveCount(1);
  await touch2("touchEnd", 0, 0);
  await expect
    .poll(() =>
      page2.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes["pipe-source"] as { children: string[] }).children;
      }),
    )
    .toContain("graph");

  // Touch splitter resize.
  const splitterLoc = page2
    .locator('.nl-layer[data-layer-id="workbench"] .nl-splitter[data-axis="x"]')
    .first();
  const splitter = (await splitterLoc.boundingBox())!;
  const splitterNodeId = (await splitterLoc.getAttribute("data-node-id"))!;
  const beforeSize = await page2.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes[id] as { size?: number } | undefined)?.size ?? null;
  }, splitterNodeId);
  const px = splitter.x + splitter.width / 2;
  const py = splitter.y + splitter.height / 2;
  await touch2("touchStart", px, py);
  for (let i = 1; i <= 5; i += 1) {
    await touch2("touchMove", px + i * 8, py);
    await page2.waitForTimeout(16);
  }
  await expect(page2.locator(".nl-root.is-resizing")).toHaveCount(1);
  await touch2("touchEnd", 0, 0);
  await expect
    .poll(() =>
      page2.evaluate((id) => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes[id] as { size?: number } | undefined)?.size ?? null;
      }, splitterNodeId),
    )
    .not.toBe(beforeSize);

  expect(errors).toEqual([]);
  await context.close();
});

test("active tab switch updates strip chips in place without rebuilding them", async ({ page }) => {
  await page.goto("/");
  const tabs = page.locator('.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab');
  await expect(tabs.nth(1)).toBeVisible();
  const firstChildId = (await tabs.nth(0).getAttribute("data-child-id"))!;
  const secondChildId = (await tabs.nth(1).getAttribute("data-child-id"))!;
  await tabs.nth(0).evaluate((el) => {
    (el as HTMLElement & { __chipProbe?: boolean }).__chipProbe = true;
  });
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveClass(/is-active/);
  await expect
    .poll(() =>
      page.evaluate(
        ({ firstId, secondId }) => {
          const first = document.querySelector<HTMLElement>(
            `.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab[data-child-id="${firstId}"]`,
          );
          const second = document.querySelector<HTMLElement>(
            `.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab[data-child-id="${secondId}"]`,
          );
          return {
            preserved: (first as (HTMLElement & { __chipProbe?: boolean }) | null)?.__chipProbe === true,
            firstActive: first?.classList.contains("is-active") ?? null,
            firstCurrent: first?.getAttribute("aria-current") ?? null,
            secondActive: second?.classList.contains("is-active") ?? null,
          };
        },
        { firstId: firstChildId, secondId: secondChildId },
      ),
    )
    .toEqual({
      preserved: true,
      firstActive: false,
      firstCurrent: null,
      secondActive: true,
    });
});
