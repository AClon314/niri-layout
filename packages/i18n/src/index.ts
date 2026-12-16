/**
 * Zero-dependency i18n runtime for niri-layout UI chrome.
 *
 * Pure JSON catalogs live in `../locales/*.json`; this module only provides
 * nested dotted lookup, `{name}` interpolation, `one`/`other` plurals via
 * `Intl.PluralRules`, locale normalization/fallback and safe deep merging.
 * Imported catalog JSON is never mutated.
 */
import enUSJson from "../locales/en_US.json";
import zhCNJson from "../locales/zh_CN.json";

export type MessageParamValue = string | number | boolean | bigint | null | undefined;
export type MessageParams = Record<string, MessageParamValue>;

export interface PluralMessage {
  readonly one: string;
  readonly other: string;
  readonly zero?: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
}

export type Message = string | PluralMessage;
export type CatalogNode = Message | { readonly [key: string]: CatalogNode };

export interface CatalogMeta {
  readonly locale: string;
  readonly name: string;
  readonly nativeName: string;
  readonly direction: "ltr" | "rtl";
}

export interface Catalog {
  readonly meta: CatalogMeta;
  readonly [key: string]: CatalogNode | CatalogMeta;
}

export interface CreateI18nOptions {
  locale?: string;
  fallbackLocale?: string;
  /**
   * Additional/override catalogs. Accepts a single catalog, an array of
   * catalogs carrying `meta.locale`, or a `{ [locale]: catalog }` map.
   */
  catalogs?: Catalog | Record<string, Catalog | Record<string, unknown>> | readonly (Catalog | Record<string, unknown>)[];
  /**
   * Message overrides for the active locale, or a `{ [locale]: messages }` map.
   */
  messages?: Catalog | Record<string, unknown>;
  onMissing?: (key: string, locale: string) => void;
}

export interface I18n {
  readonly locale: string;
  readonly fallbackLocale: string;
  readonly revision: number;
  t(key: string, params?: MessageParams): string;
  has(key: string): boolean;
  setLocale(locale: string): void;
  extend(messages: Catalog | Record<string, unknown>, locale?: string): void;
}

export type Translator = (key: string, params?: MessageParams) => string;

const DEFAULT_FALLBACK = "en_US";
const UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const PLURAL_KEYS: readonly string[] = ["zero", "one", "two", "few", "many", "other"];
const PLACEHOLDER = /\{([^{}\s]+)\}/g;

export const en_US: Catalog = enUSJson as unknown as Catalog;
export const zh_CN: Catalog = zhCNJson as unknown as Catalog;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUnsafeKey(key: string): boolean {
  return UNSAFE_KEYS.has(key);
}

function ownKeys(value: Record<string, unknown>): string[] {
  return Object.keys(value).filter((key) => !isUnsafeKey(key));
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of ownKeys(value)) out[key] = cloneValue(value[key]);
    return out;
  }
  return value;
}

function mergeValues(base: unknown, override: unknown): unknown {
  if (override === undefined) return cloneValue(base);
  if (isRecord(base) && isRecord(override)) {
    const out: Record<string, unknown> = {};
    for (const key of ownKeys(base)) out[key] = cloneValue(base[key]);
    for (const key of ownKeys(override)) {
      const next = override[key];
      if (next === undefined) continue;
      const prev = Object.prototype.hasOwnProperty.call(out, key) ? out[key] : undefined;
      out[key] = isRecord(prev) && isRecord(next) ? mergeValues(prev, next) : cloneValue(next);
    }
    return out;
  }
  return cloneValue(override);
}

/** Deep-merge `override` into a copy of `base` without mutating either. */
export function mergeCatalog(
  base: Catalog,
  override: Catalog | Record<string, unknown>,
): Catalog {
  return mergeValues(base, override) as Catalog;
}

/** Normalize BCP 47-ish tags to catalog keys (`zh-CN` → `zh_CN`). */
export function normalizeLocale(locale: string | null | undefined): string {
  if (typeof locale !== "string") return "";
  const parts = locale.trim().split(/[-_\s]+/).filter(Boolean);
  if (parts.length === 0) return "";
  const language = parts[0]!.toLowerCase();
  const rest = parts.slice(1).map((part) => {
    if (/^[A-Za-z]{2}$/.test(part)) return part.toUpperCase();
    if (/^[A-Za-z]{4}$/.test(part)) {
      return `${part[0]!.toUpperCase()}${part.slice(1).toLowerCase()}`;
    }
    return part.toUpperCase();
  });
  return [language, ...rest].join("_");
}

/** Replace `{name}` placeholders from `params`; unknown placeholders stay intact. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(PLACEHOLDER, (match: string, name: string) => {
    if (isUnsafeKey(name) || !Object.prototype.hasOwnProperty.call(params, name)) return match;
    const value = params[name];
    if (value === undefined) return match;
    return String(value);
  });
}

function isPluralMessage(value: unknown): value is PluralMessage {
  if (!isRecord(value)) return false;
  const keys = ownKeys(value);
  if (keys.length === 0) return false;
  let hasPluralKey = false;
  for (const key of keys) {
    if (!PLURAL_KEYS.includes(key)) return false;
    if (typeof value[key] !== "string") return false;
    if (key === "one" || key === "other") hasPluralKey = true;
  }
  return hasPluralKey;
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function selectPlural(message: PluralMessage, count: number, locale: string): string {
  let category: string;
  try {
    const tag = normalizeLocale(locale).replace(/_/g, "-") || "en-US";
    let rules = pluralRulesCache.get(tag);
    if (!rules) {
      rules = new Intl.PluralRules(tag);
      pluralRulesCache.set(tag, rules);
    }
    category = rules.select(count);
  } catch {
    category = count === 1 ? "one" : "other";
  }
  const record = message as unknown as Record<string, string | undefined>;
  const candidates = [category, count === 1 ? "one" : "other", "other", "one"];
  for (const candidate of candidates) {
    const text = record[candidate];
    if (typeof text === "string") return text;
  }
  return "";
}

function formatMessage(
  message: unknown,
  params: MessageParams | undefined,
  locale: string,
): string | null {
  if (typeof message === "string") return interpolate(message, params);
  if (isPluralMessage(message)) {
    let rawCount: MessageParamValue = 1;
    if (params && Object.prototype.hasOwnProperty.call(params, "count")) rawCount = params.count;
    else if (params && Object.prototype.hasOwnProperty.call(params, "n")) rawCount = params.n;
    const numeric = typeof rawCount === "number" ? rawCount : Number(rawCount);
    const count = Number.isFinite(numeric) ? numeric : 1;
    return interpolate(selectPlural(message, count, locale), params);
  }
  return null;
}

function getPath(catalog: Record<string, unknown>, key: string): unknown {
  const segments = key.split(".");
  let current: unknown = catalog;
  for (const segment of segments) {
    if (!segment || isUnsafeKey(segment) || !isRecord(current)) return undefined;
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined;
    current = current[segment];
  }
  return current;
}

function localeOfCatalog(value: Record<string, unknown>, fallbackKey?: string): string {
  const meta = value.meta;
  if (isRecord(meta) && typeof meta.locale === "string" && meta.locale.trim().length > 0) {
    return normalizeLocale(meta.locale);
  }
  return fallbackKey ? normalizeLocale(fallbackKey) : "";
}

function addCatalog(
  catalogMap: Map<string, Record<string, unknown>>,
  localeKey: string,
  catalog: Record<string, unknown>,
): void {
  const locale = normalizeLocale(localeKey);
  if (!locale) return;
  const existing = catalogMap.get(locale);
  const next = existing
    ? (mergeValues(existing, catalog) as Record<string, unknown>)
    : (cloneValue(catalog) as Record<string, unknown>);
  catalogMap.set(locale, next);
}

function ingestCatalogs(
  catalogMap: Map<string, Record<string, unknown>>,
  input: unknown,
): void {
  if (Array.isArray(input)) {
    for (const item of input) {
      if (!isRecord(item)) continue;
      const locale = localeOfCatalog(item);
      if (locale) addCatalog(catalogMap, locale, item);
    }
    return;
  }
  if (!isRecord(input)) return;
  if (isRecord(input.meta) && typeof input.meta.locale === "string") {
    const locale = localeOfCatalog(input);
    if (locale) addCatalog(catalogMap, locale, input);
    return;
  }
  for (const key of ownKeys(input)) {
    const value = input[key];
    if (!isRecord(value)) continue;
    const locale = localeOfCatalog(value, key);
    if (locale) addCatalog(catalogMap, locale, value);
  }
}

function looksLikeLocaleMap(
  catalogMap: Map<string, Record<string, unknown>>,
  value: Record<string, unknown>,
): boolean {
  const keys = ownKeys(value);
  if (keys.length === 0) return false;
  return keys.every((key) => {
    const item = value[key];
    if (!isRecord(item)) return false;
    const normalized = normalizeLocale(key);
    if (catalogMap.has(normalized)) return true;
    if (key.includes("_") || key.includes("-")) return true;
    return /^[A-Za-z]{2}$/.test(key);
  });
}

function ingestMessages(
  catalogMap: Map<string, Record<string, unknown>>,
  input: unknown,
  defaultLocale: string,
): void {
  if (!isRecord(input)) return;
  if (
    isRecord(input.meta) &&
    typeof input.meta.locale === "string" &&
    typeof input.meta.name === "string"
  ) {
    const locale = localeOfCatalog(input) || defaultLocale;
    addCatalog(catalogMap, locale, input);
    return;
  }
  if (looksLikeLocaleMap(catalogMap, input)) {
    for (const key of ownKeys(input)) {
      const value = input[key];
      if (!isRecord(value)) continue;
      const locale = localeOfCatalog(value, key) || defaultLocale;
      addCatalog(catalogMap, locale, value);
    }
    return;
  }
  addCatalog(catalogMap, defaultLocale, input);
}

export function createI18n(options: CreateI18nOptions = {}): I18n {
  const catalogMap = new Map<string, Record<string, unknown>>();
  catalogMap.set("en_US", cloneValue(en_US) as Record<string, unknown>);
  catalogMap.set("zh_CN", cloneValue(zh_CN) as Record<string, unknown>);

  let locale =
    normalizeLocale(options.locale ?? options.fallbackLocale ?? DEFAULT_FALLBACK) ||
    DEFAULT_FALLBACK;
  const fallbackLocale =
    normalizeLocale(options.fallbackLocale ?? DEFAULT_FALLBACK) || DEFAULT_FALLBACK;
  let revision = 0;
  const onMissing = options.onMissing;

  if (options.catalogs !== undefined) {
    ingestCatalogs(catalogMap, options.catalogs);
  }
  if (options.messages !== undefined) {
    ingestMessages(catalogMap, options.messages, locale);
  }

  function findMessage(localeKey: string, key: string): unknown {
    const catalog = catalogMap.get(normalizeLocale(localeKey));
    if (!catalog) return undefined;
    const value = getPath(catalog, key);
    return typeof value === "string" || isPluralMessage(value) ? value : undefined;
  }

  function lookup(key: string): { value: unknown; locale: string } | null {
    const chain: string[] = [];
    for (const candidate of [locale, fallbackLocale, DEFAULT_FALLBACK]) {
      const normalized = normalizeLocale(candidate);
      if (normalized && !chain.includes(normalized)) chain.push(normalized);
    }
    for (const candidate of chain) {
      const value = findMessage(candidate, key);
      if (value !== undefined) return { value, locale: candidate };
    }
    return null;
  }

  const api: I18n = {
    get locale() {
      return locale;
    },
    get fallbackLocale() {
      return fallbackLocale;
    },
    get revision() {
      return revision;
    },
    t(key, params) {
      if (typeof key !== "string" || key.length === 0) {
        onMissing?.(String(key ?? ""), locale);
        return String(key ?? "");
      }
      const found = lookup(key);
      if (found) {
        const formatted = formatMessage(found.value, params, found.locale);
        if (formatted !== null) return formatted;
      }
      onMissing?.(key, locale);
      return key;
    },
    has(key) {
      if (typeof key !== "string" || key.length === 0) return false;
      return lookup(key) !== null;
    },
    setLocale(next) {
      locale = normalizeLocale(next) || fallbackLocale || DEFAULT_FALLBACK;
      revision += 1;
    },
    extend(messages, targetLocale) {
      if (!isRecord(messages)) {
        revision += 1;
        return;
      }
      const metaLocale =
        isRecord(messages.meta) && typeof messages.meta.locale === "string"
          ? messages.meta.locale
          : undefined;
      const target = normalizeLocale(targetLocale ?? metaLocale) || locale;
      addCatalog(catalogMap, target, messages);
      revision += 1;
    },
  };
  return api;
}

export function createTranslator(i18n: Pick<I18n, "t">): Translator;
export function createTranslator(options: CreateI18nOptions): Translator;
export function createTranslator(source: Pick<I18n, "t"> | CreateI18nOptions): Translator {
  const instance =
    "t" in source && typeof (source as Pick<I18n, "t">).t === "function"
      ? (source as Pick<I18n, "t">)
      : createI18n(source as CreateI18nOptions);
  return (key, params) => instance.t(key, params);
}
