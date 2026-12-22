/**
 * Demo-level combined history over `LayoutDoc` and `FloatingDoc`.
 *
 * `@niri-layout/core` and `@niri-layout/floating` intentionally own no shared
 * history: the host composes their immutable snapshots. Each undo step stores
 * both documents; drags/resizes already commit one floating command, and a
 * combined action (dock-back) commits layout + floating changes as one step.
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
import {
  applyFloatingCommand,
  isFloatingFocusCommand,
  validateFloatingCommand,
  type FloatingCommand,
  type FloatingDoc,
} from "@niri-layout/floating";

export interface DemoHistoryEntry {
  label?: string;
  command?: LayoutCommand;
  commands?: readonly LayoutCommand[];
  floatingCommand?: FloatingCommand;
  floatingCommands?: readonly FloatingCommand[];
}

export interface DemoHistory {
  readonly doc: LayoutDoc;
  readonly floating: FloatingDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly entries: readonly DemoHistoryEntry[];
  readonly futureEntries: readonly DemoHistoryEntry[];
  apply(command: LayoutCommand, label?: string): boolean;
  applyBatch(commands: readonly LayoutCommand[], label?: string): boolean;
  applyFloating(command: FloatingCommand, label?: string): boolean;
  applyFloatingBatch(commands: readonly FloatingCommand[], label?: string): boolean;
  applyCombined(
    layoutCommands: readonly LayoutCommand[],
    floatingCommands: readonly FloatingCommand[],
    label?: string,
  ): boolean;
  /** Drop the latest undo entry, restoring its before-state without redo. */
  discardLast(): boolean;
  undo(): boolean;
  redo(): boolean;
  reset(doc: LayoutDoc, floating?: FloatingDoc): void;
}

interface InternalEntry extends DemoHistoryEntry {
  layoutBefore: LayoutDoc;
  layoutAfter: LayoutDoc;
  floatingBefore: FloatingDoc;
  floatingAfter: FloatingDoc;
}

export interface DemoHistoryOptions {
  limit?: number;
  bounds?: Partial<CommandBounds>;
  recordFocus?: boolean;
}

export function createDemoHistory(
  initialDoc: LayoutDoc,
  initialFloating: FloatingDoc,
  options: DemoHistoryOptions = {},
): DemoHistory {
  const limit = Math.max(1, options.limit ?? 200);
  const bounds = options.bounds ?? {};
  const recordFocus = options.recordFocus ?? true;
  let doc = initialDoc;
  let floating = initialFloating;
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
    get floating() {
      return floating;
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
          layoutBefore: doc,
          layoutAfter: next,
          floatingBefore: floating,
          floatingAfter: floating,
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
        layoutBefore: startDoc,
        layoutAfter: current,
        floatingBefore: floating,
        floatingAfter: floating,
      });
      doc = current;
      return true;
    },
    applyFloating(command, label) {
      if (validateFloatingCommand(floating, command) !== null) return false;
      const next = applyFloatingCommand(floating, command);
      if (next === floating) return false;
      const skip = !recordFocus && isFloatingFocusCommand(command);
      if (!skip) {
        push({
          ...(label !== undefined ? { label } : {}),
          floatingCommand: command,
          layoutBefore: doc,
          layoutAfter: doc,
          floatingBefore: floating,
          floatingAfter: next,
        });
      }
      floating = next;
      return true;
    },
    applyFloatingBatch(commands, label) {
      if (commands.length === 0) return false;
      const startFloating = floating;
      let current = floating;
      const applied: FloatingCommand[] = [];
      for (const command of commands) {
        if (validateFloatingCommand(current, command) !== null) continue;
        const next = applyFloatingCommand(current, command);
        if (next === current) continue;
        if (recordFocus || !isFloatingFocusCommand(command)) applied.push(command);
        current = next;
      }
      if (current === startFloating) return false;
      if (applied.length === 0) {
        floating = current;
        return true;
      }
      push({
        ...(label !== undefined ? { label } : {}),
        floatingCommand: applied[0]!,
        floatingCommands: applied,
        layoutBefore: doc,
        layoutAfter: doc,
        floatingBefore: startFloating,
        floatingAfter: current,
      });
      floating = current;
      return true;
    },
    applyCombined(layoutCommands, floatingCommands, label) {
      const startDoc = doc;
      const startFloating = floating;
      let nextDoc = doc;
      let nextFloating = floating;
      const appliedLayout: LayoutCommand[] = [];
      const appliedFloating: FloatingCommand[] = [];
      let recorded = false;
      for (const command of layoutCommands) {
        if (validateCommand(nextDoc, command) !== null) continue;
        const next = applyCommand(nextDoc, command, bounds);
        if (next === nextDoc) continue;
        if (
          !isHistoryNeutralCommand(command) &&
          (recordFocus || !isFocusCommand(command))
        ) {
          appliedLayout.push(command);
          recorded = true;
        }
        nextDoc = next;
      }
      for (const command of floatingCommands) {
        if (validateFloatingCommand(nextFloating, command) !== null) continue;
        const next = applyFloatingCommand(nextFloating, command);
        if (next === nextFloating) continue;
        if (recordFocus || !isFloatingFocusCommand(command)) {
          appliedFloating.push(command);
          recorded = true;
        }
        nextFloating = next;
      }
      if (nextDoc === startDoc && nextFloating === startFloating) return false;
      if (!recorded) {
        doc = nextDoc;
        floating = nextFloating;
        return true;
      }
      push({
        ...(label !== undefined ? { label } : {}),
        ...(appliedLayout[0] ? { command: appliedLayout[0] } : {}),
        ...(appliedLayout.length > 0 ? { commands: appliedLayout } : {}),
        ...(appliedFloating[0] ? { floatingCommand: appliedFloating[0] } : {}),
        ...(appliedFloating.length > 0 ? { floatingCommands: appliedFloating } : {}),
        layoutBefore: startDoc,
        layoutAfter: nextDoc,
        floatingBefore: startFloating,
        floatingAfter: nextFloating,
      });
      doc = nextDoc;
      floating = nextFloating;
      return true;
    },
    discardLast() {
      const entry = past.pop();
      if (!entry) return false;
      doc = preserveUiPreferences(entry.layoutBefore, doc);
      floating = entry.floatingBefore;
      return true;
    },
    undo() {
      const entry = past.pop();
      if (!entry) return false;
      future.push(entry);
      doc = preserveUiPreferences(entry.layoutBefore, doc);
      floating = entry.floatingBefore;
      return true;
    },
    redo() {
      const entry = future.pop();
      if (!entry) return false;
      past.push({
        ...entry,
        layoutBefore: doc,
        floatingBefore: floating,
      });
      doc = preserveUiPreferences(entry.layoutAfter, doc);
      floating = entry.floatingAfter;
      return true;
    },
    reset(nextDoc, nextFloating = floating) {
      doc = nextDoc;
      floating = nextFloating;
      past = [];
      future = [];
    },
  };
}
