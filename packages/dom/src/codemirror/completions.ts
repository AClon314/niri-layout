import { getShellCompletions } from "@niri-layout/shell";
import type { ShellHost, ShellI18n } from "@niri-layout/shell";
import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { Completion } from "@codemirror/autocomplete";

/**
 * Thin CodeMirror 6 completion source: delegates candidate generation to the
 * headless `getShellCompletions` engine from `@niri-layout/shell`.
 */
export function createNiriCompletionSource(
  host: Pick<ShellHost, "kinds" | "actions">,
  i18n?: ShellI18n,
): (context: CompletionContext) => CompletionResult | null {
  return (context: CompletionContext): CompletionResult | null => {
    const text = context.state.sliceDoc(0, context.pos);
    const result = getShellCompletions(text, context.pos, host, i18n);
    if (!result) return null;
    const options: Completion[] = result.options.map((option) => ({
      label: option.label,
      type: option.type,
      ...(option.detail !== undefined ? { detail: option.detail } : {}),
      ...(option.info !== undefined ? { info: option.info } : {}),
    }));
    return {
      from: result.from,
      options,
      ...(result.validFor !== undefined ? { validFor: result.validFor } : {}),
    };
  };
}
