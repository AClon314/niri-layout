import { describe, expect, test } from "bun:test";
import { applyCommand, createLayout } from "@niri-layout/core";
import {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  isChromiumMobileEnvironment,
  isMobileEnvironment,
  normalizeDragBackend,
  resolveEffectiveDragOutPopout,
  selectDragBackendForEnvironment,
  selectPopoutForEnvironment,
  type DragBackendEnvironmentSource,
} from "../src/index.ts";

const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const DESKTOP_EDGE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0";
const DESKTOP_FIREFOX_UA =
  "Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0";
const DESKTOP_SAFARI_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const ANDROID_WEBVIEW_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36";
const ANDROID_EDGE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 EdgA/124.0.0.0";
const ANDROID_SAMSUNG_UA =
  "Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 SamsungBrowser/25.0";
const ANDROID_BRAVE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 Brave/1.65";
const ANDROID_FIREFOX_UA =
  "Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0";
const IPHONE_CHROME_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1";
const IPAD_CHROME_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1";
const IPAD_FIREFOX_UA =
  "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/125.0 Mobile/15E148 Safari/605.1.15";

function source(
  userAgent: string,
  extra: Partial<DragBackendEnvironmentSource> = {},
): DragBackendEnvironmentSource {
  return { userAgent, ...extra };
}

describe("drag backend environment selection", () => {
  test("exports the Chromium issue tracker and new-bug form URLs", () => {
    expect(CHROMIUM_MOBILE_DND_BUG_URL).toBe("https://issues.chromium.org/issues/363930156");
    expect(CHROMIUM_MOBILE_DND_BUG_FORM_URL).toBe(
      "https://issues.chromium.org/issues/new?component=1363614&template=0",
    );
  });

  test("desktop Chromium-family and other desktop browsers default to native", () => {
    for (const userAgent of [DESKTOP_CHROME_UA, DESKTOP_EDGE_UA, DESKTOP_FIREFOX_UA, DESKTOP_SAFARI_UA]) {
      expect(isChromiumMobileEnvironment(source(userAgent))).toBe(false);
      expect(selectDragBackendForEnvironment(source(userAgent))).toBe("native");
    }
    expect(selectDragBackendForEnvironment(source(DESKTOP_CHROME_UA, { platform: "Linux x86_64" }))).toBe(
      "native",
    );
  });

  test("mobile Chromium-family browsers default to pointer", () => {
    for (const userAgent of [
      ANDROID_CHROME_UA,
      ANDROID_WEBVIEW_UA,
      ANDROID_EDGE_UA,
      ANDROID_SAMSUNG_UA,
      ANDROID_BRAVE_UA,
      IPHONE_CHROME_UA,
      IPAD_CHROME_UA,
    ]) {
      expect(isChromiumMobileEnvironment(source(userAgent))).toBe(true);
      expect(selectDragBackendForEnvironment(source(userAgent))).toBe("pointer");
    }
    expect(
      selectDragBackendForEnvironment(
        source(ANDROID_CHROME_UA, { userAgentData: { mobile: true } }),
      ),
    ).toBe("pointer");
  });

  test("mobile Firefox (Android/iOS) defaults to native", () => {
    for (const userAgent of [ANDROID_FIREFOX_UA, IPAD_FIREFOX_UA]) {
      expect(isChromiumMobileEnvironment(source(userAgent))).toBe(false);
      expect(selectDragBackendForEnvironment(source(userAgent))).toBe("native");
    }
  });

  test("iPad desktop-mode touch detection only applies to Chromium family", () => {
    expect(
      isChromiumMobileEnvironment(
        source(DESKTOP_CHROME_UA, {
          userAgent: DESKTOP_CHROME_UA.replace("X11; Linux x86_64", "Macintosh; Intel Mac OS X 10_15_7"),
          maxTouchPoints: 5,
        }),
      ),
    ).toBe(true);
    expect(
      selectDragBackendForEnvironment({
        userAgent: DESKTOP_CHROME_UA,
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe("pointer");
    expect(
      selectDragBackendForEnvironment({
        userAgent: DESKTOP_FIREFOX_UA,
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe("native");
    // Desktop Mac without touch points stays on the desktop default.
    expect(
      selectDragBackendForEnvironment({
        userAgent: DESKTOP_CHROME_UA,
        platform: "MacIntel",
        maxTouchPoints: 0,
      }),
    ).toBe("native");
  });

  test("userAgentData mobile/brands and missing/empty sources behave conservatively", () => {
    expect(
      selectDragBackendForEnvironment({
        userAgent: DESKTOP_CHROME_UA,
        userAgentData: { mobile: true },
      }),
    ).toBe("pointer");
    expect(
      selectDragBackendForEnvironment({
        userAgentData: {
          mobile: true,
          brands: [{ brand: "Google Chrome", version: "124" }],
        },
      }),
    ).toBe("pointer");
    expect(selectDragBackendForEnvironment({})).toBe("native");
    expect(selectDragBackendForEnvironment({ userAgent: "" })).toBe("native");
    expect(
      selectDragBackendForEnvironment({
        userAgent: "",
        userAgentData: { mobile: false, brands: [{ brand: "Google Chrome" }] },
      }),
    ).toBe("native");
    expect(
      selectDragBackendForEnvironment({
        userAgent: "",
        userAgentData: { mobile: true, brands: [{ brand: "Firefox" }] },
      }),
    ).toBe("native");
  });

  test("real default source reads the global navigator when omitted", () => {
    const nav = navigator as Navigator & {
      userAgentData?: {
        mobile?: boolean;
        brands?: readonly { brand?: string; version?: string }[];
      };
    };
    const actual: DragBackendEnvironmentSource = {
      userAgent: nav.userAgent,
      platform: nav.platform,
      maxTouchPoints: nav.maxTouchPoints,
      ...(nav.userAgentData
        ? {
            userAgentData: {
              ...(typeof nav.userAgentData.mobile === "boolean"
                ? { mobile: nav.userAgentData.mobile }
                : {}),
              ...(Array.isArray(nav.userAgentData.brands)
                ? {
                    brands: nav.userAgentData.brands.map((entry) => ({
                      ...(typeof entry.brand === "string" ? { brand: entry.brand } : {}),
                      ...(typeof entry.version === "string" ? { version: entry.version } : {}),
                    })),
                  }
                : {}),
            },
          }
        : {}),
    };
    expect(isChromiumMobileEnvironment()).toBe(isChromiumMobileEnvironment(actual));
    expect(selectDragBackendForEnvironment()).toBe(selectDragBackendForEnvironment(actual));
  });

  test("normalizeDragBackend preserves explicit values and falls back to environment", () => {
    const androidChrome = source(ANDROID_CHROME_UA);
    const desktopChrome = source(DESKTOP_CHROME_UA);
    expect(normalizeDragBackend("pointer", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("pointer", desktopChrome)).toBe("pointer");
    expect(normalizeDragBackend("native", androidChrome)).toBe("native");
    expect(normalizeDragBackend("native", desktopChrome)).toBe("native");
    expect(normalizeDragBackend("auto", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("auto", desktopChrome)).toBe("native");
    expect(normalizeDragBackend(undefined, desktopChrome)).toBe("native");
    expect(normalizeDragBackend(null, androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("bogus", desktopChrome)).toBe("native");
    expect(normalizeDragBackend("bogus", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend(undefined)).toBe(selectDragBackendForEnvironment());
  });
});

describe("pop-out environment selection", () => {
  test("mobile browsers resolve auto pop-out to tab", () => {
    for (const userAgent of [
      ANDROID_CHROME_UA,
      ANDROID_FIREFOX_UA,
      IPHONE_CHROME_UA,
      IPAD_CHROME_UA,
      IPAD_FIREFOX_UA,
    ]) {
      expect(isMobileEnvironment(source(userAgent))).toBe(true);
      expect(selectPopoutForEnvironment({ userAgent, hasDocumentPictureInPicture: true })).toBe("tab");
      expect(selectPopoutForEnvironment({ userAgent, hasDocumentPictureInPicture: false })).toBe("tab");
    }
    // iPadOS reporting desktop Macintosh UA with multi-touch.
    expect(
      selectPopoutForEnvironment({
        userAgent: DESKTOP_SAFARI_UA,
        platform: "MacIntel",
        maxTouchPoints: 5,
        hasDocumentPictureInPicture: true,
      }),
    ).toBe("tab");
  });

  test("desktop browsers prefer PiP and fall back to window when Document PiP is unavailable", () => {
    for (const userAgent of [DESKTOP_CHROME_UA, DESKTOP_EDGE_UA, DESKTOP_FIREFOX_UA, DESKTOP_SAFARI_UA]) {
      expect(isMobileEnvironment(source(userAgent))).toBe(false);
      expect(selectPopoutForEnvironment({ userAgent, hasDocumentPictureInPicture: true })).toBe("pip");
      expect(selectPopoutForEnvironment({ userAgent, hasDocumentPictureInPicture: false })).toBe("window");
    }
  });

  test("resolveEffectiveDragOutPopout honors explicit doc modes and resolves auto by environment", () => {
    const doc = createLayout({
      layers: [{ id: "L", root: { kind: "pipe", id: "root", flowAxis: "x", children: [] } }],
    });
    const desktopPip = { userAgent: DESKTOP_CHROME_UA, hasDocumentPictureInPicture: true };
    const desktopNoPip = { userAgent: DESKTOP_FIREFOX_UA, hasDocumentPictureInPicture: false };
    const mobile = { userAgent: ANDROID_CHROME_UA, hasDocumentPictureInPicture: false };

    expect(resolveEffectiveDragOutPopout(doc, desktopPip)).toBe("pip");
    expect(resolveEffectiveDragOutPopout(doc, desktopNoPip)).toBe("window");
    expect(resolveEffectiveDragOutPopout(doc, mobile)).toBe("tab");

    const explicitPip = applyCommand(doc, { type: "set-drag-out-popout", popout: "pip" });
    expect(resolveEffectiveDragOutPopout(explicitPip, mobile)).toBe("pip");
    const explicitWindow = applyCommand(doc, { type: "set-drag-out-popout", popout: "window" });
    expect(resolveEffectiveDragOutPopout(explicitWindow, desktopPip)).toBe("window");
    const explicitTab = applyCommand(doc, { type: "set-drag-out-popout", popout: "tab" });
    expect(resolveEffectiveDragOutPopout(explicitTab, desktopPip)).toBe("tab");
    const explicitNone = applyCommand(doc, { type: "set-drag-out-popout", popout: "none" });
    expect(resolveEffectiveDragOutPopout(explicitNone, desktopPip)).toBe("none");
  });
});
