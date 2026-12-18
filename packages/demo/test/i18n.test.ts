import { describe, expect, test } from "bun:test";
import {
  appLocaleForLanguageTag,
  appLocaleFromLanguages,
  detectBrowserLocale,
  resolveLocalePreference,
} from "../src/i18n.ts";

describe("demo auto locale detection", () => {
  test("maps supported English and Chinese browser tags", () => {
    expect(appLocaleForLanguageTag("en")).toBe("en_US");
    expect(appLocaleForLanguageTag("en-US")).toBe("en_US");
    expect(appLocaleForLanguageTag("en_GB")).toBe("en_US");
    expect(appLocaleForLanguageTag("zh")).toBe("zh_CN");
    expect(appLocaleForLanguageTag("zh-CN")).toBe("zh_CN");
    expect(appLocaleForLanguageTag("zh_SG")).toBe("zh_CN");
    expect(appLocaleForLanguageTag("zh-Hans-CN")).toBe("zh_CN");
    expect(appLocaleForLanguageTag("zh-TW")).toBe("zh_CN");
    expect(appLocaleForLanguageTag("fr-FR")).toBeNull();
    expect(appLocaleForLanguageTag("")).toBeNull();
  });

  test("honours browser language preference order and falls back to English", () => {
    expect(appLocaleFromLanguages(["fr-FR", "zh-CN", "en-US"])).toBe("zh_CN");
    expect(appLocaleFromLanguages(["ja-JP", "en-GB"])).toBe("en_US");
    expect(appLocaleFromLanguages(["de-DE", "fr-FR"])).toBe("en_US");
    expect(appLocaleFromLanguages([])).toBe("en_US");
    expect(appLocaleFromLanguages(undefined)).toBe("en_US");
  });

  test("detectBrowserLocale prefers navigator.languages then navigator.language", () => {
    expect(detectBrowserLocale({ language: "zh-CN", languages: ["zh-CN", "en-US"] })).toBe("zh_CN");
    expect(detectBrowserLocale({ language: "zh-TW" })).toBe("zh_CN");
    expect(detectBrowserLocale({ language: "fr-FR" })).toBe("en_US");
    expect(detectBrowserLocale({})).toBe("en_US");
  });

  test("explicit preference overrides detection and auto resolves browser languages", () => {
    expect(resolveLocalePreference("en_US", ["zh-CN"])).toBe("en_US");
    expect(resolveLocalePreference("zh_CN", ["en-US"])).toBe("zh_CN");
    expect(resolveLocalePreference("auto", ["zh-HK", "en"])).toBe("zh_CN");
    expect(resolveLocalePreference("auto", ["fr-FR", "en-US"])).toBe("en_US");
  });
});
