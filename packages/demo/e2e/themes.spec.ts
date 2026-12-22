import { expect, test, type Page } from "@playwright/test";

/**
 * Three themes:
 * - night: OLED pure black surfaces
 * - day: ink-screen pure white / ink black
 * - warm: pale yellow eye-care
 * Default mode is auto (follows prefers-color-scheme between night and day).
 */

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(300);
}

async function themeState(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector(".nl-root") as HTMLElement;
    const pane = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const css = (element: Element, prop: string) => getComputedStyle(element).getPropertyValue(prop);
    return {
      htmlTheme: document.documentElement.dataset.theme,
      htmlMode: document.documentElement.dataset.themeMode,
      rootTheme: root.dataset.theme,
      rootMode: root.dataset.themeMode,
      rootBg: getComputedStyle(root).backgroundColor,
      rootFg: getComputedStyle(root).color,
      paneBg: getComputedStyle(pane).backgroundColor,
      paneBorder: getComputedStyle(pane).borderColor,
      button: document.querySelector('.actions button[data-action="theme"]')?.textContent ?? "",
      accent: css(root, "--layout-accent").trim(),
      uiTheme: window.__niriDemo.doc().ui?.theme ?? null,
      legacyStored: window.localStorage.getItem("niri-layout-demo/theme"),
    };
  });
}

test("default auto switches between Day ink and Night OLED with prefers-color-scheme", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  let state = await themeState(page);
  expect(state.htmlTheme).toBe("day");
  expect(state.htmlMode).toBe("auto");
  expect(state.rootTheme).toBe("day");
  expect(state.rootMode).toBe("auto");
  expect(state.rootBg).toBe("oklch(1 0 0)");
  expect(state.paneBg).toBe("oklch(1 0 0)");
  expect(state.rootFg).toBe("oklch(0.1776 0 0)");
  expect(state.button).toBe("Theme: Auto · Day");
  expect(state.uiTheme).toBeNull();
  expect(state.legacyStored).toBeNull();

  // Live media change flips auto to night without reloading.
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(async () => (await themeState(page)).rootTheme).toBe("night");
  state = await themeState(page);
  expect(state.htmlTheme).toBe("night");
  expect(state.rootMode).toBe("auto");
  expect(state.rootBg).toBe("oklch(0 0 0)");
  expect(state.paneBg).toBe("oklch(0 0 0)");
  expect(state.rootFg).toBe("oklch(0.9687 0.0051 247.88)");
  expect(state.button).toBe("Theme: Auto · Night");

  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(async () => (await themeState(page)).rootTheme).toBe("day");
});

test("theme button cycles Day ink / Night OLED / Warm eye-care and persists explicitly", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  const button = page.locator('.actions button[data-action="theme"]');
  await expect(button).toHaveText("Theme: Auto · Day");

  // auto → day ink
  await button.click();
  await expect(button).toHaveText("Theme: Day ink");
  let state = await themeState(page);
  expect(state.rootMode).toBe("day");
  expect(state.rootTheme).toBe("day");
  expect(state.rootBg).toBe("oklch(1 0 0)");
  expect(state.uiTheme).toBe("day");
  expect(state.legacyStored).toBeNull();

  // day → night OLED
  await button.click();
  await expect(button).toHaveText("Theme: Night OLED");
  state = await themeState(page);
  expect(state.rootMode).toBe("night");
  expect(state.rootTheme).toBe("night");
  expect(state.rootBg).toBe("oklch(0 0 0)");
  expect(state.paneBg).toBe("oklch(0 0 0)");
  await expect.poll(async () => (await themeState(page)).paneBorder).toBe("oklch(0.2686 0 0)");
  expect(state.accent).toBe("oklch(0.7478 0.1357 248.99)");
  expect(state.uiTheme).toBe("night");
  expect(state.legacyStored).toBeNull();

  // night → warm eye-care
  await button.click();
  await expect(button).toHaveText("Theme: Warm");
  state = await themeState(page);
  expect(state.rootMode).toBe("warm");
  expect(state.rootTheme).toBe("warm");
  expect(state.rootBg).toBe("oklch(0.947 0.0278 88.75)");
  expect(state.paneBg).toBe("oklch(0.971 0.0196 87.51)");
  await expect.poll(async () => (await themeState(page)).paneBorder).toBe("oklch(0.8373 0.0489 85.77)");
  expect(state.rootFg).toBe("oklch(0.3246 0.0302 85.53)");
  expect(state.accent).toBe("oklch(0.5516 0.1068 68.89)");
  expect(state.uiTheme).toBe("warm");
  expect(state.legacyStored).toBeNull();

  // Explicit warm survives reload even when the page is light/dark.
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await page.waitForSelector(".nl-pane");
  await page.waitForTimeout(300);
  state = await themeState(page);
  expect(state.rootTheme).toBe("warm");
  expect(state.rootMode).toBe("warm");
  expect(state.uiTheme).toBe("warm");
  expect(state.rootBg).toBe("oklch(0.947 0.0278 88.75)");

  // warm → auto (now follows the dark media emulation)
  await button.click();
  await expect(button).toHaveText("Theme: Auto · Night");
  state = await themeState(page);
  expect(state.rootMode).toBe("auto");
  expect(state.rootTheme).toBe("night");
  expect(state.rootBg).toBe("oklch(0 0 0)");
  expect(state.uiTheme).toBeNull();
  expect(state.legacyStored).toBeNull();
});

test("theme shortcut is unassigned by default; toolbar button cycles all modes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  await page.keyboard.press("Alt+y");
  await expect(page.locator('.actions button[data-action="theme"]')).toHaveText("Theme: Auto · Day");
  const button = page.locator('.actions button[data-action="theme"]');
  await button.click();
  await expect(button).toHaveText("Theme: Day ink");
  await button.click();
  await expect(button).toHaveText("Theme: Night OLED");
  await button.click();
  await expect(button).toHaveText("Theme: Warm");
  await button.click();
  await expect(button).toHaveText("Theme: Auto · Day");
});
