import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(350);
}

const WORKBENCH = '.nl-layer[data-layer-id="workbench"]';

async function cycleStrip(page: Page, pipeId: string): Promise<void> {
  const label = page.locator(
    `${WORKBENCH} .nl-pipe[data-node-id="${pipeId}"] > .nl-pipe-strip .nl-pipe-strip-label`,
  );
  const settings = page.locator(`.nl-pipe.is-settings-open[data-node-id="${pipeId}"]`);
  const alreadyOpen = (await settings.count()) > 0;
  if (!alreadyOpen) await label.click();
  const order = ["bottom", "top", "left", "right"] as const;
  // Non-root fields show the inherit option as "" until overridden, so cycle
  // from the resolved geometry trait rather than the raw radio checked value.
  const current = (await page.evaluate(
    (id) => window.__niriDemo.handle.layout.geometry.byId.get(id)?.stripPosition,
    pipeId,
  )) as (typeof order)[number];
  const next = order[(order.indexOf(current) + 1) % order.length]!;
  await page
    .locator(
      `.nl-pipe.is-settings-open .nl-pipe-settings input[type="radio"][data-settings-field="stripPosition"][value="${next}"]`,
    )
    .check();
  await page.waitForTimeout(120);
  if (!alreadyOpen) {
    await label.click();
    await page.waitForTimeout(180);
  }
}

test("root strip cycles bottom → top → left → right and geometry follows the edge", async ({ page }) => {
  await open(page);
  const root = page.locator(`${WORKBENCH} .nl-pipe.is-root`);
  const size = async () =>
    page.evaluate((selector) => {
      const rootEl = document.querySelector(selector) as HTMLElement;
      const strip = rootEl.querySelector(":scope > .nl-pipe-strip") as HTMLElement;
      const body = rootEl.querySelector(":scope > .nl-pipe-body") as HTMLElement;
      const r = rootEl.getBoundingClientRect();
      const s = strip.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      return {
        pos: rootEl.dataset.stripPosition,
        root: { x: r.x, y: r.y, width: r.width, height: r.height },
        strip: { x: s.x, y: s.y, width: s.width, height: s.height },
        body: { x: b.x, y: b.y, width: b.width, height: b.height },
      };
    }, `${WORKBENCH} .nl-pipe.is-root`);

  await expect(root).toHaveAttribute("data-strip-position", "bottom");
  const bottom = await size();
  expect(bottom.strip.y + bottom.strip.height).toBeCloseTo(bottom.root.y + bottom.root.height, 0);
  expect(bottom.body.height).toBeCloseTo(bottom.root.height - 34, 0);

  await cycleStrip(page, "root");
  await expect(root).toHaveAttribute("data-strip-position", "top");
  const top = await size();
  expect(top.strip.y).toBeCloseTo(top.root.y, 0);
  expect(top.body.y).toBeCloseTo(top.root.y + 34, 0);
  expect(top.body.height).toBeCloseTo(top.root.height - 34, 0);

  await cycleStrip(page, "root");
  await expect(root).toHaveAttribute("data-strip-position", "left");
  const left = await size();
  expect(left.strip.x).toBeCloseTo(left.root.x, 0);
  expect(left.strip.width).toBe(34);
  expect(left.body.x).toBeCloseTo(left.root.x + 34, 0);
  expect(left.body.width).toBeCloseTo(left.root.width - 34, 0);

  await cycleStrip(page, "root");
  await expect(root).toHaveAttribute("data-strip-position", "right");
  const right = await size();
  expect(right.strip.x + right.strip.width).toBeCloseTo(right.root.x + right.root.width, 0);
  expect(right.body.width).toBeCloseTo(right.root.width - 34, 0);

  // Chips still activate their target in a vertical strip.
  const sourceChip = root.locator('.nl-pipe-strip-tab[data-child-id="pipe-source"]');
  await sourceChip.click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return doc.layers.find((layer) => layer.id === "workbench")?.activePaneId;
      }),
    )
    .toBe("source");

  await cycleStrip(page, "root");
  await expect(root).toHaveAttribute("data-strip-position", "bottom");
});

test("vertical strip supports chip drag reorder and splitter geometry excludes the strip", async ({ page }) => {
  await open(page);
  // pipe-graph: bottom → top → left
  await cycleStrip(page, "pipe-graph");
  await cycleStrip(page, "pipe-graph");
  const pipe = page.locator(`${WORKBENCH} .nl-pipe[data-node-id="pipe-graph"]`);
  await expect(pipe).toHaveAttribute("data-strip-position", "left");

  const stripBox = (await pipe.locator(":scope > .nl-pipe-strip").boundingBox())!;
  const bodyBox = (await pipe.locator(":scope > .nl-pipe-body").boundingBox())!;
  expect(stripBox.x).toBeCloseTo(bodyBox.x - 34, 0);
  expect(stripBox.height).toBeCloseTo(bodyBox.height, 0);

  // pipe-graph flows on y: its horizontal splitter width equals the body width
  // and stays inside the body (does not cover the vertical strip).
  const scrollPad = await page.evaluate(() => window.__niriDemo.handle.layout.options.scrollPadding);
  const splitter = (await pipe.locator('.nl-splitter[data-node-id="graph"]').boundingBox())!;
  expect(splitter.width).toBeCloseTo(bodyBox.width - scrollPad * 2, 0);
  expect(splitter.x).toBeGreaterThanOrEqual(bodyBox.x + scrollPad - 1);

  const symbolsChip = pipe.locator('.nl-pipe-strip-tab[data-child-id="symbols"]');
  const graphChip = pipe.locator('.nl-pipe-strip-tab[data-child-id="graph"]');
  const s = (await symbolsChip.boundingBox())!;
  const g = (await graphChip.boundingBox())!;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2 + 6, s.y + s.height / 2 + 2, { steps: 3 });
  await page.mouse.move(g.x + g.width / 2, g.y + 4, { steps: 10 });
  await expect(page.locator(".nl-drop-line")).toHaveCount(1);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        return (doc.nodes["pipe-graph"] as { children: string[] }).children;
      }),
    )
    .toEqual(["symbols", "graph"]);
});

test("top strip on nested pipe shifts children without covering root strip or splitters", async ({ page }) => {
  await open(page);
  // pipe-source bottom → top
  await cycleStrip(page, "pipe-source");
  const pipe = page.locator(`${WORKBENCH} .nl-pipe[data-node-id="pipe-source"]`);
  await expect(pipe).toHaveAttribute("data-strip-position", "top");
  const strip = (await pipe.locator(":scope > .nl-pipe-strip").boundingBox())!;
  const body = (await pipe.locator(":scope > .nl-pipe-body").boundingBox())!;
  expect(strip.y).toBeCloseTo(body.y - 34, 0);
  expect(strip.width).toBeCloseTo(body.width, 0);
  const source = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  expect(source.y).toBeGreaterThanOrEqual(strip.y + strip.height);
});
