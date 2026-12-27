/**
 * Shared lazy/paginated/cancellable-async tree helpers built on the pure core
 * tree engine (`iterateLayoutTree`, `takeTreePage`, `collectActivePathKeys`,
 * `searchLayoutTreeAsync`).
 *
 * Runtime-only helpers: no doc state is stored here. Used by the pipe settings
 * tabs tree, the pipe-scoped settings layers pane and the demo global layers
 * manager.
 */
import {
  collectActivePathKeys,
  iterateLayoutTree,
  searchLayoutTreeAsync,
  takeTreePage,
  type LayoutDoc,
  type LayoutTreeRow,
  type LayoutTreeScope,
} from "@niri-layout/core";

/** Default row batch pulled per tree page. */
export const DEFAULT_TREE_PAGE_SIZE = 60;

export interface LazyTreeState {
  expandedIds: Set<string>;
  initialized: boolean;
  pageLimit: number;
  query: string;
}

export function createLazyTreeState(pageLimit: number = DEFAULT_TREE_PAGE_SIZE): LazyTreeState {
  const limit =
    Number.isFinite(pageLimit) && pageLimit > 0
      ? Math.max(1, Math.floor(pageLimit))
      : DEFAULT_TREE_PAGE_SIZE;
  return {
    expandedIds: new Set<string>(),
    initialized: false,
    pageLimit: limit,
    query: "",
  };
}

export interface CollectLazyTreePageOptions {
  showHidden?: boolean;
  activeLayerId?: string | null;
  activePaneId?: string | null;
}

export interface LazyTreePageResult {
  rows: LayoutTreeRow[];
  hasMore: boolean;
  activePathKeys: Set<string>;
}

function initializeExpandedIds(
  doc: LayoutDoc,
  scope: LayoutTreeScope,
  state: LazyTreeState,
  showHidden: boolean,
  activePathKeys: ReadonlySet<string>,
): void {
  const expanded = state.expandedIds;
  const optionsBase = {
    scope,
    ...(showHidden ? { showHidden: true } : {}),
  };
  // Expand the scope root rows first (for pipe-layers this is the scoped pipe
  // row itself; for pipe-tabs these are the direct children of the pipe).
  const rootRows = [
    ...iterateLayoutTree(doc, {
      ...optionsBase,
      expandedIds: new Set<string>(),
      maxDepth: 0,
    }),
  ];
  for (const row of rootRows) {
    if (row.hasChildren) expanded.add(row.key);
  }
  // Expand direct children of the scope root one level (root direct children
  // auto-expand; deeper branches stay collapsed unless on the active path).
  const childDepth = scope.kind === "pipe-tabs" ? 0 : 1;
  if (rootRows.some((row) => row.hasChildren)) {
    const pass = iterateLayoutTree(doc, {
      ...optionsBase,
      expandedIds: expanded,
      maxDepth: childDepth,
    });
    for (const row of pass) {
      if (row.depth === childDepth && row.hasChildren) expanded.add(row.key);
    }
  }
  for (const key of activePathKeys) expanded.add(key);
  state.initialized = true;
}

/**
 * Lazily collect the first `state.pageLimit` rows of the scoped tree. On first
 * use, auto-expands scope root rows + their direct children plus the active
 * path so the active branch is visible while deep branches stay collapsed.
 */
export function collectLazyTreePage(
  doc: LayoutDoc,
  scope: LayoutTreeScope,
  state: LazyTreeState,
  options: CollectLazyTreePageOptions = {},
): LazyTreePageResult {
  const showHidden = options.showHidden === true;
  const activePathKeys = collectActivePathKeys(doc, scope);
  if (!state.initialized) {
    initializeExpandedIds(doc, scope, state, showHidden, activePathKeys);
  }
  if (!Number.isFinite(state.pageLimit) || state.pageLimit <= 0) {
    state.pageLimit = DEFAULT_TREE_PAGE_SIZE;
  }
  const iter = iterateLayoutTree(doc, {
    scope,
    expandedIds: state.expandedIds,
    ...(showHidden ? { showHidden: true } : {}),
    ...(options.activeLayerId !== undefined ? { activeLayerId: options.activeLayerId } : {}),
    ...(options.activePaneId !== undefined ? { activePaneId: options.activePaneId } : {}),
  });
  const { rows, hasMore } = takeTreePage(iter, Math.floor(state.pageLimit));
  iter.return?.();
  return { rows, hasMore, activePathKeys };
}

/** Grow a lazy tree's page limit by one batch; returns the new limit. */
export function growLazyTreePage(
  state: LazyTreeState,
  increment: number = DEFAULT_TREE_PAGE_SIZE,
): number {
  const delta =
    Number.isFinite(increment) && increment > 0
      ? Math.max(1, Math.floor(increment))
      : DEFAULT_TREE_PAGE_SIZE;
  state.pageLimit += delta;
  return state.pageLimit;
}

export interface AsyncTreeSearchResult {
  matches: LayoutTreeRow[];
  visited: number;
  truncated: boolean;
}

export interface AsyncTreeSearcherOptions {
  getDoc(): LayoutDoc;
  scope: LayoutTreeScope;
  showHidden?: boolean;
  /** Hard result cap (default 100). */
  limit?: number;
  /** Visited rows per async slice (default 64). */
  chunkSize?: number;
  /** Optional hard safety cap on visited rows. */
  maxVisited?: number;
  onResult(result: AsyncTreeSearchResult): void;
  yieldToHost?: () => Promise<void>;
}

export interface AsyncTreeSearcher {
  search(query: string): void;
  cancel(): void;
  dispose(): void;
  setScope(scope: LayoutTreeScope): void;
  setShowHidden(showHidden: boolean): void;
  readonly query: string;
  readonly pending: boolean;
}

function defaultYieldToHost(): Promise<void> {
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => number })
    .requestAnimationFrame;
  if (typeof raf === "function") {
    return new Promise<void>((resolve) => {
      raf(() => resolve());
    });
  }
  return Promise.resolve();
}

/**
 * Manage cancellable async tree searches. Each `search(query)` immediately
 * aborts any in-flight `searchLayoutTreeAsync`, yields to the host between
 * chunks (rAF when available, otherwise microtask), and only reports the latest
 * non-aborted result through `onResult`.
 */
export function createAsyncTreeSearcher(
  options: AsyncTreeSearcherOptions,
): AsyncTreeSearcher {
  let scope = options.scope;
  let showHidden = options.showHidden === true;
  let controller: AbortController | null = null;
  let requestId = 0;
  let currentQuery = "";
  let pending = false;
  const yieldToHost = options.yieldToHost ?? defaultYieldToHost;

  const cancel = (): void => {
    requestId += 1;
    pending = false;
    if (controller) {
      controller.abort();
      controller = null;
    }
  };

  const search = (query: string): void => {
    cancel();
    currentQuery = typeof query === "string" ? query : "";
    if (currentQuery.trim().length === 0) return;
    const activeController = new AbortController();
    controller = activeController;
    const id = requestId;
    pending = true;
    void searchLayoutTreeAsync(options.getDoc(), {
      scope,
      query: currentQuery,
      ...(showHidden ? { showHidden: true } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.chunkSize !== undefined ? { chunkSize: options.chunkSize } : {}),
      ...(options.maxVisited !== undefined ? { maxVisited: options.maxVisited } : {}),
      signal: activeController.signal,
      yieldToHost,
    })
      .then((result) => {
        if (id !== requestId || activeController.signal.aborted) return;
        if (controller === activeController) controller = null;
        pending = false;
        if (result.aborted) return;
        options.onResult({
          matches: result.matches,
          visited: result.visited,
          truncated: result.truncated,
        });
      })
      .catch(() => {
        if (id !== requestId || activeController.signal.aborted) return;
        if (controller === activeController) controller = null;
        pending = false;
      });
  };

  return {
    search,
    cancel,
    dispose() {
      cancel();
    },
    setScope(nextScope: LayoutTreeScope) {
      scope = nextScope;
    },
    setShowHidden(nextShowHidden: boolean) {
      showHidden = nextShowHidden;
    },
    get query() {
      return currentQuery;
    },
    get pending() {
      return pending;
    },
  };
}
