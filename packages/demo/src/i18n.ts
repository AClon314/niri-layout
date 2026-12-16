/**
 * Demo i18n wiring: pure bundled JSON catalogs + tiny runtime lookup from
 * `@niri-layout/i18n`. Hosts can swap in any framework as long as they provide
 * the same `{ t(key, params), locale, revision }` contract.
 */
import {
  createI18n,
  en_US,
  zh_CN,
  type I18n,
} from "@niri-layout/i18n";

export type AppLocale = "en_US" | "zh_CN";
export const APP_LOCALES: readonly AppLocale[] = ["en_US", "zh_CN"];
export const LOCALE_STORAGE_KEY = "niri-layout-demo/locale";

export function isAppLocale(value: unknown): value is AppLocale {
  return value === "en_US" || value === "zh_CN";
}

export function loadLocale(): AppLocale {
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isAppLocale(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "en_US";
}

export function saveLocale(locale: AppLocale): void {
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // ignore storage errors
  }
}

export function createAppI18n(locale: AppLocale = loadLocale()): I18n {
  return createI18n({ locale, catalogs: { en_US, zh_CN } });
}

export function syncDocumentLocale(i18n: I18n): void {
  const lang = i18n.locale.replace("_", "-");
  document.documentElement.lang = lang;
  document.documentElement.dir = lang.startsWith("zh") ? "ltr" : "ltr";
}
