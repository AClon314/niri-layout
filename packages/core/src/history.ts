/**
 * Undo / redo over command history.
 *
 * Documents are immutable and structurally shared, so remembering the previous
 * document reference costs a pointer, not a copy: undo restores it verbatim and
 * redo re-applies the same command. That keeps history exact even for commands
 * with non-local effects (removing the last pane also removes its column).
 */
import {
  applyCommand,
  isFocusCommand,
  isHiddenCommand,
  isHistoryNeutralCommand,
  resolveBounds,
  validateCommand,
  type CommandBounds,
  type LayoutCommand,
} from "./commands.ts";
import {
  preserveHiddenEntities,
  preserveUiPreferences,
  type LayoutDoc,
} from "./doc.ts";

export interface HistoryOptions {
  /** Maximum number of undo steps kept. Default `200`. */
  limit?: number;
  bounds?: Partial<CommandBounds>;
  /**
   * Record `focus-pane` steps in the undo stack. Default `true`.
   *
   * Hosts whose undo button means "undo the last layout change" usually set
   * this to `false`: focus is applied to the document but never becomes its
   * own undo step, and it does not clear the redo stack.
   */
  recordFocus?: boolean;
  /**
   * Include `_`-prefixed hidden entity commands in undo/redo history.
   * Default `false`: hidden commands are applied without pushing undo or
   * clearing redo, and undo/redo/discardLast preserve current hidden entities.
   */
  syncHidden?: boolean;
}

export interface HistoryEntry {
  command: LayoutCommand;
  docBefore: LayoutDoc;
  /** Optional host-supplied label for history list UIs. */
  label?: string;
  /**
   * When present, this entry is a batch and redo must replay every command.
   * `command` is the first command of the batch (kept for compatibility).
   */
  commands?: readonly LayoutCommand[];
}

export interface LayoutHistory {
  readonly doc: LayoutDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Whether `_`-prefixed hidden entity commands participate in undo/redo. */
  readonly syncHidden: boolean;
  /** Applied commands, oldest first (excluding undone ones). */
  readonly entries: readonly HistoryEntry[];
  /** Undone commands waiting to be redone (next redo at the end). */
  readonly futureEntries: readonly HistoryEntry[];
  /** Toggle whether `_`-prefixed hidden entity commands participate in undo/redo. */
  setSyncHidden(enabled: boolean): void;
  /** Apply a command. Returns `true` when the document changed. */
  apply(command: LayoutCommand, label?: string): boolean;
  /** Apply many commands as one undo step. Returns `true` when anything changed. */
  applyBatch(commands: readonly LayoutCommand[], label?: string): boolean;
  /** Drop the latest undo entry, restoring its before-state without pushing redo. */
  discardLast(): boolean;
  undo(): boolean;
  redo(): boolean;
  /** Replace the document and clear history (e.g. after loading from storage). */
  reset(doc: LayoutDoc): void;
}

export function createHistory(initial: LayoutDoc, options: HistoryOptions = {}): LayoutHistory {
  const limit = Math.max(1, options.limit ?? 200);
  const bounds = resolveBounds(options.bounds ?? {});
  const recordFocus = options.recordFocus ?? true;
  let syncHidden = options.syncHidden ?? false;
  let doc = initial;
  let past: HistoryEntry[] = [];
  let future: HistoryEntry[] = [];

  const restoreDoc = (target: LayoutDoc, current: LayoutDoc): LayoutDoc => {
    let next = preserveUiPreferences(target, current);
    if (!syncHidden) next = preserveHiddenEntities(next, current);
    return next;
  };

  const isSkipped = (current: LayoutDoc, command: LayoutCommand): boolean =>
    isHistoryNeutralCommand(command) ||
    (!recordFocus && isFocusCommand(command)) ||
    (!syncHidden && isHiddenCommand(current, command));

  const commit = (command: LayoutCommand, label?: string): boolean => {
    if (validateCommand(doc, command) !== null) return false;
    const next = applyCommand(doc, command, bounds);
    if (next === doc) return false;
    if (!isSkipped(doc, command)) {
      past.push(label === undefined ? { command, docBefore: doc } : { command, docBefore: doc, label });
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
      const applied: HistoryEntry[] = [];
      let current = doc;
      for (const command of commands) {
        if (validateCommand(current, command) !== null) continue;
        const next = applyCommand(current, command, bounds);
        if (next === current) continue;
        if (!isSkipped(current, command)) {
          applied.push({ command, docBefore: current });
        }
        current = next;
      }
      if (current === start) return false;
      if (applied.length === 0) {
        // Only neutral/focus/hidden commands: apply them without creating an
        // undo step (and without clearing redo).
        doc = current;
        return true;
      }
      // A batch is a single undo step: remember the pre-batch document once.
      const batch = applied.map((entry) => entry.command);
      past.push(
        label === undefined
          ? { command: batch[0]!, docBefore: start, commands: batch }
          : { command: batch[0]!, docBefore: start, commands: batch, label },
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
      // Re-apply against the current doc (including current UI preferences / hidden entities).
      let current = doc;
      for (const command of entry.commands ?? [entry.command]) {
        const next = applyCommand(current, command, bounds);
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
