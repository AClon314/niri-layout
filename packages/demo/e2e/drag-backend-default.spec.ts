import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  ANDROID_CHROME_USER_AGENT,
  ANDROID_FIREFOX_USER_AGENT,
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  DEMO_LAYOUT_STORAGE_KEY,
  DESKTOP_CHROME_USER_AGENT,
  LEGACY_DRAG_BACKEND_STORAGE_KEY as LEGACY_KEY,
} from "./testEnv.ts";

async function newContext(browser: Browser, userAgent: string): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    userAgent,
  });
}

async function waitForLayout(page: Page): Promise<void> {
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(220);
}

async function openPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto("/");
  await waitForLayout(page);
  return page;
}

async function buttonTitle(page: Page): Promise<string> {
  return (await page.locator('#actions button[data-action="drag-backend"]').getAttribute("title")) ?? "";
}

async function buttonAria(page: Page): Promise<string> {
  return (
    (await page.locator('#actions button[data-action="drag-backend"]').getAttribute("aria-label")) ?? ""
  );
}

/** Read the persisted LayoutDoc root pipe dragBackend trait: "absent" means auto. */
async function storedDragBackend(page: Page): Promise<string> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return "missing";
    try {
      const parsed = JSON.parse(raw) as {
        activeLayerId?: string;
        layers?: Array<{ id: string; rootId: string }>;
        nodes?: Record<string, { dragBackend?: unknown }>;
      };
      const layer =
        parsed.layers?.find((entry) => entry.id === parsed.activeLayerId) ??
        parsed.layers?.[parsed.layers.length - 1];
      const root = layer ? parsed.nodes?.[layer.rootId] : undefined;
      return typeof root?.dragBackend === "string" ? root.dragBackend : "absent";
    } catch {
      return "invalid";
    }
  }, DEMO_LAYOUT_STORAGE_KEY);
}

async function expectLegacyKeyUnused(page: Page): Promise<void> {
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
}

test("desktop Chrome defaults to auto → native and marks draggable sources", async ({ browser }) => {
  const context = await newContext(browser, DESKTOP_CHROME_USER_AGENT);
  try {
    const page = await openPage(context);
    const button = page.locator('#actions button[data-action="drag-backend"]');

    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toHaveAttribute("data-drag-backend", "native");
    await expect(button).toHaveAttribute("aria-label", /Drag engine: Auto \(Native DnD\)/);
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator(".nl-pane-header").first()).toHaveAttribute("draggable", "true");
    await expect(page.locator(".nl-pipe-strip-tab").first()).toHaveAttribute("draggable", "true");

    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
    expect(await page.evaluate(() => window.__niriDemo.serialize())).not.toContain("dragBackend");
    await expectLegacyKeyUnused(page);

    const title = await buttonTitle(page);
    expect(title).toContain("Switch drag engine");
    expect(title).not.toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(title).not.toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
  } finally {
    await context.close();
  }
});

test("Android Chrome defaults to auto → pointer and shows Chromium issue + bug form links", async ({
  browser,
}) => {
  const context = await newContext(browser, ANDROID_CHROME_USER_AGENT);
  try {
    const page = await openPage(context);
    const button = page.locator('#actions button[data-action="drag-backend"]');

    await expect(button).toHaveText("Drag: Auto (Pointer)");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(button).toHaveAttribute("data-drag-backend", "pointer");
    await expect(button).toHaveAttribute("aria-label", /Drag engine: Auto \(Pointer\)/);
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    await expect(page.locator(".nl-pane-header").first()).not.toHaveAttribute("draggable", "true");

    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
    await expectLegacyKeyUnused(page);

    const title = await buttonTitle(page);
    expect(title).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(title).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
    expect(title).toContain("363930156");
    const aria = await buttonAria(page);
    expect(aria).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(aria).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);

    // Locale refresh re-renders label/title/aria with the same issue/form links.
    await page.locator("#locale-select").selectOption("zh_CN");
    await expect(button).toHaveText("拖拽：自动（指针事件）");
    await expect(button).toHaveAttribute("aria-label", /当前拖拽方式：自动（指针事件）/);
    const zhTitle = await buttonTitle(page);
    expect(zhTitle).toContain("移动端 Chromium");
    expect(zhTitle).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(zhTitle).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
    const zhAria = await buttonAria(page);
    expect(zhAria).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(zhAria).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
  } finally {
    await context.close();
  }
});

test("Android Firefox defaults to auto → native without the Chromium-mobile notice", async ({
  browser,
}) => {
  const context = await newContext(browser, ANDROID_FIREFOX_USER_AGENT);
  try {
    const page = await openPage(context);
    const button = page.locator('#actions button[data-action="drag-backend"]');

    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator(".nl-pane-header").first()).toHaveAttribute("draggable", "true");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    await expectLegacyKeyUnused(page);

    const title = await buttonTitle(page);
    expect(title).not.toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(title).not.toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
    const aria = await buttonAria(page);
    expect(aria).not.toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(aria).not.toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
  } finally {
    await context.close();
  }
});

test("toolbar cycles auto → pointer → native → auto, writes doc/JSON, is undoable and persists across reload", async ({
  browser,
}) => {
  const context = await newContext(browser, DESKTOP_CHROME_USER_AGENT);
  try {
    const page = await openPage(context);
    const button = page.locator('#actions button[data-action="drag-backend"]');

    // auto (environment default native)
    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();

    // auto → pointer: explicit doc field, root attr, button state, JSON/export.
    const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
    await button.click();
    await expect(button).toHaveText("Drag: Pointer");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(button).toHaveAttribute("aria-label", /Drag engine: Pointer/);
    await expect(button).toHaveAttribute("data-drag-backend", "pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    await expect(page.locator("#status-command")).toContainText("drag-backend · pointer");
    await expect(page.locator("#chip")).toContainText("Drag engine: Pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
    expect(await page.evaluate(() => JSON.parse(window.__niriDemo.layoutJson()).nodes.root.dragBackend)).toBe(
      "pointer",
    );
    expect(await page.evaluate(() => JSON.parse(window.__niriDemo.serialize()).nodes.root.dragBackend)).toBe(
      "pointer",
    );
    expect(
      await page.evaluate(() => "dragBackend" in (window.__niriDemo.doc().ui ?? {})),
    ).toBe(false);
    expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
      entriesBefore + 1,
    );
    await expectLegacyKeyUnused(page);

    // One undo returns to auto (field removed, environment default restored).
    await page.locator('#actions button[data-action="undo"]').click();
    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
    await page.locator('#actions button[data-action="redo"]').click();
    await expect(button).toHaveText("Drag: Pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");

    // LayoutDoc storage persists the explicit pointer field (not the legacy key).
    await expect.poll(() => storedDragBackend(page)).toBe("pointer");
    await expectLegacyKeyUnused(page);
    await page.reload();
    await waitForLayout(page);
    await expect(button).toHaveText("Drag: Pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("native");
    expect(await page.evaluate(() => JSON.parse(window.__niriDemo.layoutJson()).nodes.root.dragBackend)).toBe(
      "pointer",
    );
    await expectLegacyKeyUnused(page);

    // pointer → native: explicit native doc field in layout + export JSON.
    await button.click();
    await expect(button).toHaveText("Drag: Native DnD");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toHaveAttribute("aria-label", /Drag engine: Native DnD/);
    await expect(button).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator("#status-command")).toContainText("drag-backend · native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
    expect(await page.evaluate(() => JSON.parse(window.__niriDemo.layoutJson()).nodes.root.dragBackend)).toBe(
      "native",
    );
    expect(await page.evaluate(() => JSON.parse(window.__niriDemo.serialize()).nodes.root.dragBackend)).toBe(
      "native",
    );

    // native → auto: clears the field and resolves back to the environment default.
    await button.click();
    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator("#status-command")).toContainText("drag-backend · auto");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
    expect(await page.evaluate(() => window.__niriDemo.serialize())).not.toContain("dragBackend");
    await expect.poll(() => storedDragBackend(page)).toBe("absent");
    await expectLegacyKeyUnused(page);

    await page.reload();
    await waitForLayout(page);
    await expect(button).toHaveText("Drag: Auto (Native DnD)");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("native");
    await expectLegacyKeyUnused(page);
  } finally {
    await context.close();
  }
});

test("Android Chrome explicit native overrides pointer default, persists across reload and clears back to auto", async ({
  browser,
}) => {
  const context = await newContext(browser, ANDROID_CHROME_USER_AGENT);
  try {
    const page = await openPage(context);
    const button = page.locator('#actions button[data-action="drag-backend"]');

    // auto → pointer (explicit pointer also resolves pointer)
    await button.click();
    await expect(button).toHaveText("Drag: Pointer");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");

    // pointer → native overrides the Chromium-mobile environment default.
    await button.click();
    await expect(button).toHaveText("Drag: Native DnD");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(button).toHaveAttribute("aria-label", /Drag engine: Native DnD/);
    await expect(button).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(page.locator(".nl-pane-header").first()).toHaveAttribute("draggable", "true");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("pointer");
    // Chromium mobile tooltip/aria keep the issue + bug form links regardless of preference.
    const title = await buttonTitle(page);
    expect(title).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(title).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
    const aria = await buttonAria(page);
    expect(aria).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    expect(aria).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
    await expectLegacyKeyUnused(page);

    await expect.poll(() => storedDragBackend(page)).toBe("native");
    await page.reload();
    await waitForLayout(page);
    await expect(button).toHaveText("Drag: Native DnD");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("native");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendDefault())).toBe("pointer");
    await expectLegacyKeyUnused(page);

    // native → auto clears the field and falls back to pointer in this environment.
    await button.click();
    await expect(button).toHaveText("Drag: Auto (Pointer)");
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await expect(button).toHaveAttribute("data-drag-backend", "pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    await expect(page.locator(".nl-pane-header").first()).not.toHaveAttribute("draggable", "true");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
    expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
    expect(await buttonTitle(page)).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
    await expect.poll(() => storedDragBackend(page)).toBe("absent");
    await expectLegacyKeyUnused(page);

    await page.reload();
    await waitForLayout(page);
    await expect(button).toHaveText("Drag: Auto (Pointer)");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
    expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
  } finally {
    await context.close();
  }
});

test("tabs keep independent dragBackend doc fields and never use localStorage storage events", async ({
  browser,
}) => {
  const context = await newContext(browser, DESKTOP_CHROME_USER_AGENT);
  try {
    const page = await openPage(context);
    const second = await openPage(context);
    const mainButton = page.locator('#actions button[data-action="drag-backend"]');
    const secondButton = second.locator('#actions button[data-action="drag-backend"]');

    // Both start from their own auto (desktop native) doc.
    await expect(mainButton).toHaveText("Drag: Auto (Native DnD)");
    await expect(secondButton).toHaveText("Drag: Auto (Native DnD)");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    await expect(second.locator("#layout")).toHaveAttribute("data-drag-backend", "native");

    // Tab 1 switches to explicit pointer; tab 2's independent doc stays auto/native.
    await mainButton.click();
    await expect(mainButton).toHaveText("Drag: Pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
    await expect(secondButton).toHaveText("Drag: Auto (Native DnD)");
    await expect(second.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await second.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
    await expectLegacyKeyUnused(page);
    await expectLegacyKeyUnused(second);

    // Tab 2 switches to explicit native; tab 1 remains on its pointer doc.
    await secondButton.click(); // auto → pointer
    await secondButton.click(); // pointer → native
    await expect(secondButton).toHaveText("Drag: Native DnD");
    await expect(second.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
    expect(await second.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
    await expect(mainButton).toHaveText("Drag: Pointer");
    await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
    expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
    await page.waitForTimeout(260);
    await expectLegacyKeyUnused(page);
    await expectLegacyKeyUnused(second);
  } finally {
    await context.close();
  }
});
