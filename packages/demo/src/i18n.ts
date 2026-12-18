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
export type LocalePreference = AppLocale | "auto";
export const APP_LOCALES: readonly AppLocale[] = ["en_US", "zh_CN"];
export const LOCALE_PREFERENCES: readonly LocalePreference[] = ["auto", ...APP_LOCALES];
export const LOCALE_STORAGE_KEY = "niri-layout-demo/locale";

export function isAppLocale(value: unknown): value is AppLocale {
  return value === "en_US" || value === "zh_CN";
}

export function isLocalePreference(value: unknown): value is LocalePreference {
  return value === "auto" || isAppLocale(value);
}

/**
 * Map a browser language tag to one of the bundled demo locales.
 * Chinese variants (`zh`, `zh-CN`, `zh-SG`, `zh-Hans`, `zh-TW`, …) share the
 * Simplified Chinese catalog; English variants (`en`, `en-GB`, `en-US`, …)
 * share English. Unsupported tags are skipped so a later preferred supported
 * language can still win; if none match, English is the fallback.
 */
export function appLocaleForLanguageTag(tag: string): AppLocale | null {
  const normalized = tag.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;
  if (normalized === "zh" || normalized.startsWith("zh-")) return "zh_CN";
  if (normalized === "en" || normalized.startsWith("en-")) return "en_US";
  return null;
}

/** Pick the first supported browser preferred language (already-order preserving). */
export function appLocaleFromLanguages(
  languages: readonly string[] | undefined | null,
): AppLocale {
  for (const language of languages ?? []) {
    const mapped = appLocaleForLanguageTag(language);
    if (mapped) return mapped;
  }
  return "en_US";
}

export interface BrowserLanguageSource {
  language?: string;
  languages?: readonly string[];
}

/** Detect the demo locale from `navigator.language(s)`. */
export function detectBrowserLocale(source?: BrowserLanguageSource): AppLocale {
  const nav =
    source ??
    (typeof navigator !== "undefined"
      ? (navigator as unknown as BrowserLanguageSource)
      : undefined);
  const languages =
    nav?.languages && nav.languages.length > 0
      ? nav.languages
      : nav?.language
        ? [nav.language]
        : [];
  return appLocaleFromLanguages(languages);
}

/** Resolve an explicit locale or `"auto"` (browser language detection). */
export function resolveLocalePreference(
  preference: LocalePreference,
  languages: readonly string[] | undefined = browserLanguageList(),
): AppLocale {
  if (preference === "auto") return appLocaleFromLanguages(languages);
  return preference;
}

/** Read the stored language preference; absent/invalid means `"auto"`. */
export function loadLocalePreference(): LocalePreference {
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (isLocalePreference(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "auto";
}

/** Resolved app locale for startup: stored explicit locale or auto-detection. */
export function loadLocale(): AppLocale {
  return resolveLocalePreference(loadLocalePreference());
}

function browserLanguageList(): readonly string[] | undefined {
  if (typeof navigator === "undefined") return undefined;
  const nav = navigator as unknown as BrowserLanguageSource;
  return nav.languages && nav.languages.length > 0 ? nav.languages : nav.language ? [nav.language] : [];
}

export function saveLocale(locale: LocalePreference): void {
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
