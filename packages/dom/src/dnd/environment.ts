/**
 * Runtime environment defaults for the drag backend.
 *
 * Chromium-family browsers on mobile are affected by a native HTML5 Drag & Drop
 * issue (`https://issues.chromium.org/issues/363930156`), so they default to
 * the Pointer Events backend. Every other environment (including mobile
 * Firefox, desktop browsers and non-browser runtimes) defaults to native DnD.
 */
import type { DragBackendKind } from "./types.ts";

/** Chromium mobile native HTML5 DnD tracking issue. */
export const CHROMIUM_MOBILE_DND_BUG_URL = "https://issues.chromium.org/issues/363930156";

/** Chromium issue tracker form for reporting new native DnD bugs. */
export const CHROMIUM_MOBILE_DND_BUG_FORM_URL =
  "https://issues.chromium.org/issues/new?component=1363614&template=0";

export interface DragBackendEnvironmentSource {
  userAgent?: string;
  userAgentData?: {
    mobile?: boolean;
    brands?: readonly { brand?: string; version?: string }[];
  };
  platform?: string;
  maxTouchPoints?: number;
}

const FIREFOX_UA = /\b(?:Firefox|FxiOS)\b/i;
const FIREFOX_BRAND = /\bfirefox\b/i;
const CHROMIUM_UA = /\b(?:Chrome|Chromium|CriOS|EdgA?|EdgiOS|OPR|OPiOS|SamsungBrowser|Brave)\b/i;
const CHROMIUM_BRAND =
  /\b(?:chrome|chromium|edge|opera|samsung|brave|webview|headlesschrome)\b/i;
const MOBILE_UA = /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i;

function defaultEnvironmentSource(): DragBackendEnvironmentSource | undefined {
  if (typeof navigator === "undefined") return undefined;
  const nav = navigator as Navigator & {
    userAgentData?: {
      mobile?: boolean;
      brands?: readonly { brand?: string; version?: string }[];
    };
  };
  const source: DragBackendEnvironmentSource = {};
  if (typeof nav.userAgent === "string") source.userAgent = nav.userAgent;
  if (typeof nav.platform === "string") source.platform = nav.platform;
  if (typeof nav.maxTouchPoints === "number") source.maxTouchPoints = nav.maxTouchPoints;
  if (nav.userAgentData) {
    source.userAgentData = {};
    if (typeof nav.userAgentData.mobile === "boolean") {
      source.userAgentData.mobile = nav.userAgentData.mobile;
    }
    if (Array.isArray(nav.userAgentData.brands)) {
      source.userAgentData.brands = nav.userAgentData.brands.map((entry) => ({
        ...(typeof entry.brand === "string" ? { brand: entry.brand } : {}),
        ...(typeof entry.version === "string" ? { version: entry.version } : {}),
      }));
    }
  }
  return source;
}

function isChromiumFamily(source: DragBackendEnvironmentSource): boolean {
  const ua = source.userAgent ?? "";
  if (FIREFOX_UA.test(ua)) return false;
  if (CHROMIUM_UA.test(ua)) return true;
  const brands = source.userAgentData?.brands ?? [];
  if (brands.some((entry) => entry.brand && FIREFOX_BRAND.test(entry.brand))) return false;
  return brands.some((entry) => entry.brand && CHROMIUM_BRAND.test(entry.brand));
}

function isMobileEnvironment(source: DragBackendEnvironmentSource): boolean {
  if (source.userAgentData?.mobile === true) return true;
  const ua = source.userAgent ?? "";
  if (MOBILE_UA.test(ua)) return true;
  const macLike = /Macintosh/i.test(ua) || source.platform === "MacIntel";
  return macLike && (source.maxTouchPoints ?? 0) > 1;
}

/**
 * True when the environment is a Chromium-family browser on a mobile device
 * (including iPadOS Chrome reporting a desktop Macintosh UA with touch points).
 */
export function isChromiumMobileEnvironment(
  source?: DragBackendEnvironmentSource,
): boolean {
  const resolved = source === undefined ? defaultEnvironmentSource() : source;
  if (!resolved) return false;
  return isChromiumFamily(resolved) && isMobileEnvironment(resolved);
}

/**
 * Environment-dependent default drag backend:
 * Chromium mobile → `"pointer"`; everything else → `"native"`.
 */
export function selectDragBackendForEnvironment(
  source?: DragBackendEnvironmentSource,
): DragBackendKind {
  return isChromiumMobileEnvironment(source) ? "pointer" : "native";
}
