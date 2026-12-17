import { describe, expect, test } from "bun:test";
import {
  createI18n,
  createTranslator,
  en_US,
  interpolate,
  mergeCatalog,
  normalizeLocale,
  zh_CN,
  type Catalog,
  type PluralMessage,
} from "../src/index.ts";

describe("normalizeLocale", () => {
  test("normalizes separators and case", () => {
    expect(normalizeLocale("zh-CN")).toBe("zh_CN");
    expect(normalizeLocale("zh_cn")).toBe("zh_CN");
    expect(normalizeLocale("ZH-cn")).toBe("zh_CN");
    expect(normalizeLocale("en-us")).toBe("en_US");
    expect(normalizeLocale("  zh-Hans-CN  ")).toBe("zh_Hans_CN");
  });

  test("handles empty input", () => {
    expect(normalizeLocale("")).toBe("");
    expect(normalizeLocale("   ")).toBe("");
    expect(normalizeLocale(null)).toBe("");
    expect(normalizeLocale(undefined)).toBe("");
  });
});

describe("interpolate", () => {
  test("replaces named placeholders", () => {
    expect(interpolate("Hello {name}!", { name: "Ada" })).toBe("Hello Ada!");
    expect(interpolate("{count} / {total}", { count: 0, total: 3 })).toBe("0 / 3");
    expect(interpolate("{flag}", { flag: false })).toBe("false");
  });

  test("leaves unknown, undefined and dangerous placeholders intact", () => {
    expect(interpolate("Hi {name}, {missing}", { name: "Ada" })).toBe("Hi Ada, {missing}");
    expect(interpolate("{x}", { x: undefined })).toBe("{x}");
    expect(interpolate("{__proto__}", {})).toBe("{__proto__}");
    expect(interpolate("{constructor}", {})).toBe("{constructor}");
  });
});

describe("lookup and interpolation", () => {
  test("reads nested dotted keys from en_US", () => {
    const i18n = createI18n({ locale: "en-US" });
    expect(i18n.locale).toBe("en_US");
    expect(i18n.t("dom.settings.actions.rename")).toBe("Rename");
    expect(i18n.t("dom.settings.rows.selectAria", { title: "Graph" })).toBe("Select Graph");
    expect(i18n.t("demo.themes.button", { label: "Auto" })).toBe("Theme: Auto");
    expect(i18n.has("dom.settings.actions.rename")).toBe(true);
    expect(i18n.has("dom.settings.actions")).toBe(false);
  });

  test("switches locale with zh-CN normalization", () => {
    const i18n = createI18n({ locale: "en_US" });
    expect(i18n.t("dom.settings.actions.rename")).toBe("Rename");
    i18n.setLocale("zh-CN");
    expect(i18n.locale).toBe("zh_CN");
    expect(i18n.t("dom.settings.actions.rename")).toBe("重命名");
    expect(i18n.t("dom.settings.rows.selectAria", { title: "Graph" })).toContain("Graph");
  });

  test("uses fallback locale then en_US then the key", () => {
    const i18n = createI18n({
      locale: "fr_FR",
      fallbackLocale: "zh_CN",
      catalogs: {
        fr_FR: {
          meta: { locale: "fr_FR", name: "French", nativeName: "Français", direction: "ltr" },
          greeting: "Bonjour {name}",
        },
      },
    });
    expect(i18n.t("greeting", { name: "Ada" })).toBe("Bonjour Ada");
    // Missing in fr_FR → configured fallback zh_CN.
    expect(i18n.t("dom.settings.actions.rename")).toBe("重命名");

    const missing: string[] = [];
    const withMissing = createI18n({
      locale: "fr_FR",
      fallbackLocale: "fr_FR",
      onMissing: (key, locale) => missing.push(`${locale}:${key}`),
    });
    expect(withMissing.t("no.such.key")).toBe("no.such.key");
    // Missing in fr_FR falls through to en_US.
    expect(withMissing.t("dom.settings.actions.rename")).toBe("Rename");
    expect(missing).toEqual(["fr_FR:no.such.key"]);
  });

  test("messages overlay applies to the active locale", () => {
    const i18n = createI18n({
      locale: "fr-FR",
      messages: {
        dom: { settings: { actions: { rename: "Renommer" } } },
      },
    });
    expect(i18n.t("dom.settings.actions.rename")).toBe("Renommer");
    // Built-in fallback still resolves the rest.
    expect(i18n.t("dom.settings.footer.closeAll")).toBe("Close all");
  });

  test("supports custom catalogs and locale message maps", () => {
    const i18n = createI18n({
      locale: "es-ES",
      catalogs: [
        {
          meta: { locale: "es-ES", name: "Spanish", nativeName: "Español", direction: "ltr" },
          greeting: "Hola {name}",
        },
      ],
      messages: {
        es_ES: { farewell: "Adiós {name}" },
      },
    });
    expect(i18n.t("greeting", { name: "Ada" })).toBe("Hola Ada");
    i18n.setLocale("es-ES");
    expect(i18n.t("greeting", { name: "Ada" })).toBe("Hola Ada");
    expect(i18n.t("farewell", { name: "Ada" })).toBe("Adiós Ada");
  });
});

describe("plurals", () => {
  test("picks one/other using Intl.PluralRules and count", () => {
    const i18n = createI18n({
      locale: "en_US",
      messages: {
        items: { one: "{count} item", other: "{count} items" } satisfies PluralMessage,
      },
    });
    expect(i18n.t("items", { count: 1 })).toBe("1 item");
    expect(i18n.t("items", { count: 2 })).toBe("2 items");
    expect(i18n.t("dom.settings.tabCount", { count: 1 })).toBe("1 tab");
    expect(i18n.t("dom.settings.tabCount", { count: 3 })).toBe("3 tabs");
  });

  test("uses the found catalog locale for plural rules", () => {
    const i18n = createI18n({
      locale: "en_US",
      messages: {
        zh_CN: {
          item: { one: "一个", other: "{count} 个" },
        },
      },
    });
    i18n.setLocale("zh-CN");
    expect(i18n.t("item", { count: 1 })).toBe("1 个");
    expect(i18n.t("item", { count: 5 })).toBe("5 个");
  });
});

describe("extend and revision", () => {
  test("increments revision on locale switch and extension", () => {
    const i18n = createI18n({ locale: "en_US" });
    expect(i18n.revision).toBe(0);
    i18n.setLocale("zh-CN");
    expect(i18n.revision).toBe(1);
    i18n.extend({ dom: { settings: { actions: { rename: "改名" } } } });
    expect(i18n.revision).toBe(2);
    expect(i18n.t("dom.settings.actions.rename")).toBe("改名");
  });

  test("does not mutate imported catalogs or existing instances", () => {
    const beforeEn = en_US.dom;
    const i18n = createI18n({ locale: "en_US" });
    i18n.extend({ dom: { settings: { actions: { rename: "Changed" } } } });
    expect(i18n.t("dom.settings.actions.rename")).toBe("Changed");
    expect(en_US.dom).toBe(beforeEn);
    expect(createI18n({ locale: "en_US" }).t("dom.settings.actions.rename")).toBe("Rename");
    expect(zh_CN.meta.locale).toBe("zh_CN");
  });

  test("extends an explicit locale without changing active locale", () => {
    const i18n = createI18n({ locale: "en_US" });
    i18n.extend({ greeting: "Bonjour {name}" }, "fr-FR");
    expect(i18n.t("greeting")).toBe("greeting");
    i18n.setLocale("fr-FR");
    expect(i18n.t("greeting", { name: "Ada" })).toBe("Bonjour Ada");
  });
});

describe("mergeCatalog safety", () => {
  test("deep merges without mutating inputs", () => {
    const base: Catalog = {
      meta: { locale: "en_US", name: "English", nativeName: "English", direction: "ltr" },
      dom: { title: "Base", nested: { a: "A" } },
    };
    const merged = mergeCatalog(base, {
      dom: { title: "Override", nested: { b: "B" } },
    });
    const mergedDom = merged.dom as Record<string, unknown>;
    const baseDom = base.dom as Record<string, unknown>;
    expect(mergedDom.title).toBe("Override");
    expect((mergedDom.nested as Record<string, string>).a).toBe("A");
    expect((mergedDom.nested as Record<string, string>).b).toBe("B");
    expect(baseDom.title).toBe("Base");
    expect(Object.keys(baseDom.nested as Record<string, string>)).toEqual(["a"]);
  });

  test("blocks prototype pollution keys from parsed overrides", () => {
    const base = mergeCatalog(
      { meta: en_US.meta },
      { dom: { title: "Base" } },
    );
    const malicious = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"prototype":{"polluted":true},"dom":{"title":"Safe"}}',
    ) as Record<string, unknown>;
    const merged = mergeCatalog(base, malicious);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(merged, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(merged, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(merged, "prototype")).toBe(false);
    expect((merged.dom as Record<string, unknown>).title).toBe("Safe");

    const i18n = createI18n({ locale: "en_US" });
    i18n.extend(malicious);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(i18n.t("dom.title")).toBe("Safe");
    expect(i18n.t("__proto__.polluted")).toBe("__proto__.polluted");
  });
});

describe("createTranslator", () => {
  test("binds to an i18n instance", () => {
    const i18n = createI18n({ locale: "zh_CN" });
    const t = createTranslator(i18n);
    expect(t("shell.toolbar.clear")).toBe("清空");
  });

  test("accepts createI18n options", () => {
    const t = createTranslator({ locale: "en_US" });
    expect(t("shell.toolbar.clear")).toBe("Clear");
  });
});
