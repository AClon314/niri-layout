import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Edge (splitter) modes:
 * - click an edge once to arm it; a second click on the armed edge toggles
 *   `extend` ↔ `resize` for its pipe; dragging an unarmed edge never toggles;
 * - extend drag: previous sibling grows, next sibling keeps its size;
 * - resize drag: previous +/- and next -/+ keeping their combined length;
 * - long-press an edge toggles the pipe between `flow: scroll` / `flow: fill`;
 * - edges are invisible hit-boxes by default, opt-in visible via API/CSS;
 * - hovering/dragging highlights adjacent pane borders (`before`/`after`);
 * - singleton pipes still expose a trailing edge along their flow axis;
 * - touch tap/long-press work through the same pointer path.
 */

interface EdgeDoc {
  flow: string;
  mode: string;
  sizes: Record<string, number | "fit" | "fill" | undefined>;
}

async function edgeDoc(page: Page, pipeId: string): Promise<EdgeDoc> {
  return page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const pipe = doc.nodes[id] as
      | { kind: string; flow?: string; resizeMode?: string; children: string[] }
      | undefined;
    const sizes: Record<string, number | "fit" | "fill" | undefined> = {};
    for (const childId of pipe?.children ?? []) {
      const node = doc.nodes[childId] as { size?: number | "fit" | "fill" } | undefined;
      sizes[childId] = node?.size;
    }
    return {
      flow: pipe?.flow ?? "scroll",
      mode: pipe?.resizeMode ?? "extend",
      sizes,
    };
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

async function dragEdge(page: Page, selector: string, dy: number): Promise<void> {
  const box = (await page.locator(selector).first().boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps: 8 });
  await page.waitForTimeout(60);
  await page.mouse.up();
  await page.waitForTimeout(250);
}

async function clickEdge(page: Page, selector: string): Promise<void> {
  const box = (await page.locator(selector).first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(160);
}

test("extend drag grows the previous pane and leaves the next pane unchanged", async ({ page }) => {
  await open(page);
  expect(await edgeDoc(page, "pipe-source")).toEqual({
    flow: "scroll",
    mode: "extend",
    sizes: { source: undefined, diagnostics: undefined, imports: undefined },
  });
  const splitter = page.locator(SOURCE_EDGE).first();
  await expect(splitter).toHaveAttribute("data-resize-mode", "extend");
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
  expect(typeof doc.sizes.source).toBe("number");
  expect(doc.sizes.source as number).toBeCloseTo(afterSource, 0);
  expect(doc.sizes.diagnostics).toBeUndefined();
  expect(doc.mode).toBe("extend");
  await expect(page.locator("#status-command")).toContainText("resize-node source");
  // Dragging an unarmed edge neither toggles nor arms its resize mode.
  await expect(page.locator(SOURCE_EDGE).first()).not.toHaveClass(/is-edge-armed/);
});

test("click arms edge; second click toggles resize; drag changes both siblings keeping their sum; one undo step", async ({
  page,
}) => {
  await open(page);
  const splitter = page.locator(SOURCE_EDGE).first();
  await clickEdge(page, SOURCE_EDGE);

  // First click only arms the edge and previews the extend target.
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("extend");
  await expect(splitter).toHaveClass(/is-edge-armed/);
  await expect(splitter).toHaveAttribute("data-resize-mode", "extend");
  await expect(page.locator("#status-command")).not.toContainText("set-pipe-resize-mode");

  // Second click on the armed edge toggles the pipe to resize mode.
  await clickEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("resize");
  await expect(splitter).toHaveAttribute("data-resize-mode", "resize");
  await expect(splitter).toHaveAttribute("title", /resize/);
  await expect(page.locator("#status-command")).toContainText("set-pipe-resize-mode pipe-source resize");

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
  // A non-adjacent sibling keeps its own size in resize mode.
  expect(await paneHeight(page, "imports")).toBeCloseTo(beforeImports, 0);

  const doc = await edgeDoc(page, "pipe-source");
  expect(doc.sizes.source).toBeCloseTo(afterSource, 0);
  expect(doc.sizes.diagnostics).toBeCloseTo(afterDiagnostics, 0);
  await expect(page.locator("#status-command")).toContainText("resize-pair source");

  // One undo restores both sizes (single resize-pair step).
  await page.locator('#actions button[data-action="undo"]').click();
  await page.waitForTimeout(200);
  expect(await paneHeight(page, "source")).toBeCloseTo(beforeSource, 0);
  expect(await paneHeight(page, "diagnostics")).toBeCloseTo(beforeDiagnostics, 0);
  const undone = await edgeDoc(page, "pipe-source");
  expect(undone.mode).toBe("resize");
  expect(undone.sizes.source).toBeUndefined();
  expect(undone.sizes.diagnostics).toBeUndefined();

  // Clicking the toolbar cleared the armed edge, so it takes an arm click plus
  // a toggle click to switch back to extend (resize field removed).
  await clickEdge(page, SOURCE_EDGE);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("resize");
  await clickEdge(page, SOURCE_EDGE);
  const back = await edgeDoc(page, "pipe-source");
  expect(back.mode).toBe("extend");
  await expect(splitter).toHaveAttribute("data-resize-mode", "extend");
});

test("resize works with fill-sized panes and keeps the pair sum constant", async ({ page }) => {
  await open(page);
  // pipe-graph starts in scroll mode with two size:fill panes; arm + toggle its edge to resize.
  await clickEdge(page, GRAPH_EDGE);
  await clickEdge(page, GRAPH_EDGE);
  const before = await edgeDoc(page, "pipe-graph");
  expect(before.flow).toBe("scroll");
  expect(before.mode).toBe("resize");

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

test("long-press an edge toggles the pipe flow scroll ↔ tabs without toggling the mode", async ({
  page,
}) => {
  await open(page);
  const splitter = page.locator(SOURCE_EDGE).first();
  const box = (await splitter.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  expect((await edgeDoc(page, "pipe-source")).flow).toBe("scroll");
  const beforeHeight = await paneHeight(page, "source");

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(620);
  // Toggle happens on release, not while the finger/mouse is still held.
  const mid = await edgeDoc(page, "pipe-source");
  expect(mid.flow).toBe("scroll");
  expect(mid.mode).toBe("extend");
  await page.mouse.up();
  await page.waitForTimeout(240);

  const after = await edgeDoc(page, "pipe-source");
  expect(after.flow).toBe("tabs");
  expect(after.mode).toBe("extend");
  expect(after.sizes.source).toBeUndefined();
  await expect(page.locator("#status-command")).toContainText("set-pipe-flow pipe-source tabs");
  // Tabs mode presents only the active child, enlarged to the pipe inner box.
  const activeHeight = await paneHeight(page, "source");
  expect(activeHeight).toBeGreaterThan(beforeHeight + 80);
  await expect(page.locator('.nl-pane[data-pane-id="diagnostics"]')).toBeHidden();
  await expect(page.locator('.nl-pane[data-pane-id="imports"]')).toBeHidden();
  await expect(page.locator('.nl-pipe[data-node-id="pipe-source"] .nl-splitter')).toHaveAttribute(
    "data-trailing",
    "true",
  );

  // Long-press the remaining (trailing) edge toggles back to scroll.
  const box2 = (await splitter.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(620);
  expect((await edgeDoc(page, "pipe-source")).flow).toBe("tabs");
  await page.mouse.up();
  await page.waitForTimeout(240);
  const back = await edgeDoc(page, "pipe-source");
  expect(back.flow).toBe("scroll");
  expect(back.mode).toBe("extend");
  await expect(page.locator("#status-command")).toContainText("set-pipe-flow pipe-source scroll");
  await expect(page.locator('.nl-pane[data-pane-id="diagnostics"]')).toBeVisible();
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

  // Hidden by default (even while hovered), but the hit-box still resizes.
  await expect(splitter).toHaveAttribute("data-resize-mode", "extend");
  expect(parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "1")).toBe(0);
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(80);
  expect(parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "1")).toBe(0);

  // External callers can show it via the handle API (or data-splitters="visible").
  await page.evaluate(() => window.__niriDemo.handle.setShowSplitters(true));
  await expect
    .poll(async () => parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "0"))
    .toBeGreaterThan(0.2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect
    .poll(async () => parseFloat((await pseudoOpacity(SOURCE_EDGE)) ?? "0"))
    .toBeGreaterThan(0.6);

  // CSS custom properties can also customize/show the bar directly.
  await page.evaluate(() => window.__niriDemo.handle.setShowSplitters(false));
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

test("active pane has a thick outer border; extend fades toward the active sibling", async ({
  page,
}) => {
  await open(page);
  // Activate diagnostics (below the source edge) so the adjusted pane source
  // has the active sibling on its lower side.
  const diagHeader = (await page.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(diagHeader.x + 30, diagHeader.y + diagHeader.height / 2);
  await page.waitForTimeout(260);
  const activeBorder = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    const style = getComputedStyle(pane);
    return { shadow: style.boxShadow, radius: style.borderTopLeftRadius, position: style.getPropertyValue("z-index") };
  });
  expect(activeBorder.shadow).toContain("3px");
  expect(activeBorder.shadow).not.toBe("none");
  expect(Number(activeBorder.position)).toBeGreaterThanOrEqual(2);

  const splitter = page.locator(SOURCE_EDGE).first();
  const box = (await splitter.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(220);

  const fade = page.locator(".nl-resize-fade");
  await expect(fade).toHaveCount(1);
  await expect(fade).toHaveAttribute("data-dir", "down");
  await expect(fade).toHaveAttribute("data-axis", "y");
  await expect(fade.locator(".nl-fade-line")).toHaveCount(4);
  const lineState = await page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    const fadeEl = document.querySelector(".nl-resize-fade") as HTMLElement;
    const line = (name: string) => {
      const el = fadeEl.querySelector(`.nl-fade-line.is-${name}`) as HTMLElement;
      const style = getComputedStyle(el);
      return { opacity: style.opacity, mask: style.maskImage };
    };
    return {
      active: root.classList.contains("is-edge-active"),
      mode: root.dataset.edgeMode,
      top: line("top"),
      bottom: line("bottom"),
      left: line("left"),
      right: line("right"),
      paneClasses: document.querySelectorAll(".nl-pane.is-resize-before, .nl-pane.is-resize-after").length,
    };
  });
  expect(lineState.active).toBe(true);
  expect(lineState.mode).toBe("extend");
  expect(Number(lineState.top.opacity)).toBe(0);
  expect(Number(lineState.bottom.opacity)).toBeCloseTo(0.33, 2);
  expect(lineState.left.mask + lineState.right.mask).toContain("linear-gradient");
  expect(lineState.paneClasses).toBe(0);

  // Move away → overlay cleared, active border stays.
  await page.mouse.move(8, 8);
  await page.waitForTimeout(100);
  await expect(fade).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector(".nl-root")!.classList.contains("is-edge-active"))).toBe(false);

  // Activate the adjusted pane source itself: no fade overlay is needed; its
  // own active outer border is the resize indication.
  const sourceHeader = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(sourceHeader.x + 30, sourceHeader.y + sourceHeader.height / 2);
  await page.waitForTimeout(100);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(120);
  await expect(page.locator(".nl-resize-fade")).toHaveCount(0);
});

test("resize pair shows peer dashed bbox and active pane solid border", async ({ page }) => {
  await open(page);
  // Activate diagnostics (after the source/diagnostics edge).
  const diagHeader = (await page.locator('.nl-pane[data-pane-id="diagnostics"] .nl-pane-header').boundingBox())!;
  await page.mouse.click(diagHeader.x + 30, diagHeader.y + diagHeader.height / 2);
  await page.waitForTimeout(100);
  await clickEdge(page, SOURCE_EDGE);
  await clickEdge(page, SOURCE_EDGE);
  const splitter = page.locator(SOURCE_EDGE).first();
  const box = (await splitter.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  // Source is the peer (dashed bbox); diagnostics is active (solid border).
  const peer = page.locator(".nl-resize-bbox.is-peer");
  await expect(peer).toHaveCount(1);
  await expect(peer).toHaveAttribute("data-role", "peer");
  await expect(peer).toHaveAttribute("data-kind", "panes");
  await expect(peer).toHaveAttribute("data-axis", "y");
  await expect(page.locator(".nl-resize-bbox.is-active")).toHaveCount(0);
  await page.waitForTimeout(120);
  const metrics = await page.evaluate(() => {
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const diag = document.querySelector('.nl-pane[data-pane-id="diagnostics"]') as HTMLElement;
    const overlay = document.querySelector(".nl-resize-bbox.is-peer") as HTMLElement;
    const s = source.getBoundingClientRect();
    const d = diag.getBoundingClientRect();
    const o = overlay.getBoundingClientRect();
    const style = getComputedStyle(overlay);
    return {
      s: { left: s.left, top: s.top, right: s.right, bottom: s.bottom },
      d: { left: d.left, top: d.top, right: d.right, bottom: d.bottom },
      o: { left: o.left, top: o.top, right: o.right, bottom: o.bottom },
      peerBorderStyle: style.borderTopStyle,
      peerBorderWidth: Number.parseFloat(style.borderTopWidth),
      radius: Number.parseFloat(style.borderTopLeftRadius),
      paneRadius: Number.parseFloat(getComputedStyle(source).borderTopLeftRadius),
      pointerEvents: style.pointerEvents,
      activeShadow: getComputedStyle(diag).boxShadow,
    };
  });
  // Peer bbox wraps pane1 exactly (dashed); active pane2 has solid thick border.
  expect(metrics.o.left).toBeCloseTo(metrics.s.left, 0);
  expect(metrics.o.top).toBeCloseTo(metrics.s.top, 0);
  expect(metrics.o.right).toBeCloseTo(metrics.s.right, 0);
  expect(metrics.o.bottom).toBeCloseTo(metrics.s.bottom, 0);
  expect(metrics.peerBorderStyle).toBe("dashed");
  expect(metrics.peerBorderWidth).toBeGreaterThanOrEqual(2);
  expect(metrics.radius).toBeGreaterThan(0);
  expect(metrics.radius).toBeCloseTo(metrics.paneRadius, 0);
  expect(metrics.pointerEvents).toBe("none");
  expect(metrics.activeShadow).toContain("3px");

  // Dragging keeps the peer overlay following the previewed geometry.
  await page.mouse.down();
  await page.mouse.move(x, y + 24, { steps: 4 });
  await page.waitForTimeout(80);
  await expect(peer).toHaveCount(1);
  const preview = await page.evaluate(() => {
    const source = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const overlay = document.querySelector(".nl-resize-bbox.is-peer") as HTMLElement;
    const s = source.getBoundingClientRect();
    const o = overlay.getBoundingClientRect();
    return { dTop: Math.abs(o.top - s.top), dBottom: Math.abs(o.bottom - s.bottom) };
  });
  expect(preview.dTop).toBeLessThan(2);
  expect(preview.dBottom).toBeLessThan(2);
  await page.mouse.up();
  await page.waitForTimeout(160);
  // The armed edge stays highlighted after release until dismissed.
  await page.mouse.move(8, 8);
  await page.waitForTimeout(80);
  await expect(peer).toHaveCount(1);
  await expect(page.locator(SOURCE_EDGE).first()).toHaveClass(/is-edge-armed/);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  await expect(page.locator(".nl-resize-bbox")).toHaveCount(0);
  await expect(page.locator(SOURCE_EDGE).first()).not.toHaveClass(/is-edge-armed/);
});

test("resize pair between two pipes highlights whole pipes (active solid, peer dashed), not descendant panes", async ({
  page,
}) => {
  await open(page);
  const ROOT_EDGE = '.nl-pipe.is-root > .nl-pipe-body .nl-splitter[data-node-id="pipe-graph"]';
  await clickEdge(page, ROOT_EDGE);
  await clickEdge(page, ROOT_EDGE);
  await expect(page.locator(ROOT_EDGE).first()).toHaveAttribute("data-resize-mode", "resize");

  const activeBbox = page.locator(".nl-resize-bbox.is-active");
  const peerBbox = page.locator(".nl-resize-bbox.is-peer");
  await expect(activeBbox).toHaveCount(1);
  await expect(peerBbox).toHaveCount(1);
  await expect(activeBbox).toHaveAttribute("data-kind", "pipes");
  await expect(peerBbox).toHaveAttribute("data-kind", "pipes");
  await expect(activeBbox).toHaveAttribute("data-role", "active");
  await expect(peerBbox).toHaveAttribute("data-role", "peer");
  await expect(page.locator(".nl-pane.is-resize-before, .nl-pane.is-resize-after")).toHaveCount(0);

  const metrics = await page.evaluate(() => {
    const graph = document.querySelector('.nl-pipe[data-node-id="pipe-graph"]') as HTMLElement;
    const source = document.querySelector('.nl-pipe[data-node-id="pipe-source"]') as HTMLElement;
    const active = document.querySelector(".nl-resize-bbox.is-active") as HTMLElement;
    const peer = document.querySelector(".nl-resize-bbox.is-peer") as HTMLElement;
    const rect = (el: HTMLElement) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    return {
      g: rect(graph),
      s: rect(source),
      active: rect(active),
      peer: rect(peer),
      activeStyle: getComputedStyle(active).borderTopStyle,
      peerStyle: getComputedStyle(peer).borderTopStyle,
      radius: Number.parseFloat(getComputedStyle(active).borderTopLeftRadius),
    };
  });
  // The active pipe (pipe-graph, contains active pane graph) is solid; the
  // peer pipe is dashed; each wraps the whole pipe box, never descendant panes.
  expect(metrics.active.left).toBeCloseTo(metrics.g.left, 0);
  expect(metrics.active.right).toBeCloseTo(metrics.g.right, 0);
  expect(metrics.active.top).toBeCloseTo(metrics.g.top, 0);
  expect(metrics.active.bottom).toBeCloseTo(metrics.g.bottom, 0);
  expect(metrics.peer.left).toBeCloseTo(metrics.s.left, 0);
  expect(metrics.peer.right).toBeCloseTo(metrics.s.right, 0);
  expect(metrics.peer.top).toBeCloseTo(metrics.s.top, 0);
  expect(metrics.peer.bottom).toBeCloseTo(metrics.s.bottom, 0);
  expect(metrics.activeStyle).toBe("solid");
  expect(metrics.peerStyle).toBe("dashed");
  expect(metrics.radius).toBeGreaterThan(0);

  // Clicking elsewhere dismisses the armed edge and its bboxes.
  await page.mouse.click(8, 8);
  await page.waitForTimeout(100);
  await expect(page.locator(".nl-resize-bbox")).toHaveCount(0);
  await expect(page.locator(ROOT_EDGE).first()).not.toHaveClass(/is-edge-armed/);
});

test("trailing edges resize the last child along flowAxis and never toggle resizeMode", async ({
  page,
}) => {
  await open(page);
  // pipe-rail is off-screen to the right in the seed; scroll the root layer.
  await page.evaluate(() => {
    const layer = document.querySelector('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body') as HTMLElement;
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

  const box = (await edge.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.waitForTimeout(80);
  await expect(page.locator(".nl-resize-fade")).toHaveCount(1);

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

  // A trailing edge is extend-only: clicking it never arms or switches the
  // pipe's resizeMode. Long-press still toggles flow. The demo focuses the
  // active pane after a command (which scrolls the root layer back), so scroll
  // the rail into view again.
  await page.evaluate(() => {
    const layer = document.querySelector('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body') as HTMLElement;
    layer.scrollLeft = 1000;
  });
  await page.waitForTimeout(180);
  const box2 = (await edge.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(160);
  expect((await edgeDoc(page, "pipe-rail")).mode).toBe("extend");
  await expect(edge).not.toHaveClass(/is-edge-armed/);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(160);
  expect((await edgeDoc(page, "pipe-rail")).mode).toBe("extend");
  const box3 = (await edge.boundingBox())!;
  await page.mouse.move(box3.x + box3.width / 2, box3.y + box3.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(620);
  await page.mouse.up();
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-rail")).flow).toBe("tabs");
  expect((await edgeDoc(page, "pipe-rail")).mode).toBe("extend");
});

test("multi-child pipe exposes a trailing edge on its last child (extend only)", async ({ page }) => {
  await open(page);
  const splitters = page.locator('.nl-pipe[data-node-id="pipe-graph"] .nl-splitter');
  await expect(splitters).toHaveCount(2);
  const trailing = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter[data-trailing="true"]',
  );
  await expect(trailing).toHaveCount(1);
  await expect(trailing).toHaveAttribute("data-node-id", "symbols");
  await expect(trailing).toHaveAttribute("data-axis", "y");
  await expect(trailing).toHaveAttribute("data-resize-mode", "extend");

  // Even if the pipe is switched to resize mode via an interior edge, the
  // trailing edge stays extend-only and cannot be armed/clicked into resize.
  const interior = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] .nl-splitter[data-node-id="graph"]',
  );
  const ib = (await interior.boundingBox())!;
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await expect
    .poll(() => edgeDoc(page, "pipe-graph").then((state) => state.mode))
    .toBe("resize");
  await expect(trailing).toHaveAttribute("data-resize-mode", "extend");

  const tb = (await trailing.boundingBox())!;
  await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.click(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.waitForTimeout(160);
  expect((await edgeDoc(page, "pipe-graph")).mode).toBe("resize");
  await expect(trailing).not.toHaveClass(/is-edge-armed/);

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

test("holding then dragging resizes instead of toggling flow (long-press needs release without movement)", async ({
  page,
}) => {
  await open(page);
  const before = await paneHeight(page, "source");
  const splitter = page.locator(SOURCE_EDGE).first();
  const box = (await splitter.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(620);
  // Drag only after the hold threshold: the hold is cancelled and becomes a resize.
  await page.mouse.move(x, y + 36, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const doc = await edgeDoc(page, "pipe-source");
  expect(doc.flow).toBe("scroll");
  expect(doc.mode).toBe("extend");
  expect(await paneHeight(page, "source")).toBeGreaterThan(before + 20);
  expect(doc.sizes.source).toBeGreaterThan(before + 20);
  await expect(page.locator("#status-command")).toContainText("resize-node source");
});

test("touch: first tap arms edge, second tap toggles mode, long-press toggles flow", async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    hasTouch: true,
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
  const splitter = (await page.locator(SOURCE_EDGE).first().boundingBox())!;
  const x = splitter.x + splitter.width / 2;
  const y = splitter.y + splitter.height / 2;

  // first tap → arm (mode unchanged)
  await touch("touchStart", x, y);
  await page.waitForTimeout(40);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("extend");
  await expect(page.locator(SOURCE_EDGE).first()).toHaveClass(/is-edge-armed/);

  // second tap on the armed edge → toggle mode
  await touch("touchStart", x, y);
  await page.waitForTimeout(40);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(180);
  expect((await edgeDoc(page, "pipe-source")).mode).toBe("resize");

  // long-press → toggle flow only
  const y2 = (await page.locator(SOURCE_EDGE).first().boundingBox())!;
  await touch("touchStart", y2.x + y2.width / 2, y2.y + y2.height / 2);
  await page.waitForTimeout(620);
  await touch("touchEnd", 0, 0);
  await page.waitForTimeout(180);
  const state = await edgeDoc(page, "pipe-source");
  expect(state.flow).toBe("tabs");
  expect(state.mode).toBe("resize");
  await context.close();
});
