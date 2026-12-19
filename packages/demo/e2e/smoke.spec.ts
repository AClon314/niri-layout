import { expect, test, type Page } from "@playwright/test";
import { clickRootSettingsHostAction } from "./helpers.ts";

/**
 * v0.1.0 smoke coverage: the seed workbench renders (layers → nested pipes/panes
 * with group strips), strip chips focus children, strip "+" inserts into that
 * pipe, keyboard focus/move/resize, pipe flow, group meta, overlay layer,
 * `size: "fit"` measurement, reduced motion and the help overlay.
 *
 * Selectors are limited to `[data-pane-id]`, `[data-node-id]`, `[data-layer-id]`
 * and `.nl-*` classes.
 */

const WORKBENCH = '.nl-layer[data-layer-id="workbench"]';
const OVERLAY = '.nl-layer[data-layer-id="overlay"]';

interface Snapshot {
  activeLayerId: string;
  activePane: Record<string, string | null>;
  children: Record<string, string[]>;
  flow: Record<string, string>;
  meta: Record<string, { label?: string; color?: string }>;
  sizes: Record<string, number | "fit" | "fill" | null>;
  detached: Record<string, boolean>;
}

async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const children: Record<string, string[]> = {};
    const flow: Record<string, string> = {};
    const meta: Record<string, { label?: string; color?: string }> = {};
    const sizes: Record<string, number | "fit" | "fill" | null> = {};
    const activePane: Record<string, string | null> = {};
    const detached: Record<string, boolean> = {};
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pipe") {
        children[node.id] = [...node.children];
        flow[node.id] = node.flow ?? "scroll";
        const group: { label?: string; color?: string } = {};
        if (node.label !== undefined) group.label = node.label;
        if (node.color !== undefined) group.color = node.color;
        meta[node.id] = group;
      }
      sizes[node.id] = node.size ?? null;
    }
    for (const layer of doc.layers) {
      activePane[layer.id] = layer.activePaneId;
      detached[layer.id] = layer.detached === true;
    }
    return { activeLayerId: doc.activeLayerId, activePane, children, flow, meta, sizes, detached };
  });
}

async function height(page: Page, paneId: string): Promise<number> {
  const box = await page.locator(`.nl-pane[data-pane-id="${paneId}"]`).boundingBox();
  return box?.height ?? 0;
}

test("seed renders layers, nested pipes, group strips and the status counts", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));

  await page.goto("/");

  // Two layers: the workbench at the bottom, the overlay above it.
  await expect(page.locator(".nl-layer")).toHaveCount(2);
  await expect(page.locator(WORKBENCH)).toHaveCount(1);
  await expect(page.locator(OVERLAY)).toHaveCount(1);

  // Workbench: root + 5 columns + 2 nested groups = 8 pipes, 13 panes.
  await expect(page.locator(`${WORKBENCH} .nl-pipe`)).toHaveCount(8);
  await expect(page.locator(`${WORKBENCH} .nl-pane`)).toHaveCount(13);
  await expect(page.locator('.nl-pane[data-pane-id="palette"]')).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="recent"]')).toHaveCount(1);

  // The right-hand column holds two nested labelled groups.
  await expect(page.locator('.nl-pipe[data-node-id="pipe-column"] .nl-pipe[data-node-id="editors"]')).toHaveCount(1);
  await expect(page.locator('.nl-pipe[data-node-id="pipe-column"] .nl-pipe[data-node-id="docs"]')).toHaveCount(1);
  await expect(
    page.locator('.nl-pipe[data-node-id="editors"] > .nl-pipe-strip .nl-pipe-strip-label'),
  ).toHaveText("Editors");
  await expect(
    page.locator('.nl-pipe[data-node-id="docs"] > .nl-pipe-strip .nl-pipe-strip-label'),
  ).toHaveText("Docs");

  // Group strips list their children; the outer column strip lists the groups.
  await expect(
    page.locator('.nl-pipe[data-node-id="pipe-column"] > .nl-pipe-strip .nl-pipe-strip-tab[data-child-id="editors"]'),
  ).toHaveCount(1);
  await expect(
    page.locator('.nl-pipe[data-node-id="pipe-column"] > .nl-pipe-strip .nl-pipe-strip-tab[data-child-id="docs"]'),
  ).toHaveCount(1);
  await expect(
    page.locator('.nl-pipe[data-node-id="editors"] > .nl-pipe-strip .nl-pipe-strip-tab'),
  ).toHaveCount(3);
  await expect(
    page.locator('.nl-pipe[data-node-id="docs"] > .nl-pipe-strip .nl-pipe-strip-tab'),
  ).toHaveCount(2);
  await expect(
    page.locator('.nl-pipe[data-node-id="editors"] .nl-pipe-strip-add[data-pipe-id="editors"]'),
  ).toHaveCount(1);

  // The overlay layer is present but inert until it becomes the active layer.
  expect(await page.locator(OVERLAY).evaluate((node) => node.hasAttribute("inert"))).toBe(true);
  expect(await page.locator(WORKBENCH).evaluate((node) => node.hasAttribute("inert"))).toBe(false);

  // Doc-level counts: 13 workbench + 2 overlay panes, 8 + 1 overlay root pipes.
  await expect(page.locator("#status-panes")).toHaveText("15");
  await expect(page.locator("#status-pipes")).toHaveText("9");
  await expect(page.locator("#status-layers")).toHaveText("2");
  await expect(page.locator("#status-active")).toContainText("workbench");
  await expect(page.locator("#status-active")).toContainText("call graph");
  await expect(page.locator("#status-command")).toHaveText("boot · seed workbench");

  // Native scroll is available: the root pipe body is wider than its frame.
  const rootScroller = page.locator(`${WORKBENCH} .nl-pipe.is-root > .nl-pipe-body`);
  expect(await rootScroller.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(200);
  expect(await rootScroller.evaluate((node) => node.scrollLeft)).toBe(0);

  // fps meter is fed by requestAnimationFrame; geometry mentions the surface.
  await expect(page.locator("#status-fps")).toContainText("fps");
  await expect(page.locator("#status-geometry")).toContainText("pipes");
  await expect(page.locator("#status-geometry")).toContainText("surface none");

  expect(errors).toEqual([]);
});

test("group strip: chip focuses a child without hiding siblings, + inserts into the pipe", async ({
  page,
}) => {
  await page.goto("/");

  // All members of a group stay rendered (a pipe is not a hidden-tab slot).
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-model"]')).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-tests"]')).toHaveCount(1);

  await page
    .locator('.nl-pipe[data-node-id="editors"] .nl-pipe-strip-tab[data-child-id="editor-model"]')
    .click();
  await expect(page.locator(".nl-pane.is-active")).toHaveAttribute("data-pane-id", "editor-model");
  await expect.poll(async () => (await snapshot(page)).activePane["workbench"]).toBe("editor-model");
  await expect(page.locator("#status-command")).toContainText("focus-pane");
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-tests"]')).toHaveCount(1);

  // Click the nested group chip on the outer column strip: the active pane is
  // already inside it, so focus stays put.
  await page
    .locator('.nl-pipe[data-node-id="pipe-column"] .nl-pipe-strip-tab[data-child-id="editors"]')
    .click();
  await expect.poll(async () => (await snapshot(page)).activePane["workbench"]).toBe("editor-model");

  // Strip "+" inserts into that specific pipe (not the active pane's pipe).
  await page
    .locator('.nl-pipe[data-node-id="docs"] .nl-pipe-strip-add[data-pipe-id="docs"]')
    .click();
  await expect.poll(async () => (await snapshot(page)).children["docs"]).toHaveLength(3);
  const after = await snapshot(page);
  const docsChildren = after.children["docs"]!;
  expect(docsChildren.slice(0, 2)).toEqual(["doc-readme", "doc-changelog"]);
  expect(after.activePane["workbench"]).toBe(docsChildren[2]);
  await expect(
    page.locator('.nl-pipe[data-node-id="docs"] > .nl-pipe-strip .nl-pipe-strip-tab'),
  ).toHaveCount(3);
  await expect(page.locator("#status-command")).toContainText("insert-pane");
  await expect(page.locator("#status-panes")).toHaveText("16");
});

test("keyboard: Alt focus, Alt+Shift move into the next pipe and Alt+=/Minus resize", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({ position: { x: 20, y: 20 } });
  await expect(page.locator(".nl-pane.is-active")).toHaveAttribute("data-pane-id", "symbols");

  // up inside the y pipe
  await page.keyboard.press("Alt+ArrowUp");
  await expect(page.locator(".nl-pane.is-active")).toHaveAttribute("data-pane-id", "graph");

  // Alt+Shift+Right (niri Mod+Shift): perpendicular to the y pipe → join the neighbouring sibling pipe.
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-source"])
    .toContain("graph");
  const moved = await snapshot(page);
  expect(moved.children["pipe-graph"]).toBeUndefined();
  expect(moved.children.root).toContain("symbols");
  await expect(page.locator("#status-command")).toContainText("move-pane");

  // size select → set-node-size on the active pane (a fixed height here).
  await page.locator("#size-select").selectOption("420");
  await expect.poll(async () => (await snapshot(page)).sizes["graph"]).toBe(420);
  await expect.poll(() => height(page, "graph")).toBeCloseTo(420, 0);

  // Alt+=: resize the slot that owns the active pane (+40px).
  await page.keyboard.press("Alt+Equal");
  await expect.poll(async () => (await snapshot(page)).sizes["graph"]).toBe(460);
  await expect.poll(() => height(page, "graph")).toBeCloseTo(460, 0);
  await expect(page.locator("#status-command")).toContainText("resize-node");
});

test("panel: flow toggle (set-pipe-flow) switches between scroll and tabs", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 20, y: 20 } });

  const flowButton = page.locator('#actions button[data-action="pipe-flow"]');
  await expect(flowButton).toHaveText("Flow: scroll");
  const scrolled = await height(page, "graph");
  await expect(page.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();

  await flowButton.click();
  await expect(flowButton).toHaveText("Flow: tabs");
  await expect.poll(() => height(page, "graph")).toBeGreaterThan(scrolled + 40);
  await expect(page.locator('.nl-pane[data-pane-id="symbols"]')).toBeHidden();
  expect((await snapshot(page)).flow["pipe-graph"]).toBe("tabs");

  // The strip remains the way to switch tabs: selecting symbols shows it at the
  // same full inner height as the other active tab.
  const tabHeight = await height(page, "graph");
  await page.locator('.nl-pipe[data-node-id="pipe-graph"] .nl-pipe-strip-tab[data-child-id="symbols"]').click();
  await page.waitForTimeout(240);
  await expect(page.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeHidden();
  expect(await height(page, "symbols")).toBeCloseTo(tabHeight, 0);

  await flowButton.click();
  await expect(flowButton).toHaveText("Flow: scroll");
  await expect.poll(() => height(page, "graph")).toBeLessThan(scrolled + 40);
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="symbols"]')).toBeVisible();
  expect((await snapshot(page)).flow["pipe-graph"]).toBe("scroll");
});

test("group label/colour control cycles set-pipe-meta on the active pipe", async ({ page }) => {
  await page.goto("/");
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 20, y: 20 } });

  const stripLabel = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  // Every pipe has a pipeName; seed pipes without an explicit label get "Group N".
  const initialLabel = (await stripLabel.textContent())?.trim() ?? "";
  expect(initialLabel).toMatch(/^Group \d+$/);
  await page.keyboard.press("Alt+Shift+r");

  await expect.poll(async () => (await snapshot(page)).meta["pipe-graph"]).toEqual({
    label: "Editors",
    color: "#4aa8ff",
  });
  await expect(
    page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label'),
  ).toHaveText("Editors");
  await expect(page.locator("#status-command")).toContainText("set-pipe-meta");

  await page.keyboard.press("Alt+Shift+r");
  await expect.poll(async () => (await snapshot(page)).meta["pipe-graph"]).toEqual({
    label: "Docs",
    color: "#5eead4",
  });
  await expect(
    page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label'),
  ).toHaveText("Docs");
});

test("overlay layer toggles style, inertness and the active layer", async ({ page }) => {
  await page.goto("/");
  await clickRootSettingsHostAction(page, "layers");
  await expect(page.locator("#layers")).toBeVisible();
  const toggle = page.locator("#overlay-toggle");
  await expect(toggle).toHaveText("Show overlay");

  await toggle.click();
  expect(await page.locator(OVERLAY).evaluate((node) => node.hasAttribute("inert"))).toBe(false);
  await expect
    .poll(() =>
      page.locator(OVERLAY).evaluate((node) => {
        const style = getComputedStyle(node);
        return { opacity: Number(style.opacity), pointer: style.pointerEvents };
      }),
    )
    .toEqual({ opacity: 1, pointer: "auto" });
  expect(await page.locator(WORKBENCH).evaluate((node) => node.hasAttribute("inert"))).toBe(true);
  await expect
    .poll(async () => (await snapshot(page)).activeLayerId)
    .toBe("overlay");
  expect((await snapshot(page)).activePane["overlay"]).toBe("palette");
  expect((await snapshot(page)).activePane["workbench"]).toBe("graph");
  await expect(page.locator(".nl-pane.is-active")).toHaveAttribute("data-pane-id", "palette");
  await expect(toggle).toHaveText("Hide overlay");

  await toggle.click();
  await expect
    .poll(() => page.locator(OVERLAY).evaluate((node) => Number(getComputedStyle(node).opacity)))
    .toBe(0);
  await expect
    .poll(async () => (await snapshot(page)).activeLayerId)
    .toBe("workbench");
  expect(await page.locator(OVERLAY).evaluate((node) => node.hasAttribute("inert"))).toBe(true);
  expect(await page.locator(WORKBENCH).evaluate((node) => node.hasAttribute("inert"))).toBe(false);
});

test("pop-out Layer shows the active branch in a temporary top layer (toggle closes)", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
  await page.locator('#actions button[data-action="popout-layer"]').click();
  await expect.poll(async () => (await snapshot(page)).activeLayerId).toBe("popout");
  expect(await page.locator(WORKBENCH).evaluate((node) => node.hasAttribute("inert"))).toBe(true);
  const carrier = page.locator('.nl-layer[data-layer-id="popout"]');
  await expect(carrier).toHaveCount(1);
  await expect(carrier.locator('.nl-pane[data-pane-id="graph"]')).toHaveCount(1);
  await expect(carrier.locator('.nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
  await expect(carrier.locator('.nl-pane.is-active')).toHaveAttribute("data-pane-id", "graph");
  await expect(page.locator("#status-geometry")).toContainText("popout:layer");
  // The overlay layer remains hidden underneath; the carrier layer is active.
  expect(await page.locator(OVERLAY).evaluate((node) => node.hasAttribute("inert"))).toBe(true);

  // Clicking Layer again closes the in-document pop-out and restores the branch.
  await page.locator('#actions button[data-action="popout-layer"]').click();
  await expect.poll(async () => (await snapshot(page)).activeLayerId).toBe("workbench");
  await expect(page.locator('.nl-layer[data-layer-id="popout"]')).toHaveCount(0);
  expect(await page.locator(WORKBENCH).evaluate((node) => node.hasAttribute("inert"))).toBe(false);
  await expect(page.locator(`${WORKBENCH} .nl-pane[data-pane-id="graph"]`)).toHaveCount(1);
  await expect(page.locator(`${WORKBENCH} .nl-pane[data-pane-id="symbols"]`)).toHaveCount(1);
});

test("a fit pane is exactly its content plus the header", async ({ page }) => {
  await page.goto("/");
  const pane = page.locator('.nl-pane[data-pane-id="source"]');
  const content = pane.locator(".nl-pane-content");
  const geometry = await page.evaluate(() => {
    const style = getComputedStyle(document.getElementById("layout")!);
    return {
      header: Number.parseFloat(style.getPropertyValue("--layout-header-size")) || 28,
    };
  });
  await expect
    .poll(async () => {
      const paneBox = await pane.boundingBox();
      const contentBox = await content.boundingBox();
      if (!paneBox || !contentBox) return 999;
      // Border-block is removed in the demo CSS, so height === content + header.
      return Math.abs(paneBox.height - (contentBox.height + geometry.header));
    })
    .toBeLessThanOrEqual(2);
});

test("reduced motion removes transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const duration = await page
    .locator(`${WORKBENCH} .nl-pane`)
    .first()
    .evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(duration).toMatch(/^0s(, 0s)*$/);
});

test("help overlay documents groups, strips and pop-outs", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await expect(page.locator("#help")).toContainText("group strip");
  await expect(page.locator("#help")).toContainText("Alt+V");
  const before = await page.evaluate(() => window.__niriDemo.layoutJson());
  await page.keyboard.press("Alt+q");
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(before);
  await page.locator("#help-close").click();
  await expect(page.locator("#help")).toBeHidden();
});
