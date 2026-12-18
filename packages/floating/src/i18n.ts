/** Minimal i18n contract accepted by the floating DOM controller. */
import { createI18n, type MessageParams } from "@niri-layout/i18n";

export interface FloatingI18n {
  readonly locale?: string;
  readonly revision?: number;
  t(key: string, params?: MessageParams): string;
}

export const defaultFloatingI18n = createI18n();

export function floatingTranslator(
  i18n: FloatingI18n | undefined,
): (key: string, params?: MessageParams) => string {
  const active = i18n ?? defaultFloatingI18n;
  return (key, params) => active.t(key, params);
}
