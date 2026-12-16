/**
 * Locate a usable Chromium for Playwright on any OS.
 *
 * Playwright pins one browser revision per release, so a machine that already
 * has a different Chromium in the Playwright cache fails before a single test
 * runs. This resolves, in order:
 *
 * 1. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` (explicit override)
 * 2. the platform default Playwright cache, newest revision first
 *    - linux:   `$XDG_CACHE_HOME|~/.cache/ms-playwright`
 *    - macOS:   `~/Library/Caches/ms-playwright`
 *    - windows: `%LOCALAPPDATA%\ms-playwright`
 *    - any:     `$PLAYWRIGHT_BROWSERS_PATH` when set to a path
 * 3. `undefined` → let Playwright resolve its own pinned build
 *
 * `PLAYWRIGHT_BROWSERS_PATH=0` means "browsers live next to the package", which
 * this helper intentionally does not second-guess.
 */
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const BROWSER_LAYOUTS = [
  "chrome-linux64/chrome",
  "chrome-linux/chrome",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
  "chrome-win/chrome.exe",
  "chrome-win64/chrome.exe",
];

export function playwrightCacheRoots(): string[] {
  const roots: string[] = [];
  const configured = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (configured && configured !== "0") roots.push(configured);
  if (configured === "0") return roots;

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
    roots.push(join(localAppData, "ms-playwright"));
  } else if (process.platform === "darwin") {
    roots.push(join(homedir(), "Library", "Caches", "ms-playwright"));
  }
  const xdg = process.env.XDG_CACHE_HOME;
  if (xdg) roots.push(join(xdg, "ms-playwright"));
  roots.push(join(homedir(), ".cache", "ms-playwright"));
  return [...new Set(roots)];
}

export function resolveChromiumExecutable(): string | undefined {
  const override = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  if (override && existsSync(override)) return override;

  for (const root of playwrightCacheRoots()) {
    if (!existsSync(root)) continue;
    const revisions = readdirSync(root)
      .filter((name) => name.startsWith("chromium-"))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .reverse();
    for (const revision of revisions) {
      for (const layout of BROWSER_LAYOUTS) {
        const candidate = join(root, revision, layout);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}
