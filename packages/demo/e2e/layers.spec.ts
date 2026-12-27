import { expect, test, type Page } from "@playwright/test";
import { clickRootSettingsHostAction } from "./helpers.ts";

const WORKBENCH = '.nl-layer[data-layer-id="workbench"]';
const OVERLAY = '.nl-layer[data-layer-id="overlay"]';

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
}

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const domLayers = Array.from(
      document.querySelectorAll<HTMLElement>(".nl-root > .nl-canvas > .nl-layer"),
    ).map((el) => ({
      id: el.dataset.layerId ?? "",
      hidden: el.dataset.layerHidden ?? null,
      inert: el.hasAttribute("inert"),
      ariaHidden: el.getAttribute("aria-hidden"),
      active: el.classList.contains("is-active"),
      z: Number(getComputedStyle(el).zIndex),
      visibility: getComputedStyle(el).visibility,
      opacity: Number(getComputedStyle(el).opacity),
    }));
    return {
      activeLayerId: doc.activeLayerId,
      layers: doc.layers.map((layer) => ({
        id: layer.id,
        visible: layer.visible ?? null,
        detached: layer.detached ?? null,
      })),
      domLayers,
    };
  });
}

test("Layer Phase 1: host background slot and hidden layers retain DOM state without input", async ({
  page,
}) => {
  await open(page);
  const background = page.locator(".nl-root > .nl-background");
  await expect(background).toHaveCount(1);
  await expect(background).toHaveAttribute("aria-hidden", "true");
  await expect(background).toHaveAttribute("data-nl-part", "background");
  await expect(background.locator(".demo-wallpaper")).toHaveCount(1);
  expect(
    await background.evaluate((el) => {
      const style = getComputedStyle(el);
      const root = document.querySelector<HTMLElement>(".nl-root")!;
      return {
        pointerEvents: style.pointerEvents,
        zIndex: Number(style.zIndex),
        rootZ: Number(getComputedStyle(root).getPropertyValue("--_unused")) || 0,
      };
    }),
  ).toMatchObject({ pointerEvents: "none", zIndex: 0 });

  // Seed overlay starts hidden but mounted: inert, hidden visually/a11y,
  // pointer-transparent, with its pane DOM still present.
  const overlay = page.locator(OVERLAY);
  await expect(overlay).toHaveCount(1);
  await expect(overlay).toHaveAttribute("data-layer-hidden", "true");
  await expect(overlay).toHaveAttribute("aria-hidden", "true");
  await expect(overlay).toHaveAttribute("inert", "");
  await expect(overlay.locator('.nl-pane[data-pane-id="palette"]')).toHaveCount(1);
  expect((await snapshot(page)).domLayers.find((layer) => layer.id === "overlay")).toMatchObject({
    hidden: "true",
    inert: true,
    ariaHidden: "true",
    active: false,
    visibility: "hidden",
    opacity: 0,
  });
  await page.evaluate(() => {
    (window as unknown as { __paletteNode: Element }).__paletteNode =
      document.querySelector('.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]')!;
  });

  // Show through the Layers panel: first-class visible becomes true without
  // stealing active/focus; overlay stays mounted and the pane DOM is reused.
  await clickRootSettingsHostAction(page, "layers");
  await expect(page.locator("#layers")).toBeVisible();
  const overlayRow = page.locator('#layer-list .layer-row[data-layer-id="overlay"]');
  const overlayEye = overlayRow.locator('[data-layer-action="visibility"]');
  const overlaySelect = overlayRow.locator('[data-layer-action="select"]');
  await expect(overlayEye).toHaveAttribute("aria-pressed", "false");
  await overlayEye.click();
  await expect
    .poll(async () => (await snapshot(page)).activeLayerId)
    .toBe("workbench");
  expect((await snapshot(page)).layers.find((layer) => layer.id === "overlay")).toMatchObject({
    visible: null,
    detached: null,
  });
  await expect
    .poll(
      async () =>
        (await snapshot(page)).domLayers.find((layer) => layer.id === "overlay")?.opacity,
    )
    .toBe(1);
  expect((await snapshot(page)).domLayers.find((layer) => layer.id === "overlay")).toMatchObject({
    hidden: null,
    active: false,
    visibility: "visible",
    opacity: 1,
  });
  await expect(overlayEye).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __paletteNode: Element }).__paletteNode ===
        document.querySelector('.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]'),
    ),
  ).toBe(true);

  // Select/activate the visible overlay row: it becomes active and interactive.
  await overlaySelect.click();
  await expect
    .poll(async () => (await snapshot(page)).activeLayerId)
    .toBe("overlay");
  expect((await snapshot(page)).domLayers.find((layer) => layer.id === "overlay")).toMatchObject({
    hidden: null,
    inert: false,
    ariaHidden: "false",
    active: true,
    visibility: "visible",
    opacity: 1,
  });
  await expect(page.locator(WORKBENCH)).toHaveAttribute("inert", "");

  // Hide active overlay via the eye: active falls back to workbench, overlay
  // stays mounted (same pane element), becomes hidden/inert and stops clicks.
  await overlayEye.click();
  await expect
    .poll(async () => (await snapshot(page)).activeLayerId)
    .toBe("workbench");
  await expect(overlay).toHaveAttribute("data-layer-hidden", "true");
  await expect(overlay).toHaveAttribute("inert", "");
  expect((await snapshot(page)).layers.find((layer) => layer.id === "overlay")).toMatchObject({
    visible: false,
  });
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __paletteNode: Element }).__paletteNode ===
        document.querySelector('.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]'),
    ),
  ).toBe(true);
  // Hidden layer does not receive pointer hits over the workbench.
  const hit = await page.evaluate(() => {
    const rect = document.querySelector<HTMLElement>(
      '.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]',
    )!.getBoundingClientRect();
    const el = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return el?.closest(".nl-layer")?.getAttribute("data-layer-id") ?? null;
  });
  expect(hit).toBe("workbench");
});

test("Layer Phase 1: hide/show invariants and DOM/z order reorder keep focus independent", async ({
  page,
}) => {
  await open(page);
  // Show overlay without focusing it: showing never steals focus.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-visible", layerId: "overlay", visible: true });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(160);
  expect((await snapshot(page)).activeLayerId).toBe("workbench");

  // Focus overlay and move it to the bottom: active pane/layer stay, DOM order
  // and z-index follow doc.layers (both live layers remain visible).
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-layer", layerId: "overlay" });
    demo.history.apply({ type: "move-layer", layerId: "overlay", index: 0 });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(160);
  const moved = await snapshot(page);
  expect(moved.activeLayerId).toBe("overlay");
  expect(moved.layers.map((layer) => layer.id)).toEqual([
    "overlay",
    "workbench",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(moved.domLayers.map((layer) => layer.id)).toEqual([
    "overlay",
    "workbench",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(moved.domLayers.map((layer) => layer.z)).toEqual([1, 2, 3, 4, 5, 6]);
  expect(moved.domLayers.find((layer) => layer.id === "overlay")).toMatchObject({
    active: true,
    hidden: null,
  });
  expect(moved.domLayers.find((layer) => layer.id === "workbench")).toMatchObject({
    active: false,
  });

  // Hiding a non-active layer keeps the active layer; hiding the last live
  // layer is rejected (same doc reference/no visible write).
  const invariants = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const hidWorkbench = demo.history.apply({
      type: "set-layer-visible",
      layerId: "workbench",
      visible: false,
    });
    const beforeLast = demo.history.doc;
    const hidLast = demo.history.apply({
      type: "set-layer-visible",
      layerId: "overlay",
      visible: false,
    });
    const rejected = demo.history.doc === beforeLast;
    demo.handle.layout.update(demo.history.doc);
    return {
      hidWorkbench,
      hidLast,
      rejected,
      activeLayerId: demo.history.doc.activeLayerId,
      overlayVisible: demo.history.doc.layers.find((layer) => layer.id === "overlay")?.visible ?? null,
      workbenchVisible: demo.history.doc.layers.find((layer) => layer.id === "workbench")?.visible ?? null,
    };
  });
  expect(invariants).toMatchObject({
    hidWorkbench: true,
    hidLast: false,
    rejected: true,
    activeLayerId: "overlay",
    overlayVisible: null,
    workbenchVisible: false,
  });
  await page.waitForTimeout(120);
  const after = await snapshot(page);
  expect(after.domLayers.find((layer) => layer.id === "workbench")).toMatchObject({
    hidden: "true",
    inert: true,
  });
  expect(after.domLayers.find((layer) => layer.id === "overlay")).toMatchObject({
    active: true,
    hidden: null,
  });

  // focus-layer cannot target a hidden layer, and hide/show survives JSON.
  const focusHidden = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const before = demo.history.doc;
    const applied = demo.history.apply({ type: "focus-layer", layerId: "workbench" });
    const exported = JSON.parse(demo.layoutJson()) as {
      layers: Array<{ id: string; visible?: boolean }>;
    };
    return {
      applied,
      same: demo.history.doc === before,
      exportedWorkbench: exported.layers.find((layer) => layer.id === "workbench")?.visible,
    };
  });
  expect(focusHidden).toEqual({ applied: false, same: true, exportedWorkbench: false });
});
