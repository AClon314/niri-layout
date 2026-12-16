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

const NIRI_MEMBERS: readonly Completion[] = [
  {
    label: "kinds",
    type: "property",
    detail: "readonly string[]",
    info: "Available pane kinds in this host.",
  },
  {
    label: "addPane",
    type: "method",
    detail: "(kind?, options?) ⇒ paneId",
    info: "Insert a pane next to the active one. Options: id, title, size, pipeId.",
  },
  {
    label: "addPipe",
    type: "method",
    detail: "(kind?, options?) ⇒ paneId",
    info: "Create a new column/pipe with a pane. Options: id, title, size.",
  },
  {
    label: "runAction",
    type: "method",
    detail: "(actionId) ⇒ boolean",
    info: "Run a registered host action by id.",
  },
  {
    label: "close_all",
    type: "method",
    detail: "() ⇒ void",
    info: "Close all panes in the active layer root.",
  },
  {
    label: "closeAll",
    type: "method",
    detail: "() ⇒ void",
    info: "Alias of close_all().",
  },
];

const CONSOLE_MEMBERS: readonly Completion[] = [
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "table",
].map((label) => ({
  label,
  type: "method",
  detail: "(...data) ⇒ void",
  info: "Captured by the shell and appended to the output.",
}));

const GLOBAL_MEMBERS: readonly Completion[] = [
  {
    label: "niri",
    type: "variable",
    detail: "host API",
    info: "Injected layout host API (niri.addPane / addPipe / runAction / close_all).",
  },
  {
    label: "console",
    type: "variable",
    detail: "captured console",
    info: "Console output is collected by the shell.",
  },
  {
    label: "print",
    type: "function",
    detail: "(...data) ⇒ void",
    info: "Alias of console.log.",
  },
];

const OPTION_KEYS: readonly Completion[] = [
  {
    label: "id",
    type: "property",
    detail: "string",
    info: "Optional explicit node id.",
  },
  {
    label: "title",
    type: "property",
    detail: "string",
    info: "Pane title shown in the header and strip.",
  },
  {
    label: "size",
    type: "property",
    detail: '"fit" | "fill" | number',
    info: "Length along the parent pipe flow axis.",
  },
  {
    label: "pipeId",
    type: "property",
    detail: "string",
    info: "Target pipe id (addPane only).",
  },
];

function kindOptions(kinds: readonly string[]): readonly Completion[] {
  return kinds.map((label) => ({
    label,
    type: "constant",
    detail: "pane kind",
  }));
}

function actionOptions(actions: readonly string[]): readonly Completion[] {
  return actions.map((label) => ({
    label,
    type: "constant",
    detail: "host action",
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
): (context: CompletionContext) => CompletionResult | null {
  const kinds = host.kinds.length > 0 ? [...host.kinds] : [...FALLBACK_KINDS];
  const actions = [...(host.actions ?? [])];
  const kindsCompletion = kindOptions(kinds);
  const actionsCompletion = actionOptions(actions);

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
        options: NIRI_MEMBERS,
        validFor: /^[\w$]*$/,
      };
    }
    const consoleMember = context.matchBefore(/\bconsole\.[\w$]*$/);
    if (consoleMember) {
      return {
        from: consoleMember.from + "console.".length,
        options: CONSOLE_MEMBERS,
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
        options: OPTION_KEYS,
        validFor: /^[\w$]*$/,
      };
    }

    // Bare injected globals; don't fire after a normal member dot.
    const bare = context.matchBefore(/[A-Za-z_$][\w$]*$/);
    if (!bare) return null;
    if (context.state.sliceDoc(Math.max(0, bare.from - 1), bare.from) === ".") return null;
    return {
      from: bare.from,
      options: GLOBAL_MEMBERS,
      validFor: /^[\w$]*$/,
    };
  };
}
