/**
 * Pure lazy/iterative & cancellable async tree engine shared by tabs trees,
 * pipe-scoped layers trees and the global layers manager.
 *
 * Zero runtime dependencies, zero DOM/Node globals. The pull-based generator
 * never materializes the whole tree and never descends into collapsed rows, so
 * huge documents stay cheap to browse and search in bounded chunks.
 */
import {
  activeLayer,
  getPipe,
  getStack,
  isHiddenId,
  isLayerVisible,
  isStackItemInteractive,
  isStackItemVisible,
  resolvePaneCloseable,
  resolvePipeUngroupable,
  type Layer,
  type LayerId,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type StackItem,
  type StackNode,
} from "./doc.ts";

export type LayoutTreeScope =
  | { kind: "pipe-tabs"; pipeId: NodeId }
  | { kind: "pipe-layers"; pipeId: NodeId }
  | { kind: "global-layers" };

export type LayoutTreeRowKind = "layer" | "pipe" | "pane" | "stack" | "stack-item";

export interface LayoutTreeRow {
  key: string;
  kind: LayoutTreeRowKind;
  id: string;
  depth: number;
  parentKey: string | null;
  layerId: LayerId | null;
  stackId?: NodeId;
  paneId?: NodeId;
  label: string;
  hasChildren: boolean;
  childCount: number;
  expanded: boolean;
  hiddenPrefix: boolean;
  closeable: boolean;
  ungroupable: boolean;
  active: boolean;
  activePath: boolean;
  visible: boolean;
}

export interface IterateTreeOptions {
  scope: LayoutTreeScope;
  /** Row keys or entity ids whose children are expanded. */
  expandedIds?: ReadonlySet<string>;
  /** Override: expand every row (used by search / export). */
  expandAll?: boolean;
  /** Include `_`-prefixed hidden entities (default false). */
  showHidden?: boolean;
  /** Maximum row depth (inclusive; root rows are depth 0). */
  maxDepth?: number;
  activeLayerId?: LayerId | null;
  activePaneId?: PaneId | null;
  activePathIds?: ReadonlySet<string>;
}

type PaneId = NodeId;

interface TreeContext {
  doc: LayoutDoc;
  showHidden: boolean;
  expandAll: boolean;
  expandedIds: ReadonlySet<string> | undefined;
  maxDepth: number | undefined;
  activeLayerId: LayerId | null;
  activePaneId: PaneId | null;
  activePathKeys: ReadonlySet<string>;
  activePathIdsOverride: ReadonlySet<string> | undefined;
  optionsScope: LayoutTreeScope;
}

const layerRowKey = (id: LayerId): string => `layer:${id}`;
const nodeRowKey = (id: NodeId): string => `${"node"}:${id}`;
const stackItemRowKey = (stackId: NodeId, itemId: LayerId): string =>
  `stack-item:${stackId}:${itemId}`;

function hiddenFor(id: string, inherited: boolean, showHidden: boolean): boolean {
  const hidden = inherited || isHiddenId(id);
  return !showHidden && hidden;
}

function itemHidden(item: StackItem, inherited: boolean, showHidden: boolean): boolean {
  const hidden = inherited || isHiddenId(item.id) || isHiddenId(item.nodeId);
  return !showHidden && hidden;
}

function firstPaneIdLocal(
  doc: LayoutDoc,
  rootId: NodeId,
  seen: Set<NodeId> = new Set(),
): NodeId | null {
  if (seen.has(rootId)) return null;
  seen.add(rootId);
  const node = doc.nodes[rootId];
  if (!node) return null;
  if (node.kind === "pane") return node.id;
  if (node.kind === "pipe") {
    for (const childId of node.children) {
      const found = firstPaneIdLocal(doc, childId, seen);
      if (found !== null) return found;
    }
    return null;
  }
  for (let index = node.items.length - 1; index >= 0; index -= 1) {
    const item = node.items[index]!;
    if (!isStackItemInteractive(item) && !isStackItemVisible(item)) continue;
    const found = firstPaneIdLocal(doc, item.nodeId, seen);
    if (found !== null) return found;
  }
  for (let index = node.items.length - 1; index >= 0; index -= 1) {
    const found = firstPaneIdLocal(doc, node.items[index]!.nodeId, seen);
    if (found !== null) return found;
  }
  return null;
}

function labelForNode(
  doc: LayoutDoc,
  node: LayoutNode,
  seen: Set<NodeId> = new Set(),
): string {
  if (node.kind === "pane") return node.title ?? node.id;
  if (node.kind === "stack") {
    if (node.label !== undefined) return node.label;
    const paneId = firstPaneIdLocal(doc, node.id);
    if (paneId) {
      const pane = doc.nodes[paneId];
      return pane?.kind === "pane" ? (pane.title ?? paneId) : paneId;
    }
    return node.id;
  }
  if (node.children.length === 1 && !seen.has(node.id)) {
    seen.add(node.id);
    const only = node.children[0]!;
    const child = doc.nodes[only];
    if (child) return labelForNode(doc, child, seen);
  }
  if (node.label !== undefined) return node.label;
  const paneId = firstPaneIdLocal(doc, node.id);
  if (paneId) {
    const pane = doc.nodes[paneId];
    return pane?.kind === "pane" ? (pane.title ?? paneId) : paneId;
  }
  return node.id;
}

function closeableForNode(node: LayoutNode): boolean {
  if (node.kind === "pane") return resolvePaneCloseable(node);
  return true;
}

function ungroupableForNode(node: LayoutNode): boolean {
  if (node.kind === "pipe") return resolvePipeUngroupable(node);
  return true;
}

function stackItemLabel(doc: LayoutDoc, item: StackItem): string {
  if (typeof item.name === "string" && item.name.trim().length > 0) return item.name.trim();
  const node = doc.nodes[item.nodeId];
  if (node) return labelForNode(doc, node);
  return item.id;
}

function countAllowedChildren(
  ctx: TreeContext,
  node: LayoutNode,
  inheritedHidden: boolean,
): number {
  // O(1) structural counts: reading child ids/items is deferred until the
  // row is actually expanded, keeping collapsed traversal strictly lazy.
  if (node.kind === "pipe") return node.children.length;
  if (node.kind === "pane") {
    if (!node.stackId) return 0;
    const stack = ctx.doc.nodes[node.stackId];
    if (!stack || stack.kind !== "stack") return 0;
    return hiddenFor(node.stackId, inheritedHidden, ctx.showHidden) ? 0 : 1;
  }
  return node.items.length;
}

function isExpandedRequested(ctx: TreeContext, key: string, id: string): boolean {
  if (ctx.expandAll) return true;
  const expanded = ctx.expandedIds;
  if (!expanded) return false;
  return expanded.has(key) || expanded.has(id);
}

function rowActivePath(ctx: TreeContext, key: string, id: string): boolean {
  if (ctx.activePathIdsOverride) {
    return ctx.activePathIdsOverride.has(key) || ctx.activePathIdsOverride.has(id);
  }
  return ctx.activePathKeys.has(key) || ctx.activePathKeys.has(id);
}

function finishRow(
  ctx: TreeContext,
  spec: {
    key: string;
    kind: LayoutTreeRowKind;
    id: string;
    depth: number;
    parentKey: string | null;
    layerId: LayerId | null;
    stackId?: NodeId;
    paneId?: NodeId;
    label: string;
    childCount: number;
    hiddenPrefix: boolean;
    closeable: boolean;
    ungroupable: boolean;
    visible: boolean;
    active: boolean;
  },
): LayoutTreeRow {
  const hasChildren = spec.childCount > 0;
  const canDescend = ctx.maxDepth === undefined || spec.depth < ctx.maxDepth;
  const expanded =
    hasChildren && canDescend && isExpandedRequested(ctx, spec.key, spec.id);
  const activePath = rowActivePath(ctx, spec.key, spec.id);
  const active =
    spec.kind === "layer"
      ? spec.active
      : spec.kind === "pane"
        ? spec.active
        : spec.kind === "stack-item"
          ? spec.active || activePath
          : activePath && ctx.activePaneId !== null;
  return {
    key: spec.key,
    kind: spec.kind,
    id: spec.id,
    depth: spec.depth,
    parentKey: spec.parentKey,
    layerId: spec.layerId,
    ...(spec.stackId !== undefined ? { stackId: spec.stackId } : {}),
    ...(spec.paneId !== undefined ? { paneId: spec.paneId } : {}),
    label: spec.label,
    hasChildren,
    childCount: spec.childCount,
    expanded,
    hiddenPrefix: spec.hiddenPrefix,
    closeable: spec.closeable,
    ungroupable: spec.ungroupable,
    active,
    activePath,
    visible: spec.visible,
  };
}

function makeLayerRow(
  ctx: TreeContext,
  layer: Layer,
  depth: number,
  parentKey: string | null,
  inheritedHidden: boolean,
): LayoutTreeRow {
  const hidden = inheritedHidden || isHiddenId(layer.id);
  const visible = isLayerVisible(layer);
  const root = ctx.doc.nodes[layer.rootId];
  const rootAllowed =
    root !== undefined && !hiddenFor(layer.rootId, hidden, ctx.showHidden);
  return finishRow(ctx, {
    key: layerRowKey(layer.id),
    kind: "layer",
    id: layer.id,
    depth,
    parentKey,
    layerId: layer.id,
    label:
      typeof layer.name === "string" && layer.name.trim().length > 0
        ? layer.name.trim()
        : layer.id,
    childCount: rootAllowed ? 1 : 0,
    hiddenPrefix: hidden,
    closeable: true,
    ungroupable: true,
    visible,
    active: layer.id === ctx.activeLayerId,
  });
}

function makeNodeRow(
  ctx: TreeContext,
  node: LayoutNode,
  depth: number,
  parentKey: string | null,
  layerId: LayerId | null,
  inheritedHidden: boolean,
  inheritedVisible: boolean,
): LayoutTreeRow {
  const hidden = inheritedHidden || isHiddenId(node.id);
  const visible =
    inheritedVisible &&
    (node.kind === "stack" || node.kind === "pipe" || node.kind === "pane");
  const nodePaneId =
    node.kind === "pane" ? node.id : undefined;
  return finishRow(ctx, {
    key: nodeRowKey(node.id),
    kind: node.kind,
    id: node.id,
    depth,
    parentKey,
    layerId,
    ...(node.kind === "stack" ? { stackId: node.id } : {}),
    ...(nodePaneId !== undefined ? { paneId: nodePaneId } : {}),
    label: labelForNode(ctx.doc, node),
    childCount: countAllowedChildren(ctx, node, hidden),
    hiddenPrefix: hidden,
    closeable: closeableForNode(node),
    ungroupable: ungroupableForNode(node),
    visible,
    active: node.kind === "pane" ? node.id === ctx.activePaneId : false,
  });
}

function makeStackItemRow(
  ctx: TreeContext,
  stack: StackNode,
  item: StackItem,
  depth: number,
  parentKey: string | null,
  layerId: LayerId | null,
  inheritedHidden: boolean,
  inheritedVisible: boolean,
): LayoutTreeRow {
  const hidden =
    inheritedHidden || isHiddenId(item.id) || isHiddenId(item.nodeId);
  const node = ctx.doc.nodes[item.nodeId];
  const nodeAllowed =
    node !== undefined && !hiddenFor(item.nodeId, hidden, ctx.showHidden);
  const childCount = nodeAllowed ? 1 : 0;
  const visible = inheritedVisible && isStackItemVisible(item);
  return finishRow(ctx, {
    key: stackItemRowKey(stack.id, item.id),
    kind: "stack-item",
    id: item.id,
    depth,
    parentKey,
    layerId,
    stackId: stack.id,
    ...(node?.kind === "pane" ? { paneId: node.id } : {}),
    label: stackItemLabel(ctx.doc, item),
    childCount,
    hiddenPrefix: hidden,
    closeable: node ? closeableForNode(node) : true,
    ungroupable: node ? ungroupableForNode(node) : true,
    visible,
    active: node?.kind === "pane" ? node.id === ctx.activePaneId : false,
  });
}

function* yieldChildNodeRow(
  ctx: TreeContext,
  nodeId: NodeId,
  depth: number,
  parentKey: string | null,
  layerId: LayerId | null,
  inheritedHidden: boolean,
  inheritedVisible: boolean,
): Generator<LayoutTreeRow, void, void> {
  const node = ctx.doc.nodes[nodeId];
  if (!node) return;
  if (hiddenFor(nodeId, inheritedHidden, ctx.showHidden)) return;
  yield makeNodeRow(
    ctx,
    node,
    depth,
    parentKey,
    layerId,
    inheritedHidden,
    inheritedVisible,
  );
}

function* childrenOfRow(
  ctx: TreeContext,
  row: LayoutTreeRow,
): Generator<LayoutTreeRow, void, void> {
  const depth = row.depth + 1;
  const parentKey = row.key;
  const inheritedHidden = row.hiddenPrefix;
  const inheritedVisible = row.visible;
  const doc = ctx.doc;
  if (row.kind === "layer") {
    const layer = doc.layers.find((entry) => entry.id === row.id);
    if (!layer) return;
    yield* yieldChildNodeRow(
      ctx,
      layer.rootId,
      depth,
      parentKey,
      layer.id,
      inheritedHidden,
      inheritedVisible,
    );
    return;
  }
  if (row.kind === "stack-item") {
    if (!row.stackId) return;
    const stack = getStack(doc, row.stackId);
    const item = stack?.items.find((entry) => entry.id === row.id);
    if (!item) return;
    yield* yieldChildNodeRow(
      ctx,
      item.nodeId,
      depth,
      parentKey,
      row.layerId,
      inheritedHidden,
      inheritedVisible,
    );
    return;
  }
  const node = doc.nodes[row.id];
  if (!node) return;
  if (node.kind === "pipe") {
    for (const childId of node.children) {
      yield* yieldChildNodeRow(
        ctx,
        childId,
        depth,
        parentKey,
        row.layerId,
        inheritedHidden,
        inheritedVisible,
      );
    }
    return;
  }
  if (node.kind === "pane") {
    if (!node.stackId) return;
    if (hiddenFor(node.stackId, inheritedHidden, ctx.showHidden)) return;
    yield* yieldChildNodeRow(
      ctx,
      node.stackId,
      depth,
      parentKey,
      row.layerId,
      inheritedHidden,
      inheritedVisible,
    );
    return;
  }
  for (let index = node.items.length - 1; index >= 0; index -= 1) {
    const item = node.items[index]!;
    if (!doc.nodes[item.nodeId]) continue;
    if (itemHidden(item, inheritedHidden, ctx.showHidden)) continue;
    yield makeStackItemRow(
      ctx,
      node,
      item,
      depth,
      parentKey,
      row.layerId,
      inheritedHidden,
      inheritedVisible,
    );
  }
}

function layerContainsNode(doc: LayoutDoc, rootId: NodeId, targetId: NodeId): boolean {
  const stack: NodeId[] = [rootId];
  const seen = new Set<NodeId>();
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === targetId) return true;
    const node = doc.nodes[id];
    if (!node) continue;
    if (node.kind === "pipe") {
      for (const childId of node.children) stack.push(childId);
    } else if (node.kind === "stack") {
      for (const item of node.items) stack.push(item.nodeId);
    } else if (node.stackId) {
      stack.push(node.stackId);
    }
  }
  return false;
}

function layerIdOfNodeLocal(doc: LayoutDoc, nodeId: NodeId): LayerId | null {
  for (let index = doc.layers.length - 1; index >= 0; index -= 1) {
    const layer = doc.layers[index]!;
    if (layerContainsNode(doc, layer.rootId, nodeId)) return layer.id;
  }
  return null;
}

function pathWithinLayer(
  doc: LayoutDoc,
  rootId: NodeId,
  targetId: NodeId,
): NodeId[] | null {
  const stack: Array<{ id: NodeId; path: NodeId[] }> = [{ id: rootId, path: [rootId] }];
  const seen = new Set<NodeId>();
  while (stack.length > 0) {
    const frame = stack.pop()!;
    if (seen.has(frame.id)) continue;
    seen.add(frame.id);
    if (frame.id === targetId) return frame.path;
    const node = doc.nodes[frame.id];
    if (!node) continue;
    if (node.kind === "pipe") {
      for (let index = node.children.length - 1; index >= 0; index -= 1) {
        stack.push({ id: node.children[index]!, path: [...frame.path, node.children[index]!] });
      }
    } else if (node.kind === "stack") {
      for (let index = node.items.length - 1; index >= 0; index -= 1) {
        const childId = node.items[index]!.nodeId;
        stack.push({ id: childId, path: [...frame.path, childId] });
      }
    } else if (node.stackId) {
      stack.push({ id: node.stackId, path: [...frame.path, node.stackId] });
    }
  }
  return null;
}

function* rootRows(ctx: TreeContext): Generator<LayoutTreeRow, void, void> {
  const scope = ctx.optionsScope;
  if (scope.kind === "global-layers") {
    for (let index = ctx.doc.layers.length - 1; index >= 0; index -= 1) {
      const layer = ctx.doc.layers[index]!;
      if (hiddenFor(layer.id, false, ctx.showHidden)) continue;
      yield makeLayerRow(ctx, layer, 0, null, false);
    }
    return;
  }
  const pipe = getPipe(ctx.doc, scope.pipeId);
  if (!pipe) return;
  const rootHidden = isHiddenId(pipe.id);
  if (scope.kind === "pipe-layers") {
    if (hiddenFor(pipe.id, false, ctx.showHidden)) return;
    yield makeNodeRow(
      ctx,
      pipe,
      0,
      null,
      layerIdOfNodeLocal(ctx.doc, pipe.id),
      false,
      true,
    );
    return;
  }
  // pipe-tabs: direct children under the pipe (root pipe itself not emitted).
  if (hiddenFor(pipe.id, rootHidden, ctx.showHidden) && !ctx.showHidden) return;
  const layerId = layerIdOfNodeLocal(ctx.doc, pipe.id);
  for (const childId of pipe.children) {
    yield* yieldChildNodeRow(
      ctx,
      childId,
      0,
      null,
      layerId,
      rootHidden,
      true,
    );
  }
}


/**
 * Pure lazy generator over a document tree. Collapsed rows are never
 * descended into and cycle guards keep corrupted graphs terminate-safe.
 */
export function* iterateLayoutTree(
  doc: LayoutDoc,
  options: IterateTreeOptions,
): Generator<LayoutTreeRow, void, void> {
  const activeLayerEntry =
    options.activeLayerId !== undefined
      ? (doc.layers.find((layer) => layer.id === options.activeLayerId) ?? null)
      : activeLayer(doc);
  const activeLayerId = activeLayerEntry?.id ?? options.activeLayerId ?? null;
  const activePaneId =
    options.activePaneId !== undefined
      ? options.activePaneId
      : (activeLayerEntry?.activePaneId ?? null);
  const activePathKeys = collectActivePathKeys(doc, options.scope);
  const maxDepth =
    options.maxDepth !== undefined && Number.isFinite(options.maxDepth)
      ? Math.max(0, Math.floor(options.maxDepth))
      : undefined;
  const ctx: TreeContext = {
    doc,
    showHidden: options.showHidden === true,
    expandAll: options.expandAll === true,
    expandedIds: options.expandedIds,
    maxDepth,
    activeLayerId,
    activePaneId,
    activePathKeys,
    activePathIdsOverride: options.activePathIds,
    optionsScope: options.scope,
  };
  const stack: Array<Iterator<LayoutTreeRow, void, void>> = [];
  const seenRows = new Set<string>();
  const root = rootRows(ctx);
  stack.push(root);
  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const next = top.next();
    if (next.done) {
      stack.pop();
      continue;
    }
    const row = next.value;
    if (seenRows.has(row.key)) continue;
    seenRows.add(row.key);
    yield row;
    if (row.hasChildren && row.expanded) {
      stack.push(childrenOfRow(ctx, row));
    }
  }
}

interface PendingPage {
  row: LayoutTreeRow;
}

const pendingPages = new WeakMap<Iterator<LayoutTreeRow>, PendingPage>();

/**
 * Pull at most `pageSize` rows from an iterator, peeking one step to report
 * `hasMore` without traversing the rest of the tree. A peeked row is buffered
 * for the next `takeTreePage` call on the same iterator.
 */
export function takeTreePage(
  iter: Iterator<LayoutTreeRow>,
  pageSize: number,
): { rows: LayoutTreeRow[]; hasMore: boolean } {
  const limit =
    typeof pageSize === "number" && Number.isFinite(pageSize)
      ? Math.max(0, Math.floor(pageSize))
      : 0;
  if (limit === 0) return { rows: [], hasMore: false };
  const rows: LayoutTreeRow[] = [];
  const pending = pendingPages.get(iter);
  if (pending) {
    rows.push(pending.row);
    pendingPages.delete(iter);
  }
  while (rows.length < limit) {
    const next = iter.next();
    if (next.done) return { rows, hasMore: false };
    rows.push(next.value);
  }
  const peek = iter.next();
  if (peek.done) return { rows, hasMore: false };
  pendingPages.set(iter, { row: peek.value });
  return { rows, hasMore: true };
}

function addPathKeys(
  doc: LayoutDoc,
  path: readonly NodeId[],
  keys: Set<string>,
): void {
  for (const id of path) keys.add(nodeRowKey(id));
  for (let index = 0; index + 1 < path.length; index += 1) {
    const parentId = path[index]!;
    const childId = path[index + 1]!;
    const parent = doc.nodes[parentId];
    if (!parent || parent.kind !== "stack") continue;
    const item = parent.items.find((entry) => entry.nodeId === childId);
    if (item) keys.add(stackItemRowKey(parent.id, item.id));
  }
}

function scopePath(
  scope: LayoutTreeScope,
  path: readonly NodeId[],
): NodeId[] {
  if (scope.kind === "global-layers") return [...path];
  const index = path.indexOf(scope.pipeId);
  if (index === -1) return [];
  if (scope.kind === "pipe-tabs") return path.slice(index + 1);
  return path.slice(index);
}

/**
 * Minimal row-key set along the active layer/pane path so UIs can default to
 * auto-expanding only the active branch.
 */
export function collectActivePathKeys(
  doc: LayoutDoc,
  scope: LayoutTreeScope,
): Set<string> {
  const keys = new Set<string>();
  const layer = activeLayer(doc);
  if (scope.kind === "global-layers" && layer) {
    keys.add(layerRowKey(layer.id));
  }
  const activePaneId = layer?.activePaneId ?? null;
  if (!layer || !activePaneId) {
    if (layer && (scope.kind === "global-layers" || (scope.kind === "pipe-layers" && scope.pipeId === layer.rootId))) {
      keys.add(nodeRowKey(layer.rootId));
    }
    return keys;
  }
  const rawPath = pathWithinLayer(doc, layer.rootId, activePaneId) ?? [layer.rootId];
  if (scope.kind === "global-layers") {
    addPathKeys(doc, rawPath, keys);
    return keys;
  }
  const scoped = scopePath(scope, rawPath);
  if (scoped.length === 0) return keys;
  addPathKeys(doc, scoped, keys);
  return keys;
}

/** Minimal structural AbortSignal shape (core build has no DOM/Node libs). */
export interface TreeAbortSignal {
  readonly aborted: boolean;
}

export interface SearchTreeOptions {
  scope: LayoutTreeScope;
  /** Case-insensitive substring/token match on label, id and paneType. */
  query: string;
  showHidden?: boolean;
  /** Hard result cap (default 100); search stops immediately when reached. */
  limit?: number;
  /** Visited rows per async slice (default 64). */
  chunkSize?: number;
  /** Optional hard safety cap on visited rows. */
  maxVisited?: number;
  /** Abort signal checked before rows and after every host yield. */
  signal?: TreeAbortSignal;
  /** Host yield hook (defaults to a microtask `Promise.resolve()`). */
  yieldToHost?: () => Promise<void>;
}

function paneTypeForRow(doc: LayoutDoc, row: LayoutTreeRow): string {
  const paneId =
    row.kind === "pane" ? row.id : row.kind === "stack-item" ? row.paneId : undefined;
  if (!paneId) return "";
  const node = doc.nodes[paneId];
  return node?.kind === "pane" && node.paneType ? node.paneType : "";
}

function matchesQuery(row: LayoutTreeRow, paneType: string, query: string, tokens: readonly string[]): boolean {
  if (query.length === 0) return true;
  const haystack = `${row.label}\n${row.id}\n${paneType}`.toLowerCase();
  if (haystack.includes(query)) return true;
  return tokens.length > 0 && tokens.every((token) => haystack.includes(token));
}

/**
 * Chunked, cancellable async search over the lazy tree. Yields to the host
 * between chunks, stops immediately on abort or once `limit` matches are
 * found, and never materializes the whole tree.
 */
export async function searchLayoutTreeAsync(
  doc: LayoutDoc,
  options: SearchTreeOptions,
): Promise<{ matches: LayoutTreeRow[]; visited: number; truncated: boolean; aborted: boolean }> {
  const limit =
    options.limit !== undefined && Number.isFinite(options.limit)
      ? Math.max(0, Math.floor(options.limit))
      : 100;
  const chunkSize =
    options.chunkSize !== undefined && Number.isFinite(options.chunkSize)
      ? Math.max(1, Math.floor(options.chunkSize))
      : 64;
  const maxVisited =
    options.maxVisited !== undefined && Number.isFinite(options.maxVisited)
      ? Math.max(0, Math.floor(options.maxVisited))
      : undefined;
  const yieldToHost =
    options.yieldToHost ?? (() => Promise.resolve());
  const queryRaw = typeof options.query === "string" ? options.query.trim().toLowerCase() : "";
  const tokens = queryRaw.length > 0 ? queryRaw.split(/\s+/).filter(Boolean) : [];
  const matches: LayoutTreeRow[] = [];
  let visited = 0;
  let truncated = false;
  let aborted = false;
  if (options.signal?.aborted) {
    return { matches, visited, truncated: false, aborted: true };
  }
  if (limit === 0) {
    return { matches, visited, truncated: true, aborted: false };
  }
  const iter = iterateLayoutTree(doc, {
    scope: options.scope,
    expandAll: true,
    ...(options.showHidden === true ? { showHidden: true } : {}),
  });
  let exhausted = false;
  let stopped = false;
  try {
    while (!exhausted && !stopped) {
      if (options.signal?.aborted) {
        aborted = true;
        truncated = true;
        break;
      }
      if (maxVisited !== undefined && visited >= maxVisited) {
        truncated = true;
        break;
      }
      let consumedInChunk = 0;
      while (consumedInChunk < chunkSize) {
        if (options.signal?.aborted) {
          aborted = true;
          truncated = true;
          stopped = true;
          break;
        }
        if (maxVisited !== undefined && visited >= maxVisited) {
          truncated = true;
          stopped = true;
          break;
        }
        const next = iter.next();
        if (next.done) {
          exhausted = true;
          break;
        }
        const row = next.value;
        visited += 1;
        consumedInChunk += 1;
        if (matchesQuery(row, paneTypeForRow(doc, row), queryRaw, tokens)) {
          matches.push(row);
          if (matches.length >= limit) {
            truncated = true;
            stopped = true;
            break;
          }
        }
      }
      if (exhausted || stopped) break;
      await yieldToHost();
      if (options.signal?.aborted) {
        aborted = true;
        truncated = true;
        break;
      }
    }
  } finally {
    iter.return();
  }
  return { matches, visited, truncated, aborted };
}
