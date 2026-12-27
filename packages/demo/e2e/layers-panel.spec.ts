import { expect, test, type Page } from "@playwright/test";

/**
 * Photoshop-style Layers panel: top-first stack, selection vs active,
 * pointer-through lock, opacity preview/undo, inline rename, layer CRUD,
 * pointer/keyboard reordering, ARIA/keyboard isolation and responsive density.
 */

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function openPanel(page: Page): Promise<void> {
  const panel = page.locator("#layers");
  if (!(await panel.isVisible())) await page.keyboard.press("Alt+Shift+L");
  await expect(panel).toBeVisible();
  await expect(page.locator("#layer-list .layer-row").first()).toBeVisible();
}

function row(page: Page, id: string) {
  return page.locator(`#layer-list .layer-row[data-layer-id="${id}"]`);
}

async function doc(page: Page) {
  return page.evaluate(() => window.__niriDemo.doc());
}

async function historyCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__niriDemo.history.entries.length);
}

async function layerDomOpacity(page: Page, layerId: string): Promise<string> {
  return page.evaluate((id) => {
    const el = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`);
    return el ? el.style.opacity : "missing";
  }, layerId);
}

async function liveText(page: Page): Promise<string> {
  return (await page.locator("#layers .layer-live").textContent()) ?? "";
}

test("opens via Alt+Shift+L, top-first rows, focus/close restore, document/print hidden and z above layers", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({ position: { x: 24, y: 18 } });
  const beforeFocus = await page.evaluate(() => {
    (window as unknown as { __lpBefore: Element | null }).__lpBefore = document.activeElement;
    return document.activeElement !== document.body;
  });
  expect(beforeFocus).toBe(true);

  await openPanel(page);
  const panel = page.locator("#layers");
  await expect(panel).toHaveAttribute("role", "region");
  await expect(panel).toHaveAttribute("aria-label", /layer/i);
  await expect(page.locator("#layer-list")).toHaveAttribute("role", "list");
  await expect(panel).toHaveAttribute("data-strip-position", "bottom");
  await expect(panel.locator(":scope > .layer-panel-main")).toHaveCount(1);
  await expect(panel.locator(":scope > .layer-panel-main #layer-list")).toHaveCount(1);
  await expect(panel.locator(":scope > .layer-panel-head")).toHaveCount(1);
  await expect(page.locator("#layer-list .layer-row")).toHaveCount(4);
  expect(
    await page.locator("#layer-list .layer-row").evaluateAll((rows) =>
      rows.map((el) => (el as HTMLElement).dataset.layerId),
    ),
  ).toEqual(["status", "toolbar", "overlay", "workbench"]);
  // Top row has the highest z badge; rows stay role=listitem.
  expect(
    await page.locator("#layer-list .layer-row .layer-badge-z").evaluateAll((els) =>
      els.map((el) => el.textContent),
    ),
  ).toEqual(["z4", "z3", "z2", "z1"]);
  await expect(page.locator("#layer-list .layer-row").first()).toHaveAttribute("role", "listitem");

  // Focus enters the selected row (active layer by default) and is not stolen.
  await expect(row(page, "workbench").locator(".layer-select")).toBeFocused();
  await expect(row(page, "workbench").locator(".layer-select")).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "workbench").locator(".layer-select")).toHaveAttribute("tabindex", "0");
  await expect(row(page, "overlay").locator(".layer-select")).toHaveAttribute("tabindex", "-1");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layers")))).toBe(true);

  // #layers is a #stage HUD sibling (not inside #layout/.nl-root) with a
  // stacking order above canvas/window layers.
  const stacking = await page.evaluate(() => {
    const panelEl = document.querySelector<HTMLElement>("#layers")!;
    const layerEl = document.querySelector<HTMLElement>(".nl-layer")!;
    const canvasEl = document.querySelector<HTMLElement>(".nl-canvas")!;
    return {
      panelZ: Number(getComputedStyle(panelEl).zIndex),
      layerZ: Number(getComputedStyle(layerEl).zIndex),
      canvasZ: Number(getComputedStyle(canvasEl).zIndex) || 0,
      parentId: panelEl.parentElement?.id ?? null,
      parentIsStage: panelEl.parentElement?.id === "stage",
      insideRoot: panelEl.closest(".nl-root") !== null,
      insideLayout: panelEl.closest("#layout") !== null,
    };
  });
  expect(stacking).toMatchObject({
    parentId: "stage",
    parentIsStage: true,
    insideRoot: false,
    insideLayout: false,
  });
  expect(stacking.panelZ).toBeGreaterThan(stacking.layerZ);
  expect(stacking.panelZ).toBeGreaterThan(stacking.canvasZ);

  // Document projection hides the panel via CSS; leaving restores it.
  await page.locator('#actions button[data-action="print-preview"]').click();
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await expect(panel).toBeHidden();
  await page.locator('#actions button[data-action="print-preview"]').click();
  await expect(page.locator("#layout")).not.toHaveAttribute("data-nl-presentation", "document");
  await expect(panel).toBeVisible();

  // Print media also hides it.
  await page.emulateMedia({ media: "print" });
  await expect(panel).toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await expect(panel).toBeVisible();

  // Close button hides and restores the pre-open focus.
  await page.locator('#layers [data-panel-action="close"]').click();
  await expect(panel).toBeHidden();
  expect(
    await page.evaluate(
      () =>
        document.activeElement ===
        (window as unknown as { __lpBefore: Element | null }).__lpBefore,
    ),
  ).toBe(true);

  // Esc closes as well; Alt+Shift+L reopens.
  await openPanel(page);
  await expect(row(page, "workbench").locator(".layer-select")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.keyboard.press("Alt+Shift+L");
  await expect(panel).toBeVisible();
  // Alt+Shift+L while focused inside the panel still toggles it closed.
  await page.keyboard.press("Alt+Shift+L");
  await expect(panel).toBeHidden();
});

test("selection vs active: hidden/detached/locked select only; active fallback and visibility toggle keep DOM/state", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  await openPanel(page);

  // Hidden overlay row: select without activating; active stays workbench.
  const overlay = row(page, "overlay");
  const workbench = row(page, "workbench");
  await expect(overlay).toHaveClass(/is-hidden/);
  await overlay.locator(".layer-select").click();
  await expect(overlay).toHaveClass(/is-selected/);
  await expect(overlay).not.toHaveClass(/is-active/);
  await expect(overlay.locator(".layer-select")).toHaveAttribute("aria-pressed", "true");
  expect((await doc(page)).activeLayerId).toBe("workbench");
  expect(await liveText(page)).toContain("overlay");

  // Eye shows overlay without stealing active/focus; pane DOM is retained.
  await expect(overlay.locator('[data-layer-action="visibility"]')).toHaveAttribute("aria-pressed", "false");
  await page.evaluate(() => {
    (window as unknown as { __palette: Element }).__palette = document.querySelector(
      '.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]',
    )!;
  });
  await overlay.locator('[data-layer-action="visibility"]').click();
  await expect(overlay).not.toHaveClass(/is-hidden/);
  await expect(overlay.locator('[data-layer-action="visibility"]')).toHaveAttribute("aria-pressed", "true");
  expect((await doc(page)).activeLayerId).toBe("workbench");
  expect((await doc(page)).layers.find((layer) => layer.id === "overlay")?.visible).toBeUndefined();
  await expect(page.locator('.nl-layer[data-layer-id="overlay"]')).not.toHaveAttribute("data-layer-hidden");
  await expect(overlay).toHaveClass(/is-selected/);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __palette: Element }).__palette ===
        document.querySelector('.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]'),
    ),
  ).toBe(true);

  // Selecting the now-visible interactive overlay also activates it.
  await overlay.locator(".layer-select").click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("overlay");
  await expect(overlay).toHaveClass(/is-active/);
  await expect(workbench).not.toHaveClass(/is-active/);

  // Hide the active overlay: core falls back to workbench; panel selection
  // stays on the just-hidden overlay row (so properties remain editable).
  await overlay.locator('[data-layer-action="visibility"]').click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("workbench");
  await expect(overlay).toHaveClass(/is-hidden/);
  await expect(overlay).toHaveClass(/is-selected/);
  await expect(workbench).toHaveClass(/is-active/);
  await expect(page.locator('.nl-layer[data-layer-id="overlay"]')).toHaveAttribute("data-layer-hidden", "true");
  await expect(page.locator('.nl-layer[data-layer-id="overlay"]')).toHaveAttribute("inert", "");
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __palette: Element }).__palette ===
        document.querySelector('.nl-layer[data-layer-id="overlay"] .nl-pane[data-pane-id="palette"]'),
    ),
  ).toBe(true);

  // Detached row is inspectable/selectable, shows detached meta, disables lock.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-detached", layerId: "overlay", detached: true });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(80);
  await expect(overlay).toHaveClass(/is-detached/);
  await expect(overlay.locator('[data-layer-action="lock"]')).toBeDisabled();
  await expect(overlay.locator(".layer-badge-detached")).toHaveCount(1);
  await overlay.locator(".layer-select").click();
  await expect(overlay).toHaveClass(/is-selected/);
  expect((await doc(page)).activeLayerId).toBe("workbench");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-detached", layerId: "overlay", detached: false });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(80);
  expect(errors).toEqual([]);
});

test("pointer-through lock routes clicks to lower active layer, falls back active, guards last interactive and unlocks", async ({
  page,
}) => {
  await open(page);
  // Show + activate overlay so it covers the full viewport.
  await openPanel(page);
  const overlay = row(page, "overlay");
  const workbench = row(page, "workbench");
  await overlay.locator('[data-layer-action="visibility"]').click();
  await overlay.locator(".layer-select").click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("overlay");

  // Lock overlay: pointerEvents none, active falls back to workbench, panel
  // selection stays on locked overlay; layer remains visible with opacity.
  const lockBtn = overlay.locator('[data-layer-action="lock"]');
  await expect(lockBtn).toHaveAttribute("aria-pressed", "false");
  await lockBtn.click();
  await expect(lockBtn).toHaveAttribute("aria-pressed", "true");
  await expect(overlay).toHaveClass(/is-locked/);
  await expect(overlay).toHaveClass(/is-selected/);
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("workbench");
  const lockedDoc = await doc(page);
  expect(lockedDoc.layers.find((layer) => layer.id === "overlay")?.pointerEvents).toBe("none");
  await expect(page.locator('.nl-layer[data-layer-id="overlay"]')).toHaveAttribute(
    "data-layer-pointer-events",
    "none",
  );
  await expect(page.locator('.nl-layer[data-layer-id="workbench"]')).toHaveClass(/is-active/);
  await expect(page.locator('.nl-layer[data-layer-id="overlay"]')).not.toHaveClass(/is-active/);

  // Clicking where the locked overlay sits hits the active workbench layer.
  const hit = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".nl-root")!;
    const rect = root.getBoundingClientRect();
    const el = document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2);
    return {
      layerId: el?.closest(".nl-layer")?.getAttribute("data-layer-id") ?? null,
      pointerEvents: getComputedStyle(
        document.querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!,
      ).pointerEvents,
    };
  });
  expect(hit).toEqual({ layerId: "workbench", pointerEvents: "none" });

  // Unlock does not steal active; selecting it reactivates and clicks hit it.
  await lockBtn.click();
  await expect(lockBtn).toHaveAttribute("aria-pressed", "false");
  expect((await doc(page)).activeLayerId).toBe("workbench");
  expect((await doc(page)).layers.find((layer) => layer.id === "overlay")?.pointerEvents).toBeUndefined();
  await overlay.locator(".layer-select").click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("overlay");
  const hitUnlocked = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".nl-root")!;
    const rect = root.getBoundingClientRect();
    const el = document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2);
    return el?.closest(".nl-layer")?.getAttribute("data-layer-id") ?? null;
  });
  expect(hitUnlocked).toBe("overlay");

  // Lock the active workbench while overlay is interactive below: active falls
  // back to overlay, selection still follows the locked workbench row.
  await workbench.locator(".layer-select").click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("workbench");
  await workbench.locator('[data-layer-action="lock"]').click();
  await expect(workbench).toHaveClass(/is-locked/);
  await expect(workbench).toHaveClass(/is-selected/);
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("overlay");
  await expect(overlay).toHaveClass(/is-active/);
  // Unlock workbench; active remains overlay; selecting workbench activates it.
  await workbench.locator('[data-layer-action="lock"]').click();
  expect((await doc(page)).activeLayerId).toBe("overlay");
  await workbench.locator(".layer-select").click();
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("workbench");

  // Only one interactive live layer left: lock guard disables the control.
  await overlay.locator('[data-layer-action="visibility"]').click();
  await expect(overlay).toHaveClass(/is-hidden/);
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("workbench");
  await expect(workbench.locator('[data-layer-action="lock"]')).toBeDisabled();
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.pointerEvents).toBeUndefined();
});

test("opacity previews live without history, commits once via slider/number/reset, clamps/invalid and respects hidden", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const slider = page.locator("#layer-opacity-range");
  const number = page.locator("#layer-opacity-number");
  const reset = page.locator('#layers [data-panel-action="opacity-reset"]');
  const workbench = row(page, "workbench");
  await expect(slider).toHaveValue("100");
  await expect(number).toHaveValue("100");
  await expect(slider).toHaveAttribute("aria-valuetext", "100%");
  await expect(workbench.locator(".layer-badge-opacity")).toHaveText("100%");
  await expect(reset).toBeDisabled();

  // Input preview updates layer DOM immediately without committing doc/history.
  const beforeEntries = await historyCount(page);
  await slider.evaluate((el: HTMLInputElement) => {
    el.value = "35";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(await layerDomOpacity(page, "workbench")).toBe("0.35");
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity).toBeUndefined();
  expect(await historyCount(page)).toBe(beforeEntries);
  await expect(number).toHaveValue("35");
  await expect(workbench.locator(".layer-badge-opacity")).toHaveText("35%");
  await expect(reset).toBeEnabled();

  // Release/change commits exactly one undo step and syncs DOM/doc.
  await slider.evaluate((el: HTMLInputElement) => {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect.poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity).toBe(0.35);
  expect(await historyCount(page)).toBe(beforeEntries + 1);
  expect(await layerDomOpacity(page, "workbench")).toBe("0.35");
  expect(await liveText(page)).toContain("35%");
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toContain('"opacity":0.35');

  // One undo restores default 100 (field removed); redo restores 35%.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity)
    .toBeUndefined();
  await expect(reset).toBeDisabled();
  await expect(slider).toHaveValue("100");
  expect(await layerDomOpacity(page, "workbench")).toBe("1");
  await page.locator('#actions button[data-action="redo"]').click();
  await expect.poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity).toBe(0.35);
  await expect(slider).toHaveValue("35");

  // Number input: invalid reverts without committing; out-of-range clamps.
  const beforeInvalid = await historyCount(page);
  await number.evaluate((el: HTMLInputElement) => {
    el.value = "";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(number).toHaveAttribute("aria-invalid", "true");
  await number.evaluate((el: HTMLInputElement) => {
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(await historyCount(page)).toBe(beforeInvalid);
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity).toBe(0.35);
  await expect(number).toHaveValue("35");

  await number.fill("150");
  await number.press("Enter");
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity)
    .toBeUndefined();
  await expect(number).toHaveValue("100");
  await expect(reset).toBeDisabled();
  expect(await historyCount(page)).toBe(beforeInvalid + 1);

  // Reset button commits 0 -> then reset to 100 default.
  await number.fill("0");
  await number.press("Enter");
  await expect.poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity).toBe(0);
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.opacity)
    .toBeUndefined();
  await expect(reset).toBeDisabled();

  // Hidden overlay: committing 50% keeps CSS hidden opacity 0 but stores/undoes field.
  const overlay = row(page, "overlay");
  await overlay.locator(".layer-select").click();
  await expect(slider).toHaveValue("100");
  await number.fill("50");
  await number.press("Enter");
  await expect.poll(async () => (await doc(page)).layers.find((layer) => layer.id === "overlay")?.opacity).toBe(0.5);
  expect(
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.nl-layer[data-layer-id="overlay"]')!;
      return {
        hidden: el.dataset.layerHidden,
        computed: Number(getComputedStyle(el).opacity),
        inline: el.style.opacity,
      };
    }),
  ).toMatchObject({ hidden: "true", computed: 0 });
  await expect(overlay.locator(".layer-badge-opacity")).toHaveText("50%");
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === "overlay")?.opacity)
    .toBeUndefined();
});

test("inline rename via double-click/F2, Enter/blur/Esc, empty clear, focus preservation, undo and JSON", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const select = row(page, "workbench").locator(".layer-select");
  const beforeEntries = await historyCount(page);

  // Double-click opens inline input prefilled with display name.
  await select.dblclick();
  const input = page.locator("#layer-list .layer-rename-input");
  await expect(input).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("workbench");
  await input.fill("Main Stage");
  await input.press("Enter");
  await expect(page.locator("#layer-list .layer-rename-input")).toHaveCount(0);
  await expect(select).toHaveText("Main Stage");
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute("aria-label", /Main Stage/);
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.name).toBe("Main Stage");
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.id).toBe("workbench");
  expect(await historyCount(page)).toBe(beforeEntries + 1);
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toContain('"name":"Main Stage"');
  expect(await liveText(page)).toContain("Main Stage");

  // F2 edits existing name; Escape cancels without touching doc/history.
  await page.keyboard.press("F2");
  await expect(input).toHaveValue("Main Stage");
  await input.fill("Discarded Name");
  await input.press("Escape");
  await expect(page.locator("#layer-list .layer-rename-input")).toHaveCount(0);
  await expect(select).toHaveText("Main Stage");
  await expect(select).toBeFocused();
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.name).toBe("Main Stage");
  expect(await historyCount(page)).toBe(beforeEntries + 1);

  // Blur commits the trimmed value; focus isn't force-stolen back.
  await page.keyboard.press("F2");
  await input.fill("  Trimmed Name  ");
  await page.locator(".layer-props-name").click();
  await expect(page.locator("#layer-list .layer-rename-input")).toHaveCount(0);
  await expect(select).toHaveText("Trimmed Name");
  expect((await doc(page)).layers.find((layer) => layer.id === "workbench")?.name).toBe("Trimmed Name");
  await expect(row(page, "workbench")).toHaveClass(/is-selected/);

  // Empty value clears the name field; undo/redo round-trip.
  await select.click();
  await page.keyboard.press("F2");
  await input.fill("   ");
  await input.press("Enter");
  await expect(select).toHaveText("workbench");
  const cleared = await doc(page);
  expect("name" in cleared.layers.find((layer) => layer.id === "workbench")!).toBe(false);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === "workbench")?.name)
    .toBe("Trimmed Name");
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => "name" in ((await doc(page)).layers.find((layer) => layer.id === "workbench")!))
    .toBe(false);
});

test("new, duplicate and delete layers are single undo steps with fresh ids, fields and fallbacks", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const viewport = await page.evaluate(() => ({
    width: window.__niriDemo.handle.layout.options.viewportWidth,
    height: window.__niriDemo.handle.layout.options.viewportHeight,
  }));

  // New layer: empty root on the right of live frames, topmost + active + selected + revealed.
  const beforeNew = await historyCount(page);
  await page.locator('#layers [data-layer-action="new"]').click();
  const created = await doc(page);
  expect(created.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "layer-1",
    "_layers",
    "_settings",
  ]);
  const newLayer = created.layers.find((layer) => layer.id === "layer-1")!;
  expect(newLayer.id).toBe("layer-1");
  expect(created.activeLayerId).toBe("layer-1");
  expect(newLayer.activePaneId).toBeNull();
  expect(newLayer.world).toEqual({ x: viewport.width + 64, y: 0 });
  const root = created.nodes[newLayer.rootId];
  expect(root?.kind === "pipe" && root.label).toBe("niri 3");
  expect(await historyCount(page)).toBe(beforeNew + 1);
  await expect(row(page, "layer-1")).toHaveClass(/is-selected/);
  await expect(row(page, "layer-1")).toHaveClass(/is-active/);
  await expect(row(page, "layer-1").locator(".layer-thumb-empty")).toHaveCount(1);
  await expect(row(page, "layer-1").locator(".layer-select")).toBeFocused();
  await expect(page.locator("#layer-list .layer-row").first()).toHaveAttribute("data-layer-id", "layer-1");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.getCamera().x)).toBeGreaterThan(0);

  // Empty active root accepts a pane via the NO PANES click path.
  const rootBox = await page.locator("#layout").boundingBox();
  await page.mouse.click(rootBox!.x + rootBox!.width * 0.4, rootBox!.y + rootBox!.height * 0.55);
  await expect
    .poll(async () => {
      const d = await doc(page);
      const layer = d.layers.find((item) => item.id === "layer-1")!;
      return layer.activePaneId !== null && Object.keys(d.nodes).length > Object.keys(created.nodes).length;
    })
    .toBe(true);

  // Delete selected new layer (now with one pane); selected falls back to active.
  await row(page, "layer-1").locator(".layer-select").click();
  await page.locator('#layers [data-layer-action="delete"]').click();
  const afterDelete = await doc(page);
  expect(afterDelete.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(afterDelete.activeLayerId).toBe("workbench");
  await expect(row(page, "workbench")).toHaveClass(/is-selected/);
  expect(await liveText(page)).toContain("layer-1");
  const afterDeleteEntries = await historyCount(page);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(async () => (await doc(page)).layers.length).toBe(7);
  await page.locator('#actions button[data-action="redo"]').click();
  await expect.poll(async () => (await doc(page)).layers.length).toBe(6);
  expect(await historyCount(page)).toBe(afterDeleteEntries);

  // Duplicate workbench with custom fields: new ids, preserved traits/world/fields,
  // inserted above source, single undo, edits independent.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-layer-name", layerId: "workbench", name: "Base" });
    demo.history.apply({ type: "set-layer-opacity", layerId: "workbench", opacity: 0.5 });
    demo.history.apply({ type: "set-layer-world", layerId: "workbench", world: { x: 12, y: 34 } });
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(100);
  const sourceBefore = await doc(page);
  const sourceLayer = sourceBefore.layers.find((layer) => layer.id === "workbench")!;
  const sourceNodeIds = await page.evaluate(() => {
    const d = window.__niriDemo.doc();
    const layer = d.layers.find((item) => item.id === "workbench")!;
    const ids: string[] = [];
    const visit = (id: string) => {
      ids.push(id);
      const node = d.nodes[id];
      if (node?.kind === "pipe") node.children.forEach(visit);
    };
    visit(layer.rootId);
    return ids;
  });
  await row(page, "workbench").locator(".layer-select").click();
  const beforeDup = await historyCount(page);
  await page.locator('#layers [data-layer-action="duplicate"]').click();
  const dup = await doc(page);
  expect(dup.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "workbench-copy",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(dup.activeLayerId).toBe("workbench-copy");
  expect(await historyCount(page)).toBe(beforeDup + 1);
  const copyLayer = dup.layers.find((layer) => layer.id === "workbench-copy")!;
  expect(copyLayer.name).toBe("Base copy");
  expect(copyLayer.opacity).toBe(0.5);
  expect(copyLayer.world).toEqual({ x: 12, y: 34 });
  expect(copyLayer.world).not.toBe(sourceLayer.world);
  expect(copyLayer.rootId).not.toBe(sourceLayer.rootId);
  await expect(row(page, "workbench-copy")).toHaveClass(/is-selected/);
  // Copy tree has fresh ids and no shared nodes with the source.
  const copyIds = await page.evaluate(() => {
    const d = window.__niriDemo.doc();
    const layer = d.layers.find((item) => item.id === "workbench-copy")!;
    const ids: string[] = [];
    const visit = (id: string) => {
      ids.push(id);
      const node = d.nodes[id];
      if (node?.kind === "pipe") node.children.forEach(visit);
    };
    visit(layer.rootId);
    return ids;
  });
  expect(copyIds).toHaveLength(sourceNodeIds.length);
  for (const id of copyIds) {
    expect(sourceNodeIds).not.toContain(id);
    expect(id in sourceBefore.nodes).toBe(false);
  }
  const copyPane = copyIds.find((id) => dup.nodes[id]?.kind === "pane")!;
  const sourcePaneId = sourceNodeIds.find((id) => sourceBefore.nodes[id]?.kind === "pane")!;
  const sourcePaneTitle = (sourceBefore.nodes[sourcePaneId] as { title?: string }).title;
  expect(dup.nodes[copyPane]).toMatchObject({ title: sourcePaneTitle });

  // Renaming the copy doesn't affect source.
  await row(page, "workbench-copy").locator(".layer-select").click();
  await row(page, "workbench-copy").locator(".layer-select").dblclick();
  await page.locator("#layer-list .layer-rename-input").fill("Base copy edited");
  await page.locator("#layer-list .layer-rename-input").press("Enter");
  const edited = await doc(page);
  expect(edited.layers.find((layer) => layer.id === "workbench-copy")?.name).toBe("Base copy edited");
  expect(edited.layers.find((layer) => layer.id === "workbench")?.name).toBe("Base");

  // Undo rename then undo duplicate restores exact layer order.
  await page.locator('#actions button[data-action="undo"]').click();
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(async () => (await doc(page)).layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);

  // Delete guard for last interactive layer: hide overlay so workbench is the
  // only interactive live layer; delete (and hide/lock) controls disable.
  await openPanel(page);
  await row(page, "overlay").locator(".layer-select").click();
  await page.locator('#layers [data-layer-action="delete"]').click();
  await expect.poll(async () => (await doc(page)).layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  await row(page, "workbench").locator(".layer-select").click();
  await expect(page.locator('#layers [data-layer-action="delete"]')).toBeDisabled();
  await expect(row(page, "workbench").locator('[data-layer-action="lock"]')).toBeDisabled();
  await expect(row(page, "workbench").locator('[data-layer-action="visibility"]')).toBeDisabled();
  const guardDoc = JSON.stringify(await doc(page));
  await page.keyboard.press("Delete");
  expect(JSON.stringify(await doc(page))).toBe(guardDoc);
});

test("keyboard navigation, roving tabindex, shortcuts, live region and no layout shortcut leaks", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const list = page.locator("#layer-list");
  await expect(list).toHaveAttribute("role", "list");
  await expect(page.locator("#layers .layer-live")).toHaveAttribute("role", "status");
  await expect(page.locator("#layers .layer-live")).toHaveAttribute("aria-live", "polite");

  // Show overlay so both rows are interactive, then rove through them.
  await row(page, "overlay").locator('[data-layer-action="visibility"]').click();
  const wbSelect = row(page, "workbench").locator(".layer-select");
  const ovSelect = row(page, "overlay").locator(".layer-select");
  await wbSelect.focus();
  await expect(wbSelect).toBeFocused();
  await expect(wbSelect).toHaveAttribute("tabindex", "0");
  await expect(ovSelect).toHaveAttribute("tabindex", "-1");

  // Arrow navigation selects/flows focus without changing active.
  await page.keyboard.press("ArrowUp");
  await expect(ovSelect).toBeFocused();
  await expect(ovSelect).toHaveAttribute("aria-pressed", "true");
  await expect(wbSelect).toHaveAttribute("aria-pressed", "false");
  await expect(ovSelect).toHaveAttribute("tabindex", "0");
  expect((await doc(page)).activeLayerId).toBe("workbench");
  expect(await liveText(page)).toContain("overlay");
  await page.keyboard.press("ArrowDown");
  await expect(wbSelect).toBeFocused();
  const statusSelect = row(page, "status").locator(".layer-select");
  const toolbarSelect = row(page, "toolbar").locator(".layer-select");
  await page.keyboard.press("End");
  await expect(wbSelect).toBeFocused();
  await page.keyboard.press("Home");
  await expect(statusSelect).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(toolbarSelect).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(ovSelect).toBeFocused();

  // Enter activates the selected interactive layer (overlay) without leaving panel focus.
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await doc(page)).activeLayerId).toBe("overlay");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layers")))).toBe(true);
  await expect(ovSelect).toBeFocused();
  expect(await liveText(page)).toContain("overlay");

  // F2 rename; Esc cancels rename but keeps panel open; second Esc closes it.
  await page.keyboard.press("F2");
  const input = page.locator("#layer-list .layer-rename-input");
  await expect(input).toBeFocused();
  await input.press("Escape");
  await expect(page.locator("#layer-list .layer-rename-input")).toHaveCount(0);
  await expect(page.locator("#layers")).toBeVisible();
  await expect(ovSelect).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#layers")).toBeHidden();
  await openPanel(page);

  // Mod+ panel shortcuts: Ctrl+D duplicates, Ctrl+Shift+N creates, Delete deletes.
  await row(page, "workbench").locator(".layer-select").click();
  const startEntries = await historyCount(page);
  await page.keyboard.press("Control+d");
  await expect.poll(async () => (await doc(page)).layers.length).toBe(7);
  expect(await historyCount(page)).toBe(startEntries + 1);
  expect((await doc(page)).activeLayerId).toBe("workbench-copy");
  await page.keyboard.press("Control+Shift+N");
  await expect.poll(async () => (await doc(page)).layers.length).toBe(8);
  expect(await historyCount(page)).toBe(startEntries + 2);
  expect((await doc(page)).activeLayerId).toBe("layer-1");
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await doc(page)).layers.length).toBe(7);
  expect(await historyCount(page)).toBe(startEntries + 3);

  // Panel keyboard focus must not leak layout/demo shortcuts (Alt+T etc).
  const panesBefore = await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length);
  const activeBefore = (await doc(page)).activeLayerId;
  await row(page, "workbench").locator(".layer-select").focus();
  await page.keyboard.press("Alt+t");
  await page.keyboard.press("Alt+q");
  await page.keyboard.press("Alt+ArrowLeft");
  expect(await page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length)).toBe(panesBefore);
  expect((await doc(page)).activeLayerId).toBe(activeBefore);
  await expect(page.locator("#layers")).toBeVisible();

  // Focus/selection/scroll survive panel row property operations.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    for (let index = 0; index < 8; index += 1) {
      demo.history.apply({
        type: "insert-layer",
        layer: {
          id: `extra-${index}`,
          rootId: `extra-root-${index}`,
          activePaneId: null,
          visible: false,
          name: `Extra ${index}`,
        },
        nodes: {
          [`extra-root-${index}`]: {
            kind: "pipe",
            id: `extra-root-${index}`,
            flowAxis: "x",
            label: `niri extra ${index}`,
            children: [],
          },
        },
      });
    }
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(80);
  // Select a visible row and scroll the list, then click its eye programmatically.
  await row(page, "workbench").locator(".layer-select").click();
  await row(page, "workbench").locator('[data-layer-action="visibility"]').focus();
  await page.evaluate(() => {
    const listEl = document.querySelector<HTMLElement>("#layer-list")!;
    listEl.scrollTop = Math.min(60, listEl.scrollHeight - listEl.clientHeight);
  });
  const scrollBefore = await page.evaluate(() => document.querySelector<HTMLElement>("#layer-list")!.scrollTop);
  await page.evaluate(() => {
    (document.querySelector('#layer-list .layer-row[data-layer-id="workbench"] [data-layer-action="visibility"]') as HTMLButtonElement).click();
  });
  await page.waitForTimeout(60);
  expect(
    await page.evaluate(() => document.querySelector<HTMLElement>("#layer-list")!.scrollTop),
  ).toBe(scrollBefore);
  await expect(row(page, "workbench")).toHaveClass(/is-hidden/);
  await expect(row(page, "workbench")).toHaveClass(/is-selected/);
  expect(await page.evaluate(() => document.activeElement?.closest(".layer-row")?.getAttribute("data-layer-id"))).toBe(
    "workbench",
  );
  // Show it again via keyboard toggles button and keeps focus.
  await page.keyboard.press("Space");
  await expect(row(page, "workbench")).not.toHaveClass(/is-hidden/);
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-layer-action"))).toBe("visibility");
  await page.waitForTimeout(40);
  expect(
    await page.evaluate(() => document.querySelector<HTMLElement>("#layer-list")!.scrollTop),
  ).toBe(scrollBefore);
});

test("pointer-drag reorder and keyboard Alt+Arrow reorder update z/doc order, keep active, single undo, no HTML5 DnD", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  await openPanel(page);
  // Create two extra top layers: visual [layer-2, layer-1, overlay, workbench].
  await page.locator('#layers [data-layer-action="new"]').click();
  await page.locator('#layers [data-layer-action="new"]').click();
  await expect(row(page, "layer-2")).toHaveClass(/is-selected/);
  expect((await doc(page)).activeLayerId).toBe("layer-2");
  const visualBefore = await page
    .locator("#layer-list .layer-row")
    .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.layerId));
  expect(visualBefore).toEqual([
    "layer-2",
    "layer-1",
    "status",
    "toolbar",
    "overlay",
    "workbench",
  ]);

  // Alt+ArrowDown moves the selected layer one visual step down (doc index up).
  const beforeMove = await historyCount(page);
  const nodesBefore = (await doc(page)).nodes;
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () =>
      page
        .locator("#layer-list .layer-row")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.layerId)),
    )
    .toEqual(["layer-1", "layer-2", "status", "toolbar", "overlay", "workbench"]);
  let movedDoc = await doc(page);
  expect(movedDoc.activeLayerId).toBe("layer-2");
  expect(movedDoc.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "layer-2",
    "layer-1",
    "_layers",
    "_settings",
  ]);
  expect(movedDoc.nodes).toEqual(nodesBefore);
  expect(await historyCount(page)).toBe(beforeMove + 1);
  expect(
    await page.evaluate(() => {
      const layers = Array.from(document.querySelectorAll<HTMLElement>(".nl-canvas > .nl-layer"));
      return {
        ids: layers.map((el) => el.dataset.layerId),
        z: layers.map((el) => Number(getComputedStyle(el).zIndex)),
      };
    }),
  ).toEqual({
    ids: [
      "workbench",
      "overlay",
      "toolbar",
      "status",
      "layer-2",
      "layer-1",
      "_layers",
      "_settings",
    ],
    z: [1, 2, 3, 4, 5, 6, 7, 8],
  });
  await expect(row(page, "layer-2")).toHaveClass(/is-selected/);
  await expect(row(page, "layer-2").locator(".layer-select")).toBeFocused();
  expect(await liveText(page)).toContain("layer-2");
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () =>
      page
        .locator("#layer-list .layer-row")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.layerId)),
    )
    .toEqual(["layer-2", "layer-1", "status", "toolbar", "overlay", "workbench"]);
  expect(await historyCount(page)).toBe(beforeMove);

  // Boundary Alt+ArrowUp is a no-op without history.
  await page.keyboard.press("Alt+ArrowUp");
  expect(await historyCount(page)).toBe(beforeMove);

  // Pointer drag layer-2 thumbnail to the bottom slot (no HTML5 dragstart).
  await page.evaluate(() => {
    (window as unknown as { __dragStarts: number }).__dragStarts = 0;
    document.addEventListener("dragstart", () => {
      (window as unknown as { __dragStarts: number }).__dragStarts += 1;
    });
  });
  const thumbBox = (await row(page, "layer-2").locator(".layer-thumb").boundingBox())!;
  const bottomBox = (await row(page, "workbench").boundingBox())!;
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumbBox.x + thumbBox.width / 2 + 4, thumbBox.y + thumbBox.height / 2 + 12, { steps: 3 });
  // Insertion feedback appears while dragging.
  await expect(page.locator("#layer-list .layer-row.is-drop-before, #layer-list .layer-row.is-drop-after")).toHaveCount(1);
  await page.mouse.move(bottomBox.x + bottomBox.width / 2, bottomBox.y + bottomBox.height - 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => (window as unknown as { __dragStarts: number }).__dragStarts)).toBe(0);
  await expect
    .poll(async () =>
      page
        .locator("#layer-list .layer-row")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.layerId)),
    )
    .toEqual(["layer-1", "status", "toolbar", "overlay", "workbench", "layer-2"]);
  movedDoc = await doc(page);
  expect(movedDoc.activeLayerId).toBe("layer-2");
  expect(movedDoc.layers.map((layer) => layer.id)).toEqual([
    "layer-2",
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "layer-1",
    "_layers",
    "_settings",
  ]);
  expect(
    await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>(".nl-canvas > .nl-layer")).map(
        (el) => el.dataset.layerId,
      ),
    ),
  ).toEqual([
    "layer-2",
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "layer-1",
    "_layers",
    "_settings",
  ]);
  expect(movedDoc.nodes).toEqual(nodesBefore);
  expect(await historyCount(page)).toBe(beforeMove + 1);
  await expect(row(page, "layer-2")).toHaveClass(/is-selected/);
  await expect(row(page, "layer-2").locator(".layer-select")).toBeFocused();
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.map((layer) => layer.id))
    .toEqual([
      "workbench",
      "overlay",
      "toolbar",
      "status",
      "layer-1",
      "layer-2",
      "_layers",
      "_settings",
    ]);

  // Escape cancels an in-flight drag without changing order/history.
  const beforeCancel = await historyCount(page);
  const docBeforeCancel = JSON.stringify((await doc(page)).layers);
  const thumb2 = (await row(page, "layer-2").locator(".layer-thumb").boundingBox())!;
  const layer1Box = (await row(page, "layer-1").boundingBox())!;
  await page.mouse.move(thumb2.x + thumb2.width / 2, thumb2.y + thumb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumb2.x + thumb2.width / 2, layer1Box.y + layer1Box.height / 2, { steps: 8 });
  await expect(page.locator("#layer-list .layer-row.is-dragging")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator("#layer-list .layer-row.is-dragging")).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(60);
  expect(JSON.stringify((await doc(page)).layers)).toBe(docBeforeCancel);
  expect(await historyCount(page)).toBe(beforeCancel);
  expect(errors).toEqual([]);
});

test("Mod+ over the panel never starts layout modifier/canvas/drag gestures", async ({ page }) => {
  await open(page);
  await openPanel(page);
  // Show overlay so workbench is not the sole interactive live layer and its
  // visibility toggle is enabled.
  await row(page, "overlay").locator('[data-layer-action="visibility"]').click();
  await expect(row(page, "overlay")).not.toHaveClass(/is-hidden/);
  const before = await page.evaluate(() => ({
    nodes: JSON.stringify(window.__niriDemo.doc().nodes),
    camera: window.__niriDemo.handle.controls.getCamera(),
  }));
  const workbenchRow = row(page, "workbench");
  let eyeBox = (await workbenchRow.locator('[data-layer-action="visibility"]').boundingBox())!;

  // Holding Alt over rows/controls must not show the modifier shield.
  await page.mouse.move(eyeBox.x + eyeBox.width / 2, eyeBox.y + eyeBox.height / 2);
  await page.keyboard.down("Alt");
  await page.mouse.move(eyeBox.x + eyeBox.width / 2 + 2, eyeBox.y + eyeBox.height / 2 + 1);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-mod-active", "true");
  // Alt+click eye toggles visibility without layout target/drag ghost.
  await page.mouse.click(eyeBox.x + eyeBox.width / 2, eyeBox.y + eyeBox.height / 2);
  await expect(workbenchRow).toHaveClass(/is-hidden/);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  eyeBox = (await workbenchRow.locator('[data-layer-action="visibility"]').boundingBox())!;
  await page.mouse.click(eyeBox.x + eyeBox.width / 2, eyeBox.y + eyeBox.height / 2);
  await expect(workbenchRow).not.toHaveClass(/is-hidden/);

  // Alt+middle click on panel doesn't pan the canvas.
  const thumbBox = (await workbenchRow.locator(".layer-thumb").boundingBox())!;
  await page.mouse.move(thumbBox.x + thumbBox.width / 2, thumbBox.y + thumbBox.height / 2);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(thumbBox.x + thumbBox.width / 2 - 80, thumbBox.y + thumbBox.height / 2 + 20, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  const after = await page.evaluate(() => ({
    nodes: JSON.stringify(window.__niriDemo.doc().nodes),
    camera: window.__niriDemo.handle.controls.getCamera(),
  }));
  expect(after.nodes).toBe(before.nodes);
  expect(after.camera).toEqual(before.camera);
  expect(await page.locator(".nl-mod-shield").count()).toBe(0);
  // Undo the two eye toggles from before the doc comparison? the layer
  // layer visible state changed twice and is back; undo entries are fine.
  const twitches = await doc(page);
  expect(twitches.layers.find((layer) => layer.id === "workbench")?.visible).toBeUndefined();
});


test("window layer and panel: panel sits above canvas/window layers, covers the window and stays fixed during camera pan", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  await expect(page.locator('.nl-layer[data-layer-window="true"]')).toHaveCount(1);
  const layerId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window !== undefined)!.id;
  });
  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();

  const layers = await page.evaluate((id) => {
    const panelEl = document.querySelector<HTMLElement>("#layers")!;
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
    const canvasEl = document.querySelector<HTMLElement>(".nl-canvas")!;
    return {
      panelZ: Number(getComputedStyle(panelEl).zIndex),
      windowZ: Number(getComputedStyle(windowEl).zIndex),
      canvasZ: Number(getComputedStyle(canvasEl).zIndex) || 0,
      parentId: panelEl.parentElement?.id ?? null,
      insideRoot: Boolean(panelEl.closest(".nl-root")),
      insideLayout: Boolean(panelEl.closest("#layout")),
    };
  }, layerId);
  expect(layers).toMatchObject({
    parentId: "stage",
    insideRoot: false,
    insideLayout: false,
  });
  expect(layers.panelZ).toBeGreaterThan(layers.windowZ);
  expect(layers.panelZ).toBeGreaterThan(layers.canvasZ);

  // Move the window directly beneath the panel so their boxes overlap.
  const aligned = await page.evaluate((id) => {
    const demo = window.__niriDemo;
    const panelRect = document.querySelector<HTMLElement>("#layers")!.getBoundingClientRect();
    const layoutRect = document.querySelector<HTMLElement>("#layout")!.getBoundingClientRect();
    const camera = demo.handle.controls.getCamera();
    const world = {
      x: Math.round(panelRect.x - layoutRect.x + camera.x + 40),
      y: Math.round(panelRect.y - layoutRect.y + camera.y + 60),
    };
    demo.history.apply({ type: "set-layer-world", layerId: id, world });
    demo.handle.layout.update(demo.history.doc);
    return world;
  }, layerId);
  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__niriDemo.doc().layers.find((layer) => layer.id === id)?.world ?? null,
        layerId,
      ),
    )
    .toEqual(aligned);
  await page.waitForTimeout(100);
  const cover = await page.evaluate((id) => {
    const panelEl = document.querySelector<HTMLElement>("#layers")!;
    const windowEl = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!;
    const pr = panelEl.getBoundingClientRect();
    const wr = windowEl.getBoundingClientRect();
    const overlap = {
      left: Math.max(pr.left, wr.left),
      top: Math.max(pr.top, wr.top),
      right: Math.min(pr.right, wr.right),
      bottom: Math.min(pr.bottom, wr.bottom),
    };
    const x = (overlap.left + overlap.right) / 2;
    const y = (overlap.top + overlap.bottom) / 2;
    const stack = document.elementsFromPoint(x, y);
    const hit = stack[0];
    const panelIndex = stack.findIndex((el) => panelEl.contains(el));
    const windowIndex = stack.findIndex((el) => windowEl.contains(el));
    return {
      overlaps: overlap.right > overlap.left && overlap.bottom > overlap.top,
      hitInsidePanel: Boolean(hit && panelEl.contains(hit)),
      panelIndex,
      windowIndex,
    };
  }, layerId);
  expect(cover.overlaps).toBe(true);
  expect(cover.hitInsidePanel).toBe(true);
  expect(cover.panelIndex).toBeGreaterThanOrEqual(0);
  expect(cover.panelIndex < cover.windowIndex || cover.windowIndex < 0).toBe(true);

  // Alt+middle pan moves the window layer on the canvas, not the #layers HUD.
  const before = await page.evaluate((id) => {
    const rect = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      window: rect(document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!),
      panel: rect(document.querySelector<HTMLElement>("#layers")!),
      camera: window.__niriDemo.handle.controls.getCamera(),
    };
  }, layerId);
  const from = { x: 300, y: 700 };
  await page.keyboard.down("Alt");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(from.x + 50, from.y - 40, { steps: 6 });
  await page.mouse.up({ button: "middle" });
  await page.keyboard.up("Alt");
  await expect
    .poll(async () => (await page.evaluate(() => window.__niriDemo.handle.controls.getCamera())).x)
    .toBe(before.camera.x - 50);
  const after = await page.evaluate((id) => {
    const rect = (el: Element) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      window: rect(document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`)!),
      panel: rect(document.querySelector<HTMLElement>("#layers")!),
    };
  }, layerId);
  expect(after.window.x).toBeCloseTo(before.window.x + 50, 0);
  expect(after.window.y).toBeCloseTo(before.window.y - 40, 0);
  expect(after.panel).toEqual(before.panel);
});

test("panel drag/resize persists across reload; window rows show badges and minimized rows restore on activation", async ({
  page,
}) => {
  await open(page);
  await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  await page.keyboard.press("Alt+v");
  const layerId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return doc.layers.find((layer) => layer.window !== undefined)!.id;
  });
  await page.waitForTimeout(360);
  await openPanel(page);
  const panel = page.locator("#layers");
  const head = panel.locator(".layer-panel-head");
  const initialBox = (await panel.boundingBox())!;
  const headBox = (await head.boundingBox())!;

  // Drag the panel header (not its close button) to move the HUD.
  await page.mouse.move(headBox.x + 40, headBox.y + headBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(headBox.x + 20, headBox.y + headBox.height / 2 + 10, { steps: 2 });
  await page.mouse.move(headBox.x + 40 - 240, headBox.y + headBox.height / 2 + 110, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const box = await panel.boundingBox();
      return box ? { w: Math.round(box.width), h: Math.round(box.height), x: Math.round(box.x), y: Math.round(box.y) } : null;
    })
    .toMatchObject({
      w: Math.round(initialBox.width),
      h: Math.round(initialBox.height),
    });
  const movedBox = (await panel.boundingBox())!;
  expect(movedBox.x).toBeLessThan(initialBox.x - 180);
  expect(movedBox.y).toBeGreaterThan(initialBox.y + 80);
  const storedAfterMove = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("niri-layout-demo/layers-panel") ?? "null"),
  ) as { x: number; y: number; width: number; height: number };
  expect(storedAfterMove.width).toBe(Math.round(movedBox.width));
  expect(storedAfterMove.height).toBe(Math.round(movedBox.height));

  // Resize from the bottom-right handle and persist the new frame.
  const se = panel.locator('[data-layer-resize="se"]');
  const seBox = (await se.boundingBox())!;
  await page.mouse.move(seBox.x + seBox.width / 2, seBox.y + seBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(seBox.x + seBox.width / 2 - 10, seBox.y + seBox.height / 2 - 10, { steps: 2 });
  await page.mouse.move(seBox.x + seBox.width / 2 - 60, seBox.y + seBox.height / 2 - 50, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => Math.round((await panel.boundingBox())!.width))
    .toBe(Math.round(movedBox.width) - 60);
  const resizedBox = (await panel.boundingBox())!;
  expect(Math.round(resizedBox.height)).toBe(Math.round(movedBox.height) - 50);
  const storedFrame = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("niri-layout-demo/layers-panel") ?? "null"),
  ) as { x: number; y: number; width: number; height: number };
  expect(storedFrame.width).toBe(Math.round(resizedBox.width));
  expect(storedFrame.height).toBe(Math.round(resizedBox.height));
  const stageRect = (await page.locator("#stage").boundingBox())!;
  expect(Math.abs(resizedBox.x - (stageRect.x + storedFrame.x))).toBeLessThan(1);
  expect(Math.abs(resizedBox.y - (stageRect.y + storedFrame.y))).toBeLessThan(1);

  // Reload restores the persisted HUD frame when reopened.
  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  await openPanel(page);
  await expect
    .poll(async () => {
      const box = await panel.boundingBox();
      return box ? { width: Math.round(box.width), height: Math.round(box.height) } : null;
    })
    .toEqual({ width: storedFrame.width, height: storedFrame.height });
  const reloadedBox = (await panel.boundingBox())!;
  const reloadedStage = (await page.locator("#stage").boundingBox())!;
  expect(Math.abs(reloadedBox.x - (reloadedStage.x + storedFrame.x))).toBeLessThan(1);
  expect(Math.abs(reloadedBox.y - (reloadedStage.y + storedFrame.y))).toBeLessThan(1);

  // Window row badges and minimized restore interaction.
  const windowRow = panel.locator(`.layer-row[data-layer-id="${layerId}"]`);
  await expect(windowRow).toHaveCount(1);
  await expect(windowRow).toHaveAttribute("data-window", "true");
  await expect(windowRow.locator(".layer-badge-window")).toHaveCount(1);
  await expect(windowRow.locator(".layer-badge-minimized")).toHaveCount(0);
  await expect(windowRow.locator(".layer-badge-window")).toHaveText("window");

  // Duplicate preserves window/world fields on the copy and undoes cleanly.
  await windowRow.locator(".layer-select").click();
  const duplicateEntries = await historyCount(page);
  await page.locator('#layers [data-layer-action="duplicate"]').click();
  const duplicated = await doc(page);
  const sourceLayer = duplicated.layers.find((layer) => layer.id === layerId)!;
  const copyLayer = duplicated.layers.find((layer) => layer.id === `${layerId}-copy`)!;
  expect(copyLayer.window).toEqual(sourceLayer.window);
  expect(copyLayer.world).toEqual(sourceLayer.world);
  expect(
    await page.locator(`.layer-row[data-layer-id="${layerId}-copy"] .layer-badge-window`).count(),
  ).toBe(1);
  expect(await historyCount(page)).toBe(duplicateEntries + 1);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.some((layer) => layer.id === `${layerId}-copy`))
    .toBe(false);
  await expect(page.locator(`.layer-row[data-layer-id="${layerId}"]`)).toHaveCount(1);

  // Minimize through the pane header action; row shows min badge and dock HUD.
  const windowLayer = page.locator(`.nl-layer[data-layer-id="${layerId}"]`);
  await windowLayer
    .locator('.pane-window-action[data-window-action="minimize"]')
    .first()
    .click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === layerId)?.window?.state)
    .toBe("minimized");
  await expect(windowRow).toHaveClass(/is-minimized/);
  await expect(windowRow).toHaveAttribute("data-window-state", "minimized");
  await expect(windowRow.locator(".layer-badge-minimized")).toHaveText("min");
  const dock = page.locator("#window-dock");
  await expect(dock).toBeVisible();
  await expect(dock.locator(`[data-window-restore="${layerId}"]`)).toBeVisible();

  // Activating the minimized row restores normal state and focuses the layer
  // while keeping keyboard focus inside the panel.
  await windowRow.locator(".layer-select").click();
  await expect
    .poll(async () => (await doc(page)).layers.find((layer) => layer.id === layerId)?.window?.state)
    .toBeUndefined();
  await expect
    .poll(async () => (await doc(page)).activeLayerId)
    .toBe(layerId);
  await expect(windowRow).not.toHaveClass(/is-minimized/);
  await expect(windowRow).toHaveAttribute("data-window-state", "normal");
  await expect(windowRow.locator(".layer-badge-minimized")).toHaveCount(0);
  await expect(windowRow).toHaveClass(/is-active/);
  await expect(windowRow).toHaveClass(/is-selected/);
  await expect(dock).toBeHidden();
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("#layers")))).toBe(true);
  await expect(windowLayer).toBeVisible();
});

test("density/touch, narrow viewport and theme adapt; panel list is the only scroll area", async ({ page }) => {
  await open(page);
  await openPanel(page);
  const panel = page.locator("#layers");
  const eye = row(page, "workbench").locator('[data-layer-action="visibility"]');
  const defaultBox = (await eye.boundingBox())!;
  expect(defaultBox.width).toBeGreaterThanOrEqual(31);
  expect(defaultBox.height).toBeGreaterThanOrEqual(31);

  await page.evaluate(() => window.__niriDemo.handle.controls.setDensity("compact"));
  const compact = (await eye.boundingBox())!;
  expect(compact.height).toBeLessThan(defaultBox.height);
  await page.evaluate(() => window.__niriDemo.handle.controls.setDensity("touch"));
  const touch = (await eye.boundingBox())!;
  expect(touch.height).toBeGreaterThan(defaultBox.height);
  await expect(page.locator("#layer-list")).toHaveCSS("overflow-y", "auto");
  await expect(page.locator("#layer-list")).toHaveCSS("overscroll-behavior", "contain");
  await expect(page.locator("#layer-list")).toHaveCSS("max-height", "none");
  await page.evaluate(() => window.__niriDemo.handle.controls.setDensity("default"));

  // Reduced motion / camera-motion off disable panel transitions.
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page.evaluate(() => ({
      panel: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).transitionDuration,
      row: getComputedStyle(document.querySelector<HTMLElement>(".layer-row")!).transitionDuration,
    })),
  ).toEqual({ panel: "0s", row: "0s" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    window.__niriDemo.handle.controls.setCameraAnimation(false);
  });
  expect(
    await page.evaluate(
      () => getComputedStyle(document.querySelector<HTMLElement>("#layers")!).transitionDuration,
    ),
  ).toBe("0s");
  await page.evaluate(() => {
    window.__niriDemo.handle.controls.setCameraAnimation(true);
  });

  // Ensure enough rows to scroll the list without growing/shrinking chrome.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    for (let index = 0; index < 24; index += 1) {
      demo.history.apply({
        type: "insert-layer",
        layer: {
          id: `dense-${index}`,
          rootId: `dense-root-${index}`,
          activePaneId: null,
          visible: false,
          name: `Dense ${index}`,
        },
        nodes: {
          [`dense-root-${index}`]: {
            kind: "pipe",
            id: `dense-root-${index}`,
            flowAxis: "x",
            label: `niri dense ${index}`,
            children: [],
          },
        },
      });
    }
    demo.handle.layout.update(demo.history.doc);
  });
  await page.waitForTimeout(80);
  const layout = await page.evaluate(() => {
    const listEl = document.querySelector<HTMLElement>("#layer-list")!;
    const header = document.querySelector<HTMLElement>(".layer-panel-head")!.getBoundingClientRect();
    const props = document.querySelector<HTMLElement>(".layer-props")!.getBoundingClientRect();
    const foot = document.querySelector<HTMLElement>(".layer-foot")!.getBoundingClientRect();
    listEl.scrollTop = 120;
    return {
      scrollable: listEl.scrollHeight > listEl.clientHeight,
      scrollTop: listEl.scrollTop,
      headerHeight: header.height,
      propsHeight: props.height,
      footHeight: foot.height,
      listOverflow: getComputedStyle(listEl).overflowY,
      panelOverflow: getComputedStyle(document.querySelector<HTMLElement>("#layers")!).overflow,
      rowMaxHeight: getComputedStyle(document.querySelector<HTMLElement>(".layer-row")!).maxHeight,
    };
  });
  expect(layout.scrollable).toBe(true);
  expect(layout.scrollTop).toBeGreaterThan(0);
  expect(layout.headerHeight).toBeGreaterThan(0);
  expect(layout.propsHeight).toBeGreaterThan(0);
  expect(layout.footHeight).toBeGreaterThan(0);
  expect(layout.listOverflow).toBe("auto");
  expect(layout.panelOverflow).toBe("hidden");
  expect(layout.rowMaxHeight).toBe("none");
  expect(
    await panel.evaluate((el) => getComputedStyle(el).backgroundColor.length > 0),
  ).toBe(true);

  // Scroll position is remembered across close/reopen at runtime.
  await page.locator('#layers [data-panel-action="close"]').click();
  await expect(panel).toBeHidden();
  await openPanel(page);
  expect(
    await page.evaluate(() => document.querySelector<HTMLElement>("#layer-list")!.scrollTop),
  ).toBe(layout.scrollTop);

  // Narrow viewport: panel becomes a bottom-anchored adaptive sheet inside view.
  await page.setViewportSize({ width: 600, height: 760 });
  await page.waitForTimeout(120);
  const narrow = await panel.boundingBox();
  expect(narrow).not.toBeNull();
  expect(narrow!.x).toBeGreaterThanOrEqual(0);
  expect(narrow!.x + narrow!.width).toBeLessThanOrEqual(602);
  expect(narrow!.y + narrow!.height).toBeLessThanOrEqual(762);
  expect(narrow!.y).toBeGreaterThan(200);
  expect(narrow!.width).toBeGreaterThan(540);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(120);
  const wide = (await panel.boundingBox())!;
  expect(wide.x + wide.width).toBeGreaterThan(1000);
  expect(wide.width).toBeLessThanOrEqual(342);
});

test("PS-style Layer Group / Ungroup: links two layers, edits stack children, toggles collapse, ungroups and undo/redo round-trips", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  await openPanel(page);

  // Show overlay so both layers are visible and linkable.
  await row(page, "overlay").locator('[data-layer-action="visibility"]').click();
  await expect(row(page, "overlay")).not.toHaveClass(/is-hidden/);

  // Link both workbench and overlay for grouping.
  await row(page, "workbench").locator('[data-layer-action="toggle-draggable"]').click();
  await row(page, "overlay").locator('[data-layer-action="toggle-draggable"]').click();

  const groupBtn = page.locator('#layers [data-panel-action="group"]');
  const ungroupBtn = page.locator('#layers [data-panel-action="ungroup"]');
  await expect(groupBtn).toBeEnabled();
  await expect(ungroupBtn).toBeDisabled();

  // Click Group: creates one Layer Group in a single undo step and clears move links.
  const beforeGroupEntries = await historyCount(page);
  await groupBtn.click();
  await expect
    .poll(async () => (await doc(page)).layers.map((layer) => layer.id))
    .toEqual(["group-1", "toolbar", "status", "_layers", "_settings"]);
  expect(await historyCount(page)).toBe(beforeGroupEntries + 1);

  const groupedDoc = await doc(page);
  const groupLayer = groupedDoc.layers[0]!;
  expect(groupLayer.id).toBe("group-1");
  expect(groupedDoc.nodes[groupLayer.rootId]?.kind).toBe("stack");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.getMoveLinkedLayers())).toEqual([]);

  // Group row shows folder/group state & expanded indented child rows (visual top → bottom).
  const groupRow = row(page, "group-1");
  await expect(groupRow).toHaveClass(/is-group/);
  await expect(groupRow).toHaveAttribute("data-group-expanded", "true");
  await expect(groupRow.locator(".layer-badge-group")).toHaveCount(1);
  await expect(ungroupBtn).toBeEnabled();

  const childRows = page.locator('#layer-list .layer-row.is-stack-child[data-stack-id="stack-1"]');
  await expect(childRows).toHaveCount(2);
  expect(
    await childRows.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.stackItemId)),
  ).toEqual(["overlay", "workbench"]);

  // Toggle child visibility & follow pin -> dispatches set-stack-item commands.
  const overlayChild = page.locator(
    '#layer-list .layer-row.is-stack-child[data-stack-id="stack-1"][data-stack-item-id="overlay"]',
  );
  const beforeChildEdit = await historyCount(page);
  await overlayChild.locator('[data-stack-item-action="toggle-visible"]').click();
  await expect(overlayChild).toHaveClass(/is-hidden/);
  await expect(
    page.locator('.nl-stack-item[data-stack-item-id="overlay"]'),
  ).toHaveAttribute("data-layer-hidden", "true");
  expect(await historyCount(page)).toBe(beforeChildEdit + 1);

  await overlayChild.locator('[data-stack-item-action="toggle-follow"]').click();
  await expect(overlayChild).toHaveClass(/is-pinned/);
  await expect(
    page.locator('.nl-stack-item[data-stack-item-id="overlay"]'),
  ).toHaveAttribute("data-stack-follow", "false");
  expect(await historyCount(page)).toBe(beforeChildEdit + 2);

  // Inline double-click rename on child item commits set-stack-item.
  await overlayChild.locator(".layer-child-name").dblclick();
  const childRenameInput = overlayChild.locator(".layer-rename-input");
  await expect(childRenameInput).toBeFocused();
  await childRenameInput.fill("HUD Overlay");
  await childRenameInput.press("Enter");
  await expect(overlayChild.locator(".layer-child-name")).toHaveText("HUD Overlay");

  // Collapse and expand group toggles child rows cleanly.
  await groupRow.locator('[data-layer-action="toggle-group-expand"]').click();
  await expect(groupRow).toHaveAttribute("data-group-expanded", "false");
  await expect(childRows).toHaveCount(0);
  await groupRow.locator('[data-layer-action="toggle-group-expand"]').click();
  await expect(groupRow).toHaveAttribute("data-group-expanded", "true");
  await expect(childRows).toHaveCount(2);

  // Select group and click Ungroup -> restores both top-level layers in one undo step.
  await groupRow.locator(".layer-select").click();
  const beforeUngroup = await historyCount(page);
  await ungroupBtn.click();
  await expect
    .poll(async () => (await doc(page)).layers.map((layer) => layer.id))
    .toEqual(["workbench", "overlay", "toolbar", "status", "_layers", "_settings"]);
  expect(await historyCount(page)).toBe(beforeUngroup + 1);
  expect((await doc(page)).layers.find((layer) => layer.id === "overlay")?.name).toBe("HUD Overlay");
  await expect(childRows).toHaveCount(0);

  // Undo restores the group; Redo restores both ungrouped top-level layers.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.map((layer) => layer.id))
    .toEqual(["group-1", "toolbar", "status", "_layers", "_settings"]);
  await expect(childRows).toHaveCount(2);

  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => (await doc(page)).layers.map((layer) => layer.id))
    .toEqual(["workbench", "overlay", "toolbar", "status", "_layers", "_settings"]);
  await expect(childRows).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("showHidden toggles _ meta layers, keeps selection/count consistent and maps new/reorder before trailing hidden layers", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const showHidden = page.locator("#layers [data-layers-show-hidden]");
  const syncHidden = page.locator("#layers [data-layers-sync-hidden]");
  await expect(showHidden).not.toBeChecked();
  await expect(syncHidden).not.toBeChecked();
  await expect(page.locator("#layer-list .layer-row")).toHaveCount(4);
  await expect(page.locator(".layer-count")).toHaveText(/4/);
  await expect(row(page, "_layers")).toHaveCount(0);
  await expect(row(page, "_settings")).toHaveCount(0);

  // Revealing hidden rows marks them with data-layer-hidden-id / .is-hidden-id.
  await showHidden.check();
  await expect(page.locator("#layer-list .layer-row")).toHaveCount(6);
  await expect(page.locator(".layer-count")).toHaveText(/6/);
  expect(
    await page
      .locator("#layer-list .layer-row")
      .evaluateAll((rows) => rows.map((el) => (el as HTMLElement).dataset.layerId)),
  ).toEqual(["_settings", "_layers", "status", "toolbar", "overlay", "workbench"]);
  await expect(row(page, "_layers")).toHaveAttribute("data-layer-hidden-id", "true");
  await expect(row(page, "_layers")).toHaveClass(/is-hidden-id/);
  await expect(row(page, "_settings")).toHaveAttribute("data-layer-hidden-id", "true");
  await expect(row(page, "workbench")).not.toHaveAttribute("data-layer-hidden-id", "true");

  // Hidden row selection falls back cleanly when hidden rows are filtered out.
  await row(page, "_layers").locator(".layer-select").click();
  await expect(row(page, "_layers")).toHaveClass(/is-selected/);
  await showHidden.uncheck();
  await expect(row(page, "_layers")).toHaveCount(0);
  await expect(page.locator("#layer-list .layer-row")).toHaveCount(4);
  await expect(row(page, "workbench")).toHaveClass(/is-selected/);
  await expect(page.locator(".layer-count")).toHaveText(/4/);

  // New layers insert above non-hidden layers, before trailing _layers/_settings.
  await page.locator('#layers [data-layer-action="new"]').click();
  const created = await doc(page);
  expect(created.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "layer-1",
    "_layers",
    "_settings",
  ]);
  await expect(page.locator("#layer-list .layer-row").first()).toHaveAttribute("data-layer-id", "layer-1");

  // Alt+ArrowDown moves across visible rows without skipping hidden doc indices.
  await page.keyboard.press("Alt+ArrowDown");
  await expect
    .poll(async () =>
      page
        .locator("#layer-list .layer-row")
        .evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.layerId)),
    )
    .toEqual(["status", "layer-1", "toolbar", "overlay", "workbench"]);
  const moved = await doc(page);
  expect(moved.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "layer-1",
    "status",
    "_layers",
    "_settings",
  ]);

  // Hidden rows at the top stay untouched when hidden mode is shown again.
  await showHidden.check();
  expect(
    await page
      .locator("#layer-list .layer-row")
      .evaluateAll((rows) => rows.map((el) => (el as HTMLElement).dataset.layerId)),
  ).toEqual(["_settings", "_layers", "status", "layer-1", "toolbar", "overlay", "workbench"]);
  await showHidden.uncheck();
});

test("syncHidden toggles hidden history/export, and panel/settings open-close sync _layers/_settings visibility", async ({
  page,
}) => {
  await open(page);
  const layerVisible = (id: string) =>
    page.evaluate((layerId) => {
      const layer = window.__niriDemo.doc().layers.find((item) => item.id === layerId);
      return layer ? layer.visible !== false : null;
    }, id);
  const exportLayers = () =>
    page.evaluate(() => {
      const parsed = JSON.parse(window.__niriDemo.layoutJson()) as {
        layers: Array<{ id: string }>;
      };
      return parsed.layers.map((layer) => layer.id);
    });

  expect(await layerVisible("_layers")).toBe(false);
  expect(await layerVisible("_settings")).toBe(false);
  expect(await exportLayers()).toEqual(["workbench", "overlay", "toolbar", "status"]);

  // syncHidden=false: opening/closing the panel syncs _layers.visible without history.
  const entries0 = await historyCount(page);
  await openPanel(page);
  await expect.poll(() => layerVisible("_layers")).toBe(true);
  expect(await historyCount(page)).toBe(entries0);
  await page.locator('#layers [data-panel-action="close"]').click();
  await expect(page.locator("#layers")).toBeHidden();
  await expect.poll(() => layerVisible("_layers")).toBe(false);
  expect(await historyCount(page)).toBe(entries0);

  // Opening/closing root settings syncs _settings.visible also without history.
  const rootLabel = page.locator(
    '.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await rootLabel.click();
  const settings = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect.poll(() => layerVisible("_settings")).toBe(true);
  expect(await historyCount(page)).toBe(entries0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);
  await expect.poll(() => layerVisible("_settings")).toBe(false);
  expect(await historyCount(page)).toBe(entries0);

  // syncHidden checkbox enables hidden history tracking and hidden export retention.
  await openPanel(page);
  const syncHidden = page.locator("#layers [data-layers-sync-hidden]");
  await syncHidden.check();
  expect(await page.evaluate(() => window.__niriDemo.history.syncHidden)).toBe(true);
  expect(await exportLayers()).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);

  await page.locator("#layers [data-layers-show-hidden]").check();
  const entriesBeforeHide = await historyCount(page);
  // Hiding _layers is now undoable and closes the panel via doc→UI sync.
  await row(page, "_layers").locator('[data-layer-action="visibility"]').click();
  await expect.poll(() => layerVisible("_layers")).toBe(false);
  await expect(page.locator("#layers")).toBeHidden();
  expect(await historyCount(page)).toBe(entriesBeforeHide + 1);

  // Undo reopens the panel because _layers.visible becomes true again.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(() => layerVisible("_layers")).toBe(true);
  await expect(page.locator("#layers")).toBeVisible();
  expect(await historyCount(page)).toBe(entriesBeforeHide);

  // Redo closes it again.
  await page.locator('#actions button[data-action="redo"]').click();
  await expect.poll(() => layerVisible("_layers")).toBe(false);
  await expect(page.locator("#layers")).toBeHidden();

  // Reopen while syncHidden is still on (records _layers.visible=true), then
  // turn syncHidden off: export strips hidden layers again.
  await openPanel(page);
  await expect.poll(() => layerVisible("_layers")).toBe(true);
  await syncHidden.uncheck();
  expect(await page.evaluate(() => window.__niriDemo.history.syncHidden)).toBe(false);
  expect(await exportLayers()).toEqual(["workbench", "overlay", "toolbar", "status"]);
  await page.locator('#layers [data-panel-action="close"]').click();
  await expect(page.locator("#layers")).toBeHidden();
  await expect.poll(() => layerVisible("_layers")).toBe(false);
});

test("toolbar/status/_layers host chrome syncs visibility, opacity and world; canvas duplicates are suppressed", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);

  // Layered chrome DOM is present in .nl-canvas but CSS-suppressed; real host
  // toolbar/status/panel remain the only visible chrome.
  expect(
    await page.evaluate(() => {
      const ids = ["toolbar", "status", "_layers", "_settings"];
      return ids.map((id) => {
        const el = document.querySelector<HTMLElement>(
          `.nl-canvas > .nl-layer[data-layer-id="${id}"]`,
        );
        return el ? getComputedStyle(el).display : "missing";
      });
    }),
  ).toEqual(["none", "none", "none", "none"]);
  await expect(page.locator("#app > .toolbar")).toBeVisible();
  await expect(page.locator("#app > .status")).toBeVisible();

  // Hiding the toolbar layer hides the host header.
  await row(page, "toolbar").locator('[data-layer-action="visibility"]').click();
  await expect.poll(() =>
    page.evaluate(
      () => window.__niriDemo.doc().layers.find((layer) => layer.id === "toolbar")?.visible,
    ),
  ).toBe(false);
  await expect(page.locator("#app > .toolbar")).toBeHidden();
  await row(page, "toolbar").locator('[data-layer-action="visibility"]').click();
  await expect(page.locator("#app > .toolbar")).toBeVisible();

  // Opacity on status layer mirrors to the host footer.
  await row(page, "status").locator(".layer-select").click();
  const number = page.locator("#layer-opacity-number");
  await number.fill("55");
  await number.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector<HTMLElement>("#app > .status")?.style.opacity ?? "",
      ),
    )
    .toBe("0.55");

  // World offset on status layer applies as a translate transform on host footer.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-layer-world",
      layerId: "status",
      world: { x: 12, y: -8 },
    });
    demo.handle.layout.update(demo.history.doc);
  });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.querySelector<HTMLElement>("#app > .status")?.style.transform ?? "",
      ),
    )
    .toBe("translate3d(12px, -8px, 0px)");

  // _layers opacity mirrors to the host #layers HUD when hidden rows are shown.
  await page.locator("#layers [data-layers-show-hidden]").check();
  await row(page, "_layers").locator(".layer-select").click();
  await number.fill("40");
  await number.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLElement>("#layers")?.style.opacity ?? "",
      ),
    )
    .toBe("0.4");
  await page.locator('#layers [data-panel-action="opacity-reset"]').click();
  await expect
    .poll(() =>
      page.evaluate(
        () => document.querySelector<HTMLElement>("#layers")?.style.opacity ?? "",
      ),
    )
    .toBe("");
});

test("Global Layer Manager uses a unified pane-style title bar, lazy tree expansion and async search", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const panel = page.locator("#layers");
  const head = panel.locator(":scope > .layer-panel-head");
  await expect(head).toHaveClass(/nl-pane-header/);
  await expect(head.locator(".nl-pane-title")).toHaveCount(1);
  await expect(head.locator(".nl-pane-header-actions")).toHaveCount(1);
  await expect(head.locator(".pane-close-btn")).toHaveCount(1);
  await expect(head.locator(".layer-title")).toHaveText("Global Layers");
  await expect(panel).toHaveAttribute("data-no-drag", "true");
  await expect(panel).toHaveAttribute("draggable", "false");
  await expect(head).toHaveAttribute("data-no-drag", "true");
  await expect(head).toHaveAttribute("draggable", "false");

  const headerMetrics = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(
      ".nl-layer.is-active .nl-pane:not(.nl-settings-pane)",
    )!;
    const paneHeader = pane.querySelector<HTMLElement>(":scope > .nl-pane-header")!;
    const layerHeader = document.querySelector<HTMLElement>(
      "#layers > .layer-panel-head",
    )!;
    const cs = getComputedStyle;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    const rgb = (value: string): string => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = value;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).join(",");
    };
    return {
      paneHeight: Math.round(paneHeader.getBoundingClientRect().height),
      layerHeight: Math.round(layerHeader.getBoundingClientRect().height),
      paneBg: rgb(cs(paneHeader).backgroundColor),
      layerBg: rgb(cs(layerHeader).backgroundColor),
      paneColor: rgb(cs(paneHeader).color),
      layerColor: rgb(cs(layerHeader).color),
      paneFont: cs(paneHeader).fontFamily,
      layerFont: cs(layerHeader).fontFamily,
      paneBorderTop: rgb(cs(paneHeader).borderTopColor),
      layerBorderTop: rgb(cs(layerHeader).borderTopColor),
    };
  });
  expect(headerMetrics.layerHeight).toBe(headerMetrics.paneHeight);
  expect(headerMetrics.layerBg).toBe(headerMetrics.paneBg);
  expect(headerMetrics.layerColor).toBe(headerMetrics.paneColor);
  expect(headerMetrics.layerFont).toBe(headerMetrics.paneFont);
  expect(headerMetrics.layerBorderTop).toBe(headerMetrics.paneBorderTop);

  // Lazy expansion: layer -> root pipe -> nested pipe -> pane.
  await expect(page.locator("#layer-list .layer-tree-row")).toHaveCount(0);
  await page.locator('[data-layer-tree-toggle="layer:workbench"]').click();
  const rootPipeRow = page.locator(
    '.layer-tree-row[data-tree-kind="pipe"][data-node-id="root"]',
  );
  await expect(rootPipeRow).toHaveCount(1);
  await expect(rootPipeRow).toHaveAttribute("data-expanded", "false");
  await page.locator('[data-layer-tree-toggle="node:root"]').click();
  const graphPipeRow = page.locator(
    '.layer-tree-row[data-tree-kind="pipe"][data-node-id="pipe-graph"]',
  );
  await expect(graphPipeRow).toHaveCount(1);
  await page.locator('[data-layer-tree-toggle="node:pipe-graph"]').click();
  const graphPaneRow = page.locator(
    '.layer-tree-row[data-tree-kind="pane"][data-node-id="graph"]',
  );
  await expect(graphPaneRow).toHaveCount(1);
  const depths = await page.evaluate(() => {
    const read = (sel: string) =>
      Number(
        document
          .querySelector<HTMLElement>(sel)!
          .style.getPropertyValue("--layer-depth"),
      );
    return {
      root: read('.layer-tree-row[data-node-id="root"]'),
      pipe: read('.layer-tree-row[data-node-id="pipe-graph"]'),
      pane: read('.layer-tree-row[data-node-id="graph"]'),
    };
  });
  expect(depths.root).toBeLessThan(depths.pipe);
  expect(depths.pipe).toBeLessThan(depths.pane);
  await expect(graphPaneRow.locator(".nl-pipe-settings-open-pipe")).toHaveCount(0);
  await expect(
    graphPipeRow.locator(".nl-pipe-settings-open-pipe .nl-icon-gear"),
  ).toHaveCount(1);

  // Async search filters the tree; clearing restores the expanded tree.
  const search = page.locator("#layers [data-layers-search]");
  await search.fill("symbols");
  await expect
    .poll(async () =>
      page.locator('#layer-list .layer-tree-row[data-node-id="symbols"]').count(),
    )
    .toBe(1);
  await expect(page.locator("#layers [data-layers-search-status]")).toContainText(/match/i);
  await search.fill("");
  await expect(graphPaneRow).toHaveCount(1);
  await expect(page.locator("#layers [data-layers-search-status]")).toBeHidden();
});

test("Global Layer Manager title-bar drag only moves the floating HUD and never drops into the layout", async ({
  page,
}) => {
  await open(page);
  await openPanel(page);
  const panel = page.locator("#layers");
  const head = panel.locator(":scope > .layer-panel-head");
  const before = await page.evaluate(() => {
    (window as unknown as { __layerDragStarts: number }).__layerDragStarts = 0;
    document.addEventListener("dragstart", () => {
      (window as unknown as { __layerDragStarts: number }).__layerDragStarts += 1;
    });
    return {
      doc: window.__niriDemo.serialize(),
      panel: document.querySelector<HTMLElement>("#layers")!.getBoundingClientRect().toJSON(),
    };
  });
  const headBox = (await head.boundingBox())!;
  const paneBox = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').boundingBox())!;
  await page.mouse.move(headBox.x + 48, headBox.y + headBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(paneBox.x + paneBox.width / 2, paneBox.y + paneBox.height / 2, {
    steps: 12,
  });
  await expect(page.locator(".nl-drop-line")).toHaveCount(0);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => ({
    doc: window.__niriDemo.serialize(),
    panel: document.querySelector<HTMLElement>("#layers")!.getBoundingClientRect().toJSON(),
    dragStarts: (window as unknown as { __layerDragStarts: number }).__layerDragStarts,
    ghost: document.querySelectorAll(".nl-drag-ghost").length,
    dropLine: document.querySelectorAll(".nl-drop-line").length,
  }));
  expect(after.doc).toBe(before.doc);
  expect(after.dragStarts).toBe(0);
  expect(after.ghost).toBe(0);
  expect(after.dropLine).toBe(0);
  expect(Math.round(after.panel.x)).not.toBe(Math.round(before.panel.x));
  expect(Math.round(after.panel.y)).not.toBe(Math.round(before.panel.y));
  await expect(panel).toBeVisible();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"]')).toHaveCount(1);
});
