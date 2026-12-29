/**
 * Undo / redo over stack-only command history.
 *
 * Mirrors `LayoutHistory` (doc/canUndo/canRedo/syncHidden/entries/futureEntries/
 * setSyncHidden/apply/applyBatch/discardLast/undo/redo/reset) but calls the
 * zero-Pipe stack reducer. Documents are immutable, so entries store previous
 * document references; `preserveUiPreferences` and `preserveHiddenEntities`
 * keep UI preferences and `_` hidden entities stable across undo/redo.
 */
import {
  applyStackCommand,
  isStackFocusCommand,
  isStackHiddenCommand,
  isStackHistoryNeutralCommand,
  validateStackCommand,
  type StackCommand,
} from "./commands.ts";
import {
  preserveHiddenEntities,
  preserveUiPreferences,
  type LayoutDoc,
} from "./primitives.ts";

export interface StackHistoryOptions {
  /** Maximum number of undo steps kept. Default `200`. */
  limit?: number;
  /** Record `focusPane`/`focusLayer` steps in undo history. Default `true`. */
  recordFocus?: boolean;
  /** Include `_`-prefixed hidden entity commands in undo history. Default `false`. */
  syncHidden?: boolean;
  /** Accepted for interface parity with `HistoryOptions`; unused by stack commands. */
  bounds?: unknown;
}

export interface StackHistoryEntry {
  command: StackCommand;
  docBefore: LayoutDoc;
  label?: string;
  /** Present when this entry is a batch; redo replays every command. */
  commands?: readonly StackCommand[];
}

export interface StackHistory {
  readonly doc: LayoutDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly syncHidden: boolean;
  readonly entries: readonly StackHistoryEntry[];
  readonly futureEntries: readonly StackHistoryEntry[];
  setSyncHidden(enabled: boolean): void;
  apply(command: StackCommand, label?: string): boolean;
  applyBatch(commands: readonly StackCommand[], label?: string): boolean;
  discardLast(): boolean;
  undo(): boolean;
  redo(): boolean;
  reset(doc: LayoutDoc): void;
}

export function createStackHistory(
  initial: LayoutDoc,
  options: StackHistoryOptions = {},
): StackHistory {
  const limit = Math.max(1, options.limit ?? 200);
  const recordFocus = options.recordFocus ?? true;
  let syncHidden = options.syncHidden ?? false;
  let doc = initial;
  let past: StackHistoryEntry[] = [];
  let future: StackHistoryEntry[] = [];

  const restoreDoc = (target: LayoutDoc, current: LayoutDoc): LayoutDoc => {
    let next = preserveUiPreferences(target, current);
    if (!syncHidden) next = preserveHiddenEntities(next, current);
    return next;
  };

  const isSkipped = (current: LayoutDoc, command: StackCommand): boolean =>
    isStackHistoryNeutralCommand(command) ||
    (!recordFocus && isStackFocusCommand(command)) ||
    (!syncHidden && isStackHiddenCommand(current, command));

  const commit = (command: StackCommand, label?: string): boolean => {
    if (validateStackCommand(doc, command) !== null) return false;
    const next = applyStackCommand(doc, command);
    if (next === doc) return false;
    if (!isSkipped(doc, command)) {
      past.push(
        label === undefined ? { command, docBefore: doc } : { command, docBefore: doc, label },
      );
      if (past.length > limit) past.shift();
      future = [];
    }
    doc = next;
    return true;
  };

  return {
    get doc() {
      return doc;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    get syncHidden() {
      return syncHidden;
    },
    get entries() {
      return past;
    },
    get futureEntries() {
      return future;
    },
    setSyncHidden(enabled: boolean) {
      syncHidden = Boolean(enabled);
    },
    apply: commit,
    applyBatch(commands, label) {
      if (commands.length === 0) return false;
      const start = doc;
      const applied: StackCommand[] = [];
      let current = doc;
      for (const command of commands) {
        if (validateStackCommand(current, command) !== null) continue;
        const next = applyStackCommand(current, command);
        if (next === current) continue;
        if (!isSkipped(current, command)) applied.push(command);
        current = next;
      }
      if (current === start) return false;
      if (applied.length === 0) {
        doc = current;
        return true;
      }
      past.push(
        label === undefined
          ? { command: applied[0]!, docBefore: start, commands: applied }
          : { command: applied[0]!, docBefore: start, commands: applied, label },
      );
      while (past.length > limit) past.shift();
      future = [];
      doc = current;
      return true;
    },
    discardLast() {
      const entry = past.pop();
      if (!entry) return false;
      doc = restoreDoc(entry.docBefore, doc);
      return true;
    },
    undo() {
      const entry = past.pop();
      if (!entry) return false;
      future.push(entry);
      doc = restoreDoc(entry.docBefore, doc);
      return true;
    },
    redo() {
      const entry = future.pop();
      if (!entry) return false;
      let current = doc;
      for (const command of entry.commands ?? [entry.command]) {
        const next = applyStackCommand(current, command);
        if (next !== current) current = next;
      }
      current = restoreDoc(current, doc);
      if (current === doc) return false;
      past.push({ ...entry, docBefore: doc });
      doc = current;
      return true;
    },
    reset(next) {
      doc = next;
      past = [];
      future = [];
    },
  };
}
