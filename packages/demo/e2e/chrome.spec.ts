import { expect, test, type Page } from "@playwright/test";
import { replaceShellCode } from "./helpers.ts";
import { clearLayout } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
}

async function openRootManager(page: Page) {
  const label = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await label.click();
  const manager = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-manager');
  await expect(manager).toBeVisible();
  return manager;
}

test("root manager hosts Keys/Import JSON/Layers; Layers lives inside the layout top layer", async ({
  page,
}) => {
  await open(page);
  const manager = await openRootManager(page);
  await expect(manager.locator('[data-manager-action="close-all"]')).toHaveCount(1);
  await expect(manager.locator('[data-host-manager-action="keys"]')).toHaveText("Keys");
  await expect(manager.locator('[data-host-manager-action="import"]')).toHaveText("Import JSON");
  await expect(manager.locator('[data-host-manager-action="layers"]')).toHaveText("Layers");

  await manager.locator('[data-host-manager-action="keys"]').click();
  await expect(page.locator("#shortcuts-sheet")).toBeVisible();
  await page.locator("#shortcuts-close").click();
  await expect(page.locator("#shortcuts-sheet")).toBeHidden();

  await manager.locator('[data-host-manager-action="import"]').click();
  await expect(page.locator("#import-sheet")).toBeVisible();
  await page.locator("#import-cancel").click();
  await expect(page.locator("#import-sheet")).toBeHidden();

  await manager.locator('[data-host-manager-action="layers"]').click();
  const layers = page.locator("#layers");
  await expect(layers).toBeVisible();
  expect(await page.evaluate(() => {
    const panel = document.querySelector("#layers") as HTMLElement;
    const root = document.querySelector(".nl-root") as HTMLElement;
    const layer = document.querySelector(".nl-layer") as HTMLElement;
    return {
      insideRoot: panel.parentElement === root,
      panelZ: Number(getComputedStyle(panel).zIndex),
      layerZ: Number(getComputedStyle(layer).zIndex),
    };
  })).toMatchObject({ insideRoot: true, panelZ: expect.any(Number) });
  expect(await page.evaluate(() => {
    const panel = Number(getComputedStyle(document.querySelector("#layers") as HTMLElement).zIndex);
    const layer = Number(getComputedStyle(document.querySelector(".nl-layer") as HTMLElement).zIndex);
    return panel > layer;
  })).toBe(true);
});

test("NO PANES: clicking empty layout space adds a pane and active border is not clipped", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await expect(page.locator("#empty-hint")).toBeVisible();
  await expect(page.locator(".nl-layer.is-active .nl-pane")).toHaveCount(0);

  const layout = page.locator("#layout");
  const box = (await layout.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(page.locator(".nl-layer.is-active .nl-pane").first()).toBeVisible();
  await page.waitForTimeout(200);
  await expect(page.locator("#empty-hint")).toBeHidden();

  const clearance = await page.evaluate(() => {
    const pane = document.querySelector(".nl-pane.is-active") as HTMLElement;
    const body = pane.closest(".nl-pipe")!.querySelector(":scope > .nl-pipe-body") as HTMLElement;
    const p = pane.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const root = document.querySelector(".nl-root") as HTMLElement;
    const activeWidth =
      Number.parseFloat(getComputedStyle(root).getPropertyValue("--layout-active-border-width")) || 3;
    return {
      activeWidth,
      left: p.left - b.left,
      top: p.top - b.top,
      right: b.right - p.right,
      bottom: b.bottom - p.bottom,
    };
  });
  expect(clearance.left).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.top).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.right).toBeGreaterThanOrEqual(clearance.activeWidth);
  expect(clearance.bottom).toBeGreaterThanOrEqual(clearance.activeWidth);
});

test("pipe names and pane titles preserve their case and JS shell close_all clears the root", async ({ page }) => {
  await open(page);
  const paneTitle = page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-title');
  await expect(paneTitle).toHaveText("graph · call graph");
  expect(await paneTitle.evaluate((node) => getComputedStyle(node).textTransform)).toBe("none");
  const label = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  page.once("dialog", (dialog) => void dialog.accept("MixedCase"));
  await label.click();
  const manager = page.locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-manager');
  await manager.locator('[data-manager-action="rename"]').click();
  await expect(label).toHaveText("MixedCase");
  await expect(manager.locator(".nl-pipe-manager-title")).toHaveText("MixedCase");
  expect(await label.evaluate((node) => getComputedStyle(node).textTransform)).toBe("none");
  expect(
    await manager.locator(".nl-pipe-manager-title").evaluate((node) => getComputedStyle(node).textTransform),
  ).toBe("none");
  await label.click();

  await page.keyboard.press("Alt+Shift+E");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell).toBeVisible();
  await replaceShellCode(page, shell, "niri.close_all();");
  await shell.locator(".nl-shell-run").click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
        const root = layer ? doc.nodes[layer.rootId] : undefined;
        return root?.kind === "pipe" ? root.children.length : -1;
      }),
    )
    .toBe(0);
  await expect(page.locator("#empty-hint")).toBeVisible();
});
