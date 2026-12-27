import { createI18n } from "@niri-layout/i18n";
import type { ShellHost, ShellI18n } from "./types.ts";

export interface ShellCompletionOption {
  label: string;
  type: string;
  detail?: string;
  info?: string;
}

export interface ShellCompletionResult {
  from: number;
  options: readonly ShellCompletionOption[];
  validFor?: RegExp;
}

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

const NIRI_MEMBER_NAMES = ["pane", "pipe", "layer", "action", "help", "kinds"] as const;
const CONSOLE_MEMBER_NAMES = ["log", "info", "warn", "error", "debug", "table"] as const;
const GLOBAL_MEMBER_NAMES = ["niri", "console", "print"] as const;
const OPTION_KEYS_NAMES = ["id", "title", "size", "pipeId"] as const;

type I18nLike = {
  t(key: string, params?: Record<string, string | number | boolean | null | undefined>): string;
};
const defaultCompletionI18n: I18nLike = createI18n();

function memberCompletion(
  label: string,
  type: string,
  detailKey: string,
  infoKey: string,
  t: I18nLike["t"],
): ShellCompletionOption {
  return { label, type, detail: t(detailKey), info: t(infoKey) };
}

function kindOptions(kinds: readonly string[], t: I18nLike["t"]): readonly ShellCompletionOption[] {
  return kinds.map((label) => ({
    label,
    type: "constant",
    detail: t("completions.detail.paneKind"),
  }));
}

function actionOptions(actions: readonly string[], t: I18nLike["t"]): readonly ShellCompletionOption[] {
  return actions.map((label) => ({
    label,
    type: "constant",
    detail: t("completions.detail.hostAction"),
  }));
}

interface BeforeMatch {
  from: number;
  text: string;
}

function matchBefore(text: string, pos: number, pattern: RegExp): BeforeMatch | null {
  const before = text.slice(0, Math.max(0, pos));
  const match = pattern.exec(before);
  if (!match) return null;
  return { from: match.index, text: match[0] };
}

function quoteContentMatch(
  text: string,
  pos: number,
  pattern: RegExp,
): { from: number } | null {
  const match = matchBefore(text, pos, pattern);
  if (!match) return null;
  const lastDouble = match.text.lastIndexOf('"');
  const lastSingle = match.text.lastIndexOf("'");
  const quoteAt = Math.max(lastDouble, lastSingle);
  if (quoteAt < 0) return null;
  return { from: match.from + quoteAt + 1 };
}

/**
 * Headless completion engine shared by the CodeMirror 6 adapter (and any TUI
 * host): suggests host pane kinds, action ids, `niri.*`/`console.*` members,
 * option object keys and injected globals for JavaScript shell input.
 */
export function getShellCompletions(
  text: string,
  pos: number,
  host: Pick<ShellHost, "kinds" | "actions">,
  i18n?: ShellI18n,
): ShellCompletionResult | null {
  const active = i18n ?? defaultCompletionI18n;
  const t: I18nLike["t"] = (key, params) => active.t(key, params);
  const position = Math.max(0, Math.min(text.length, pos));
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

  // First string argument of niri.pane.add(...) / niri.pipe.add(...): kinds.
  const kindArg = quoteContentMatch(
    text,
    position,
    /\bniri\.(?:pane|pipe)\.add\(\s*["'][^"']*$/,
  );
  if (kindArg) {
    return {
      from: kindArg.from,
      options: kindsCompletion,
      validFor: /^[^"']*$/,
    };
  }

  // First string argument of niri.action.run(...): host action ids.
  const actionArg = quoteContentMatch(text, position, /\bniri\.action\.run\(\s*["'][^"']*$/);
  if (actionArg && actionsCompletion.length > 0) {
    return {
      from: actionArg.from,
      options: actionsCompletion,
      validFor: /^[^"']*$/,
    };
  }

  // niri. / console. member completion.
  const niriMember = matchBefore(text, position, /\bniri\.[\w$]*$/);
  if (niriMember) {
    return {
      from: niriMember.from + "niri.".length,
      options: niriMembers,
      validFor: /^[\w$]*$/,
    };
  }
  const consoleMember = matchBefore(text, position, /\bconsole\.[\w$]*$/);
  if (consoleMember) {
    return {
      from: consoleMember.from + "console.".length,
      options: consoleMembers,
      validFor: /^[\w$]*$/,
    };
  }

  // Option object keys inside niri.pane.add({ ... }) / niri.pipe.add({ ... }).
  const optionsObject = matchBefore(
    text,
    position,
    /\bniri\.(?:pane|pipe)\.add\([^)\n]*\{\s*(?:[\w$]+\s*:\s*[^,}\n]+,\s*)*[\w$]*$/,
  );
  if (optionsObject) {
    const typed = /[\w$]*$/.exec(optionsObject.text)?.[0] ?? "";
    return {
      from: position - typed.length,
      options: optionKeys,
      validFor: /^[\w$]*$/,
    };
  }

  // Bare injected globals; don't fire after a normal member dot.
  const bare = matchBefore(text, position, /[A-Za-z_$][\w$]*$/);
  if (!bare) return null;
  if (text.slice(Math.max(0, bare.from - 1), bare.from) === ".") return null;
  return {
    from: bare.from,
    options: globalMembers,
    validFor: /^[\w$]*$/,
  };
}
