import { createI18n } from "@niri-layout/i18n";
import {
  activeLayer,
  findNodePosition,
  firstPaneInSubtree,
  isRootPipe,
  layerOfNode,
  nodeDisplayTitle,
  parentOf,
  resolvePipeTraits,
  type LayoutCommand,
  type LayoutDoc,
  type Layer,
  type Pane,
  type Pipe,
} from "@niri-layout/core";
import type {
  LayerInfo,
  LayerSearchQuery,
  PaneInfo,
  PaneSearchQuery,
  PipeInfo,
  PipeSearchQuery,
  ShellHost,
  ShellI18n,
  ShellPaneOptions,
  ShellPipePatch,
  ShellTargetPattern,
} from "./types.ts";

const defaultApiI18n = createI18n();

export interface NiriShellApi {
  kinds: string[];
  help(): string;
  pane: {
    search(query?: PaneSearchQuery | string | RegExp): PaneInfo[];
    list(): PaneInfo[];
    get(target?: PaneSearchQuery | string | RegExp): PaneInfo | null;
    activate(target?: PaneSearchQuery | string | RegExp): PaneInfo | null;
    close(target: PaneSearchQuery | string | RegExp): PaneInfo | null;
    add(kind?: string, options?: ShellPaneOptions): PaneInfo | null;
  };
  pipe: {
    search(query?: PipeSearchQuery | string | RegExp): PipeInfo[];
    list(): PipeInfo[];
    get(target?: PipeSearchQuery | string | RegExp): PipeInfo | null;
    activate(target?: PipeSearchQuery | string | RegExp): PipeInfo | null;
    close(target: PipeSearchQuery | string | RegExp): PipeInfo | null;
    ungroup(target: PipeSearchQuery | string | RegExp): PipeInfo | null;
    add(kind?: string, options?: Omit<ShellPaneOptions, "pipeId">): PipeInfo | null;
    set(target: PipeSearchQuery | string | RegExp, patch: ShellPipePatch): PipeInfo | null;
  };
  layer: {
    search(query?: LayerSearchQuery | string | RegExp): LayerInfo[];
    list(): LayerInfo[];
    get(target?: LayerSearchQuery | string | RegExp): LayerInfo | null;
    activate(target?: LayerSearchQuery | string | RegExp): LayerInfo | null;
  };
  action: {
    list(): string[];
    run(actionId: string): boolean;
  };
  addPane(kind?: string, options?: ShellPaneOptions): string;
  addPipe(kind?: string, options?: Omit<ShellPaneOptions, "pipeId">): string;
  runAction(actionId: string): boolean;
  close_all(): void;
  closeAll(): void;
}

type AnyRecord = Record<string, unknown>;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesPattern(value: unknown, pattern: ShellTargetPattern | undefined, textMode: "include" | "exact" = "include"): boolean {
  if (pattern === undefined) return true;
  if (typeof pattern === "function") {
    try {
      return Boolean(pattern(value));
    } catch {
      return false;
    }
  }
  if (pattern instanceof RegExp) {
    try {
      return pattern.test(String(value ?? ""));
    } catch {
      return false;
    }
  }
  const needle = String(pattern).toLowerCase();
  const hay = String(value ?? "").toLowerCase();
  return textMode === "exact" ? hay === needle : hay.includes(needle);
}

function activePanePath(doc: LayoutDoc, paneId: string | null): Set<string> {
  const path = new Set<string>();
  if (!paneId) return path;
  let cursor: string | null = paneId;
  while (cursor) {
    path.add(cursor);
    cursor = parentOf(doc, cursor);
  }
  return path;
}

function paneInfo(doc: LayoutDoc, pane: Pane): PaneInfo {
  const layer = layerOfNode(doc, pane.id);
  const position = findNodePosition(doc, pane.id);
  return {
    kind: "pane",
    id: pane.id,
    title: pane.title ?? pane.id,
    ...(pane.paneType !== undefined
      ? { paneType: pane.paneType, type: pane.paneType }
      : {}),
    pipeId: parentOf(doc, pane.id),
    layerId: layer?.id ?? null,
    active: layer?.activePaneId === pane.id,
    index: position?.index ?? null,
    ...(pane.size !== undefined ? { size: pane.size } : {}),
  };
}

function pipeInfo(doc: LayoutDoc, pipe: Pipe): PipeInfo {
  const traits = resolvePipeTraits(doc, pipe.id);
  const layer = layerOfNode(doc, pipe.id);
  const activePaneId = layer?.activePaneId ?? null;
  const path = activePanePath(doc, activePaneId);
  return {
    kind: "pipe",
    id: pipe.id,
    label: pipe.label ?? pipe.id,
    title: nodeDisplayTitle(doc, pipe.id),
    flowAxis: pipe.flowAxis,
    flow: traits.flow,
    root: isRootPipe(doc, pipe.id),
    active: path.has(pipe.id),
    parentId: parentOf(doc, pipe.id),
    layerId: layer?.id ?? null,
    children: [...pipe.children],
    gap: traits.gap,
    stripPosition: traits.stripPosition,
    maxLength: traits.maxLength,
    defaultLength: traits.defaultLength,
    minLength: traits.minLength,
    newPaneType: traits.newPaneType,
    ...(pipe.size !== undefined ? { size: pipe.size } : {}),
  };
}

function layerInfo(doc: LayoutDoc, layer: Layer, index: number): LayerInfo {
  const root = doc.nodes[layer.rootId];
  return {
    kind: "layer",
    id: layer.id,
    rootId: layer.rootId,
    rootTitle: root ? nodeDisplayTitle(doc, layer.rootId) : null,
    active: doc.activeLayerId === layer.id,
    detached: layer.detached === true,
    activePaneId: layer.activePaneId,
    index,
  };
}

function layerFirst(doc: LayoutDoc): Layer | null {
  return activeLayer(doc) ?? doc.layers[0] ?? null;
}

function allPanes(doc: LayoutDoc): PaneInfo[] {
  const infos: PaneInfo[] = [];
  const activeLayerId = doc.activeLayerId;
  const orderedLayers = [...doc.layers].sort((a, b) =>
    a.id === activeLayerId ? -1 : b.id === activeLayerId ? 1 : 0,
  );
  const seen = new Set<string>();
  for (const layer of orderedLayers) {
    const walk = (id: string): void => {
      if (seen.has(id)) return;
      const node = doc.nodes[id];
      if (!node) return;
      seen.add(id);
      if (node.kind === "pane") infos.push(paneInfo(doc, node));
      else for (const child of node.children) walk(child);
    };
    walk(layer.rootId);
  }
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "pane" && !seen.has(node.id)) infos.push(paneInfo(doc, node));
  }
  return infos;
}

function allPipes(doc: LayoutDoc): PipeInfo[] {
  const infos: PipeInfo[] = [];
  const activeLayerId = doc.activeLayerId;
  const orderedLayers = [...doc.layers].sort((a, b) =>
    a.id === activeLayerId ? -1 : b.id === activeLayerId ? 1 : 0,
  );
  const seen = new Set<string>();
  for (const layer of orderedLayers) {
    const walk = (id: string): void => {
      if (seen.has(id)) return;
      const node = doc.nodes[id];
      if (!node) return;
      seen.add(id);
      if (node.kind === "pipe") {
        infos.push(pipeInfo(doc, node));
        for (const child of node.children) walk(child);
      }
    };
    walk(layer.rootId);
  }
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === "pipe" && !seen.has(node.id)) infos.push(pipeInfo(doc, node));
  }
  return infos;
}

function allLayers(doc: LayoutDoc): LayerInfo[] {
  return [...doc.layers]
    .map((layer, index) => layerInfo(doc, layer, index))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

function targetQuery(target: unknown): AnyRecord | null {
  if (isRecord(target)) {
    if (typeof target.id === "string" && target.kind !== undefined) return { id: target.id };
    return target;
  }
  if (typeof target === "string" || target instanceof RegExp || typeof target === "function") {
    return { __target: target };
  }
  return null;
}

function matchesTargetFields(
  info: Record<string, unknown>,
  query: AnyRecord,
): boolean {
  if ("__target" in query) {
    const target = query.__target as string | RegExp | ((value: unknown) => boolean);
    if (typeof target === "string") {
      if (info.id === target) return true;
      return matchesPattern(info.title ?? info.label, target, "include");
    }
    if (target instanceof RegExp) {
      return target.test(String(info.title ?? info.label ?? "")) || target.test(String(info.id ?? ""));
    }
    return matchesPattern(info, target);
  }
  for (const [key, pattern] of Object.entries(query)) {
    if (pattern === undefined) continue;
    if (key === "active" || key === "root" || key === "detached") {
      if (Boolean(info[key]) !== Boolean(pattern)) return false;
      continue;
    }
    if (key === "type") {
      if (!matchesPattern(info.paneType ?? info.type, pattern as ShellTargetPattern)) return false;
      continue;
    }
    if (key === "text") {
      const hay = [info.id, info.title, info.label, info.paneType, info.pipeId, info.layerId]
        .filter((item) => item !== undefined && item !== null)
        .join(" ");
      if (!matchesPattern(hay, pattern as ShellTargetPattern)) return false;
      continue;
    }
    if (key === "flowAxis" || key === "flow") {
      if (info[key] !== pattern) return false;
      continue;
    }
    const textMode = key === "id" || key === "pipeId" || key === "layerId" || key === "parentId"
      ? "exact"
      : "include";
    if (!matchesPattern(info[key], pattern as ShellTargetPattern, textMode)) return false;
  }
  return true;
}

function filterPanes(doc: LayoutDoc, rawQuery?: PaneSearchQuery | string | RegExp): PaneInfo[] {
  const list = allPanes(doc);
  const query = rawQuery === undefined ? {} : targetQuery(rawQuery);
  if (!query) return list;
  return list.filter((info) => matchesTargetFields(info as unknown as AnyRecord, query));
}

function filterPipes(doc: LayoutDoc, rawQuery?: PipeSearchQuery | string | RegExp): PipeInfo[] {
  const list = allPipes(doc);
  const query = rawQuery === undefined ? {} : targetQuery(rawQuery);
  if (!query) return list;
  return list.filter((info) => {
    const record = info as unknown as AnyRecord;
    if ("label" in query && !matchesPattern(info.label, query.label as ShellTargetPattern)) return false;
    if ("children" in query) return false;
    return matchesTargetFields(record, query);
  });
}

function filterLayers(doc: LayoutDoc, rawQuery?: LayerSearchQuery | string | RegExp): LayerInfo[] {
  const list = allLayers(doc);
  const query = rawQuery === undefined ? {} : targetQuery(rawQuery);
  if (!query) return list;
  return list.filter((info) => matchesTargetFields(info as unknown as AnyRecord, query));
}

export function createNiriShellApi(host?: ShellHost, i18n?: ShellI18n): NiriShellApi {
  const t = i18n ?? defaultApiI18n;
  const requireHost = (): ShellHost => {
    if (!host) throw new Error(t.t("shell.errors.noHost"));
    return host;
  };
  const getDoc = (): LayoutDoc | null => host?.getDoc?.() ?? null;
  const requireDoc = (): LayoutDoc => {
    const doc = getDoc();
    if (!doc) throw new Error(t.t("shell.errors.noDoc"));
    return doc;
  };
  const dispatch = (commands: LayoutCommand[]): void => {
    const activeHost = requireHost();
    if (!activeHost.dispatch) throw new Error(t.t("shell.errors.noDispatch"));
    activeHost.dispatch(commands);
  };
  const refreshPane = (id: string, fallback: PaneInfo | null): PaneInfo | null => {
    const doc = getDoc();
    const node = doc?.nodes[id];
    if (doc && node?.kind === "pane") return paneInfo(doc, node);
    return fallback;
  };
  const refreshPipe = (id: string, fallback: PipeInfo | null): PipeInfo | null => {
    const doc = getDoc();
    const node = doc?.nodes[id];
    if (doc && node?.kind === "pipe") return pipeInfo(doc, node);
    return fallback;
  };
  const refreshLayer = (id: string, fallback: LayerInfo | null): LayerInfo | null => {
    const doc = getDoc();
    if (!doc) return fallback;
    const index = doc.layers.findIndex((layer) => layer.id === id);
    return index >= 0 ? layerInfo(doc, doc.layers[index]!, index) : fallback;
  };
  return {
    kinds: [...(host?.kinds ?? [])],
    help(): string {
      return [
        "niri primitives:",
        "  niri.pane.search(query?) / niri.pane.list() -> PaneInfo[]",
        "  niri.pane.get(target) / niri.pane.activate(target?) -> PaneInfo | null",
        "  niri.pane.close(target) / niri.pane.add(kind?, options?) -> PaneInfo | null",
        "  niri.pipe.search(query?) / niri.pipe.list() -> PipeInfo[]",
        "  niri.pipe.get(target) / niri.pipe.activate(target) / niri.pipe.close(target) / niri.pipe.ungroup(target)",
        "  niri.pipe.add(kind?, options?) / niri.pipe.set(target, { label?, color?, gap?, flow?, stripPosition?, maxLength?, defaultLength?, minLength?, newPaneType?, size? })",
        "  niri.layer.search(query?) / niri.layer.list() / niri.layer.get(target) / niri.layer.activate(target)",
        "  niri.action.list() / niri.action.run(actionId)",
        "  target = id | RegExp | { id?, title?, paneType?/type?, pipeId?, layerId?, text?, active? }",
        "  legacy: niri.kinds, niri.addPane(), niri.addPipe(), niri.runAction(), niri.close_all()/niri.closeAll()",
        "  kinds: " + (host?.kinds?.join(", ") || "(none)"),
        "  actions: " + (host?.actions?.join(", ") || "(none)"),
      ].join("\n");
    },
    pane: {
      search(query) {
        const doc = getDoc();
        return doc ? filterPanes(doc, query) : [];
      },
      list() {
        return this.search();
      },
      get(target) {
        const doc = getDoc();
        if (!doc) return null;
        if (target === undefined) {
          const active = layerFirst(doc)?.activePaneId ?? null;
          const node = active ? doc.nodes[active] : undefined;
          return node?.kind === "pane" ? paneInfo(doc, node) : null;
        }
        return filterPanes(doc, target)[0] ?? null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = target === undefined ? this.get() : filterPanes(doc, target)[0] ?? null;
        if (!info) return null;
        dispatch([{ type: "focus-pane", paneId: info.id }]);
        return { ...(refreshPane(info.id, info) ?? info), active: true };
      },
      close(target) {
        const doc = requireDoc();
        const info = filterPanes(doc, target)[0];
        if (!info) return null;
        dispatch([{ type: "remove-pane", paneId: info.id }]);
        return info;
      },
      add(kind, options = {}) {
        const id = requireHost().addPane(kind, options);
        if (!id) return null;
        return refreshPane(id, {
          kind: "pane",
          id,
          title: options.title ?? id,
          ...(kind !== undefined ? { paneType: kind, type: kind } : {}),
          pipeId: options.pipeId ?? null,
          layerId: getDoc()?.activeLayerId ?? null,
          active: true,
          index: null,
          ...(options.size !== undefined ? { size: options.size } : {}),
        });
      },
    },
    pipe: {
      search(query) {
        const doc = getDoc();
        return doc ? filterPipes(doc, query) : [];
      },
      list() {
        return this.search();
      },
      get(target) {
        const doc = getDoc();
        if (!doc) return null;
        if (target === undefined) {
          const activePane = layerFirst(doc)?.activePaneId ?? null;
          if (activePane) {
            let cursor = parentOf(doc, activePane);
            while (cursor) {
              const node = doc.nodes[cursor];
              if (node?.kind === "pipe") return pipeInfo(doc, node);
              cursor = parentOf(doc, cursor);
            }
          }
          const root = layerFirst(doc)?.rootId;
          const node = root ? doc.nodes[root] : undefined;
          return node?.kind === "pipe" ? pipeInfo(doc, node) : null;
        }
        return filterPipes(doc, target)[0] ?? null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = target === undefined ? this.get() : filterPipes(doc, target)[0] ?? null;
        if (!info) return null;
        const layer = layerOfNode(doc, info.id);
        const paneId =
          (layer ? firstPaneInSubtree(doc, info.id) : null) ??
          (info.id && doc.nodes[info.id]?.kind === "pipe"
            ? firstPaneInSubtree(doc, info.id)
            : null);
        if (!paneId) return null;
        dispatch([{ type: "focus-pane", paneId }]);
        return { ...(refreshPipe(info.id, info) ?? info), active: true };
      },
      close(target) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        if (info.root) throw new Error(t.t("shell.errors.rootPipe", { action: "close" }));
        dispatch([{ type: "remove-pipe", pipeId: info.id }]);
        return info;
      },
      ungroup(target) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        if (info.root) throw new Error(t.t("shell.errors.rootPipe", { action: "ungroup" }));
        dispatch([{ type: "dissolve-pipe", pipeId: info.id }]);
        return info;
      },
      add(kind, options = {}) {
        const id = requireHost().addPipe(kind, options);
        if (!id) return null;
        return refreshPipe(id, null);
      },
      set(target, patch) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        const commands: LayoutCommand[] = [];
        const meta: {
          label?: string | null;
          color?: string | null;
          gap?: number | null;
        } = {};
        let hasMeta = false;
        if ("label" in patch) {
          meta.label = patch.label ?? null;
          hasMeta = true;
        }
        if ("color" in patch) {
          meta.color = patch.color ?? null;
          hasMeta = true;
        }
        if ("gap" in patch) {
          meta.gap = patch.gap ?? null;
          hasMeta = true;
        }
        if (hasMeta) {
          commands.push({ type: "set-pipe-meta", pipeId: info.id, ...meta });
        }
        if ("flow" in patch) {
          commands.push({ type: "set-pipe-flow", pipeId: info.id, flow: patch.flow ?? null });
        }
        if ("stripPosition" in patch) {
          commands.push({
            type: "set-pipe-strip-position",
            pipeId: info.id,
            position: patch.stripPosition ?? null,
          });
        }
        if ("maxLength" in patch) {
          commands.push({
            type: "set-pipe-max-length",
            pipeId: info.id,
            maxLength: patch.maxLength ?? null,
          });
        }
        if ("defaultLength" in patch) {
          commands.push({
            type: "set-pipe-default-length",
            pipeId: info.id,
            defaultLength: (patch.defaultLength ?? null) as never,
          });
        }
        if ("minLength" in patch) {
          commands.push({
            type: "set-pipe-min-length",
            pipeId: info.id,
            minLength: patch.minLength ?? null,
          });
        }
        if ("newPaneType" in patch) {
          commands.push({
            type: "set-pipe-new-pane-type",
            pipeId: info.id,
            newPaneType: patch.newPaneType ?? null,
          });
        }
        if ("size" in patch) {
          commands.push({ type: "set-node-size", nodeId: info.id, size: patch.size ?? null });
        }
        if (commands.length > 0) dispatch(commands);
        return refreshPipe(info.id, info);
      },
    },
    layer: {
      search(query) {
        const doc = getDoc();
        return doc ? filterLayers(doc, query) : [];
      },
      list() {
        return this.search();
      },
      get(target) {
        const doc = getDoc();
        if (!doc) return null;
        if (target === undefined) {
          const active = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
          const index = active >= 0 ? active : 0;
          const layer = doc.layers[index];
          return layer ? layerInfo(doc, layer, index) : null;
        }
        return filterLayers(doc, target)[0] ?? null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = target === undefined ? this.get() : filterLayers(doc, target)[0] ?? null;
        if (!info) return null;
        dispatch([{ type: "focus-layer", layerId: info.id }]);
        return refreshLayer(info.id, { ...info, active: true });
      },
    },
    action: {
      list() {
        return [...(host?.actions ?? [])];
      },
      run(actionId) {
        return requireHost().runAction(actionId);
      },
    },
    addPane(kind, options = {}) {
      // Omitted kind is resolved by the host from the target pipe's inherited
      // newPaneType trait (default JS shell); never hardcode a host kind here.
      const id = requireHost().addPane(kind, options);
      if (!id) {
        throw new Error(t.t("shell.errors.addPaneFailed", { kind: kind ?? "default" }));
      }
      return id;
    },
    addPipe(kind, options = {}) {
      const id = requireHost().addPipe(kind, options);
      if (!id) {
        throw new Error(t.t("shell.errors.addPipeFailed", { kind: kind ?? "default" }));
      }
      return id;
    },
    runAction(actionId) {
      return requireHost().runAction(actionId);
    },
    close_all() {
      requireHost().closeAll();
    },
    closeAll() {
      requireHost().closeAll();
    },
  };
}
