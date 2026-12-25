import { expect, test, type Page } from "@playwright/test";
import { setPopoutMode } from "./helpers.ts";

/**
 * Host-only Mod+ modifier preference (Keys panel + localStorage) and the
 * DOM modifier gesture layer integrated in the demo (selection depth, wheel,
 * content drag, pipe drag, right-drag relative resize, inputExclusive,
 * native-backend fallback, settings-panel guarding).
 */

const STORAGE_KEY = "niri-layout-demo/modifier";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(260);
}

async function openKeys(page: Page) {
  await page.keyboard.press("Alt+/");
  const panel = page.locator('.nl-pipe-settings [data-settings-panel="keys"]');
  await expect(panel).toBeVisible();
  return panel;
}

async function centerOf(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  if (!box) throw new Error(`missing box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function focusInsideLayout(page: Page, paneId = "graph"): Promise<void> {
  await page.locator(`.nl-pane[data-pane-id="${paneId}"] .nl-pane-body`).click({
    position: { x: 24, y: 18 },
  });
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
}

async function hoverWithModifier(
  page: Page,
  point: { x: number; y: number },
  modifier: "Alt" | "Control" | "Meta" = "Alt",
): Promise<void> {
  await page.mouse.move(point.x, point.y);
  await page.keyboard.down(modifier);
  await page.mouse.move(point.x + 2, point.y + 2);
}

async function releaseModifier(page: Page, modifier: "Alt" | "Control" | "Meta" = "Alt"): Promise<void> {
  await page.keyboard.up(modifier);
}

async function parentPipeOf(page: Page, nodeId: string): Promise<string | null> {
  return page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pipe" && node.children.includes(id)) return node.id;
    }
    return null;
  }, nodeId);
}

async function pipeChildren(page: Page, pipeId: string): Promise<string[]> {
  return page.evaluate((id) => {
    const node = window.__niriDemo.doc().nodes[id];
    return node?.kind === "pipe" ? [...node.children] : [];
  }, pipeId);
}

async function structuralSnapshot(page: Page): Promise<string> {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return JSON.stringify({
      layers: doc.layers.map(({ activePaneId: _activePaneId, ...layer }) => layer),
      nodes: doc.nodes,
    });
  });
}

test("Keys exposes the Mod+ modifier preference, persists it, applies it live, and Reset all restores Alt", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);

  const keys = await openKeys(page);
  const modifierRow = keys.locator('#shortcuts-list .shortcut-row[data-shortcut-id="modifier"]');
  await expect(modifierRow).toHaveCount(1);
  await expect(modifierRow).toHaveAttribute("data-modifier-row", "true");
  const select = modifierRow.locator(".shortcut-keys select[data-modifier-preference]");
  await expect(select).toHaveCount(1);
  expect(await select.evaluate((el) => el.tagName)).toBe("SELECT");
  await expect(select).toHaveClass(/shortcut-key-btn/);
  await expect(select).toHaveClass(/shortcut-modifier-select/);
  await expect(select).toHaveValue("Alt");
  await expect(select.locator("option")).toHaveText(["Alt / Option", "Control / Ctrl", "Meta / Cmd"]);
  await expect(modifierRow.locator(".shortcut-category")).toHaveText("Gesture");
  await expect(modifierRow.locator(".shortcut-title")).toHaveText("Mod+ modifier");
  await expect(modifierRow.locator(".shortcut-hint")).toContainText(/default Alt/i);
  await expect(modifierRow.locator(".shortcut-clear")).toHaveCount(0);
  await expect(modifierRow.locator(".shortcut-conflict")).toHaveCount(0);
  await expect(keys.locator(".shortcut-modifier-field")).toHaveCount(0);

  // Filtering/rebuilding the shortcut list keeps the modifier row/value, and
  // the modifier row matches category/title/hint/option text on its own.
  await page.locator("#shortcuts-search").fill("Pane +");
  await expect(keys.locator('.shortcut-row[data-shortcut-id="add-pane"]')).toHaveCount(1);
  await expect(keys.locator('.shortcut-row[data-shortcut-id="modifier"]')).toHaveCount(0);
  await page.locator("#shortcuts-search").fill("Meta / Cmd");
  await expect(keys.locator('.shortcut-row[data-shortcut-id="modifier"]')).toHaveCount(1);
  await expect(keys.locator(".shortcut-row")).toHaveCount(1);
  await expect(keys.locator(".shortcut-empty")).toHaveCount(0);
  await page.locator("#shortcuts-search").fill("no-such-command-zzz");
  await expect(keys.locator(".shortcut-empty")).toHaveCount(1);
  await page.locator("#shortcuts-search").fill("");
  await expect(keys.locator('.shortcut-row[data-shortcut-id="modifier"]')).toHaveCount(1);
  const selectAfterFilter = keys.locator(
    '#shortcuts-list .shortcut-row[data-shortcut-id="modifier"] select[data-modifier-preference]',
  );
  await expect(selectAfterFilter).toHaveValue("Alt");

  await selectAfterFilter.selectOption("Control");
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe("Control");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.modifierKey)).toBe("Control");
  // LayoutDoc/layoutJson stays pure; JSON export carries modifierKey + shortcuts.
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("modifier");
  const exported = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize())) as {
    modifierKey: string;
    shortcuts: Record<string, string[]>;
  };
  expect(exported.modifierKey).toBe("Control");
  expect(exported.shortcuts["add-pane"]).toEqual(["Alt+T"]);
  await expect(modifierRow.locator(".shortcut-hint")).toContainText(/default Alt/i);

  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);

  // Control now activates Mod+, while Alt no longer does.
  await focusInsideLayout(page);
  const model = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  await hoverWithModifier(page, model, "Alt");
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);
  await releaseModifier(page, "Alt");

  await hoverWithModifier(page, model, "Control");
  await expect(page.locator(".nl-mod-shield")).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await releaseModifier(page, "Control");
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);

  // Reload keeps the stored preference and applies it to the fresh mount.
  await page.reload();
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.modifierKey)).toBe("Control");
  const reopened = await openKeys(page);
  await expect(reopened.locator("[data-modifier-preference]")).toHaveValue("Control");

  // Reset all resets both shortcut overrides and the modifier preference.
  await reopened.locator("#shortcuts-reset").click();
  await expect(reopened.locator("[data-modifier-preference]")).toHaveValue("Alt");
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe("Alt");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.modifierKey)).toBe("Alt");
  await page.keyboard.press("Escape");

  await focusInsideLayout(page);
  await hoverWithModifier(page, model, "Alt");
  await expect(page.locator(".nl-mod-shield")).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await releaseModifier(page, "Alt");
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Alt hover/shield + wheel depth walks pane → nested pipe → root child → back, with boundary clamp", async ({
  page,
}) => {
  await open(page);
  await focusInsideLayout(page);
  const model = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  await hoverWithModifier(page, model);

  await expect(page.locator(".nl-mod-shield")).toHaveCount(1);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-mod-active", "true");
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);

  await page.mouse.wheel(0, -100);
  await expect(page.locator('.nl-pipe[data-node-id="editors"]')).toHaveClass(/is-mod-target/);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).not.toHaveClass(/is-mod-target/);

  await page.mouse.wheel(0, -100);
  await expect(page.locator('.nl-pipe[data-node-id="pipe-column"]')).toHaveClass(/is-mod-target/);

  // Root-level boundary stays on the direct child pipe (root never selected).
  await page.mouse.wheel(0, -100);
  await expect(page.locator('.nl-pipe[data-node-id="pipe-column"]')).toHaveClass(/is-mod-target/);
  await expect(page.locator('.nl-pipe[data-node-id="root"]')).not.toHaveClass(/is-mod-target/);

  await page.mouse.wheel(0, 100);
  await expect(page.locator('.nl-pipe[data-node-id="editors"]')).toHaveClass(/is-mod-target/);
  await page.mouse.wheel(0, 100);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  // Leaf boundary clamps on the pane.
  await page.mouse.wheel(0, 100);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);

  await releaseModifier(page);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-mod-active", "true");
});

test("Alt left drag from pane content moves the selected pane (not header-only), suppresses content click, and undoes once", async ({
  page,
}) => {
  await open(page);
  await focusInsideLayout(page);
  await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(
      '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-content',
    )!;
    const marker = { clicks: 0, focusins: 0 };
    (window as unknown as { __modContentMarker: typeof marker }).__modContentMarker = marker;
    content.addEventListener("click", () => marker.clicks++);
    content.addEventListener("focusin", () => marker.focusins++);
  });
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const sourcePoint = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  const targetBox = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  const dropPoint = {
    x: targetBox.x + targetBox.width / 2,
    y: targetBox.y + targetBox.height - 8,
  };

  await hoverWithModifier(page, sourcePoint);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await page.mouse.down();
  await page.mouse.move(sourcePoint.x + 18, sourcePoint.y + 10, { steps: 3 });
  await page.mouse.move(dropPoint.x, dropPoint.y, { steps: 14 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);
  await expect(page.locator(".nl-drag-ghost")).toContainText("inspect");
  await page.mouse.up();
  await releaseModifier(page);
  await page.waitForTimeout(120);

  expect(await parentPipeOf(page, "editor-inspect")).toBe("pipe-source");
  expect(await pipeChildren(page, "pipe-source")).toContain("editor-inspect");
  expect(await pipeChildren(page, "editors")).not.toContain("editor-inspect");
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore + 1);
  expect(await page.evaluate(() => (window as unknown as { __modContentMarker: unknown }).__modContentMarker)).toEqual({
    clicks: 0,
    focusins: 0,
  });
  expect(await page.evaluate(() => window.__niriDemo.doc().nodes["editor-inspect"] !== undefined)).toBe(true);

  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(() => parentPipeOf(page, "editor-inspect")).toBe("editors");
  expect(await pipeChildren(page, "editors")).toContain("editor-inspect");
  expect(await pipeChildren(page, "pipe-source")).not.toContain("editor-inspect");
});

test("Alt drag on a pipe target moves the whole pipe and restores via one undo", async ({ page }) => {
  await open(page);
  await focusInsideLayout(page);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const modelPoint = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  const targetPoint = await centerOf(page, '.nl-pane[data-pane-id="source"] .nl-pane-body');

  await hoverWithModifier(page, modelPoint);
  await page.mouse.wheel(0, -100);
  await expect(page.locator('.nl-pipe[data-node-id="editors"]')).toHaveClass(/is-mod-target/);
  await page.mouse.down();
  await page.mouse.move(modelPoint.x - 20, modelPoint.y - 10, { steps: 3 });
  await page.mouse.move(targetPoint.x, targetPoint.y, { steps: 14 });
  await expect(page.locator(".nl-drag-ghost")).toContainText("Editors");
  await page.mouse.up();
  await releaseModifier(page);
  await page.waitForTimeout(120);

  expect(await parentPipeOf(page, "editors")).toBe("pipe-source");
  expect(await pipeChildren(page, "pipe-source")).toContain("editors");
  expect(await pipeChildren(page, "pipe-column")).not.toContain("editors");
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore + 1);

  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(() => parentPipeOf(page, "editors")).toBe("pipe-column");
  expect(await pipeChildren(page, "pipe-column")).toContain("editors");
  expect(await pipeChildren(page, "pipe-source")).not.toContain("editors");
});

test("Alt right drag relatively resizes size/crossSize, commits once, suppresses contextmenu and undoes", async ({
  page,
}) => {
  await open(page);
  await focusInsideLayout(page);
  await page.evaluate(() => {
    const events: boolean[] = [];
    (window as unknown as { __modContextMenu: boolean[] }).__modContextMenu = events;
    document.querySelector(".nl-root")!.addEventListener(
      "contextmenu",
      (event) => {
        events.push(event.defaultPrevented);
      },
      true,
    );
  });
  const start = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const box = demo.handle.layout.geometry.byId.get("editor-inspect")!;
    const parent = demo.handle.layout.geometry.byId.get(box.parentId!)!;
    return {
      width: box.width,
      height: box.height,
      parentInnerWidth: parent.inner.width,
      entries: demo.history.entries.length,
    };
  });
  const point = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  await hoverWithModifier(page, point);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(point.x - 40, point.y + 60, { steps: 10 });
  await expect(page.locator(".nl-root")).toHaveClass(/is-resizing/);
  await page.mouse.up({ button: "right" });
  await releaseModifier(page);
  await page.waitForTimeout(160);

  const after = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const node = demo.doc().nodes["editor-inspect"];
    return {
      node: node as { size?: unknown; crossSize?: unknown },
      entries: demo.history.entries.length,
      contextMenu: (window as unknown as { __modContextMenu: boolean[] }).__modContextMenu,
      command: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  const expectedSize = Math.round(start.height + 60);
  const expectedCross = Math.min(
    Math.round(start.width - 40),
    Math.round(start.parentInnerWidth),
  );
  expect(typeof after.node.size).toBe("number");
  expect(typeof after.node.crossSize).toBe("number");
  expect(Math.abs((after.node.size as number) - expectedSize)).toBeLessThanOrEqual(4);
  expect(Math.abs((after.node.crossSize as number) - expectedCross)).toBeLessThanOrEqual(4);
  expect(after.node.size as number).toBeGreaterThan(start.height + 40);
  expect(after.node.crossSize as number).toBeLessThan(start.width - 20);
  expect(after.entries).toBe(start.entries + 1);
  expect(after.command).toContain("resize-nodes");
  expect(after.contextMenu.every(Boolean)).toBe(true);

  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes["editor-inspect"] as
          | { size?: unknown; crossSize?: unknown }
          | undefined;
        return { size: node?.size ?? null, crossSize: node?.crossSize ?? null };
      }),
    )
    .toEqual({ size: null, crossSize: null });
});

test("inputExclusive gates Mod+ hover/wheel/drag/resize; exiting restores it", async ({ page }) => {
  await open(page);
  await focusInsideLayout(page);
  const before = await structuralSnapshot(page);
  const point = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  const targetBox = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  const dropPoint = {
    x: targetBox.x + targetBox.width / 2,
    y: targetBox.y + targetBox.height - 8,
  };

  await page.evaluate(() => window.__niriDemo.handle.controls.setInputExclusive(true));
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  await hoverWithModifier(page, point);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-mod-active", "true");
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, 100);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);

  await page.mouse.down();
  await page.mouse.move(dropPoint.x, dropPoint.y, { steps: 10 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await page.mouse.down({ button: "right" });
  await page.mouse.move(point.x - 30, point.y + 40, { steps: 8 });
  await page.mouse.up({ button: "right" });
  await releaseModifier(page);
  expect(await structuralSnapshot(page)).toBe(before);

  await page.evaluate(() => window.__niriDemo.handle.controls.setInputExclusive(false));
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive", "true");
  // Native browser selection/scrolling may have moved a pipe while input was
  // exclusive; reset scroll so the hover target is deterministic.
  await page.evaluate(() => {
    for (const scroller of document.querySelectorAll<HTMLElement>(".nl-pipe-body")) {
      scroller.scrollLeft = 0;
      scroller.scrollTop = 0;
    }
  });
  // Re-focus the layout and let any camera/transform transition settle so the
  // hover target stays under the pointer during the modifier gesture.
  await focusInsideLayout(page);
  await page.waitForTimeout(300);
  await expect
    .poll(async () => {
      const point = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
      return page.evaluate(
        ({ x, y }) =>
          document.elementFromPoint(x, y)?.closest<HTMLElement>(".nl-pane")?.dataset.paneId ?? null,
        point,
      );
    })
    .toBe("editor-inspect");
  const enabledPoint = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  await page.mouse.move(enabledPoint.x, enabledPoint.y);
  await page.waitForTimeout(60);
  await hoverWithModifier(page, enabledPoint);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(1);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await page.mouse.wheel(0, -100);
  await expect(page.locator('.nl-pipe[data-node-id="editors"]')).toHaveClass(/is-mod-target/);
  await releaseModifier(page);
});

test("doc dragBackend=native still forces pointer Mod+ drag without native-drag state", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  await page.evaluate(() => window.__niriDemo.setDragBackend("native"));
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.handle.controls.dragBackend))
    .toBe("native");

  await focusInsideLayout(page);
  const sourcePoint = await centerOf(page, '.nl-pane[data-pane-id="editor-inspect"] .nl-pane-body');
  const targetBox = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  const dropPoint = {
    x: targetBox.x + targetBox.width / 2,
    y: targetBox.y + targetBox.height - 8,
  };
  await hoverWithModifier(page, sourcePoint);
  await expect(page.locator('.nl-pane[data-pane-id="editor-inspect"]')).toHaveClass(/is-mod-target/);
  await page.mouse.down();
  await page.mouse.move(sourcePoint.x + 16, sourcePoint.y + 8, { steps: 3 });
  await page.mouse.move(dropPoint.x, dropPoint.y, { steps: 12 });
  await expect(page.locator(".nl-root")).not.toHaveClass(/is-native-dragging/);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);
  await page.mouse.up();
  await releaseModifier(page);
  await page.waitForTimeout(120);
  expect(await parentPipeOf(page, "editor-inspect")).toBe("pipe-source");
  expect(errors).toEqual([]);
});

test("Mod+ stays inert over the settings panel inputs", async ({ page }) => {
  await open(page);
  const keys = await openKeys(page);
  const before = await page.evaluate(() => window.__niriDemo.layoutJson());
  const search = keys.locator("#shortcuts-search");
  const box = (await search.boundingBox())!;
  await search.focus();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 2);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-mod-active", "true");
  await page.mouse.wheel(0, 120);
  await expect(page.locator(".is-mod-target")).toHaveCount(0);
  await page.keyboard.up("Alt");
  const select = keys.locator("[data-modifier-preference]");
  await select.focus();
  await page.keyboard.down("Alt");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -120);
  await expect(page.locator(".nl-mod-shield")).toHaveCount(0);
  await page.keyboard.up("Alt");
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(before);
});

test("window pop-out reads the modifier preference and live-syncs on storage changes", async ({
  page,
}) => {
  await open(page);
  const keys = await openKeys(page);
  await keys.locator("[data-modifier-preference]").selectOption("Control");
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);

  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await popup.waitForTimeout(220);
  await popup.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').click({
    position: { x: 24, y: 18 },
  });
  const box = (await popup.locator('.nl-pane[data-pane-id="graph"] .nl-pane-body').boundingBox())!;
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Pop-out mounted with the stored Control preference.
  await popup.mouse.move(point.x, point.y);
  await popup.keyboard.down("Control");
  await popup.mouse.move(point.x + 2, point.y + 2);
  await expect(popup.locator(".nl-mod-shield")).toHaveCount(1);
  await popup.keyboard.up("Control");
  await expect(popup.locator(".nl-mod-shield")).toHaveCount(0);
  await popup.keyboard.down("Alt");
  await popup.mouse.move(point.x + 1, point.y + 1);
  await expect(popup.locator(".nl-mod-shield")).toHaveCount(0);
  await popup.keyboard.up("Alt");

  // Changing the preference in the main Keys panel updates the open popup via storage event.
  await page.keyboard.press("Alt+/");
  const mainKeys = page.locator('.nl-pipe-settings [data-settings-panel="keys"]');
  await expect(mainKeys).toBeVisible();
  await mainKeys.locator("[data-modifier-preference]").selectOption("Alt");
  await expect
    .poll(() => popup.evaluate(() => localStorage.getItem("niri-layout-demo/modifier")))
    .toBe("Alt");
  await popup.waitForTimeout(160);

  await popup.mouse.move(point.x, point.y);
  await popup.keyboard.down("Control");
  await popup.mouse.move(point.x + 2, point.y + 2);
  await expect(popup.locator(".nl-mod-shield")).toHaveCount(0);
  await popup.keyboard.up("Control");
  await popup.keyboard.down("Alt");
  await popup.mouse.move(point.x + 1, point.y + 1);
  await expect(popup.locator(".nl-mod-shield")).toHaveCount(1);
  await popup.keyboard.up("Alt");
  await popup.close();
});
