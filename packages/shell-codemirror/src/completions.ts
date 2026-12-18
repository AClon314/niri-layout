import { createI18n } from "@niri-layout/i18n";
import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";
import type { ShellHost } from "@niri-layout/shell-web";

const FALLBACK_KINDS = [
  "graph",
  "code",
  "list",
  "diag",
  "log",
  "palette",
  "history",
  "shell",
  "blank",
] as const;

const NIRI_MEMBER_NAMES = [
  "pane",
  "pipe",
  "layer",
  "action",
  "help",
  "kinds",
  "addPane",
  "addPipe",
  "runAction",
  "close_all",
  "closeAll",
] as const;
const CONSOLE_MEMBER_NAMES = ["log", "info", "warn", "error", "debug", "table"] as const;
const GLOBAL_MEMBER_NAMES = ["niri", "console", "print"] as const;
const OPTION_KEYS_NAMES = ["id", "title", "size", "pipeId"] as const;

type I18nLike = { t(key: string, params?: Record<string, string | number | boolean | null | undefined>): string };
const defaultCompletionI18n: I18nLike = createI18n();

function memberCompletion(
  label: string,
  type: string,
  detailKey: string,
  infoKey: string,
  t: I18nLike["t"],
): Completion {
  return { label, type, detail: t(detailKey), info: t(infoKey) };
}

function kindOptions(kinds: readonly string[], t: I18nLike["t"]): readonly Completion[] {
  return kinds.map((label) => ({
    label,
    type: "constant",
    detail: t("completions.detail.paneKind"),
  }));
}

function actionOptions(actions: readonly string[], t: I18nLike["t"]): readonly Completion[] {
  return actions.map((label) => ({
    label,
    type: "constant",
    detail: t("completions.detail.hostAction"),
  }));
}

function quoteContentMatch(context: CompletionContext, pattern: RegExp): { from: number } | null {
  const match = context.matchBefore(pattern);
  if (!match) return null;
  const lastDouble = match.text.lastIndexOf('"');
  const lastSingle = match.text.lastIndexOf("'");
  const quoteAt = Math.max(lastDouble, lastSingle);
  if (quoteAt < 0) return null;
  return { from: match.from + quoteAt + 1 };
}

/**
 * Extra completion source injected through `javascriptLanguage.data`:
 * keeps the JS language's own snippets/local completions while adding the
 * shell's `niri` host API, pane kinds, action ids and captured globals.
 */
export function createNiriCompletionSource(
  host: Pick<ShellHost, "kinds" | "actions">,
  i18n?: I18nLike,
): (context: CompletionContext) => CompletionResult | null {
  const active = i18n ?? defaultCompletionI18n;
  const t: I18nLike["t"] = (key, params) => active.t(key, params);
  const kinds = host.kinds.length > 0 ? [...host.kinds] : [...FALLBACK_KINDS];
  const actions = [...(host.actions ?? [])];
  const kindsCompletion = kindOptions(kinds, t);
  const actionsCompletion = actionOptions(actions, t);
  const niriMembers = NIRI_MEMBER_NAMES.map((name) =>
    memberCompletion(
      name,
      name === "kinds" || name === "pane" || name === "pipe" || name === "layer" || name === "action"
        ? "property"
        : "method",
      `completions.niri.${name}.detail`,
      `completions.niri.${name}.info`,
      t,
    ),
  );
  const consoleMembers = CONSOLE_MEMBER_NAMES.map((name) =>
    memberCompletion(
      name,
      "method",
      `completions.console.${name}.detail`,
      `completions.console.${name}.info`,
      t,
    ),
  );
  const globalMembers = GLOBAL_MEMBER_NAMES.map((name) =>
    memberCompletion(
      name,
      name === "print" ? "function" : "variable",
      `completions.globals.${name}.detail`,
      `completions.globals.${name}.info`,
      t,
    ),
  );
  const optionKeys = OPTION_KEYS_NAMES.map((name) =>
    memberCompletion(
      name,
      "property",
      `completions.options.${name}.detail`,
      `completions.options.${name}.info`,
      t,
    ),
  );

  return (context: CompletionContext): CompletionResult | null => {
    // First string argument of niri.addPane(...) / niri.addPipe(...): kinds.
    const kindArg = quoteContentMatch(
      context,
      /\bniri\.(?:addPane|addPipe)\(\s*["'][^"']*$/,
    );
    if (kindArg) {
      return {
        from: kindArg.from,
        options: kindsCompletion,
        validFor: /^[^"']*$/,
      };
    }

    // First string argument of niri.runAction(...): host action ids.
    const actionArg = quoteContentMatch(context, /\bniri\.runAction\(\s*["'][^"']*$/);
    if (actionArg && actionsCompletion.length > 0) {
      return {
        from: actionArg.from,
        options: actionsCompletion,
        validFor: /^[^"']*$/,
      };
    }

    // niri. / console. member completion.
    const niriMember = context.matchBefore(/\bniri\.[\w$]*$/);
    if (niriMember) {
      return {
        from: niriMember.from + "niri.".length,
        options: niriMembers,
        validFor: /^[\w$]*$/,
      };
    }
    const consoleMember = context.matchBefore(/\bconsole\.[\w$]*$/);
    if (consoleMember) {
      return {
        from: consoleMember.from + "console.".length,
        options: consoleMembers,
        validFor: /^[\w$]*$/,
      };
    }

    // Option object keys inside niri.addPane({ ... }) / niri.addPipe({ ... }).
    const optionsObject = context.matchBefore(
      /\bniri\.add(?:Pane|Pipe)\([^)\n]*\{\s*(?:[\w$]+\s*:\s*[^,}\n]+,\s*)*[\w$]*$/,
    );
    if (optionsObject) {
      const typed = /[\w$]*$/.exec(optionsObject.text)?.[0] ?? "";
      return {
        from: context.pos - typed.length,
        options: optionKeys,
        validFor: /^[\w$]*$/,
      };
    }

    // Bare injected globals; don't fire after a normal member dot.
    const bare = context.matchBefore(/[A-Za-z_$][\w$]*$/);
    if (!bare) return null;
    if (context.state.sliceDoc(Math.max(0, bare.from - 1), bare.from) === ".") return null;
    return {
      from: bare.from,
      options: globalMembers,
      validFor: /^[\w$]*$/,
    };
  };
}
