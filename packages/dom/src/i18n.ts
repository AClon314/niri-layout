/**
 * Minimal i18n contract accepted by the DOM adapter.
 *
 * The library defaults to the bundled `en_US` catalog; hosts can inject any
 * translator (for example a tiny wrapper around i18next, vue-i18n or their own
 * JSON lookup) as long as `t(key, params)` returns localized text.
 */
import { createI18n, type MessageParams } from "@niri-layout/i18n";

export interface LayoutI18n {
  readonly locale?: string;
  readonly revision?: number;
  t(key: string, params?: MessageParams): string;
}

export const defaultLayoutI18n = createI18n();

export function translatorFor(i18n: LayoutI18n | undefined): LayoutI18n["t"] {
  const active = i18n ?? defaultLayoutI18n;
  return (key, params) => active.t(key, params);
}
