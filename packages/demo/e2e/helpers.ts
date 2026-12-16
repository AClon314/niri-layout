import { expect, type Page } from "@playwright/test";

/** Clear the active niri root through the root manager tab's Close all action. */
export async function clearLayout(page: Page): Promise<void> {
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const label = root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label");
  const manager = root.locator(":scope > .nl-pipe-manager");
  if ((await manager.count()) === 0) await label.click();
  await expect(manager).toBeVisible();
  await manager.locator('[data-manager-action="close-all"]').click();
  await page.waitForTimeout(80);
  if ((await manager.count()) > 0) {
    await label.click();
    await page.waitForTimeout(80);
  }
}

/** Open the active root pipe's manager panel and click a host-injected action. */
export async function clickRootManagerHostAction(page: Page, action: string): Promise<void> {
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const label = root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label");
  const manager = root.locator(":scope > .nl-pipe-manager");
  if ((await manager.count()) === 0) await label.click();
  await expect(manager).toBeVisible();
  await manager.locator(`[data-host-manager-action="${action}"]`).click();
}

/** Replace the whole CodeMirror shell buffer, waiting for the lazy editor. */
export async function replaceShellCode(
  page: Page,
  shellPane: import("@playwright/test").Locator,
  code: string,
): Promise<void> {
  const editor = shellPane.locator(".nl-shell-editor .cm-content");
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code);
}

/** Read the current CodeMirror shell buffer text (for debugging/assertions). */
export async function shellCodeText(
  shellPane: import("@playwright/test").Locator,
): Promise<string> {
  return shellPane.locator(".nl-shell-editor .cm-content").evaluate((node) => node.textContent ?? "");
}
