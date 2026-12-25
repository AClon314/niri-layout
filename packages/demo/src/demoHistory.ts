/**
 * Demo-level single-document history over `LayoutDoc`.
 *
 * `@niri-layout/core` owns the immutable command history primitives; the demo
 * adds host-specific behavior on top: keeping UI preferences neutral during
 * undo/redo/discard, and exposing labels/entry snapshots for the in-layout
 * history pane. Window layers live in the same `LayoutDoc`, so floating/undock
 * actions are ordinary command batches with single-step undo.
 */
import {
  applyCommand,
  isFocusCommand,
  isHistoryNeutralCommand,
  preserveUiPreferences,
  validateCommand,
  type CommandBounds,
  type LayoutCommand,
  type LayoutDoc,
} from "@niri-layout/core";

export interface DemoHistoryEntry {
  label?: string;
  command?: LayoutCommand;
  commands?: readonly LayoutCommand[];
}

export interface DemoHistory {
  readonly doc: LayoutDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly entries: readonly DemoHistoryEntry[];
  readonly futureEntries: readonly DemoHistoryEntry[];
  apply(command: LayoutCommand, label?: string): boolean;
  applyBatch(commands: readonly LayoutCommand[], label?: string): boolean;
  /** Drop the latest undo entry, restoring its before-state without redo. */
  discardLast(): boolean;
  undo(): boolean;
  redo(): boolean;
  reset(doc: LayoutDoc): void;
}

interface InternalEntry extends DemoHistoryEntry {
  docBefore: LayoutDoc;
  docAfter: LayoutDoc;
}

export interface DemoHistoryOptions {
  limit?: number;
  bounds?: Partial<CommandBounds>;
  recordFocus?: boolean;
}

export function createDemoHistory(
  initialDoc: LayoutDoc,
  options: DemoHistoryOptions = {},
): DemoHistory {
  const limit = Math.max(1, options.limit ?? 200);
  const bounds = options.bounds ?? {};
  const recordFocus = options.recordFocus ?? true;
  let doc = initialDoc;
  let past: InternalEntry[] = [];
  let future: InternalEntry[] = [];

  const push = (entry: InternalEntry): void => {
    past.push(entry);
    if (past.length > limit) past.shift();
    future = [];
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
    get entries() {
      return past;
    },
    get futureEntries() {
      return future;
    },
    apply(command, label) {
      if (validateCommand(doc, command) !== null) return false;
      const next = applyCommand(doc, command, bounds);
      if (next === doc) return false;
      const skip =
        isHistoryNeutralCommand(command) || (!recordFocus && isFocusCommand(command));
      if (!skip) {
        push({
          ...(label !== undefined ? { label } : {}),
          command,
          docBefore: doc,
          docAfter: next,
        });
      }
      doc = next;
      return true;
    },
    applyBatch(commands, label) {
      if (commands.length === 0) return false;
      const startDoc = doc;
      let current = doc;
      const applied: LayoutCommand[] = [];
      for (const command of commands) {
        if (validateCommand(current, command) !== null) continue;
        const next = applyCommand(current, command, bounds);
        if (next === current) continue;
        if (!isHistoryNeutralCommand(command) && (recordFocus || !isFocusCommand(command))) {
          applied.push(command);
        }
        current = next;
      }
      if (current === startDoc) return false;
      if (applied.length === 0) {
        doc = current;
        return true;
      }
      push({
        ...(label !== undefined ? { label } : {}),
        command: applied[0]!,
        commands: applied,
        docBefore: startDoc,
        docAfter: current,
      });
      doc = current;
      return true;
    },
    discardLast() {
      const entry = past.pop();
      if (!entry) return false;
      doc = preserveUiPreferences(entry.docBefore, doc);
      return true;
    },
    undo() {
      const entry = past.pop();
      if (!entry) return false;
      future.push(entry);
      doc = preserveUiPreferences(entry.docBefore, doc);
      return true;
    },
    redo() {
      const entry = future.pop();
      if (!entry) return false;
      past.push({ ...entry, docBefore: doc });
      doc = preserveUiPreferences(entry.docAfter, doc);
      return true;
    },
    reset(nextDoc) {
      doc = nextDoc;
      past = [];
      future = [];
    },
  };
}
