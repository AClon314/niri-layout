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
  isHiddenCommand,
  isHiddenId,
  isHistoryNeutralCommand,
  preserveHiddenEntities,
  preserveUiPreferences,
  validateCommand,
  type CommandBounds,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutNode,
} from "@niri-layout/core";

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) out[key] = canonicalValue(record[key]);
    return out;
  }
  return value;
}

function collectSubtreeIds(doc: LayoutDoc, rootId: string, out: Set<string>): void {
  const visit = (id: string): void => {
    if (out.has(id)) return;
    const node = doc.nodes[id];
    if (!node) return;
    out.add(id);
    if (node.kind === "pipe") {
      for (const childId of node.children) visit(childId);
    } else if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    } else if (node.kind === "pane" && node.stackId) {
      visit(node.stackId);
    }
  };
  visit(rootId);
}

/** Semantic snapshot of `_`-prefixed hidden layers/nodes/stack items only. */
function hiddenSignature(doc: LayoutDoc): string {
  const hiddenLayers = doc.layers.filter((layer) => isHiddenId(layer.id));
  const hiddenIds = new Set<string>();
  for (const layer of hiddenLayers) collectSubtreeIds(doc, layer.rootId, hiddenIds);
  const hiddenRefs: unknown[] = [];
  for (const [id, node] of Object.entries(doc.nodes) as Array<[string, LayoutNode]>) {
    if (isHiddenId(id)) {
      hiddenIds.add(id);
      continue;
    }
    if (node.kind === "pipe") {
      for (const childId of node.children) {
        if (!isHiddenId(childId)) continue;
        hiddenIds.add(childId);
        collectSubtreeIds(doc, childId, hiddenIds);
      }
    } else if (node.kind === "stack") {
      for (const item of node.items) {
        if (!isHiddenId(item.id) && !isHiddenId(item.nodeId)) continue;
        hiddenRefs.push([id, item]);
        hiddenIds.add(item.nodeId);
        collectSubtreeIds(doc, item.nodeId, hiddenIds);
      }
    } else if (node.kind === "pane" && node.stackId && isHiddenId(node.stackId)) {
      hiddenRefs.push([id, node.stackId]);
      hiddenIds.add(node.stackId);
      collectSubtreeIds(doc, node.stackId, hiddenIds);
    }
  }
  const hiddenNodes = [...hiddenIds]
    .sort()
    .map((id) => [id, doc.nodes[id]])
    .filter((entry) => entry[1] !== undefined);
  return JSON.stringify(canonicalValue({ hiddenLayers, hiddenRefs, hiddenNodes }));
}

export interface DemoHistoryEntry {
  label?: string;
  command?: LayoutCommand;
  commands?: readonly LayoutCommand[];
}

export interface DemoHistory {
  readonly doc: LayoutDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Whether `_`-prefixed hidden entity commands participate in undo/redo. */
  readonly syncHidden: boolean;
  /** Toggle whether `_`-prefixed hidden entity commands participate in undo/redo. */
  setSyncHidden(enabled: boolean): void;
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
  /**
   * Include `_`-prefixed hidden entity commands in undo/redo history.
   * Default `false`: hidden commands apply without pushing undo or clearing
   * redo, and undo/redo/discardLast preserve current hidden entities.
   */
  syncHidden?: boolean;
}

export function createDemoHistory(
  initialDoc: LayoutDoc,
  options: DemoHistoryOptions = {},
): DemoHistory {
  const limit = Math.max(1, options.limit ?? 200);
  const bounds = options.bounds ?? {};
  const recordFocus = options.recordFocus ?? true;
  let syncHidden = options.syncHidden ?? false;
  let doc = initialDoc;
  let past: InternalEntry[] = [];
  let future: InternalEntry[] = [];

  const push = (entry: InternalEntry): void => {
    past.push(entry);
    if (past.length > limit) past.shift();
    future = [];
  };

  const restoreDoc = (target: LayoutDoc, current: LayoutDoc): LayoutDoc => {
    const next = preserveUiPreferences(target, current);
    if (syncHidden) return next;
    // Skip the hidden-entity overlay when hidden state is unchanged so undo/
    // redo keep the exact target reference and field ordering.
    if (hiddenSignature(next) === hiddenSignature(current)) return next;
    return preserveHiddenEntities(next, current);
  };

  const isSkipped = (current: LayoutDoc, command: LayoutCommand): boolean =>
    isHistoryNeutralCommand(command) ||
    (!recordFocus && isFocusCommand(command)) ||
    (!syncHidden && isHiddenCommand(current, command));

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
    setSyncHidden(enabled: boolean) {
      syncHidden = Boolean(enabled);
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
      if (!isSkipped(doc, command)) {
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
        if (!isSkipped(current, command)) applied.push(command);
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
      past.push({ ...entry, docBefore: doc });
      doc = restoreDoc(entry.docAfter, doc);
      return true;
    },
    reset(nextDoc) {
      doc = nextDoc;
      past = [];
      future = [];
    },
  };
}
