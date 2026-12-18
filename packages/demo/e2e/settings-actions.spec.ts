import { expect, test, type Page } from "@playwright/test";

/**
 * Pipe settings actions + styling:
 * - default root pipe name is "niri";
 * - Full niri fills the layout root area without content bleeding past the strip;
 * - Web fill fills the browser viewport (distinct from full niri);
 * - Screen requests native Fullscreen API with the pipe filling the root;
 * - Expand enlarges via layout geometry while keeping scroll offsets and doc;
 * - Ungroup dissolves a pipe into its parent (root stays protected);
 * - active settings tab has an opaque background;
 * - rounded-rectangle CSS variables are easy to override per part.
 */

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(400);
}

const SOURCE_LABEL = '.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-strip .nl-pipe-strip-label';
const SOURCE_SETTINGS = '.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-settings';

async function openSourceSettings(page: Page): Promise<void> {
  await page.locator(SOURCE_LABEL).click();
  await expect(page.locator(SOURCE_SETTINGS)).toBeVisible();
}

test("default root pipeName is niri; root settings protects Ungroup", async ({ page }) => {
  await open(page);
  const rootLabel = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label');
  await expect(rootLabel).toHaveText("niri");
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect(settings.locator('[data-settings-action="dissolve"]')).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
});

test("active settings tab background is opaque", async ({ page }) => {
  await open(page);
  const label = page.locator(SOURCE_LABEL);
  await label.click();
  await expect(label).toHaveClass(/is-active/);
  const style = await label.evaluate((element) => {
    const computed = getComputedStyle(element as HTMLElement);
    return { background: computed.backgroundColor, image: computed.backgroundImage };
  });
  expect(style.image).toBe("none");
  expect(style.background).not.toBe("transparent");
  expect(style.background).not.toContain("/");
  expect(style.background).not.toMatch(/rgba\([^)]*,\s*0?(\.\d+)?\)$/);
});

test("Full niri fills the layout root and never lets content bleed over the strip", async ({ page }) => {
  await open(page);
  const rootRect = (await page.locator(".nl-root").boundingBox())!;
  await openSourceSettings(page);
  await page.locator(`${SOURCE_SETTINGS} [data-settings-action="fill-niri"]`).click();
  await page.waitForTimeout(300);

  await expect(page.locator(".nl-root")).toHaveClass(/is-fill-active/);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill?.mode)).toBe("niri");
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill?.nodeId)).toBe("pipe-source");

  const report = await page.evaluate(() => {
    const root = document.querySelector(".nl-root")!.getBoundingClientRect();
    const target = document.querySelector(".nl-root [data-node-id].is-fill-target") as HTMLElement;
    const body = target.querySelector(":scope > .nl-pipe-body") as HTMLElement;
    const strip = target.querySelector(":scope > .nl-pipe-strip") as HTMLElement;
    const targetRect = target.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const stripRect = strip.getBoundingClientRect();
    const underStrip = document.elementFromPoint(
      stripRect.left + stripRect.width / 2,
      stripRect.top + stripRect.height / 2,
    );
    return {
      root: { x: root.x, y: root.y, width: root.width, height: root.height, bottom: root.bottom },
      target: {
        x: targetRect.x,
        y: targetRect.y,
        width: targetRect.width,
        height: targetRect.height,
        bottom: targetRect.bottom,
      },
      targetOverflow: getComputedStyle(target).overflow,
      bodyOverflowY: getComputedStyle(body).overflowY,
      bodyScrollHeight: body.scrollHeight,
      bodyClientHeight: body.clientHeight,
      bodyBottom: bodyRect.bottom,
      stripTop: stripRect.top,
      stripBottom: stripRect.bottom,
      hitStrip: Boolean(underStrip?.closest(".nl-pipe-strip")),
    };
  });
  expect(report.target.x).toBeCloseTo(rootRect.x, 0);
  expect(report.target.y).toBeCloseTo(rootRect.y, 0);
  expect(report.target.width).toBeCloseTo(rootRect.width, 0);
  expect(report.target.height).toBeCloseTo(rootRect.height, 0);
  expect(report.target.bottom).toBeLessThanOrEqual(report.root.bottom + 0.5);
  expect(report.targetOverflow).toBe("hidden");
  expect(report.bodyOverflowY).toBe("auto");
  expect(report.bodyScrollHeight).toBeGreaterThan(report.bodyClientHeight);
  expect(report.bodyBottom).toBeCloseTo(report.stripTop, 0);
  expect(report.stripBottom).toBeLessThanOrEqual(report.root.bottom + 0.5);
  expect(report.hitStrip).toBe(true);

  // Scroll inside the target keeps the pipe fixed and its strip in place.
  await page.evaluate(() => {
    const target = document.querySelector(".nl-root [data-node-id].is-fill-target") as HTMLElement;
    target.querySelector<HTMLElement>(":scope > .nl-pipe-body")!.scrollTop = 140;
  });
  await page.waitForTimeout(80);
  const afterScroll = await page.evaluate(() => {
    const target = document.querySelector(".nl-root [data-node-id].is-fill-target") as HTMLElement;
    const body = target.querySelector<HTMLElement>(":scope > .nl-pipe-body")!;
    const strip = target.querySelector<HTMLElement>(":scope > .nl-pipe-strip")!;
    return {
      top: target.getBoundingClientRect().top,
      stripBottom: strip.getBoundingClientRect().bottom,
      scrollTop: body.scrollTop,
    };
  });
  expect(afterScroll.top).toBeCloseTo(rootRect.y, 0);
  expect(afterScroll.stripBottom).toBeLessThanOrEqual(report.root.bottom + 0.5);
  expect(afterScroll.scrollTop).toBeGreaterThan(100);

  // Reopen settings from the fixed pipe and exit via the action toggle.
  await page.locator(SOURCE_LABEL).click();
  const settings = page.locator(SOURCE_SETTINGS);
  await expect(settings.locator('[data-settings-action="fill-niri"]')).toHaveText("Exit full niri");
  await settings.locator('[data-settings-action="fill-niri"]').click();
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill)).toBeNull();
});

test("Web fill covers the browser viewport, distinct from Full niri", async ({ page }) => {
  await open(page);
  const rootRect = (await page.locator(".nl-root").boundingBox())!;
  const viewport = page.viewportSize()!;
  await openSourceSettings(page);
  await page.locator(`${SOURCE_SETTINGS} [data-settings-action="fill-web"]`).click();
  await page.waitForTimeout(300);

  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill?.mode)).toBe("web");
  const target = page.locator(".nl-root [data-node-id].is-fill-target");
  const rect = (await target.boundingBox())!;
  expect(rect.x).toBeCloseTo(0, 0);
  expect(rect.y).toBeCloseTo(0, 0);
  expect(rect.width).toBeCloseTo(viewport.width, 0);
  expect(rect.height).toBeCloseTo(viewport.height, 0);
  expect(rect.height).toBeGreaterThan(rootRect.height + 40);

  // Synthetic geometry also uses the full browser viewport (minus the pipe's
  // inner scroll inset, which keeps the active border visible).
  const scrollPad = await page.evaluate(() => window.__niriDemo.handle.layout.options.scrollPadding);
  const paneWidth = await page
    .locator('.nl-pipe[data-node-id="pipe-source"] .nl-pane[data-pane-id="source"]')
    .evaluate((element) => element.getBoundingClientRect().width);
  expect(paneWidth).toBeCloseTo(viewport.width - scrollPad * 2, 0);

  await page.locator(SOURCE_LABEL).click();
  const settings = page.locator(SOURCE_SETTINGS);
  await expect(settings.locator('[data-settings-action="fill-web"]')).toHaveText("Exit web fill");
  await settings.locator('[data-settings-action="fill-web"]').click();
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
});

test("Screen action requests native Fullscreen API and toggles off", async ({ page }) => {
  await open(page);
  const rootRect = (await page.locator(".nl-root").boundingBox())!;
  await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement & {
      requestFullscreen: () => Promise<void>;
    };
    (window as unknown as { __fsCalls: number }).__fsCalls = 0;
    root.requestFullscreen = () => {
      (window as unknown as { __fsCalls: number }).__fsCalls += 1;
      return Promise.resolve();
    };
  });
  await openSourceSettings(page);
  await page.locator(`${SOURCE_SETTINGS} [data-settings-action="screen"]`).click();
  await page.waitForTimeout(220);
  expect(await page.evaluate(() => (window as unknown as { __fsCalls: number }).__fsCalls)).toBe(1);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill?.nodeId)).toBe("pipe-source");
  const rect = (await page.locator(".nl-root [data-node-id].is-fill-target").boundingBox())!;
  expect(rect.x).toBeCloseTo(rootRect.x, 0);
  expect(rect.y).toBeCloseTo(rootRect.y, 0);
  expect(rect.width).toBeCloseTo(rootRect.width, 0);
  expect(rect.height).toBeCloseTo(rootRect.height, 0);

  await page.locator(SOURCE_LABEL).click();
  const settings = page.locator(SOURCE_SETTINGS);
  await expect(settings.locator('[data-settings-action="screen"]')).toHaveText("Exit screen");
  await settings.locator('[data-settings-action="screen"]').click();
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.fill)).toBeNull();
});

test("Expand enlarges to 100% after strips, keeps scroll and document, Escape restores", async ({ page }) => {
  await open(page);
  const before = await page.evaluate(() => {
    const docJson = JSON.stringify(window.__niriDemo.handle.layout.doc);
    const rootBody = document.querySelector(".nl-pipe.is-root > .nl-pipe-body") as HTMLElement;
    const colBody = document.querySelector('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body') as HTMLElement;
    rootBody.scrollLeft = 120;
    colBody.scrollTop = 60;
    const col = document.querySelector('.nl-pipe[data-node-id="pipe-source"]')!.getBoundingClientRect();
    const panes = Array.from(document.querySelectorAll('.nl-pipe[data-node-id="pipe-source"] .nl-pane')).map(
      (element) => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      },
    );
    return {
      docJson,
      scrollLeft: rootBody.scrollLeft,
      scrollTop: colBody.scrollTop,
      colWidth: col.width,
      colHeight: col.height,
      panes,
    };
  });
  expect(before.scrollLeft).toBe(120);
  expect(before.scrollTop).toBe(60);

  await openSourceSettings(page);
  await page.locator(`${SOURCE_SETTINGS} [data-settings-action="expand"]`).click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.expandedPipe)).toBe("pipe-source");
  await expect(page.locator(SOURCE_SETTINGS)).toHaveCount(0);

  const expanded = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const geometry = handle.layout.geometry;
    const root = geometry.layerById.get("workbench")!.root;
    const col = geometry.byId.get("pipe-source")!;
    const panes = Array.from(document.querySelectorAll('.nl-pipe[data-node-id="pipe-source"] .nl-pane')).map(
      (element) => {
        const id = (element as HTMLElement).dataset.paneId!;
        const box = geometry.byId.get(id)!;
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height, boxWidth: box.width, boxHeight: box.height };
      },
    );
    const rootBody = document.querySelector(".nl-pipe.is-root > .nl-pipe-body") as HTMLElement;
    const colBody = document.querySelector('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body') as HTMLElement;
    return {
      scrollPadding: geometry.options.scrollPadding,
      rootWidth: root.width,
      rootHeight: root.height,
      rootStrip: root.stripHeight,
      colWidth: col.width,
      colHeight: col.height,
      colStrip: col.stripHeight,
      panes,
      scrollLeft: rootBody.scrollLeft,
      scrollTop: colBody.scrollTop,
      docJson: JSON.stringify(handle.layout.doc),
    };
  });
  expect(expanded.docJson).toBe(before.docJson);
  const sp = expanded.scrollPadding;
  expect(expanded.colWidth).toBeCloseTo(expanded.rootWidth - sp * 2, 4);
  expect(expanded.colHeight).toBeCloseTo(expanded.rootHeight - expanded.rootStrip - sp * 2, 4);
  expect(expanded.colWidth).toBeGreaterThan(before.colWidth);
  expect(expanded.panes[0]!.boxHeight).toBeGreaterThan(before.panes[0]!.height);
  expect(expanded.panes).toHaveLength(3);
  const expectedPaneWidth = expanded.colWidth - sp * 2;
  const expectedPaneHeight = expanded.colHeight - expanded.colStrip - sp * 2;
  for (const pane of expanded.panes) {
    expect(pane.boxWidth).toBeCloseTo(expectedPaneWidth, 4);
    expect(pane.boxHeight).toBeCloseTo(expectedPaneHeight, 4);
    expect(pane.width).toBeCloseTo(expectedPaneWidth, 0);
    expect(pane.height).toBeCloseTo(expectedPaneHeight, 0);
  }
  expect(expanded.scrollLeft).toBe(120);
  expect(expanded.scrollTop).toBe(60);

  // Escape collapses without changing the doc and restores original sizes.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(260);
  expect(await page.evaluate(() => window.__niriDemo.handle.overlays.expandedPipe)).toBeNull();
  const after = await page.evaluate(() => {
    const col = document.querySelector('.nl-pipe[data-node-id="pipe-source"]')!.getBoundingClientRect();
    const panes = Array.from(document.querySelectorAll('.nl-pipe[data-node-id="pipe-source"] .nl-pane')).map(
      (element) => {
        const rect = element.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      },
    );
    return { colWidth: col.width, colHeight: col.height, panes };
  });
  expect(after.colWidth).toBeCloseTo(before.colWidth, 0);
  expect(after.colHeight).toBeCloseTo(before.colHeight, 0);
  expect(after.panes[0]!.height).toBeCloseTo(before.panes[0]!.height, 0);
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.handle.layout.doc))).toBe(before.docJson);
});

test("Expand state machine is single-target and toggles cleanly", async ({ page }) => {
  await open(page);
  const state = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const widthOf = (id: string) => {
      const box = handle.layout.geometry.byId.get(id)!;
      const root = handle.layout.geometry.layerById.get("workbench")!.root;
      return { width: box.width, rootWidth: root.width };
    };
    const scrollPadding = handle.layout.geometry.options.scrollPadding;
    const before = { source: widthOf("pipe-source"), graph: widthOf("pipe-graph") };
    handle.overlays.togglePipeExpand("root"); // root cannot expand
    const afterRootAttempt = handle.overlays.expandedPipe;
    handle.overlays.togglePipeExpand("pipe-source");
    const sourceActive = handle.overlays.expandedPipe;
    const sourceExpanded = widthOf("pipe-source");
    const graphWhileSource = widthOf("pipe-graph");
    handle.overlays.togglePipeExpand("pipe-graph"); // switching target is exclusive
    const graphActive = handle.overlays.expandedPipe;
    const sourceRestored = widthOf("pipe-source");
    const graphExpanded = widthOf("pipe-graph");
    handle.overlays.togglePipeExpand("pipe-graph");
    const cleared = handle.overlays.expandedPipe;
    const after = { source: widthOf("pipe-source"), graph: widthOf("pipe-graph") };
    return {
      scrollPadding,
      before,
      afterRootAttempt,
      sourceActive,
      sourceExpanded,
      graphWhileSource,
      graphActive,
      sourceRestored,
      graphExpanded,
      cleared,
      after,
    };
  });
  expect(state.afterRootAttempt).toBeNull();
  expect(state.sourceActive).toBe("pipe-source");
  expect(state.sourceExpanded.width).toBeCloseTo(state.before.source.rootWidth - state.scrollPadding * 2, 4);
  expect(state.graphWhileSource.width).toBeCloseTo(state.before.graph.width, 4);
  expect(state.graphActive).toBe("pipe-graph");
  expect(state.sourceRestored.width).toBeCloseTo(state.before.source.width, 4);
  expect(state.graphExpanded.width).toBeCloseTo(state.before.graph.rootWidth - state.scrollPadding * 2, 4);
  expect(state.cleared).toBeNull();
  expect(state.after.source.width).toBeCloseTo(state.before.source.width, 4);
  expect(state.after.graph.width).toBeCloseTo(state.before.graph.width, 4);
});

test("Ungroup dissolves a pipe into its parent and undo restores it", async ({ page }) => {
  await open(page);
  await openSourceSettings(page);
  await page.locator(`${SOURCE_SETTINGS} [data-settings-action="dissolve"]`).click();
  await page.waitForTimeout(240);
  await expect(page.locator(SOURCE_SETTINGS)).toHaveCount(0);
  const state = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[]; label: string };
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId) ?? doc.layers[0];
    return {
      hasPipe: Boolean(doc.nodes["pipe-source"]),
      rootChildren: root.children,
      rootLabel: root.label,
      activePane: layer?.activePaneId ?? null,
    };
  });
  expect(state.hasPipe).toBe(false);
  expect(state.rootChildren).toEqual(["pipe-graph", "source", "diagnostics", "imports", "pipe-column", "pipe-notes", "pipe-rail"]);
  expect(state.rootLabel).toBe("niri");
  expect(state.activePane).toBe("graph");

  await page.locator('#actions button[data-action="undo"]').click();
  await page.waitForTimeout(240);
  const restored = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const pipe = doc.nodes["pipe-source"] as { children: string[] } | undefined;
    return { children: pipe?.children ?? null };
  });
  expect(restored.children).toEqual(["source", "diagnostics", "imports"]);
});

test("flow:tabs shows only the active tab, preserves hidden DOM, and the strip switches tabs", async ({ page }) => {
  await open(page);
  await expect(page.locator('.nl-pipe[data-node-id="pipe-source"]')).toHaveAttribute("data-flow-mode", "scroll");
  await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const refs = {
      source: handle.dom.getPaneElement("source"),
      diagnostics: handle.dom.getPaneElement("diagnostics"),
      imports: handle.dom.getPaneElement("imports"),
    };
    (window as unknown as { __tabRefs: typeof refs }).__tabRefs = refs;
    const content = document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-content') as HTMLElement;
    content.dataset.marker = "keep-me";
  });
  await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  const flowButton = page.locator('#actions button[data-action="pipe-flow"]');
  await expect(flowButton).toHaveText("Flow: scroll");
  await flowButton.click();
  await expect(flowButton).toHaveText("Flow: tabs");
  await expect(page.locator('.nl-pipe[data-node-id="pipe-source"]')).toHaveAttribute("data-flow-mode", "tabs");

  await expect(page.locator('.nl-pane[data-pane-id="source"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="diagnostics"]')).toBeHidden();
  await expect(page.locator('.nl-pane[data-pane-id="imports"]')).toBeHidden();
  const tabsState = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const doc = handle.layout.doc;
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId) ?? doc.layers[0];
    const pipeBox = handle.layout.geometry.byId.get("pipe-source")!;
    const sourceBox = handle.layout.geometry.byId.get("source")!;
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const refs = (window as unknown as { __tabRefs: Record<string, HTMLElement | null> }).__tabRefs;
    const content = source.querySelector(".nl-pane-content") as HTMLElement;
    const visiblePaneIds = handle.layout.geometry.layerById.get("workbench")!.panes.map((pane) => pane.id);
    return {
      flow: doc.nodes["pipe-source"]?.kind === "pipe" ? doc.nodes["pipe-source"].flow : null,
      activePane: layer?.activePaneId ?? null,
      scrollPadding: handle.layout.geometry.options.scrollPadding,
      pipeWidth: pipeBox.width,
      pipeHeight: pipeBox.height,
      pipeStrip: pipeBox.stripHeight,
      sourceBoxHeight: sourceBox.height,
      sourceBoxWidth: sourceBox.width,
      sourceRectHeight: source.getBoundingClientRect().height,
      refSourceSame: refs.source === handle.dom.getPaneElement("source"),
      refDiagSame: refs.diagnostics === handle.dom.getPaneElement("diagnostics"),
      refImportsSame: refs.imports === handle.dom.getPaneElement("imports"),
      diagDisplay: getComputedStyle(handle.dom.getPaneElement("diagnostics")!).display,
      marker: content.dataset.marker,
      visiblePaneIds: visiblePaneIds.filter((id) => ["source", "diagnostics", "imports"].includes(id)),
      sourceInVisible: visiblePaneIds.includes("source"),
      diagInVisible: visiblePaneIds.includes("diagnostics"),
    };
  });
  expect(tabsState.flow).toBe("tabs");
  expect(tabsState.activePane).toBe("source");
  const tsp = tabsState.scrollPadding;
  expect(tabsState.sourceBoxHeight).toBeCloseTo(tabsState.pipeHeight - tabsState.pipeStrip - tsp * 2, 4);
  expect(tabsState.sourceBoxWidth).toBeCloseTo(tabsState.pipeWidth - tsp * 2, 0);
  expect(tabsState.sourceRectHeight).toBeCloseTo(tabsState.pipeHeight - tabsState.pipeStrip - tsp * 2, 0);
  expect(tabsState.refSourceSame).toBe(true);
  expect(tabsState.refDiagSame).toBe(true);
  expect(tabsState.refImportsSame).toBe(true);
  expect(tabsState.diagDisplay).toBe("none");
  expect(tabsState.marker).toBe("keep-me");
  expect(tabsState.sourceInVisible).toBe(true);
  expect(tabsState.diagInVisible).toBe(false);

  // Switching tabs through the strip swaps which single pane is presented.
  await page
    .locator('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-strip-tab[data-child-id="diagnostics"]')
    .click();
  await page.waitForTimeout(260);
  await expect(page.locator('.nl-pane[data-pane-id="source"]')).toBeHidden();
  await expect(page.locator('.nl-pane[data-pane-id="diagnostics"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="imports"]')).toBeHidden();
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId) ?? doc.layers[0];
    const handle = window.__niriDemo.handle;
    const refs = (window as unknown as { __tabRefs: Record<string, HTMLElement | null> }).__tabRefs;
    const diag = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    const pipeBox = handle.layout.geometry.byId.get("pipe-source")!;
    return {
      activePane: layer?.activePaneId ?? null,
      diagSame: refs.diagnostics === handle.dom.getPaneElement("diagnostics"),
      diagHeight: diag.getBoundingClientRect().height,
      expectedHeight: pipeBox.height - pipeBox.stripHeight,
    };
  })).toMatchObject({ activePane: "diagnostics", diagSame: true });
  const diagHeight = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const pipeBox = handle.layout.geometry.byId.get("pipe-source")!;
    return {
      actual: (document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement).getBoundingClientRect().height,
      expected: pipeBox.height - pipeBox.stripHeight - handle.layout.geometry.options.scrollPadding * 2,
    };
  });
  expect(diagHeight.actual).toBeCloseTo(diagHeight.expected, 0);

  // Switching back to scroll brings every tab back mounted with its original DOM.
  await flowButton.click();
  await expect(flowButton).toHaveText("Flow: scroll");
  await expect(page.locator('.nl-pane[data-pane-id="source"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="diagnostics"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="imports"]')).toBeVisible();
  expect(await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const refs = (window as unknown as { __tabRefs: Record<string, HTMLElement | null> }).__tabRefs;
    return {
      sourceSame: refs.source === handle.dom.getPaneElement("source"),
      diagSame: refs.diagnostics === handle.dom.getPaneElement("diagnostics"),
      importsSame: refs.imports === handle.dom.getPaneElement("imports"),
      marker: (document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-content') as HTMLElement).dataset.marker,
    };
  })).toEqual({ sourceSame: true, diagSame: true, importsSame: true, marker: "keep-me" });
});

test("one unified --layout-radius token drives every layout part", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    root.style.setProperty("--layout-radius", "13px");
  });
  const radii = await page.evaluate(() => {
    const col = document.querySelector('.nl-pipe[data-node-id="pipe-source"]') as HTMLElement;
    const pane = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const label = document.querySelector('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-strip-label') as HTMLElement;
    return {
      pipe: getComputedStyle(col).borderRadius,
      pane: getComputedStyle(pane).borderRadius,
      label: getComputedStyle(label).borderRadius,
    };
  });
  expect(radii.pipe).toBe("13px");
  expect(radii.pane).toBe("13px");
  expect(radii.label).toBe("13px 13px 0px 0px");

  await openSourceSettings(page);
  const controlRadii = await page.evaluate(() => {
    const button = document.querySelector(`${'.nl-pipe[data-node-id="pipe-source"]'} [data-settings-action="rename"]`) as HTMLElement;
    const row = document.querySelector('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-settings-row') as HTMLElement;
    return {
      button: getComputedStyle(button).borderRadius,
      row: getComputedStyle(row).borderRadius,
    };
  });
  expect(controlRadii.button).toBe("13px");
  expect(controlRadii.row).toBe("13px");
  // No per-part radius aliases remain.
  expect(
    await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector(".nl-root") as HTMLElement);
      return [
        "--layout-pipe-radius",
        "--layout-pane-radius",
        "--layout-tab-radius",
        "--layout-control-radius",
        "--layout-settings-row-radius",
        "--layout-fill-radius",
      ].map((name) => style.getPropertyValue(name));
    }),
  ).toEqual(["", "", "", "", "", ""]);
});

test("full actions retarget to the nearest surviving parent DOM when the target is closed or ungrouped", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => window.__niriDemo.handle.overlays.toggleFill("source", "web"));
  await page.waitForTimeout(160);
  const initial = await page.evaluate(() => ({
    fill: window.__niriDemo.handle.overlays.fill,
    targetId: document.querySelector(".is-fill-target")?.getAttribute("data-node-id") ?? null,
    mode: document.querySelector(".nl-root")?.getAttribute("data-fill-mode") ?? null,
  }));
  expect(initial).toEqual({
    fill: { nodeId: "source", mode: "web", screen: false },
    targetId: "source",
    mode: "web",
  });

  // Closing the filled pane falls back to its parent pipe DOM, keeping web fill.
  await page.locator('.nl-pane[data-pane-id="source"] .pane-close-btn').click();
  await page.waitForTimeout(200);
  const afterClose = await page.evaluate(() => ({
    fill: window.__niriDemo.handle.overlays.fill,
    targetId: document.querySelector(".is-fill-target")?.getAttribute("data-node-id") ?? null,
    mode: document.querySelector(".nl-root")?.getAttribute("data-fill-mode") ?? null,
    active: document.querySelector(".nl-root")?.classList.contains("is-fill-active") ?? false,
    sourceExists: Boolean(window.__niriDemo.doc().nodes.source),
  }));
  expect(afterClose).toEqual({
    fill: { nodeId: "pipe-source", mode: "web", screen: false },
    targetId: "pipe-source",
    mode: "web",
    active: true,
    sourceExists: false,
  });

  // Ungrouping the now-filled pipe falls back to its parent (the root pipe)
  // without exiting fill.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "dissolve-pipe", pipeId: "pipe-source" });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(200);
  const afterUngroup = await page.evaluate(() => ({
    fill: window.__niriDemo.handle.overlays.fill,
    targetId: document.querySelector(".is-fill-target")?.getAttribute("data-node-id") ?? null,
    mode: document.querySelector(".nl-root")?.getAttribute("data-fill-mode") ?? null,
    active: document.querySelector(".nl-root")?.classList.contains("is-fill-active") ?? false,
    pipeExists: Boolean(window.__niriDemo.doc().nodes["pipe-source"]),
  }));
  expect(afterUngroup).toEqual({
    fill: { nodeId: "root", mode: "web", screen: false },
    targetId: "root",
    mode: "web",
    active: true,
    pipeExists: false,
  });
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-fill-active/);
});
