import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
}

async function openRootSettings(page: Page) {
  const label = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  return settings;
}

async function setFullPage(page: Page, fullPage: boolean): Promise<void> {
  await page.evaluate((value) => {
    const demo = window.__niriDemo;
    demo.history.apply(
      { type: "set-ui-preferences", patch: { fullPage: value } },
      `test-full-page-${value ? "on" : "off"}`,
    );
    demo.handle.layout.update(demo.history.doc);
  }, fullPage);
}

async function focusPane(page: Page, paneId: string): Promise<void> {
  await page.evaluate((id) => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-pane", paneId: id }, `test-focus-${id}`);
    demo.handle.layout.update(demo.history.doc);
  }, paneId);
}

function countPdfPages(pdf: Buffer): number {
  const text = pdf.toString("latin1");
  const pages = text.match(/\/Type\s*\/Page\b/g);
  if (pages && pages.length > 0) return pages.length;
  // Fallback: flattened /Count on the page tree root (Chromium emits both).
  const counts = [...text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,400}?\/Count\s+(\d+)/g)]
    .map((match) => Number(match[1]))
    .filter((value) => Number.isFinite(value));
  return counts.length > 0 ? Math.max(...counts) : 0;
}

test("fullPage uses top-layer popover, escapes clipping ancestors and restores embedded layout/state", async ({
  page,
}) => {
  await open(page);
  await focusPane(page, "source");
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("graph"))).toBe(true);
  const windowLayerId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window !== undefined)!.id;
  });
  // Keep workbench/source active while the window layer stays mounted.
  await focusPane(page, "source");
  const settings = await openRootSettings(page);
  // Make the embedded settings body scrollable and scroll it.
  await settings.locator('[data-settings-embed-tab="keys"]').click();
  const settingsBody = settings.locator(".nl-pipe-settings-pipe > .nl-pipe-body");
  await expect.poll(() => settingsBody.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(100);
  await settingsBody.evaluate((el) => {
    el.scrollTop = 120;
  });
  const settingsScroll = await settingsBody.evaluate((el) => el.scrollTop);
  expect(settingsScroll).toBeGreaterThan(0);

  const before = await page.evaluate((windowId) => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const pane = document.querySelector<HTMLElement>('.nl-pane[data-pane-id="source"]')!;
    const settingsEl = document.querySelector<HTMLElement>(
      '.nl-pipe[data-node-id="root"] > .nl-pipe-settings',
    )!;
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${windowId}"]`)!;
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
    (window as unknown as { __fpNodes: unknown }).__fpNodes = { pane, settingsEl, windowEl, windowId };
    const rect = root.getBoundingClientRect();
    return {
      activePaneId: layer.activePaneId,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
      windowCount: demo.doc().layers.filter((item) => item.window !== undefined).length,
    };
  }, windowLayerId);

  // Ancestor transform/contain/overflow must not clip or shift the top-layer root.
  await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>("#stage")!;
    const app = document.querySelector<HTMLElement>("#app")!;
    stage.style.overflow = "hidden";
    app.style.transform = "translate(40px, 30px)";
    app.style.contain = "paint";
  });

  await setFullPage(page, true);
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  await page.waitForTimeout(120);
  const expanded = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const style = getComputedStyle(root);
    const rect = root.getBoundingClientRect();
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
    const nodes = (
      window as unknown as {
        __fpNodes: { pane: Element; settingsEl: Element; windowEl: Element; windowId: string };
      }
    ).__fpNodes;
    const settingsBody = document.querySelector<HTMLElement>(
      '.nl-pipe[data-node-id="root"] > .nl-pipe-settings .nl-pipe-settings-pipe > .nl-pipe-body',
    );
    const windowEl = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${nodes.windowId}"]`,
    );
    return {
      position: style.position,
      borderRadius: style.borderRadius,
      overflow: style.overflow,
      width: rect.width,
      height: rect.height,
      left: rect.left,
      top: rect.top,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      popover: root.getAttribute("popover"),
      activePaneId: layer.activePaneId,
      paneSame: nodes.pane === document.querySelector('.nl-pane[data-pane-id="source"]'),
      settingsSame: nodes.settingsEl === document.querySelector('.nl-pipe[data-node-id="root"] > .nl-pipe-settings'),
      settingsVisible: getComputedStyle(nodes.settingsEl).display !== "none",
      settingsScrollTop: settingsBody?.scrollTop ?? -1,
      windowSame: nodes.windowEl === windowEl,
      windowCount: demo.doc().layers.filter((item) => item.window !== undefined).length,
      windowVisible: windowEl ? getComputedStyle(windowEl).visibility !== "hidden" : false,
    };
  });
  expect(expanded).toMatchObject({
    position: "fixed",
    borderRadius: "0px",
    overflow: "clip",
    popover: "manual",
    activePaneId: "source",
    paneSame: true,
    settingsSame: true,
    settingsVisible: true,
    settingsScrollTop: settingsScroll,
    windowSame: true,
    windowCount: before.windowCount,
    windowVisible: true,
  });
  expect(expanded.windowCount).toBe(1);
  expect(Math.abs(expanded.left)).toBeLessThan(1);
  expect(Math.abs(expanded.top)).toBeLessThan(1);
  expect(Math.abs(expanded.width - expanded.viewportWidth)).toBeLessThan(1);
  expect(Math.abs(expanded.height - expanded.viewportHeight)).toBeLessThan(1);

  // Leaving full-page restores the embedded frame (still under the wrapper
  // transform, so compare dimensions) and keeps active pane/settings/window.
  await setFullPage(page, false);
  await expect(page.locator("#layout")).not.toHaveAttribute("data-full-page");
  expect(await page.locator("#layout").getAttribute("popover")).toBeNull();
  expect(await page.locator("#layout").evaluate((node) => node.matches(":popover-open"))).toBe(false);
  const restored = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const style = getComputedStyle(root);
    const rect = root.getBoundingClientRect();
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
    const nodes = (
      window as unknown as {
        __fpNodes: { pane: Element; settingsEl: Element; windowEl: Element; windowId: string };
      }
    ).__fpNodes;
    const windowEl = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${nodes.windowId}"]`,
    );
    return {
      position: style.position,
      overflow: style.overflow,
      width: rect.width,
      height: rect.height,
      activePaneId: layer.activePaneId,
      paneSame: nodes.pane === document.querySelector('.nl-pane[data-pane-id="source"]'),
      settingsVisible: getComputedStyle(nodes.settingsEl).display !== "none",
      windowSame: nodes.windowEl === windowEl,
      windowCount: demo.doc().layers.filter((item) => item.window !== undefined).length,
    };
  });
  expect(restored.position).toBe("relative");
  expect(restored.overflow).toBe("clip");
  expect(Math.abs(restored.width - before.width)).toBeLessThan(1);
  expect(Math.abs(restored.height - before.height)).toBeLessThan(1);
  expect(restored).toMatchObject({
    activePaneId: "source",
    paneSame: true,
    settingsVisible: true,
    windowSame: true,
    windowCount: before.windowCount,
  });

  // Restore page wrapper before checking exact embedded coordinates.
  await page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>("#stage")!;
    const app = document.querySelector<HTMLElement>("#app")!;
    stage.style.overflow = "";
    app.style.transform = "";
    app.style.contain = "";
    window.__niriDemo.handle.overlays.openPipeSettings(null);
  });
  await expect
    .poll(() =>
      page.locator("#layout").evaluate((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, top: rect.top };
      }),
    )
    .toEqual({ left: before.left, top: before.top });

  // Pipe scroll offsets survive a fullPage enter/exit without rebuilding DOM.
  const pipeScroller = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body');
  await pipeScroller.evaluate((el) => {
    el.scrollTop = 90;
  });
  const pipeScroll = await pipeScroller.evaluate((el) => el.scrollTop);
  expect(pipeScroll).toBeGreaterThan(0);
  await setFullPage(page, true);
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  expect(await pipeScroller.evaluate((el) => el.scrollTop)).toBe(pipeScroll);
  await setFullPage(page, false);
  expect(await pipeScroller.evaluate((el) => el.scrollTop)).toBe(pipeScroll);
});

test("document presentation is a read-only flowing projection that preserves DOM and restores interaction", async ({
  page,
}) => {
  await open(page);
  // Add a live iframe pane so we can verify the iframe element is never re-created.
  await page.locator("#add-kind-select").selectOption("iframe");
  await page.locator("#add-count-button").click();
  await expect(page.locator('.nl-pane[data-pane-type="iframe"] iframe')).toHaveCount(1);
  await page.waitForTimeout(150);

  // Window layer 1: graph, minimized so it must stay hidden in projection.
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("graph"))).toBe(true);
  const minimizedWindowId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window !== undefined)!.id;
  });
  await page.evaluate((id) => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-window-state", layerId: id, state: "minimized" });
    demo.handle.layout.update(demo.history.doc);
  }, minimizedWindowId);
  // Window layer 2: source, active and rendered as document flow.
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  const activeWindowId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window?.state === undefined && layer.activePaneId === "source")!.id;
  });
  // Give the active window layer's source pane tall content so the document
  // projection spans more than one viewport and scrolls naturally.
  await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(
      '.nl-pane[data-pane-id="source"] .nl-pane-content',
    )!;
    const filler = document.createElement("div");
    filler.id = "doc-flow-filler";
    for (let index = 0; index < 48; index += 1) {
      const line = document.createElement("p");
      line.textContent = `DOC-FLOW-${String(index).padStart(2, "0")} · long projection content line`;
      line.style.margin = "0 0 8px";
      line.style.lineHeight = "20px";
      filler.appendChild(line);
    }
    content.appendChild(filler);
  });
  await focusPane(page, "source");
  await page.evaluate(() => window.__niriDemo.handle.overlays.openPipeSettings("root"));
  await page.keyboard.press("Alt+Shift+L");
  await expect(page.locator("#layers")).toBeVisible();
  await expect(page.locator("#window-dock")).toBeVisible();

  const before = await page.evaluate(({ activeId, minimizedId }) => {
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
    const root = document.querySelector<HTMLElement>("#layout")!;
    const iframe = document.querySelector<HTMLIFrameElement>('.nl-pane[data-pane-type="iframe"] iframe')!;
    const pane = document.querySelector<HTMLElement>('.nl-pane[data-pane-id="source"]')!;
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${activeId}"]`)!;
    (window as unknown as { __presNodes: unknown }).__presNodes = {
      iframe,
      pane,
      windowEl,
      activeId,
      minimizedId,
    };
    return {
      activePaneId: layer.activePaneId,
      activeLayerId: layer.id,
      windowIds: demo
        .doc()
        .layers.filter((item) => item.window !== undefined)
        .map((item) => item.id),
      iframeSrc: iframe.getAttribute("srcdoc") ?? iframe.getAttribute("src"),
      rootRect: (() => {
        const rect = root.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      })(),
      geometryWidth: demo.handle.layout.geometry.options.viewportWidth,
    };
  }, { activeId: activeWindowId, minimizedId: minimizedWindowId });
  expect(before.activePaneId).toBe("source");
  expect(before.activeLayerId).toBe(activeWindowId);
  expect(before.windowIds).toEqual([minimizedWindowId, activeWindowId]);

  await page.locator('[data-action="print-preview"]').click();
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator("html")).toHaveAttribute("data-nl-presentation", "document");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.presentation)).toBe("document");
  expect(await page.evaluate(() => window.__niriDemo.presentation())).toBe("document");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Exit preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".toolbar")).toBeVisible();
  await expect(page.locator(".toolbar")).toHaveCSS("position", "sticky");
  await expect(page.locator(".status")).toBeHidden();
  await expect(page.locator("#layers")).toBeHidden();
  await expect(page.locator("#window-dock")).toBeHidden();
  await expect(page.locator("#help")).toBeHidden();
  await expect(page.locator("#empty-hint")).toBeHidden();

  const projection = await page.evaluate(({ activeId, minimizedId }) => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const activeLayer = document.querySelector<HTMLElement>(".nl-layer.is-active")!;
    const track = activeLayer.querySelector<HTMLElement>(".nl-layer-track")!;
    const pipe = activeLayer.querySelector<HTMLElement>(".nl-pipe.is-root")!;
    const body = pipe.querySelector<HTMLElement>(":scope > .nl-pipe-body")!;
    const pipeTrack = body.querySelector<HTMLElement>(":scope > .nl-pipe-track")!;
    const pane = document.querySelector<HTMLElement>('.nl-pane[data-pane-id="source"]')!;
    const paneBody = pane.querySelector<HTMLElement>(":scope > .nl-pane-body")!;
    const content = paneBody.querySelector<HTMLElement>(":scope > .nl-pane-content")!;
    const styles = (el: Element) => {
      const style = getComputedStyle(el);
      return {
        display: style.display,
        position: style.position,
        transform: style.transform,
        overflow: style.overflow,
        contain: style.contain,
        width: style.width,
        height: style.height,
      };
    };
    const settingsEl = document.querySelector<HTMLElement>(
      '.nl-pipe[data-node-id="root"] > .nl-pipe-settings',
    )!;
    const overlayLayer = document.querySelector<HTMLElement>(
      '.nl-layer[data-layer-id="overlay"]',
    )!;
    const nestedStrip = document.querySelector<HTMLElement>(
      '.nl-pipe:not(.is-root) > .nl-pipe-strip',
    )!;
    const rootStrip = document.querySelector<HTMLElement>(
      '.nl-pipe.is-root > .nl-pipe-strip',
    )!;
    const splitter = document.querySelector<HTMLElement>(".nl-splitter")!;
    const activeWindow = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${activeId}"]`,
    )!;
    const minimizedWindow = document.querySelector<HTMLElement>(
      `.nl-layer[data-layer-id="${minimizedId}"]`,
    )!;
    const windowStyle = getComputedStyle(activeWindow);
    const resizeHandle = activeWindow.querySelector<HTMLElement>("[data-window-resize]")!;
    const windowActionGroup = activeWindow.querySelector<HTMLElement>(".nl-pane-header-actions")!;
    const windowAction = activeWindow.querySelector<HTMLElement>(".pane-window-action")!;
    return {
      root: styles(root),
      rootPointerEvents: getComputedStyle(root).pointerEvents,
      layer: styles(activeLayer),
      layerDisplay: getComputedStyle(activeLayer).display,
      overlayDisplay: getComputedStyle(overlayLayer).display,
      minimizedWindowDisplay: getComputedStyle(minimizedWindow).display,
      track: styles(track),
      pipe: styles(pipe),
      pipeBody: styles(body),
      pipeTrack: styles(pipeTrack),
      pane: styles(pane),
      paneBody: styles(paneBody),
      content: styles(content),
      settingsDisplay: getComputedStyle(settingsEl).display,
      nestedStripDisplay: getComputedStyle(nestedStrip).display,
      rootStripPosition: getComputedStyle(rootStrip).position,
      rootStripDisplay: getComputedStyle(rootStrip).display,
      splitterDisplay: getComputedStyle(splitter).display,
      windowProjection: {
        display: windowStyle.display,
        position: windowStyle.position,
        width: windowStyle.width,
        height: windowStyle.height,
        border: windowStyle.borderTopWidth,
        boxShadow: windowStyle.boxShadow,
        transform: windowStyle.transform,
        overflow: windowStyle.overflow,
        resizeDisplay: getComputedStyle(resizeHandle).display,
        actionDisplay: getComputedStyle(windowActionGroup).display,
        actionRects: windowAction.getClientRects().length,
      },
      layersDisplay: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).display,
      dockDisplay: getComputedStyle(document.querySelector<HTMLElement>("#window-dock")!).display,
      scrollHeight: document.scrollingElement?.scrollHeight ?? 0,
      innerHeight: window.innerHeight,
    };
  }, { activeId: activeWindowId, minimizedId: minimizedWindowId });
  expect(projection.root).toMatchObject({
    position: "static",
    transform: "none",
    overflow: "visible",
    contain: "none",
  });
  expect(projection.rootPointerEvents).toBe("none");
  expect(projection.layer).toMatchObject({ position: "static", transform: "none", overflow: "visible" });
  expect(projection.layerDisplay).toBe("block");
  expect(projection.overlayDisplay).toBe("none");
  expect(projection.minimizedWindowDisplay).toBe("none");
  expect(projection.track).toMatchObject({ position: "static", transform: "none", overflow: "visible" });
  expect(projection.pipe).toMatchObject({ transform: "none", overflow: "visible", contain: "none" });
  expect(projection.pipeBody).toMatchObject({
    position: "static",
    transform: "none",
    overflow: "visible",
    display: "block",
  });
  expect(projection.pipeTrack).toMatchObject({ position: "static", transform: "none", overflow: "visible" });
  expect(projection.pane).toMatchObject({ position: "static", transform: "none", overflow: "visible" });
  expect(projection.paneBody).toMatchObject({ position: "static", overflow: "visible" });
  expect(projection.content).toMatchObject({ position: "static", overflow: "visible" });
  expect(projection.settingsDisplay).toBe("none");
  expect(projection.nestedStripDisplay).toBe("none");
  expect(projection.rootStripPosition).toBe("sticky");
  expect(projection.rootStripDisplay).toBe("flex");
  expect(projection.splitterDisplay).toBe("none");
  expect(projection.windowProjection).toMatchObject({
    display: "block",
    position: "static",
    border: "0px",
    boxShadow: "none",
    transform: "none",
    overflow: "visible",
    resizeDisplay: "none",
    actionDisplay: "none",
    actionRects: 0,
  });
  expect(Number.parseFloat(projection.windowProjection.width)).toBeGreaterThan(1000);
  expect(projection.layersDisplay).toBe("none");
  expect(projection.dockDisplay).toBe("none");
  expect(projection.scrollHeight).toBeGreaterThan(projection.innerHeight + 150);

  // Read-only projection: page itself scrolls, layout shortcuts do not mutate.
  await page.evaluate(() => window.scrollTo(0, 420));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.keyboard.press("Alt+ArrowRight");
  await page.mouse.click(160, 260);
  await page.waitForTimeout(120);
  expect(
    await page.evaluate(() => {
      const demo = window.__niriDemo;
      const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
      const nodes = (
        window as unknown as {
          __presNodes: { iframe: Element; pane: Element; windowEl: Element };
        }
      ).__presNodes;
      return {
        activePaneId: layer.activePaneId,
        iframeSame: nodes.iframe === document.querySelector('.nl-pane[data-pane-type="iframe"] iframe'),
        iframeSrc: (() => {
          const el = nodes.iframe as HTMLIFrameElement;
          return el.getAttribute("srcdoc") ?? el.getAttribute("src");
        })(),
        paneSame: nodes.pane === document.querySelector('.nl-pane[data-pane-id="source"]'),
        geometryWidth: demo.handle.layout.geometry.options.viewportWidth,
        settingsOpen: document.querySelector('.nl-pipe[data-node-id="root"] > .nl-pipe-settings') !== null,
        windowIds: demo
          .doc()
          .layers.filter((item) => item.window !== undefined)
          .map((item) => item.id),
      };
    }),
  ).toMatchObject({
    activePaneId: "source",
    iframeSame: true,
    iframeSrc: before.iframeSrc,
    paneSame: true,
    geometryWidth: before.geometryWidth,
    settingsOpen: true,
    windowIds: before.windowIds,
  });

  // Exit restores page scroll, embedded layout styling, settings and interactions.
  await page.locator('[data-action="print-preview"]').click();
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
  await expect(page.locator("html")).not.toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Print preview");
  await expect(page.locator(".status")).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  // The exit notification chip appears above the stage; dismiss it so the
  // embedded layout gets its original height back.
  if (await page.locator("#chip-dismiss").isVisible()) {
    await page.locator("#chip-dismiss").click();
  }
  const exited = await page.evaluate(({ activeId, minimizedId }) => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const style = getComputedStyle(root);
    const pane = document.querySelector<HTMLElement>('.nl-pane[data-pane-id="source"]')!;
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === demo.doc().activeLayerId)!;
    const nodes = (
      window as unknown as {
        __presNodes: { iframe: Element; pane: Element; windowEl: Element };
      }
    ).__presNodes;
    const activeWindow = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${activeId}"]`)!;
    const minimizedWindow = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${minimizedId}"]`)!;
    const rect = root.getBoundingClientRect();
    return {
      position: style.position,
      overflow: style.overflow,
      pointerEvents: style.pointerEvents,
      width: rect.width,
      height: rect.height,
      paneTransform: getComputedStyle(pane).transform,
      activePaneId: layer.activePaneId,
      paneSame: nodes.pane === pane,
      iframeSame: nodes.iframe === document.querySelector('.nl-pane[data-pane-type="iframe"] iframe'),
      settingsVisible: getComputedStyle(
        document.querySelector<HTMLElement>('.nl-pipe[data-node-id="root"] > .nl-pipe-settings')!,
      ).display !== "none",
      windowIds: demo
        .doc()
        .layers.filter((item) => item.window !== undefined)
        .map((item) => item.id),
      windowSame: nodes.windowEl === activeWindow,
      activeWindowPosition: getComputedStyle(activeWindow).position,
      activeWindowResize: getComputedStyle(
        activeWindow.querySelector<HTMLElement>("[data-window-resize]")!,
      ).display,
      minimizedWindowVisibility: getComputedStyle(minimizedWindow).visibility,
      layersVisible: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).display !== "none",
      dockHidden: document.querySelector<HTMLElement>("#window-dock")!.hidden,
      presentation: demo.handle.controls.presentation,
    };
  }, { activeId: activeWindowId, minimizedId: minimizedWindowId });
  expect(exited).toMatchObject({
    position: "relative",
    overflow: "clip",
    pointerEvents: "auto",
    activePaneId: "source",
    paneSame: true,
    iframeSame: true,
    settingsVisible: true,
    windowIds: before.windowIds,
    windowSame: true,
    activeWindowResize: "block",
    minimizedWindowVisibility: "hidden",
    layersVisible: true,
    dockHidden: false,
    presentation: "layout",
  });
  expect(exited.activeWindowPosition).toBe("absolute");
  expect(Math.abs(exited.width - before.rootRect.width)).toBeLessThan(1);
  expect(Math.abs(exited.height - before.rootRect.height)).toBeLessThan(1);

  // Close settings/dock the active window layer and verify layout transforms +
  // pointer activation return. The minimized graph window stays reachable.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.handle.overlays.openPipeSettings(null);
    demo.toggleFloating();
  });
  await expect
    .poll(() =>
      page.locator('.nl-pane[data-pane-id="source"]').evaluate((el) => getComputedStyle(el).transform),
    )
    .not.toBe("none");
  await expect(page.locator("#window-dock")).toBeVisible();
  await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').click();
  await expect(page.locator('.nl-pane[data-pane-id="source"]')).toHaveClass(/is-active/);
  // Presentation is runtime-only: absent from LayoutDoc and export.
  const exported = JSON.parse(await page.evaluate(() => window.__niriDemo.layoutJson())) as {
    ui?: Record<string, unknown>;
  };
  expect(exported.ui?.presentation).toBeUndefined();
});

test("fullPage and document preview combine cleanly and print media overrides fullPage", async ({
  page,
}) => {
  await open(page);
  await focusPane(page, "graph");
  await setFullPage(page, true);
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);

  await page.evaluate(() => window.__niriDemo.setPresentation("document"));
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  expect(await page.locator("#layout").evaluate((node) => node.matches(":popover-open"))).toBe(false);
  const combined = await page.locator("#layout").evaluate((node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return {
      position: style.position,
      overflow: style.overflow,
      width: rect.width,
      height: rect.height,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    };
  });
  expect(combined.position).toBe("static");
  expect(combined.overflow).toBe("visible");
  expect(combined.width).toBeLessThanOrEqual(combined.innerWidth);
  expect(combined.height).toBeGreaterThan(combined.innerHeight + 100);

  // Exiting document preview re-enters the fullPage popover automatically.
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  const fullAgain = await page.locator("#layout").evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { width: rect.width, height: rect.height, innerWidth: window.innerWidth, innerHeight: window.innerHeight };
  });
  expect(Math.abs(fullAgain.width - fullAgain.innerWidth)).toBeLessThan(1);
  expect(Math.abs(fullAgain.height - fullAgain.innerHeight)).toBeLessThan(1);

  // Print media applies the document projection even while fullPage is active.
  await page.emulateMedia({ media: "print" });
  await expect
    .poll(() =>
      page.locator("#layout").evaluate((node) => {
        const style = getComputedStyle(node);
        return { position: style.position, overflow: style.overflow, display: style.display };
      }),
    )
    .toMatchObject({ position: "static", overflow: "visible", display: "block" });
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(false);
  await page.emulateMedia({ media: "screen" });

  // Document presentation never changes doc.ui / storage.
  await setFullPage(page, false);
  await expect(page.locator("#layout")).not.toHaveAttribute("data-full-page");
  expect(await page.locator("#layout").getAttribute("popover")).toBeNull();
  const doc = await page.evaluate(() => window.__niriDemo.doc());
  expect(doc.ui?.fullPage ?? false).toBe(false);
  expect(await page.evaluate(() => window.__niriDemo.presentation())).toBe("layout");
});

test("print media hides chrome, flattens document flow and page.pdf spans multiple pages with later content", async ({
  page,
}) => {
  await open(page);
  // Use the dark theme to verify print projection forces readable light tokens.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-ui-preferences", patch: { theme: "night" } }, "test-night");
    demo.handle.layout.update(demo.history.doc);
    document.documentElement.dataset.theme = "night";
  });
  // Append long, deterministic content to a pane so printing flows across pages.
  await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(
      '.nl-pane[data-pane-id="source"] .nl-pane-content',
    )!;
    const filler = document.createElement("div");
    filler.id = "print-filler";
    for (let index = 0; index < 160; index += 1) {
      const line = document.createElement("p");
      line.textContent = `PRINT-FILLER-${String(index).padStart(3, "0")} · printable layout line with long document text`;
      line.style.margin = "0 0 8px";
      line.style.lineHeight = "20px";
      filler.appendChild(line);
    }
    content.appendChild(filler);
  });

  await page.emulateMedia({ media: "print" });
  const printLayout = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const rootStyle = getComputedStyle(root);
    const activeLayer = document.querySelector<HTMLElement>(".nl-layer.is-active")!;
    const hiddenLayer = document.querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!;
    const strip = document.querySelector<HTMLElement>(".nl-pipe-strip")!;
    const pane = document.querySelector<HTMLElement>('.nl-pane[data-pane-id="source"]')!;
    const header = pane.querySelector<HTMLElement>(":scope > .nl-pane-header")!;
    const body = pane.querySelector<HTMLElement>(":scope > .nl-pane-body")!;
    const marker = document.querySelector<HTMLElement>("#print-filler p:last-child")!;
    const markerRect = marker.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const display = (selector: string) =>
      document.querySelector<HTMLElement>(selector)
        ? getComputedStyle(document.querySelector<HTMLElement>(selector)!).display
        : "missing";
    return {
      root: {
        position: rootStyle.position,
        transform: rootStyle.transform,
        contain: rootStyle.contain,
        overflow: rootStyle.overflow,
        backgroundColor: rootStyle.backgroundColor,
        colorScheme: rootStyle.colorScheme,
      },
      activeLayerDisplay: getComputedStyle(activeLayer).display,
      hiddenLayerDisplay: getComputedStyle(hiddenLayer).display,
      stripDisplay: getComputedStyle(strip).display,
      splitterDisplay: display(".nl-splitter"),
      toolbarDisplay: display(".toolbar"),
      statusDisplay: display(".status"),
      chipDisplay: display(".chip"),
      layersDisplay: display("#layers"),
      helpDisplay: display("#help"),
      emptyDisplay: display("#empty-hint"),
      headerOrder: getComputedStyle(header).order,
      bodyOrder: getComputedStyle(body).order,
      headerBreakAfter: getComputedStyle(header).breakAfter,
      headerBeforeBody:
        headerRect.top <= bodyRect.top + 1 && headerRect.bottom <= bodyRect.top + 2,
      markerDisplay: getComputedStyle(marker).display,
      markerTop: markerRect.top + window.scrollY,
      markerText: marker.textContent,
      scrollHeight: document.scrollingElement?.scrollHeight ?? 0,
      innerHeight: window.innerHeight,
      bgMatchesWhite: (() => {
        const sample = (color: string) => {
          const canvas = document.createElement("canvas");
          canvas.width = 1;
          canvas.height = 1;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#010203";
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data].join(",");
        };
        const probe = document.createElement("span");
        probe.style.color = "var(--bg)";
        document.body.appendChild(probe);
        const actual = sample(getComputedStyle(probe).color);
        const white = sample("oklch(1 0 0)");
        probe.remove();
        return { actual, white };
      })(),
      layoutBgMatchesWhite: (() => {
        const sample = (color: string) => {
          const canvas = document.createElement("canvas");
          canvas.width = 1;
          canvas.height = 1;
          const ctx = canvas.getContext("2d")!;
          ctx.fillStyle = "#010203";
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          return [...ctx.getImageData(0, 0, 1, 1).data].join(",");
        };
        const probe = document.createElement("span");
        probe.style.color = "var(--layout-bg)";
        root.appendChild(probe);
        const actual = sample(getComputedStyle(probe).color);
        const white = sample("oklch(1 0 0)");
        probe.remove();
        return { actual, white };
      })(),
    };
  });
  expect(printLayout.root).toMatchObject({
    position: "static",
    transform: "none",
    contain: "none",
    overflow: "visible",
  });
  expect(printLayout.root.colorScheme).toContain("light");
  expect(printLayout.bgMatchesWhite.actual).toBe(printLayout.bgMatchesWhite.white);
  expect(printLayout.layoutBgMatchesWhite.actual).toBe(printLayout.layoutBgMatchesWhite.white);
  expect(printLayout.root.backgroundColor).not.toBe("rgb(0, 0, 0)");
  expect(printLayout.activeLayerDisplay).toBe("block");
  expect(printLayout.hiddenLayerDisplay).toBe("none");
  expect(printLayout.stripDisplay).toBe("none");
  expect(printLayout.splitterDisplay).toBe("none");
  for (const key of [
    "toolbarDisplay",
    "statusDisplay",
    "chipDisplay",
    "layersDisplay",
    "helpDisplay",
    "emptyDisplay",
  ] as const) {
    expect(printLayout[key], key).toBe("none");
  }
  expect(printLayout.headerOrder).toBe("0");
  expect(printLayout.bodyOrder).toBe("1");
  expect(printLayout.headerBreakAfter).toBe("avoid");
  expect(printLayout.headerBeforeBody).toBe(true);
  expect(printLayout.markerDisplay).toBe("block");
  expect(printLayout.markerText).toContain("PRINT-FILLER-159");
  // The last filler line flows far beyond the first page boundary.
  expect(printLayout.markerTop).toBeGreaterThan(printLayout.innerHeight * 1.5);
  expect(printLayout.scrollHeight).toBeGreaterThan(printLayout.innerHeight * 2);

  const pdf = await page.pdf({ format: "A4", printBackground: false });
  const pageCount = countPdfPages(pdf);
  expect(pageCount).toBeGreaterThan(1);
  await page.emulateMedia({ media: "screen" });
});

test("print media projects the active window layer as document flow and hides window chrome, handles, minimized layers and HUDs", async ({
  page,
}) => {
  await open(page);
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("graph"))).toBe(true);
  const minimizedWindowId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window !== undefined)!.id;
  });
  await page.evaluate((id) => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-window-state", layerId: id, state: "minimized" });
    demo.handle.layout.update(demo.history.doc);
  }, minimizedWindowId);
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  const activeWindowId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window?.state === undefined && layer.activePaneId === "source")!.id;
  });
  await page.keyboard.press("Alt+Shift+L");
  await expect(page.locator("#layers")).toBeVisible();
  await expect(page.locator("#window-dock")).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const layer = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
        return getComputedStyle(layer).position;
      }, activeWindowId),
    )
    .toBe("static");
  const projected = await page.evaluate(({ activeId, minimizedId }) => {
    const active = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${activeId}"]`)!;
    const minimized = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${minimizedId}"]`)!;
    const style = getComputedStyle(active);
    const resize = active.querySelector<HTMLElement>("[data-window-resize]")!;
    const actionGroup = active.querySelector<HTMLElement>(".nl-pane-header-actions")!;
    const action = active.querySelector<HTMLElement>(".pane-window-action")!;
    const strip = active.querySelector<HTMLElement>(".nl-pipe.is-root > .nl-pipe-strip")!;
    return {
      activeDisplay: getComputedStyle(active).display,
      position: style.position,
      width: style.width,
      height: style.height,
      border: style.borderTopWidth,
      boxShadow: style.boxShadow,
      transform: style.transform,
      overflow: style.overflow,
      resizeDisplay: getComputedStyle(resize).display,
      actionDisplay: getComputedStyle(actionGroup).display,
      actionRects: action.getClientRects().length,
      stripDisplay: getComputedStyle(strip).display,
      minimizedDisplay: getComputedStyle(minimized).display,
      minimizedHidden: minimized.dataset.layerMinimized,
      layersDisplay: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).display,
      dockHiddenProp: document.querySelector<HTMLElement>("#window-dock")!.hidden,
      dockDisplay: getComputedStyle(document.querySelector<HTMLElement>("#window-dock")!).display,
      sourceHiddenLayerId:
        document
          .querySelector<HTMLElement>(".nl-layer.is-active")
          ?.getAttribute("data-layer-id") ?? null,
    };
  }, { activeId: activeWindowId, minimizedId: minimizedWindowId });
  expect(projected).toMatchObject({
    activeDisplay: "block",
    position: "static",
    border: "0px",
    boxShadow: "none",
    transform: "none",
    overflow: "visible",
    resizeDisplay: "none",
    actionDisplay: "none",
    actionRects: 0,
    stripDisplay: "none",
    minimizedDisplay: "none",
    minimizedHidden: "true",
    layersDisplay: "none",
    dockHiddenProp: false,
    dockDisplay: "none",
    sourceHiddenLayerId: activeWindowId,
  });
  expect(Number.parseFloat(projected.width)).toBeGreaterThan(1000);

  await page.emulateMedia({ media: "screen" });
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const layer = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
        return getComputedStyle(layer).position;
      }, activeWindowId),
    )
    .toBe("absolute");
  const restored = await page.evaluate(({ activeId, minimizedId }) => {
    const active = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${activeId}"]`)!;
    const minimized = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${minimizedId}"]`)!;
    const style = getComputedStyle(active);
    const resize = active.querySelector<HTMLElement>("[data-window-resize]")!;
    return {
      position: style.position,
      border: style.borderTopWidth,
      resizeDisplay: getComputedStyle(resize).display,
      minimizedVisibility: getComputedStyle(minimized).visibility,
      layersDisplay: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).display,
      dockHidden: document.querySelector<HTMLElement>("#window-dock")!.hidden,
      dockDisplay: getComputedStyle(document.querySelector<HTMLElement>("#window-dock")!).display,
    };
  }, { activeId: activeWindowId, minimizedId: minimizedWindowId });
  expect(restored).toMatchObject({
    position: "absolute",
    resizeDisplay: "block",
    minimizedVisibility: "hidden",
    dockHidden: false,
  });
  expect(restored.border).not.toBe("0px");
  expect(restored.layersDisplay).not.toBe("none");
  expect(restored.dockDisplay).not.toBe("none");
});

test("Help stays in the top layer above fullPage, is clickable and restores focus", async ({
  page,
}) => {
  await open(page);
  await focusPane(page, "source");
  await setFullPage(page, true);
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await expect(page.locator("#help")).toHaveAttribute("popover", "manual");
  await expect
    .poll(() => page.locator("#help").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  const hit = await page.evaluate(() => {
    const close = document.querySelector<HTMLElement>("#help-close")!;
    const rect = close.getBoundingClientRect();
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const overlay = document.querySelector<HTMLElement>("#help")!.getBoundingClientRect();
    return {
      topIsClose: top === close || close.contains(top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      overlayFull:
        Math.abs(overlay.width - window.innerWidth) < 1 &&
        Math.abs(overlay.height - window.innerHeight) < 1,
      appInert: document.querySelector<HTMLElement>("#app")!.inert,
    };
  });
  expect(hit.topIsClose).toBe(true);
  expect(hit.width).toBeGreaterThan(0);
  expect(hit.height).toBeGreaterThan(0);
  expect(hit.overlayFull).toBe(true);
  expect(hit.appInert).toBe(true);
  await page.locator("#help-close").click();
  await expect(page.locator("#help")).toBeHidden();
  expect(await page.locator("#help").getAttribute("popover")).toBeNull();
  expect(await page.locator("#app").evaluate((node) => (node as HTMLElement).inert)).toBe(false);
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#help")))).toBe(false);
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#help")).toBeHidden();
});

test("document presentation makes layout inert, blocks native drag/drop and restores prior inert", async ({
  page,
}) => {
  await open(page);
  await focusPane(page, "source");
  await page.evaluate(() => window.__niriDemo.setDragBackend("native"));
  const header = page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header');
  await expect(header).toHaveAttribute("draggable", "true");
  const payload = await page.evaluate(() => {
    const target = document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-header')!;
    const rect = target.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    target.dispatchEvent(
      new DragEvent("dragstart", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
      }),
    );
    const json = dataTransfer.getData("application/x-niri-layout+branch+json");
    const kind = dataTransfer.getData("application/x-niri-layout+branch-kind");
    window.dispatchEvent(
      new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer }),
    );
    return { json, kind };
  });
  expect(payload.json.length).toBeGreaterThan(0);
  await page.locator('.nl-pane[data-pane-id="source"]').focus();
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layout")))).toBe(true);
  const before = await page.evaluate(() => ({
    doc: JSON.stringify(window.__niriDemo.doc()),
    entries: window.__niriDemo.history.entries.length,
  }));
  await page.evaluate(() => window.__niriDemo.setPresentation("document"));
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  expect(
    await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>("#layout")!;
      return {
        inert: root.inert,
        focusInside: Boolean(document.activeElement && root.contains(document.activeElement)),
        draggableCount: root.querySelectorAll('[draggable="true"]').length,
      };
    }),
  ).toEqual({ inert: true, focusInside: false, draggableCount: 0 });
  expect(
    await page.evaluate(() => {
      const target = document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-header')!;
      const dataTransfer = new DataTransfer();
      const event = new DragEvent("dragstart", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      });
      target.dispatchEvent(event);
      return {
        prevented: event.defaultPrevented,
        json: dataTransfer.getData("application/x-niri-layout+branch+json"),
      };
    }),
  ).toEqual({ prevented: true, json: "" });
  await page.evaluate(({ json, kind }) => {
    const target = document.querySelector('.nl-pane[data-pane-id="source"]')!;
    const rect = target.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    dataTransfer.setData("application/x-niri-layout+branch+json", json);
    dataTransfer.setData("application/x-niri-layout+branch-kind", kind);
    const init = {
      bubbles: true,
      cancelable: true,
      dataTransfer,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    };
    target.dispatchEvent(new DragEvent("dragenter", init));
    target.dispatchEvent(new DragEvent("dragover", init));
    target.dispatchEvent(new DragEvent("drop", init));
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, payload);
  await page.waitForTimeout(80);
  expect(
    await page.evaluate(() => ({
      doc: JSON.stringify(window.__niriDemo.doc()),
      entries: window.__niriDemo.history.entries.length,
    })),
  ).toEqual(before);
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
  const restored = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    return { inert: root.inert, draggable: root.querySelectorAll('[draggable="true"]').length };
  });
  expect(restored.inert).toBe(false);
  expect(restored.draggable).toBeGreaterThan(0);
  // A pre-existing inert state is recorded and restored across document mode.
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    root.inert = true;
    window.__niriDemo.setPresentation("document");
  });
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(true);
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(true);
  await page.evaluate(() => {
    document.querySelector<HTMLElement>("#layout")!.inert = false;
  });
});

test("beforeprint/afterprint automatically toggle document preview, chrome and interaction", async ({
  page,
}) => {
  await open(page);
  await focusPane(page, "source");
  const sourcePane = page.locator('.nl-pane[data-pane-id="source"]');
  await sourcePane.focus();
  expect(await sourcePane.evaluate((node) => node === document.activeElement)).toBe(true);
  const pipeScroller = page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-body');
  await pipeScroller.evaluate((element) => {
    element.scrollTop = 90;
  });
  const pipeScroll = await pipeScroller.evaluate((element) => element.scrollTop);
  expect(pipeScroll).toBeGreaterThan(0);
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
  await expect(page.locator("html")).not.toHaveAttribute("data-nl-presentation");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Print preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "false");
  const nodeCountBefore = await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length);

  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("document");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.presentation)).toBe("document");
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator("html")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator("body")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Exit preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "true");
  const printedState = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("#layout")!;
    const style = getComputedStyle(root);
    return {
      inert: root.inert,
      focusInside: Boolean(document.activeElement && root.contains(document.activeElement)),
      position: style.position,
      overflow: style.overflow,
    };
  });
  expect(printedState).toMatchObject({
    inert: true,
    focusInside: false,
    position: "static",
    overflow: "visible",
  });
  // Read-only projection: layout shortcuts must not mutate the document.
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(80);
  expect(await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length)).toBe(
    nodeCountBefore,
  );
  // While printing, the page itself scrolls; afterprint returns to the saved layout state.
  await page.evaluate(() => window.scrollTo(0, 320));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("layout");
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
  await expect(page.locator("html")).not.toHaveAttribute("data-nl-presentation");
  await expect(page.locator("body")).not.toHaveAttribute("data-nl-presentation");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Print preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".status")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  expect(await pipeScroller.evaluate((element) => element.scrollTop)).toBe(pipeScroll);
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(false);
  // Focus and pointer/keyboard interaction are usable again.
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').click();
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toHaveClass(/is-active/);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layout")))).toBe(true);
});

test("print events suspend fullPage popover and keep manual document preview", async ({ page }) => {
  await open(page);
  await setFullPage(page, true);
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);

  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("document");
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator("html")).toHaveAttribute("data-nl-presentation", "document");
  expect(await page.locator("#layout").getAttribute("popover")).toBeNull();
  expect(await page.locator("#layout").evaluate((node) => node.matches(":popover-open"))).toBe(false);
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Exit preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(true);

  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("layout");
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
  await expect(page.locator("html")).not.toHaveAttribute("data-nl-presentation");
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect(page.locator("#layout")).toHaveAttribute("popover", "manual");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Print preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "false");
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(false);

  // Manual document preview is already read-only: beforeprint/afterprint keep it.
  await page.evaluate(() => window.__niriDemo.setPresentation("document"));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("document");
  expect(await page.locator("#layout").getAttribute("popover")).toBeNull();
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Exit preview");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect.poll(() => page.evaluate(() => window.__niriDemo.presentation())).toBe("document");
  await expect(page.locator("html")).toHaveAttribute("data-nl-presentation", "document");
  await expect(page.locator('[data-action="print-preview"]')).toHaveText("Exit preview");
  await expect(page.locator('[data-action="print-preview"]')).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator("#layout").evaluate((node) => (node as HTMLElement).inert)).toBe(true);
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
});

