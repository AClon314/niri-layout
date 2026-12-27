import { expect, type Page } from "@playwright/test";
import { DESKTOP_CHROME_USER_AGENT } from "./testEnv.ts";

/** Clear the active niri root through the root settings tab's Close all action. */
export async function clearLayout(page: Page): Promise<void> {
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const label = root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label");
  const settings = root.locator(":scope > .nl-pipe-settings");
  if ((await settings.count()) === 0) await label.click();
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-action="close-all"]').click();
  await page.waitForTimeout(80);
  if ((await settings.count()) > 0) {
    await label.click();
    await page.waitForTimeout(80);
  }
}

/** Open the active root pipe's settings panel and click a host-injected action. */
export async function clickRootSettingsHostAction(page: Page, action: string): Promise<void> {
  const root = page.locator(".nl-layer.is-active .nl-pipe.is-root").first();
  const label = root.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label");
  const settings = root.locator(":scope > .nl-pipe-settings");
  if ((await settings.count()) === 0) await label.click();
  await expect(settings).toBeVisible();
  await settings.locator(`[data-host-settings-action="${action}"]`).click();
}

/** Replace the whole CodeMirror shell buffer, waiting for the lazy editor. */
export async function replaceShellCode(
  page: Page,
  shellPane: import("@playwright/test").Locator,
  code: string,
): Promise<void> {
  const editor = shellPane.locator(".nl-shell-editor .cm-content");
  await expect(editor).toBeVisible();
  await editor.focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.insertText(code);
}

/** Read the current CodeMirror shell buffer text (for debugging/assertions). */
export async function shellCodeText(
  shellPane: import("@playwright/test").Locator,
): Promise<string> {
  return shellPane.locator(".nl-shell-editor .cm-content").evaluate((node) => {
    const clone = node.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(".nl-shell-inline-output").forEach((el) => el.remove());
    return clone.textContent ?? "";
  });
}

/** Set the document's drag-out pop-out mode through the public command. */
export async function setPopoutMode(
  page: Page,
  mode: "none" | "auto" | "pip" | "window" | "tab",
): Promise<void> {
  await page.evaluate((popout) => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-out-popout", popout });
    demo.handle.layout.update(demo.history.doc);
  }, mode);
}

/**
 * CodeMirror enables Chrome-Android keyboard workarounds (delaying/ignoring
 * Enter and Backspace) whenever `navigator.userAgent` contains `Android`.
 * Existing tests run under the project's Android Chrome UA to exercise the
 * pointer backend; call this after boot (before the lazy CodeMirror import) in
 * specs that exercise desktop CodeMirror keyboard shortcuts.
 */
export async function useDesktopCodeMirrorKeys(page: Page): Promise<void> {
  await page.evaluate((userAgent) => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => userAgent,
    });
  }, DESKTOP_CHROME_USER_AGENT);
}
