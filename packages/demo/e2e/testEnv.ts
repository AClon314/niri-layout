/**
 * Browser environment fixtures shared by Playwright config, manual contexts
 * and drag-backend default tests.
 *
 * The Chromium project defaults to Android Chrome so the existing pointer
 * regression suite keeps its pointer backend; desktop/native and mobile
 * Firefox scenarios create contexts with explicit user agents.
 */
export const ANDROID_CHROME_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

export const ANDROID_FIREFOX_USER_AGENT =
  "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0";

export const DESKTOP_CHROME_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export const DESKTOP_FIREFOX_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0";

/**
 * Legacy localStorage key for the removed runtime drag-backend preference.
 * `dragBackend` now lives in `LayoutDoc`; tests assert this key stays unused.
 */
export const LEGACY_DRAG_BACKEND_STORAGE_KEY = "niri-layout-demo/dragBackend";

/** Main demo LayoutDoc storage key (schema v0.1.0). */
export const DEMO_LAYOUT_STORAGE_KEY = "niri-layout-demo/v0.1.0";

/** Expected Chromium mobile DnD issue and new-bug form URLs. */
export const CHROMIUM_MOBILE_DND_BUG_URL = "https://issues.chromium.org/issues/363930156";
export const CHROMIUM_MOBILE_DND_BUG_FORM_URL =
  "https://issues.chromium.org/issues/new?component=1363614&template=0";
