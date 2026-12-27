import { describe, expect, test } from "bun:test";
import { en_US, zh_CN, type Catalog } from "../src/index.ts";

const TOP_LEVEL = ["meta", "dom", "shell", "completions", "demo"];

function flatten(value: unknown, prefix = ""): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    for (const key of Object.keys(value).sort()) {
      const path = prefix ? `${prefix}.${key}` : key;
      const child = (value as Record<string, unknown>)[key];
      if (typeof child === "object" && child !== null && !Array.isArray(child)) {
        for (const entry of flatten(child, path)) out.set(entry[0], entry[1]);
      } else {
        out.set(path, child);
      }
    }
  } else {
    out.set(prefix, value);
  }
  return out;
}

function placeholders(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const found = new Set<string>();
  for (const match of value.matchAll(/\{([A-Za-z_][A-Za-z0-9_.-]*)\}/g)) {
    found.add(match[1]!);
  }
  return [...found].sort();
}

describe("catalogs", () => {
  test("top-level namespaces are present in both locales", () => {
    expect(Object.keys(en_US).sort()).toEqual([...TOP_LEVEL].sort());
    expect(Object.keys(zh_CN).sort()).toEqual([...TOP_LEVEL].sort());
  });

  test("meta exposes locale and name", () => {
    expect(en_US.meta.locale).toBe("en_US");
    expect(zh_CN.meta.locale).toBe("zh_CN");
    expect(en_US.meta.name.trim().length).toBeGreaterThan(0);
    expect(zh_CN.meta.name.trim().length).toBeGreaterThan(0);
    expect(en_US.meta.nativeName.trim().length).toBeGreaterThan(0);
    expect(zh_CN.meta.nativeName.trim().length).toBeGreaterThan(0);
  });

  test("en_US and zh_CN have identical key trees", () => {
    const enKeys = [...flatten(en_US).keys()];
    const zhKeys = [...flatten(zh_CN).keys()];
    expect(zhKeys).toEqual(enKeys);
  });

  test("no string message is empty", () => {
    for (const [locale, catalog] of [
      ["en_US", en_US],
      ["zh_CN", zh_CN],
    ] as const) {
      for (const [key, value] of flatten(catalog)) {
        if (typeof value === "string") {
          expect(value.trim().length, `${locale}:${key} must not be empty`).toBeGreaterThan(0);
        }
      }
    }
  });

  test("matching keys have identical placeholder sets", () => {
    const enFlat = flatten(en_US);
    const zhFlat = flatten(zh_CN);
    for (const [key, enValue] of enFlat) {
      const zhValue = zhFlat.get(key);
      expect(typeof zhValue, `missing zh value for ${key}`).toBe(typeof enValue);
      expect(placeholders(zhValue), `placeholder mismatch at ${key}`).toEqual(placeholders(enValue));
    }
  });

  test("plural objects provide one and other in both locales", () => {
    const enFlat = flatten(en_US);
    const pluralPrefixes = new Set<string>();
    for (const key of enFlat.keys()) {
      if (key.endsWith(".one")) pluralPrefixes.add(key.slice(0, -".one".length));
    }
    expect(pluralPrefixes.size).toBeGreaterThan(0);
    for (const prefix of pluralPrefixes) {
      for (const catalog of [en_US, zh_CN] as Catalog[]) {
        let current: unknown = catalog;
        for (const part of prefix.split(".")) {
          current = (current as Record<string, unknown>)[part];
        }
        expect(typeof current).toBe("object");
        const plural = current as Record<string, unknown>;
        expect(typeof plural.one).toBe("string");
        expect(typeof plural.other).toBe("string");
      }
    }
  });

  test("catalogs include mirrored source chrome sections", () => {
    const enFlat = flatten(en_US);
    const zhFlat = flatten(zh_CN);
    for (const key of [
      "dom.splitter.tooltip.push",
      "dom.splitter.tooltip.split",
      "dom.settings.fields.resizeModeOptions.push",
      "dom.settings.fields.resizeModeOptions.split",
      "dom.settings.fields.flowOptions.scroll",
      "dom.settings.fields.flowOptions.tabs",
      "dom.settings.fields.autoWith",
      "dom.settings.actions.fullNiri.title",
      "dom.drop.hoist",
      "shell.toolbar.run",
      "shell.status.finished",
      "shell.editor.placeholder",
      "completions.niri.addPane.info",
      "completions.options.pipeId.info",
      "demo.toolbar.actions.add-pane.hint",
      "demo.notifications.imported",
      "demo.shortcuts.empty",
      "demo.historyPane.empty",
      "demo.help.sections.keyboard.title",
      "demo.scenarios.code-graph.label",
      "demo.scenarios.blender.label",
      "demo.panes.kinds.iframe.label",
      "demo.iframe.loading",
      "demo.term.help",
    ]) {
      expect(enFlat.has(key), `missing en_US ${key}`).toBe(true);
      expect(zhFlat.has(key), `missing zh_CN ${key}`).toBe(true);
    }
  });
});
