import { expect, test, type Browser, type Page } from "@playwright/test";
import { clearLayout } from "./helpers.ts";

import { ANDROID_CHROME_USER_AGENT } from "./testEnv.ts";
/**
 * Edge (splitter) interactions:
 * - edges are invisible hit-boxes by default (opt-in via API/CSS), always
 *   present as real separators with pointer capture;
 * - drag resizes the previous child (`extend`) or both children keeping their
 *   sum (`resize`);
 * - long-press without movement toggles `extend` ↔ `resize` directly on
 *   release (no click arming/activation required); trailing edges are
 *   extend-only and never toggle mode;
 * - double-click toggles the adjusted child between `fit` and its inherited
 *   `maxLength` cap (`null` unlimited falls back to 100% of the parent visible length);
 * - hover/drag highlights are node-local CSS pseudo-elements (rounded dashed
 *   outline / directional dashed fade) so they follow scroll, resize previews
 *   and transitions without JS geometry overlays;
 * - touch tap is inert; touch long-press toggles resize mode.
 */

interface EdgeDoc {
  mode: string;
  sizes: Record<string, number | "fit" | "fill" | undefined>;
}

async function edgeDoc(page: Page, pipeId: string): Promise<EdgeDoc> {
  return page.evaluate((id) => {
    const doc = window.__niriDemo.doc() as {
      nodes: Record<string, { kind: string; size?: number | "fit" | "fill"; children?: string[] }>;
    };
    const pipe = doc.nodes[id];
    const sizes: Record<string, number | "fit" | "fill" | undefined> = {};
    for (const childId of pipe?.children ?? []) {
      sizes[childId] = doc.nodes[childId]?.size;
    }
    // Resize mode is an inheritable per-pipe trait; read the resolved geometry box.
    const box = window.__niriDemo.handle.layout.geometry.byId.get(id) as
      | { resizeMode?: string }
      | undefined;
    return { mode: box?.resizeMode ?? "push", sizes };
  }, pipeId);
}

async function paneHeight(page: Page, paneId: string): Promise<number> {
  const box = await page.locator(`.nl-pane[data-pane-id="${paneId}"]`).boundingBox();
  return box?.height ?? 0;
}

const SOURCE_EDGE = '.nl-pipe[data-node-id="pipe-source"] .nl-splitter';
const GRAPH_EDGE = '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter';

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(400);
}

async function edgeCenter(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function hoverEdge(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const point = await edgeCenter(page, selector);
  await page.mouse.move(point.x, point.y);
  await page.waitForTimeout(120);
  return point;
}

async function longPressEdge(page: Page, selector: string, holdMs = 620): Promise<void> {
  const { x, y } = await edgeCenter(page, selector);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
  await page.waitForTimeout(220);
}

async function dragEdge(page: Page, selector: string, dy: number): Promise<void> {
  const { x, y } = await edgeCenter(page, selector);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 8 });
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(250);
}

async function doubleClickEdge(page: Page, selector: string): Promise<void> {
  // A 100% child can push an interior boundary under the pipe strip; bring
  // the edge into view like a user scrolling to it before double-clicking.
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(40);
  const { x, y } = await edgeCenter(page, selector);
  await page.mouse.dblclick(x, y);
  await page.waitForTimeout(240);
}

function pseudoState(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement | null;
    if (!el) return null;
    const style = getComputedStyle(el, "::after");
    return {
      borderStyle: style.borderTopStyle,
      borderWidth: style.borderTopWidth,
      topWidth: style.borderTopWidth,
      rightWidth: style.borderRightWidth,
      bottomWidth: style.borderBottomWidth,
      leftWidth: style.borderLeftWidth,
      radius: style.borderTopLeftRadius,
      topLeftRadius: style.borderTopLeftRadius,
      topRightRadius: style.borderTopRightRadius,
      bottomLeftRadius: style.borderBottomLeftRadius,
      bottomRightRadius: style.borderBottomRightRadius,
      mask: style.maskImage,
      opacity: style.opacity,
      pointerEvents: style.pointerEvents,
    };
  }, selector);
}

test("extend drag grows the previous pane and leaves the next pane unchanged", async ({ page }) => {
  await open(page);
  expect(await edgeDoc(page, "pipe-source")).toEqual({
    mode: "push",
    sizes: { source: undefined, diagnostics: undefined, imports: undefined },
  });
  const splitter = page.locator(SOURCE_EDGE).first();
  await expect(splitter).toHaveAttribute("data-resize-mode", "push");
  await expect(splitter).toHaveAttribute("role", "separator");

  const beforeSource = await paneHeight(page, "source");
  const beforeDiagnostics = await paneHeight(page, "diagnostics");
  const beforeImports = await paneHeight(page, "imports");

  await dragEdge(page, SOURCE_EDGE, 36);

  const afterSource = await paneHeight(page, "source");
  const afterDiagnostics = await paneHeight(page, "diagnostics");
  const afterImports = await paneHeight(page, "imports");
  expect(afterSource).toBeGreaterThan(beforeSource + 20);
  expect(afterDiagnostics).toBeCloseTo(beforeDiagnostics, 0);
  expect(afterImports).toBeCloseTo(beforeImports, 0);

  const doc = await edgeDoc(page, "pipe-source");
  expect(doc.sizes.source).toBeCloseTo(afterSource, 0);
  expect(doc.sizes.diagnostics).toBeUndefined();
  expect(doc.mode).toBe("push");
  await expect(page.locator("#status-command")).toContainText("resize-node source");
});

test("long-press toggles push ↔ split directly; drag changes both siblings keeping their sum; one undo step", async ({
  page,
}) => {
  await open(page);
  const splitter = page.locator(SOURCE_EDGE).first();

  // A plain click is inert: no arming and no mode switch.
  const { x, y } = await edgeCenter(page, SOURCE_EDGE);
  await page.mouse.click(x, y);
  await page.waitForTimeout(140);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("push");
  await expect(splitter).not.toHaveClass(/is-edge-armed/);
  expect(await page.locator("#status-command").textContent()).not.toContain("set-resize-mode");

  // Long-press without any prior click switches the global layout to resize.
  await longPressEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("split");
  await expect(splitter).toHaveAttribute("data-resize-mode", "split");
  await expect(splitter).toHaveAttribute("title", /resize/);
  await expect(page.locator("#status-command")).toContainText("set-resize-mode split");

  const beforeSource = await paneHeight(page, "source");
  const beforeDiagnostics = await paneHeight(page, "diagnostics");
  const sumBefore = beforeSource + beforeDiagnostics;
  const beforeImports = await paneHeight(page, "imports");

  await dragEdge(page, SOURCE_EDGE, 32);

  const afterSource = await paneHeight(page, "source");
  const afterDiagnostics = await paneHeight(page, "diagnostics");
  expect(afterSource).toBeGreaterThan(beforeSource + 15);
  expect(afterDiagnostics).toBeLessThan(beforeDiagnostics - 15);
  expect(afterSource + afterDiagnostics).toBeCloseTo(sumBefore, 0);
  expect(await paneHeight(page, "imports")).toBeCloseTo(beforeImports, 0);

  const doc = await edgeDoc(page, "pipe-source");
  expect(doc.sizes.source).toBeCloseTo(afterSource, 0);
  expect(doc.sizes.diagnostics).toBeCloseTo(afterDiagnostics, 0);
  await expect(page.locator("#status-command")).toContainText("resize-pair source");

  // One undo restores both sizes.
  await page.locator('#actions button[data-action="undo"]').click();
  await page.waitForTimeout(200);
  expect(await paneHeight(page, "source")).toBeCloseTo(beforeSource, 0);
  expect(await paneHeight(page, "diagnostics")).toBeCloseTo(beforeDiagnostics, 0);
  const undone = await edgeDoc(page, "pipe-source");
  expect(undone.mode).toBe("split");
  expect(undone.sizes.source).toBeUndefined();
  expect(undone.sizes.diagnostics).toBeUndefined();

  // Long-press again switches back to push.
  await page.evaluate(() => window.__niriDemo.handle.controls.scrollToPane("source", "center"));
  await page.waitForTimeout(160);
  await longPressEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("push");
  await expect(splitter).toHaveAttribute("data-resize-mode", "push");
});

test("resize works with fill-sized panes and keeps the pair sum constant", async ({ page }) => {
  await open(page);
  await longPressEdge(page, GRAPH_EDGE);
  expect((await edgeDoc(page, "pipe-graph")).mode).toBe("split");

  const g0 = await paneHeight(page, "graph");
  const s0 = await paneHeight(page, "symbols");
  await dragEdge(page, GRAPH_EDGE, 36);
  const g1 = await paneHeight(page, "graph");
  const s1 = await paneHeight(page, "symbols");
  expect(g1).toBeGreaterThan(g0 + 15);
  expect(s1).toBeLessThan(s0 - 15);
  expect(g1 + s1).toBeCloseTo(g0 + s0, 0);
  const after = await edgeDoc(page, "pipe-graph");
  expect(after.sizes.graph).toBeCloseTo(g1, 0);
  expect(after.sizes.symbols).toBeCloseTo(s1, 0);
});

test("double-click an edge toggles fit ↔ max-length; null/unlimited falls back to 100%", async ({ page }) => {
  await open(page);
  const before = await edgeDoc(page, "pipe-source");
  expect(before.sizes.source).toBeUndefined();

  const parentLength = await page.evaluate(() => {
    const box = window.__niriDemo.handle.layout.geometry.byId.get("pipe-source")!;
    return box.inner.height;
  });

  // First double-click from default/implicit fit → 100% (numeric cap).
  await doubleClickEdge(page, SOURCE_EDGE);
  const full = (await edgeDoc(page, "pipe-source")).sizes.source;
  expect(typeof full).toBe("number");
  expect(full).toBeCloseTo(parentLength, 0);

  // Second double-click → fit-content; third → 100% again (stable cycle).
  await doubleClickEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).sizes.source).toBe("fit");
  await doubleClickEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).sizes.source).toBeCloseTo(parentLength, 0);

  // With maxLength null (unlimited), fit-content double-click still uses the
  // 100% fallback rather than leaving the node unbounded.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.applyBatch([
      { type: "set-node-size", nodeId: "source", size: "fit" },
      { type: "set-pipe-traits", pipeId: "pipe-source", patches: [{ trait: "maxLength", value: null }] },
    ]);
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(180);
  await doubleClickEdge(page, SOURCE_EDGE);
  const unlimitedFull = (await edgeDoc(page, "pipe-source")).sizes.source;
  expect(typeof unlimitedFull).toBe("number");
  expect(unlimitedFull).toBeCloseTo(parentLength, 0);

  // Explicit 50% maxLength caps the max target to half the parent length.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.applyBatch([
      { type: "set-pipe-traits", pipeId: "pipe-source", patches: [{ trait: "maxLength", value: "50%" }] },
      { type: "set-node-size", nodeId: "source", size: "fit" },
    ]);
    demo.handle.layout.update(demo.history.doc);
    demo.handle.controls.scrollToPane("source", "center");
  });
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-source")).sizes.source).toBe("fit");
  await doubleClickEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).sizes.source).toBe(
    Math.round(parentLength * 0.5),
  );
});

test("in-pane resize crosshair shows live width×height while resizing and header tail stays hidden", async ({ page }) => {
  await open(page);
  const pane = page.locator('.nl-pane[data-pane-id="source"]');
  const tail = pane.locator(".nl-pane-header-tail");
  const crosshair = pane.locator(".nl-pane-resize-crosshair");
  await expect(tail).toBeHidden();
  await expect(crosshair).toBeHidden();
  await hoverEdge(page, SOURCE_EDGE);
  await expect(crosshair).toBeHidden();
  const { x, y } = await edgeCenter(page, SOURCE_EDGE);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 14, { steps: 4 });
  await expect(page.locator(".nl-root")).toHaveClass(/is-resizing/);
  await expect(crosshair).toBeVisible();
  await expect(tail).toBeHidden();
  const widthText = (await crosshair.locator('[data-resize-dim="width"]').textContent()) ?? "";
  const heightText = (await crosshair.locator('[data-resize-dim="height"]').textContent()) ?? "";
  expect(widthText).toMatch(/^\d+px$/);
  expect(heightText).toMatch(/^\d+px$/);
  await expect(crosshair).toHaveAttribute("data-resize-width", widthText);
  await expect(crosshair).toHaveAttribute("data-resize-height", heightText);
  const inside = await pane.evaluate((paneEl) => {
    const cross = paneEl.querySelector<HTMLElement>(".nl-pane-resize-crosshair")!;
    const widthPill = cross.querySelector<HTMLElement>('[data-resize-dim="width"]')!;
    const heightPill = cross.querySelector<HTMLElement>('[data-resize-dim="height"]')!;
    const p = paneEl.getBoundingClientRect();
    const w = widthPill.getBoundingClientRect();
    const h = heightPill.getBoundingClientRect();
    const within = (r: DOMRect) =>
      r.left >= p.left - 1 &&
      r.top >= p.top - 1 &&
      r.right <= p.right + 1 &&
      r.bottom <= p.bottom + 1;
    return {
      hasAxes: cross.querySelectorAll(".nl-resize-axis-x, .nl-resize-axis-y").length === 2,
      hasCenter: cross.querySelector(".nl-resize-crosshair-center") !== null,
      widthInside: within(w),
      heightInside: within(h),
    };
  });
  expect(inside).toEqual({
    hasAxes: true,
    hasCenter: true,
    widthInside: true,
    heightInside: true,
  });
  await page.mouse.move(x, y + 24, { steps: 4 });
  await expect
    .poll(async () => (await crosshair.locator('[data-resize-dim="height"]').textContent()) ?? "")
    .not.toBe(heightText);
  await page.mouse.up();
  await page.waitForTimeout(180);
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-resizing/);
  await expect(crosshair).toBeHidden();
  await expect(tail).toBeHidden();
});

test("edges are hidden visually by default, but stay interactive and can be shown via API/CSS", async ({
  page,
}) => {
  await open(page);
  const splitter = page.locator(SOURCE_EDGE).first();
  const pseudoOpacity = (selector: string) =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el, "::after").opacity : null;
    }, selector);
  const pseudoBackground = (selector: string) =>
    page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el, "::after").backgroundColor : null;
    }, selector);

  await expect(splitter).toHaveAttribute("data-resize-mode", "push");
  expect(parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "1")).toBe(0);
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(80);
  expect(parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "1")).toBe(0);

  await page.evaluate(() => window.__niriDemo.handle.controls.setShowSplitters(true));
  await expect
    .poll(async () => parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "0"))
    .toBeGreaterThan(0.2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "0"))
    .toBeGreaterThan(0.6);

  await page.evaluate(() => window.__niriDemo.handle.controls.setShowSplitters(false));
  await page.mouse.move(8, 8);
  await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    root.style.setProperty("--layout-splitter-opacity", "0.9");
    root.style.setProperty("--layout-splitter-color", "rgb(255, 0, 0)");
  });
  await expect
    .poll(async () => parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "0"))
    .toBeCloseTo(0.9, 1);
  await expect.poll(() => pseudoBackground(SOURCE_EDGE)).toContain("255, 0, 0");
});

test("splitter drag hit-box uses the density-derived CSS variable calc", async ({ page }) => {
  await open(page);
  const edge = page.locator('.nl-pipe[data-node-id="pipe-source"] .nl-splitter').first();
  const thickness = async () => (await edge.boundingBox())!.height;
  const normal = await thickness();
  // CSS: calc(var(--layout-control-size) * 0.65) = 20.8px at default 32px controls.
  expect(normal).toBeGreaterThan(19);
  await page.evaluate(() => window.__niriDemo.handle.controls.setDensity("compact"));
  await page.waitForTimeout(80);
  const compact = await thickness();
  expect(compact).toBeLessThan(normal - 2);
  await page.evaluate(() => window.__niriDemo.handle.controls.setDensity("touch"));
  await page.waitForTimeout(80);
  const touch = await thickness();
  expect(touch).toBeGreaterThan(normal + 5);
});

test("active pane border returns after edge hover; extend highlight is a rounded dashed fade on the node", async ({
  page,
}) => {
  await open(page);
  const diagHeader = (await page.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(diagHeader.x + 30, diagHeader.y + diagHeader.height / 2);
  await page.waitForTimeout(260);
  const activeMinusEdge = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    return { shadow: getComputedStyle(pane).boxShadow };
  });
  expect(activeMinusEdge.shadow).toContain("3px");

  await hoverEdge(page, SOURCE_EDGE);
  const hover = await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const diag = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    return {
      active: root.classList.contains("is-edge-active"),
      mode: root.dataset.edgeMode,
      sourceClasses: [...source.classList],
      sourceRole: source.dataset.edgeRole,
      sourceDir: source.dataset.edgeDir,
      diagShadow: getComputedStyle(diag).boxShadow,
      overlayCount: document.querySelectorAll(".nl-resize-bbox, .nl-resize-fade, .nl-fade-line").length,
    };
  });
  expect(hover.active).toBe(true);
  expect(hover.mode).toBe("push");
  expect(hover.sourceClasses).toEqual(expect.arrayContaining(["is-edge-target", "is-edge-fade"]));
  expect(hover.sourceRole).toBe("adjust");
  expect(hover.sourceDir).toBe("down");
  expect(hover.diagShadow).toContain("3px");
  expect(hover.overlayCount).toBe(0);

  const sourcePseudo = await pseudoState(page, '.nl-pane[data-pane-id="source"]');
  expect(sourcePseudo?.borderStyle).toBe("dashed");
  expect(sourcePseudo?.borderWidth).toBe("2px");
  expect(parseFloat(sourcePseudo?.radius ?? "0")).toBeGreaterThan(0);
  expect(sourcePseudo?.mask).toContain("linear-gradient");
  expect(parseFloat(sourcePseudo?.opacity ?? "0")).toBeCloseTo(0.5, 2);
  expect(sourcePseudo?.pointerEvents).toBe("none");

  await page.mouse.move(8, 8);
  await page.waitForTimeout(120);
  expect(
    await page.evaluate(() => document.querySelector(".nl-root")!.classList.contains("is-edge-active")),
  ).toBe(false);
  await expect
    .poll(() =>
      page.evaluate(
        () => getComputedStyle(document.querySelector('.nl-pane[data-pane-id="diagnostics"]')!).boxShadow,
      ),
    )
    .toContain("3px");

  // Activate the adjusted pane itself: it fades too (no solid bbox around pipe/pane).
  const sourceHeader = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(sourceHeader.x + 30, sourceHeader.y + sourceHeader.height / 2);
  await page.waitForTimeout(140);
  await hoverEdge(page, SOURCE_EDGE);
  const activeSource = await page.evaluate(() => {
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    return {
      classes: [...source.classList],
      role: source.dataset.edgeRole,
      dir: source.dataset.edgeDir,
      shadow: getComputedStyle(source).boxShadow,
      solidBboxes: document.querySelectorAll(".nl-resize-bbox").length,
    };
  });
  expect(activeSource.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-fade", "is-edge-active-target"]),
  );
  expect(activeSource.role).toBe("active");
  expect(activeSource.dir).toBe("down");
  expect(activeSource.shadow).toContain("3px");
  expect(activeSource.solidBboxes).toBe(0);
});

test("active pane inside a pipe: resizing pipe width fades the edge-facing half (right), not vertical", async ({
  page,
}) => {
  await open(page);
  // Activate diagnostics inside pipe-source, then hover its right edge (root x).
  const diagHeader = (await page.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(diagHeader.x + 30, diagHeader.y + diagHeader.height / 2);
  await page.waitForTimeout(160);
  const edge = '.nl-pipe.is-root .nl-splitter[data-node-id="pipe-source"]';
  await hoverEdge(page, edge);
  const state = await page.evaluate(() => {
    const pipe = document.querySelector('.nl-pipe[data-node-id="pipe-source"]') as HTMLElement;
    const active = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    return {
      role: pipe.dataset.edgeRole,
      dir: pipe.dataset.edgeDir,
      classes: [...pipe.classList],
      activeShadow: getComputedStyle(active).boxShadow,
    };
  });
  expect(state.role).toBe("active");
  expect(state.dir).toBe("right");
  expect(state.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-fade", "is-edge-active-target"]),
  );
  // Active pane keeps its thick border while resizing.
  expect(state.activeShadow).toContain("3px");
  const pseudo = await pseudoState(page, '.nl-pipe[data-node-id="pipe-source"]');
  expect(pseudo?.mask).toContain("to right");
});

test("resize pair joins into one connected dashed bbox with no overlay divs", async ({
  page,
}) => {
  await open(page);
  const diagHeader = (await page.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(diagHeader.x + 30, diagHeader.y + diagHeader.height / 2);
  await page.waitForTimeout(120);
  await longPressEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("split");
  await hoverEdge(page, SOURCE_EDGE);

  const states = await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const diag = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    return {
      rootAxis: root.dataset.edgeAxis,
      source: {
        classes: [...source.classList],
        role: source.dataset.edgeRole,
        dir: source.dataset.edgeDir,
        side: source.dataset.edgeSide,
        gap: source.style.getPropertyValue("--_nl-edge-pair-gap"),
      },
      diag: {
        classes: [...diag.classList],
        role: diag.dataset.edgeRole,
        dir: diag.dataset.edgeDir,
        side: diag.dataset.edgeSide,
        gap: diag.style.getPropertyValue("--_nl-edge-pair-gap"),
      },
      overlays: document.querySelectorAll(".nl-resize-bbox, .nl-resize-fade, .nl-fade-line").length,
    };
  });
  expect(states.rootAxis).toBe("y");
  expect(states.source.role).toBe("peer");
  expect(states.source.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-peer", "is-edge-pair"]),
  );
  expect(states.source.dir).toBeUndefined();
  expect(states.source.side).toBe("trailing");
  expect(states.diag.role).toBe("active");
  expect(states.diag.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-fade", "is-edge-active-target", "is-edge-pair"]),
  );
  expect(states.diag.dir).toBe("up");
  expect(states.diag.side).toBe("leading");
  expect(states.source.gap).toBe(states.diag.gap);
  expect(parseFloat(states.source.gap)).toBeGreaterThan(0);
  expect(states.overlays).toBe(0);

  const peerPseudo = await pseudoState(page, '.nl-pane[data-pane-id="source"]');
  const activePseudo = await pseudoState(page, '.nl-pane[data-pane-id="diagnostics"]');
  expect(peerPseudo?.borderStyle).toBe("dashed");
  expect(peerPseudo?.borderWidth).toBe("2px");
  expect(parseFloat(peerPseudo?.topLeftRadius ?? "0")).toBeGreaterThan(0);
  expect(peerPseudo?.bottomWidth).toBe("0px");
  expect(peerPseudo?.mask).toBe("none");
  expect(peerPseudo?.pointerEvents).toBe("none");
  expect(activePseudo?.borderStyle).toBe("dashed");
  expect(activePseudo?.topWidth).toBe("0px");
  expect(activePseudo?.topLeftRadius).toBe("0px");
  expect(parseFloat(activePseudo?.bottomLeftRadius ?? "0")).toBeGreaterThan(0);
  expect(activePseudo?.mask).toContain("linear-gradient");

  // Dragging keeps classes on the real resized nodes and updates geometry
  // without creating any JS-positioned overlay elements.
  const { x, y } = await edgeCenter(page, SOURCE_EDGE);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 24, { steps: 4 });
  await page.waitForTimeout(80);
  expect(await page.locator(".nl-resize-bbox, .nl-resize-fade").count()).toBe(0);
  expect(await page.locator('.nl-pane[data-pane-id="source"].is-edge-peer.is-edge-pair').count()).toBe(1);
  expect(
    await page.locator('.nl-pane[data-pane-id="diagnostics"].is-edge-active-target.is-edge-pair').count(),
  ).toBe(1);
  await page.mouse.up();
  await page.waitForTimeout(160);
  await page.mouse.move(8, 8);
  await page.waitForTimeout(100);
  expect(
    await page.locator(".nl-pane.is-edge-target, .nl-pipe.is-edge-target").count(),
  ).toBe(0);
});

test("resize pair between two pipes highlights the whole pipes, not descendant panes", async ({
  page,
}) => {
  await open(page);
  const ROOT_EDGE = '.nl-pipe.is-root > .nl-pipe-body .nl-splitter[data-node-id="pipe-graph"]';
  await longPressEdge(page, ROOT_EDGE);
  await expect(page.locator(ROOT_EDGE).first()).toHaveAttribute("data-resize-mode", "split");
  await hoverEdge(page, ROOT_EDGE);

  const states = await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    const graph = document.querySelector('.nl-pipe[data-node-id="pipe-graph"]') as HTMLElement;
    const source = document.querySelector('.nl-pipe[data-node-id="pipe-source"]') as HTMLElement;
    return {
      rootAxis: root.dataset.edgeAxis,
      graph: {
        classes: [...graph.classList],
        role: graph.dataset.edgeRole,
        dir: graph.dataset.edgeDir,
        side: graph.dataset.edgeSide,
      },
      source: {
        classes: [...source.classList],
        role: source.dataset.edgeRole,
        dir: source.dataset.edgeDir,
        side: source.dataset.edgeSide,
      },
      paneTargets: document.querySelectorAll(".nl-pane.is-edge-target").length,
      overlays: document.querySelectorAll(".nl-resize-bbox, .nl-resize-fade").length,
    };
  });
  expect(states.rootAxis).toBe("x");
  expect(states.graph.role).toBe("active");
  expect(states.graph.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-fade", "is-edge-active-target", "is-edge-pair"]),
  );
  expect(states.graph.dir).toBe("right");
  expect(states.graph.side).toBe("trailing");
  expect(states.source.role).toBe("peer");
  expect(states.source.classes).toEqual(
    expect.arrayContaining(["is-edge-target", "is-edge-peer", "is-edge-pair"]),
  );
  expect(states.source.side).toBe("leading");
  expect(states.paneTargets).toBe(0);
  expect(states.overlays).toBe(0);

  const graphPseudo = await pseudoState(page, '.nl-pipe[data-node-id="pipe-graph"]');
  const sourcePseudo = await pseudoState(page, '.nl-pipe[data-node-id="pipe-source"]');
  expect(graphPseudo?.borderStyle).toBe("dashed");
  expect(sourcePseudo?.borderStyle).toBe("dashed");
  expect(graphPseudo?.mask).toContain("linear-gradient");
  expect(sourcePseudo?.mask).toBe("none");
  expect(graphPseudo?.rightWidth).toBe("0px");
  expect(sourcePseudo?.leftWidth).toBe("0px");
  expect(parseFloat(graphPseudo?.topLeftRadius ?? "0")).toBeGreaterThan(0);
  expect(graphPseudo?.topRightRadius).toBe("0px");
  expect(sourcePseudo?.topLeftRadius).toBe("0px");
  expect(parseFloat(sourcePseudo?.topRightRadius ?? "0")).toBeGreaterThan(0);

  await page.mouse.move(8, 8);
  await page.waitForTimeout(100);
  expect((await edgeDoc(page, "root")).mode).toBe("split");
});

test("trailing edges resize the last child along flowAxis and never toggle resizeMode", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => {
    const layer = document.querySelector(
      '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
    ) as HTMLElement;
    layer.scrollLeft = 1000;
  });
  await page.waitForTimeout(180);
  const edge = page.locator('.nl-pipe[data-node-id="pipe-rail"] .nl-splitter');
  await expect(edge).toHaveCount(1);
  await expect(edge).toHaveAttribute("data-trailing", "true");
  await expect(edge).toHaveAttribute("data-axis", "y");
  const before = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="outline"]')!.getBoundingClientRect();
    const doc = window.__niriDemo.doc();
    return { height: pane.height, size: (doc.nodes.outline as { size?: unknown }).size };
  });
  expect(before.size).toBeUndefined();

  await hoverEdge(page, '.nl-pipe[data-node-id="pipe-rail"] .nl-splitter');
  await expect(page.locator('.nl-pane[data-pane-id="outline"]')).toHaveClass(/is-edge-fade/);

  const { x, y } = await edgeCenter(page, '.nl-pipe[data-node-id="pipe-rail"] .nl-splitter');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 48, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const after = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="outline"]')!.getBoundingClientRect();
    const doc = window.__niriDemo.doc();
    return {
      height: pane.height,
      size: (doc.nodes.outline as { size?: unknown }).size,
      status: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  expect(after.height).toBeGreaterThan(before.height + 30);
  expect(after.size).toBeCloseTo(after.height, 0);
  expect(after.status).toContain("resize-node outline");

  // Scroll back into view; click and long-press must not toggle extend-only trailing edge.
  await page.evaluate(() => {
    const layer = document.querySelector(
      '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
    ) as HTMLElement;
    layer.scrollLeft = 1000;
  });
  await page.waitForTimeout(180);
  const p2 = await edgeCenter(page, '.nl-pipe[data-node-id="pipe-rail"] .nl-splitter');
  await page.mouse.click(p2.x, p2.y);
  await page.waitForTimeout(140);
  expect((await edgeDoc(page, "pipe-rail")).mode).toBe("push");
  await page.mouse.move(p2.x, p2.y);
  await page.mouse.down();
  await page.waitForTimeout(620);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect((await edgeDoc(page, "pipe-rail")).mode).toBe("push");
});

test("multi-child pipe trailing edge stays push-only while interior edge toggles mode", async ({
  page,
}) => {
  await open(page);
  const splitters = page.locator('.nl-pipe[data-node-id="pipe-graph"] .nl-splitter');
  await expect(splitters).toHaveCount(2);
  const trailing = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter[data-trailing="true"]',
  );
  await expect(trailing).toHaveCount(1);
  await expect(trailing).toHaveAttribute("data-node-id", "symbols");
  await expect(trailing).toHaveAttribute("data-axis", "y");
  await expect(trailing).toHaveAttribute("data-resize-mode", "push");

  const interior = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter[data-node-id="graph"]',
  );
  await longPressEdge(page, '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter[data-node-id="graph"]');
  expect((await edgeDoc(page, "pipe-graph")).mode).toBe("split");
  await expect(trailing).toHaveAttribute("data-resize-mode", "push");

  // Long-press the trailing edge: still push-only, no mode toggle.
  const tb = (await trailing.boundingBox())!;
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(620);
  await page.mouse.up();
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-graph")).mode).toBe("split");
  await expect(trailing).not.toHaveClass(/is-edge-armed/);
  await expect(interior).toHaveAttribute("data-resize-mode", "split");

  const before = await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox();
  const start = (await trailing.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2 - 36, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(200);
  const after = await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox();
  expect(after!.height).toBeLessThan(before!.height - 20);
  expect(
    await page.evaluate(() => {
      const node = window.__niriDemo.doc().nodes.symbols as { size?: unknown };
      return typeof node.size;
    }),
  ).toBe("number");
  expect(await page.locator("#status-command").textContent()).toContain("resize-node symbols");
});

test("holding then dragging resizes instead of toggling mode", async ({ page }) => {
  await open(page);
  const before = await paneHeight(page, "source");
  const { x, y } = await edgeCenter(page, SOURCE_EDGE);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(620);
  await page.mouse.move(x, y + 36, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const doc = await edgeDoc(page, "pipe-source");
  expect(doc.mode).toBe("push");
  expect(await paneHeight(page, "source")).toBeGreaterThan(before + 20);
  expect(doc.sizes.source).toBeGreaterThan(before + 20);
  await expect(page.locator("#status-command")).toContainText("resize-node source");
});

test("diagonal corner drag resizes pane and owning pipe across both axes in one undo step", async ({
  page,
}) => {
  await open(page);
  const before = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const doc = window.__niriDemo.doc();
    return {
      sourceSize: doc.nodes.source!.size,
      sourceHeight: handle.layout.geometry.byId.get("source")!.height,
      pipeSize: doc.nodes["pipe-source"]!.size,
      pipeWidth: handle.layout.geometry.byId.get("pipe-source")!.width,
    };
  });
  const box = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  // All four corners expose diagonal resize cursors (and the splitter's
  // horizontal/vertical cursor comes back in the middle of the edge).
  for (const [corner, expected] of [
    ["nw", "nwse-resize"],
    ["ne", "nesw-resize"],
    ["sw", "nesw-resize"],
    ["se", "nwse-resize"],
  ] as const) {
    const x = corner.includes("w") ? box.x + 4 : box.x + box.width - 4;
    const y = corner.includes("n") ? box.y + 4 : box.y + box.height - 4;
    await page.mouse.move(x, y);
    await page.waitForTimeout(50);
    const cursor = await page.evaluate(
      ({ x: px, y: py }) => {
        const el = document.elementFromPoint(px, py);
        return {
          cursor: el ? getComputedStyle(el).cursor : null,
          attr: document.querySelector(".nl-root")?.getAttribute("data-corner-cursor"),
        };
      },
      { x, y },
    );
    expect(cursor).toEqual({ cursor: expected, attr: expected === "nwse-resize" ? "nwse" : "nesw" });
  }
  const edgeMid = await edgeCenter(page, SOURCE_EDGE);
  await page.mouse.move(edgeMid.x, edgeMid.y);
  await page.waitForTimeout(50);
  expect(
    await page.evaluate(() => document.querySelector(".nl-root")?.getAttribute("data-corner-cursor")),
  ).toBeNull();
  expect(
    await page.evaluate(({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      return el ? getComputedStyle(el).cursor : null;
    }, edgeMid),
  ).toBe("row-resize");

  // Bottom-right corner: drag right (grow root-x column width) and up (grow pane height).
  await page.mouse.move(box.x + box.width - 4, box.y + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4 + 40, box.y + 4 - 40, { steps: 8 });
  await expect(page.locator(".nl-root")).toHaveClass(/is-resizing/);
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(220);
  const after = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const doc = window.__niriDemo.doc();
    return {
      sourceSize: doc.nodes.source!.size,
      sourceHeight: handle.layout.geometry.byId.get("source")!.height,
      pipeSize: doc.nodes["pipe-source"]!.size,
      pipeWidth: handle.layout.geometry.byId.get("pipe-source")!.width,
      status: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  expect(after.sourceHeight).toBeGreaterThan(before.sourceHeight + 20);
  expect(after.pipeWidth).toBeGreaterThan(before.pipeWidth + 20);
  expect(typeof after.sourceSize).toBe("number");
  expect(typeof after.pipeSize).toBe("number");
  expect(after.status).toContain("resize-nodes");

  // Single undo restores both axes.
  await page.locator('#actions button[data-action="undo"]').click();
  await page.waitForTimeout(180);
  const undone = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    return {
      sourceHeight: handle.layout.geometry.byId.get("source")!.height,
      pipeWidth: handle.layout.geometry.byId.get("pipe-source")!.width,
    };
  });
  expect(undone.sourceHeight).toBeCloseTo(before.sourceHeight, 0);
  expect(undone.pipeWidth).toBeCloseTo(before.pipeWidth, 0);
});

test("touch: tap is inert; long-press toggles resize mode; double-tap toggles fit/max-length", async ({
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
  await context.addInitScript(() => {
    try {
      localStorage.clear();
    } catch {
      // ignore
    }
  });
  const page = await context.newPage();
  await open(page);
  const client = await context.newCDPSession(page);
  const touch = async (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) => {
    await client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd" ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }],
    });
  };
  const point = await edgeCenter(page, SOURCE_EDGE);

  // Plain tap: inert, no arm/mode change.
  await touch("touchStart", point.x, point.y);
  await page.waitForTimeout(40);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("push");
  await expect(page.locator(SOURCE_EDGE).first()).not.toHaveClass(/is-edge-armed/);

  // Long-press directly toggles extend → resize.
  await touch("touchStart", point.x, point.y);
  await page.waitForTimeout(640);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(220);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("split");

  // Double-tap cycles to 100% first, then to fit-content.
  await touch("touchStart", point.x, point.y);
  await page.waitForTimeout(30);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(50);
  await touch("touchStart", point.x, point.y);
  await page.waitForTimeout(30);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(240);
  expect(typeof (await edgeDoc(page, "pipe-source")).sizes.source).toBe("number");
  await page.locator(SOURCE_EDGE).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  const point2 = await edgeCenter(page, SOURCE_EDGE);
  await touch("touchStart", point2.x, point2.y);
  await page.waitForTimeout(30);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(50);
  await touch("touchStart", point2.x, point2.y);
  await page.waitForTimeout(30);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(240);
  expect((await edgeDoc(page, "pipe-source")).sizes.source).toBe("fit");
  await context.close();
});

test("maxLength 100% fills the full horizontal root width (no demo max-pipe cap)", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.keyboard.press("Alt+t");
  await expect(page.locator(".nl-pane[data-pane-id^='shell-']")).toBeVisible();
  const paneId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children[0]!;
  });
  const edge = `.nl-splitter[data-node-id="${paneId}"][data-trailing="true"]`;
  // Double-click cycles 100% → fit-content → 100% (root default maxLength).
  await doubleClickEdge(page, edge);
  expect(
    typeof (await page.evaluate((id) => (window.__niriDemo.doc().nodes[id] as { size?: unknown }).size, paneId)),
  ).toBe("number");
  const result = await page.evaluate((id) => {
    const handle = window.__niriDemo.handle;
    const doc = window.__niriDemo.doc();
    const node = doc.nodes[id] as { size?: unknown };
    const paneBox = handle.layout.geometry.byId.get(id)!;
    const rootBox = handle.layout.geometry.byId.get("root")!;
    const body = document.querySelector(".nl-pipe.is-root > .nl-pipe-body") as HTMLElement;
    const track = body.querySelector(":scope > .nl-pipe-track") as HTMLElement;
    return {
      size: node.size,
      width: paneBox.width,
      innerWidth: rootBox.inner.width,
      rootOverflowX: rootBox.overflowX,
      bodyClientWidth: body.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      bodyScrollLeft: body.scrollLeft,
      trackWidth: track.getBoundingClientRect().width,
      scrollPadding: handle.layout.geometry.options.scrollPadding,
    };
  }, paneId);
  expect(typeof result.size).toBe("number");
  expect(result.width).toBeCloseTo(result.size as number, 0);
  // 100% is the inner content length (inside strip + scroll-padding), not the
  // outer box: filling it must never make the root scroll or show a scrollbar.
  expect(result.width).toBeCloseTo(result.innerWidth, 0);
  expect(result.rootOverflowX).toBe(false);
  expect(result.bodyScrollWidth).toBeLessThanOrEqual(result.bodyClientWidth);
  expect(result.bodyScrollLeft).toBe(0);
  // 1440px viewport: old demo cap pinned pipes/panes at 1200px; now 100% fills root.
  expect(result.width).toBeGreaterThan(1300);

  // Switch 100% → fit-content, then drag the trailing edge far past 100%;
  // it must clamp at the same content length and never overflow root.
  await doubleClickEdge(page, edge); // 100% -> fit
  expect(
    await page.evaluate((id) => (window.__niriDemo.doc().nodes[id] as { size?: unknown }).size, paneId),
  ).toBe("fit");
  const fitEdge = await edgeCenter(page, edge);
  const viewport = page.viewportSize()!;
  await page.mouse.move(fitEdge.x, fitEdge.y);
  await page.mouse.down();
  await page.mouse.move(viewport.width - 6, fitEdge.y, { steps: 12 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const dragged = await page.evaluate((id) => {
    const handle = window.__niriDemo.handle;
    const doc = window.__niriDemo.doc();
    const paneBox = handle.layout.geometry.byId.get(id)!;
    const rootBox = handle.layout.geometry.byId.get("root")!;
    const body = document.querySelector(".nl-pipe.is-root > .nl-pipe-body") as HTMLElement;
    return {
      size: (doc.nodes[id] as { size?: unknown }).size,
      width: paneBox.width,
      innerWidth: rootBox.inner.width,
      bodyClientWidth: body.clientWidth,
      bodyScrollWidth: body.scrollWidth,
      bodyScrollLeft: body.scrollLeft,
      rootOverflowX: rootBox.overflowX,
    };
  }, paneId);
  expect(typeof dragged.size).toBe("number");
  expect(dragged.width).toBeCloseTo(dragged.innerWidth, 0);
  expect(dragged.rootOverflowX).toBe(false);
  expect(dragged.bodyScrollWidth).toBeLessThanOrEqual(dragged.bodyClientWidth);
  expect(dragged.bodyScrollLeft).toBe(0);
});

test("new pane bottom edge resizes cross-axis height; active frame paints above the title bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 950 });
  await open(page);
  await clearLayout(page);
  await page.keyboard.press("Alt+t");
  await expect(page.locator(".nl-layer.is-active .nl-pane")).toBeVisible();
  await page.waitForTimeout(220);
  const start = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(".nl-layer.is-active .nl-pane")!;
    const id = pane.dataset.nodeId!;
    const handle = (window as unknown as {
      __niriDemo: { handle: { layout: { geometry: { byId: Map<string, { width: number; height: number }> } } } };
    }).__niriDemo.handle;
    const box = handle.layout.geometry.byId.get(id)!;
    const cross = document.querySelector<HTMLElement>(
      `.nl-splitter-cross[data-node-id="${id}"]`,
    );
    const before = getComputedStyle(pane, "::before");
    return {
      id,
      height: box.height,
      rect: pane.getBoundingClientRect().toJSON(),
      crossRect: cross?.getBoundingClientRect().toJSON() ?? null,
      field: cross?.dataset.resizeField,
      axis: cross?.dataset.axis,
      activeBefore: {
        content: before.content,
        borderWidth: before.borderTopWidth,
        zIndex: before.zIndex,
        pointerEvents: before.pointerEvents,
      },
    };
  });
  expect(start.crossRect).not.toBeNull();
  expect(start.field).toBe("crossSize");
  expect(start.axis).toBe("y");
  expect(start.activeBefore).toEqual({
    content: '""',
    borderWidth: "1px",
    zIndex: "5",
    pointerEvents: "none",
  });
  // The hit band sits on the bottom boundary and wins over the title bar so
  // the lower edge can actually be dragged to grow the pane height.
  const point = {
    x: start.rect.x + start.rect.width / 2,
    y: start.rect.y + start.rect.height - 1,
  };
  const hit = await page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    return el
      ? { cls: el.className, field: el.dataset.resizeField, axis: el.dataset.axis, nodeId: el.dataset.nodeId }
      : null;
  }, [point.x, point.y]);
  expect(hit).toMatchObject({ field: "crossSize", axis: "y", nodeId: start.id });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x, point.y + 110, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const grown = await page.evaluate((id) => {
    const handle = (window as unknown as {
      __niriDemo: { handle: { layout: { geometry: { byId: Map<string, { height: number }> } } }; doc(): { nodes: Record<string, { crossSize?: unknown }> } };
    }).__niriDemo;
    const geo = handle.handle.layout.geometry.byId.get(id)!;
    const node = handle.doc().nodes[id]!;
    return { height: geo.height, crossSize: node.crossSize };
  }, start.id);
  expect(grown.height).toBeGreaterThan(start.height + 70);
  expect(typeof grown.crossSize).toBe("number");
  expect(grown.crossSize as number).toBeGreaterThan(start.height + 70);
  // Single undo step restores the default implicit 100cqmin cross size.
  await page.keyboard.press("Alt+z");
  await page.waitForTimeout(200);
  const restored = await page.evaluate((id) => {
    const demo = window.__niriDemo;
    const node = demo.doc().nodes[id] as { crossSize?: unknown };
    return { hasCrossSize: Object.prototype.hasOwnProperty.call(node, "crossSize"), height: demo.handle.layout.geometry.byId.get(id)!.height };
  }, start.id);
  expect(restored.hasCrossSize).toBe(false);
  expect(Math.abs(restored.height - start.height)).toBeLessThan(1.5);
});

test("every root child keeps a cross-axis edge across group/ungroup", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add',
  );

  const edgeState = (paneId: string) =>
    page.evaluate((id) => {
      const pane = document.querySelector<HTMLElement>(
        `.nl-layer.is-active .nl-pane[data-pane-id="${id}"]`,
      )!;
      const root = document.querySelector<HTMLElement>(
        '.nl-layer.is-active .nl-pipe[data-node-id="root"]',
      )!;
      const flow = root.querySelector<HTMLElement>(
        `:scope > .nl-pipe-body > .nl-pipe-track > .nl-splitter[data-node-id="${id}"]:not(.nl-splitter-cross)`,
      );
      const cross = root.querySelector<HTMLElement>(
        `:scope > .nl-pipe-body > .nl-pipe-track > .nl-splitter-cross[data-node-id="${id}"]`,
      );
      const pr = pane.getBoundingClientRect();
      return {
        flow: flow
          ? {
              axis: flow.dataset.axis,
              trailing: flow.dataset.trailing ?? null,
            }
          : null,
        cross: cross
          ? {
              axis: cross.dataset.axis,
              field: cross.dataset.resizeField,
              title: cross.title,
              centerX: (() => {
                const r = cross.getBoundingClientRect();
                return r.x + r.width / 2;
              })(),
              centerY: (() => {
                const r = cross.getBoundingClientRect();
                return r.y + r.height / 2;
              })(),
            }
          : null,
        paneCenterX: pr.x + pr.width / 2,
        paneBottom: pr.bottom,
      };
    }, paneId);

  // A single root pane exposes both perpendicular trailing edges: flow-axis
  // (right) and cross-axis (bottom).
  await rootAdd.click();
  await page.waitForTimeout(220);
  const firstId = await page.evaluate(
    () => (window.__niriDemo.doc().nodes.root as { children: string[] }).children[0]!,
  );
  const single = await edgeState(firstId);
  expect(single.flow).toEqual({ axis: "x", trailing: "true" });
  expect(single.cross).toMatchObject({ axis: "y", field: "crossSize" });
  expect(Math.abs(single.cross!.centerY - single.paneBottom)).toBeLessThan(2);

  // Adding a sibling keeps a bottom cross edge on each root child, not only
  // the special singleton case.
  await rootAdd.click();
  await page.waitForTimeout(220);
  const ids = await page.evaluate(
    () => [...(window.__niriDemo.doc().nodes.root as { children: string[] }).children],
  );
  expect(ids).toHaveLength(2);
  const [pane1, pane2] = ids as [string, string];
  for (const id of ids) {
    const state = await edgeState(id);
    expect(state.cross).toMatchObject({ axis: "y", field: "crossSize" });
    expect(Math.abs(state.cross!.centerX - state.paneCenterX)).toBeLessThan(
      (await page.locator(".nl-pane").first().boundingBox())!.width / 2,
    );
  }
  expect((await edgeState(pane1)).flow).toEqual({ axis: "x", trailing: null });
  expect((await edgeState(pane2)).flow).toEqual({ axis: "x", trailing: "true" });

  // Group pane2 below pane1 into a nested vertical pipe, then ungroup through
  // its settings. Promoted root children must regain the bottom cross edge.
  const header2 = (await page
    .locator(`.nl-pane[data-pane-id="${pane2}"] .nl-pane-header`)
    .boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${pane1}"]`).boundingBox())!;
  await page.mouse.move(header2.x + 30, header2.y + header2.height / 2);
  await page.mouse.down();
  await page.mouse.move(header2.x + 46, header2.y + header2.height / 2 + 6, {
    steps: 3,
  });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.78, {
    steps: 12,
  });
  await page.mouse.up();
  await page.waitForTimeout(260);
  const nestedId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return root.children.find((id) => doc.nodes[id]?.kind === "pipe") ?? null;
  });
  expect(nestedId).not.toBeNull();
  await page
    .locator(`.nl-pipe[data-node-id="${nestedId}"] > .nl-pipe-strip .nl-pipe-strip-label`)
    .click();
  await page
    .locator('.nl-pipe.is-settings-open .nl-pipe-settings [data-settings-action="dissolve"]')
    .click();
  await page.waitForTimeout(260);

  const after = await page.evaluate((expectedIds) => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return {
      children: [...root.children],
      expectedIds,
      crossIds: Array.from(
        document.querySelectorAll<HTMLElement>(
          '.nl-layer.is-active .nl-pipe[data-node-id="root"] > .nl-pipe-body > .nl-pipe-track > .nl-splitter-cross[data-resize-field="crossSize"]',
        ),
      ).map((el) => el.dataset.nodeId),
    };
  }, ids);
  expect(after.children).toEqual(ids);
  expect(after.crossIds.sort()).toEqual([pane1, pane2].sort());
  for (const id of ids) {
    expect((await edgeState(id)).cross).toMatchObject({ axis: "y", field: "crossSize" });
  }

  // The restored bottom edge still shrinks crossSize in one undo step.
  const beforeShrink = await page.evaluate((id) => {
    const box = window.__niriDemo.handle.layout.geometry.byId.get(id)!;
    return { height: box.height };
  }, pane1);
  const edge = (await edgeState(pane1)).cross!;
  await page.mouse.move(edge.centerX, edge.centerY);
  await page.mouse.down();
  await page.mouse.move(edge.centerX, edge.centerY - 90, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(220);
  const shrunk = await page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const node = doc.nodes[id] as { crossSize?: unknown };
    const box = window.__niriDemo.handle.layout.geometry.byId.get(id)!;
    return { crossSize: node.crossSize, height: box.height };
  }, pane1);
  expect(typeof shrunk.crossSize).toBe("number");
  expect(shrunk.height).toBeLessThan(beforeShrink.height - 60);
  await page.keyboard.press("Alt+z");
  await page.waitForTimeout(200);
  expect(
    await page.evaluate((id) => {
      const doc = window.__niriDemo.doc();
      const node = doc.nodes[id] as { crossSize?: unknown };
      return Object.prototype.hasOwnProperty.call(node, "crossSize");
    }, pane1),
  ).toBe(false);
});
