import { createI18n } from "@niri-layout/i18n";
import {
  activeLayer,
  createLayoutView,
  findNodePosition,
  firstPaneInSubtree,
  isRootPipe,
  isLayerInteractive,
  layerOfNode,
  nodeDisplayTitle,
  parentOf,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerPointerEvents,
  resolvePipeTraits,
  type PipeTraitPatch,
  type LayoutCommand,
  type LayoutDoc,
  type Layer,
  type Pane,
  type Pipe,
} from "@niri-layout/core";
import type {
  LayerInfo,
  LayerSearchQuery,
  ShellLayerPatch,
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

/** Structured error thrown by shell API host/dispatch/patch failures. */
export class ShellApiError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ShellApiError";
    this.code = code;
    this.details = details;
  }
}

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
    closeChildren(target?: PipeSearchQuery | string | RegExp): PipeInfo | null;
  };
  layer: {
    search(query?: LayerSearchQuery | string | RegExp): LayerInfo[];
    list(): LayerInfo[];
    get(target?: LayerSearchQuery | string | RegExp): LayerInfo | null;
    activate(target?: LayerSearchQuery | string | RegExp): LayerInfo | null;
    set(
      target: LayerSearchQuery | string | RegExp,
      patch: ShellLayerPatch,
    ): LayerInfo | null;
  };
  action: {
    list(): string[];
    run(actionId: string): boolean;
  };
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
      const flags = pattern.flags.replace(/[gy]/g, "");
      return new RegExp(pattern.source, flags).test(String(value ?? ""));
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
    ...(pane.paneType !== undefined ? { paneType: pane.paneType } : {}),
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
    // ShellPipePatch/PipeInfo still expose numeric gaps; keep runtime values unchanged.
    gap: traits.gap as PipeInfo["gap"],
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
  const name = typeof layer.name === "string" ? layer.name.trim() : "";
  return {
    kind: "layer",
    id: layer.id,
    rootId: layer.rootId,
    rootTitle: root ? nodeDisplayTitle(doc, layer.rootId) : null,
    active: doc.activeLayerId === layer.id,
    visible: layer.visible !== false,
    detached: layer.detached === true,
    ...(name.length > 0 ? { name } : {}),
    opacity: resolveLayerOpacity(layer),
    pointerEvents: resolveLayerPointerEvents(layer),
    interactive: isLayerInteractive(layer),
    follow: resolveLayerFollow(layer),
    activePaneId: layer.activePaneId,
    index,
  };
}

function layerFirst(doc: LayoutDoc): Layer | null {
  return activeLayer(doc) ?? doc.layers[0] ?? null;
}

function orderedViewNodes(doc: LayoutDoc) {
  const view = createLayoutView(doc);
  const orderedLayers = [...view.layers].sort((a, b) =>
    Number(b.active) - Number(a.active) || doc.layers.indexOf(doc.layers.find((l) => l.id === a.id)!) - doc.layers.indexOf(doc.layers.find((l) => l.id === b.id)!),
  );
  const ordered = orderedLayers.flatMap((layer) => view.nodesByLayer.get(layer.id) ?? []);
  const seen = new Set(ordered.map((node) => node.id));
  for (const node of Object.values(doc.nodes)) {
    if (!seen.has(node.id)) {
      ordered.push({
        id: node.id,
        kind: node.kind,
        parentId: null,
        layerId: "",
        depth: 0,
        index: 0,
        title: nodeDisplayTitle(doc, node.id),
        root: false,
        active: false,
        hidden: false,
        collapsed: false,
        settingsOpen: false,
        fillTarget: false,
        expanded: false,
        scroll: { left: 0, top: 0 },
        children: node.kind === "pipe" ? [...node.children] : [],
      });
    }
  }
  return ordered;
}

function allPanes(doc: LayoutDoc): PaneInfo[] {
  const infos: PaneInfo[] = [];
  for (const viewNode of orderedViewNodes(doc)) {
    const node = doc.nodes[viewNode.id];
    if (node?.kind === "pane") infos.push(paneInfo(doc, node));
  }
  return infos;
}

function allPipes(doc: LayoutDoc): PipeInfo[] {
  const infos: PipeInfo[] = [];
  for (const viewNode of orderedViewNodes(doc)) {
    const node = doc.nodes[viewNode.id];
    if (node?.kind === "pipe") infos.push(pipeInfo(doc, node));
  }
  return infos;
}

function allLayers(doc: LayoutDoc): LayerInfo[] {
  return [...doc.layers]
    .map((layer, index) => layerInfo(doc, layer, index))
    .sort((a, b) => Number(b.active) - Number(a.active));
}

function targetQuery(target: unknown): AnyRecord | null {
  if (isRecord(target)) return target;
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
      return matchesPattern(info.title ?? info.label ?? info.name, target, "include");
    }
    if (target instanceof RegExp) {
      const flags = target.flags.replace(/[gy]/g, "");
      const re = new RegExp(target.source, flags);
      return (
        re.test(String(info.title ?? info.label ?? info.name ?? "")) ||
        re.test(String(info.id ?? ""))
      );
    }
    return matchesPattern(info, target);
  }
  for (const [key, pattern] of Object.entries(query)) {
    if (pattern === undefined) continue;
    if (key === "kind") {
      if (!matchesPattern(info.kind, pattern as ShellTargetPattern, "exact")) return false;
      continue;
    }
    if (
      key === "active" ||
      key === "root" ||
      key === "visible" ||
      key === "detached" ||
      key === "interactive" ||
      key === "follow"
    ) {
      if (Boolean(info[key]) !== Boolean(pattern)) return false;
      continue;
    }
    if (key === "type") {
      if (!matchesPattern(info.paneType, pattern as ShellTargetPattern)) return false;
      continue;
    }
    if (key === "text") {
      const hay = [
        info.id,
        info.name,
        info.title,
        info.label,
        info.paneType,
        info.pipeId,
        info.layerId,
      ]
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
  const fail = (
    code: string,
    key: string,
    params?: Record<string, string | number | boolean | null | undefined>,
    details?: Record<string, unknown>,
  ): never => {
    throw new ShellApiError(code, t.t(key, params), details);
  };
  const requireHost = (): ShellHost => {
    if (!host) fail("no_host", "shell.errors.noHost");
    return host!;
  };
  const getDoc = (): LayoutDoc | null => host?.getDoc?.() ?? null;
  const requireDoc = (): LayoutDoc => {
    const doc = getDoc();
    if (!doc) fail("no_doc", "shell.errors.noDoc");
    return doc!;
  };
  const dispatch = (commands: readonly LayoutCommand[]): void => {
    const activeHost = requireHost();
    if (!activeHost.dispatch) fail("no_dispatch", "shell.errors.noDispatch");
    activeHost.dispatch!(commands);
  };
  const activePane = (doc: LayoutDoc): PaneInfo | null => {
    const id = layerFirst(doc)?.activePaneId ?? null;
    const node = id ? doc.nodes[id] : undefined;
    return node?.kind === "pane" ? paneInfo(doc, node) : null;
  };
  const activePipe = (doc: LayoutDoc): PipeInfo | null => {
    const activePaneId = layerFirst(doc)?.activePaneId ?? null;
    if (activePaneId) {
      let cursor = parentOf(doc, activePaneId);
      while (cursor) {
        const node = doc.nodes[cursor];
        if (node?.kind === "pipe") return pipeInfo(doc, node);
        cursor = parentOf(doc, cursor);
      }
    }
    const root = layerFirst(doc)?.rootId;
    const node = root ? doc.nodes[root] : undefined;
    return node?.kind === "pipe" ? pipeInfo(doc, node) : null;
  };
  const activeLayerInfo = (doc: LayoutDoc): LayerInfo | null => {
    const active = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
    const index = active >= 0 ? active : 0;
    const layer = doc.layers[index];
    return layer ? layerInfo(doc, layer, index) : null;
  };
  const findPane = (
    doc: LayoutDoc,
    target?: PaneSearchQuery | string | RegExp,
  ): PaneInfo | null =>
    target === undefined ? activePane(doc) : (filterPanes(doc, target)[0] ?? null);
  const findPipe = (
    doc: LayoutDoc,
    target?: PipeSearchQuery | string | RegExp,
  ): PipeInfo | null =>
    target === undefined ? activePipe(doc) : (filterPipes(doc, target)[0] ?? null);
  const findLayer = (
    doc: LayoutDoc,
    target?: LayerSearchQuery | string | RegExp,
  ): LayerInfo | null =>
    target === undefined ? activeLayerInfo(doc) : (filterLayers(doc, target)[0] ?? null);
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
        "  niri.pipe.add(kind?, options?) / niri.pipe.set(target, { label?, color?, gap?, flow?, stripPosition?, maxLength?, defaultLength?, minLength?, newPaneType?, size? }) / niri.pipe.closeChildren(target?)",
        "  niri.layer.search(query?) / niri.layer.list() / niri.layer.get(target) / niri.layer.activate(target)",
        "  niri.layer.set(target, { visible?, index?, name?, opacity?, pointerEvents?, follow? })",
        "  niri.action.list() / niri.action.run(actionId)",
        "  target = id | RegExp | { id?, title?, paneType?/type?, pipeId?, layerId?, text?, active? }",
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
        const doc = getDoc();
        return doc ? allPanes(doc) : [];
      },
      get(target) {
        const doc = getDoc();
        return doc ? findPane(doc, target) : null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = findPane(doc, target);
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
        if (!id) {
          fail("add_pane_failed", "shell.errors.addPaneFailed", { kind: kind ?? "default" }, { kind: kind ?? "default" });
        }
        return refreshPane(id!, {
          kind: "pane",
          id: id!,
          title: options.title ?? id!,
          ...(kind !== undefined ? { paneType: kind } : {}),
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
        const doc = getDoc();
        return doc ? allPipes(doc) : [];
      },
      get(target) {
        const doc = getDoc();
        return doc ? findPipe(doc, target) : null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = findPipe(doc, target);
        if (!info) return null;
        const paneId = firstPaneInSubtree(doc, info.id);
        if (!paneId) return null;
        dispatch([{ type: "focus-pane", paneId }]);
        return { ...(refreshPipe(info.id, info) ?? info), active: true };
      },
      close(target) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        if (info.root) fail("root_pipe", "shell.errors.rootPipe", { action: "close" }, { action: "close", pipeId: info.id });
        dispatch([{ type: "remove-pipe", pipeId: info.id }]);
        return info;
      },
      ungroup(target) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        if (info.root) fail("root_pipe", "shell.errors.rootPipe", { action: "ungroup" }, { action: "ungroup", pipeId: info.id });
        dispatch([{ type: "dissolve-pipe", pipeId: info.id }]);
        return info;
      },
      add(kind, options = {}) {
        const id = requireHost().addPipe(kind, options);
        if (!id) {
          fail("add_pipe_failed", "shell.errors.addPipeFailed", { kind: kind ?? "default" }, { kind: kind ?? "default" });
        }
        return refreshPipe(id!, {
          kind: "pipe",
          id: id!,
          label: options.title ?? id!,
          title: options.title ?? id!,
          flowAxis: "x",
          flow: "scroll",
          root: false,
          active: true,
          parentId: null,
          layerId: getDoc()?.activeLayerId ?? null,
          children: [],
          gap: null,
          stripPosition: "bottom",
          maxLength: "100%",
          defaultLength: "fit",
          minLength: null,
          newPaneType: "shell",
          ...(options.size !== undefined ? { size: options.size } : {}),
        });
      },
      set(target, patch) {
        const doc = requireDoc();
        const info = filterPipes(doc, target)[0];
        if (!info) return null;
        const traitPatches: PipeTraitPatch[] = [];
        if (patch.label !== undefined) traitPatches.push({ trait: "label", value: patch.label });
        if (patch.color !== undefined) traitPatches.push({ trait: "color", value: patch.color });
        if (patch.gap !== undefined) traitPatches.push({ trait: "gap", value: patch.gap });
        if (patch.flow !== undefined) traitPatches.push({ trait: "flow", value: patch.flow });
        if (patch.stripPosition !== undefined) {
          traitPatches.push({ trait: "stripPosition", value: patch.stripPosition });
        }
        if (patch.maxLength !== undefined) {
          traitPatches.push({ trait: "maxLength", value: patch.maxLength });
        }
        if (patch.defaultLength !== undefined) {
          traitPatches.push({ trait: "defaultLength", value: patch.defaultLength });
        }
        if (patch.minLength !== undefined) {
          traitPatches.push({ trait: "minLength", value: patch.minLength });
        }
        if (patch.newPaneType !== undefined) {
          traitPatches.push({ trait: "newPaneType", value: patch.newPaneType });
        }
        const commands: LayoutCommand[] = [];
        if (traitPatches.length > 0) {
          commands.push({ type: "set-pipe-traits", pipeId: info.id, patches: traitPatches });
        }
        if (patch.size !== undefined) {
          commands.push({ type: "set-node-size", nodeId: info.id, size: patch.size });
        }
        if (commands.length > 0) dispatch(commands);
        return refreshPipe(info.id, info);
      },
      closeChildren(target) {
        const doc = requireDoc();
        const info =
          target === undefined
            ? (() => {
                const rootId = layerFirst(doc)?.rootId;
                const node = rootId ? doc.nodes[rootId] : undefined;
                return node?.kind === "pipe" ? pipeInfo(doc, node) : null;
              })()
            : findPipe(doc, target);
        if (!info) return null;
        const commands: LayoutCommand[] = [];
        for (const childId of info.children) {
          const child = doc.nodes[childId];
          if (!child) continue;
          if (child.kind === "pane") commands.push({ type: "remove-pane", paneId: child.id });
          else commands.push({ type: "remove-pipe", pipeId: child.id });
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
        const doc = getDoc();
        return doc ? allLayers(doc) : [];
      },
      get(target) {
        const doc = getDoc();
        return doc ? findLayer(doc, target) : null;
      },
      activate(target) {
        const doc = requireDoc();
        const info = findLayer(doc, target);
        if (!info) return null;
        if (!info.interactive) return info;
        dispatch([{ type: "focus-layer", layerId: info.id }]);
        return refreshLayer(info.id, { ...info, active: true });
      },
      set(target, patch) {
        const doc = requireDoc();
        const info = findLayer(doc, target);
        if (!info) return null;
        const commands: LayoutCommand[] = [];
        if (patch.visible !== undefined && patch.visible !== info.visible) {
          commands.push({ type: "set-layer-visible", layerId: info.id, visible: patch.visible });
        }
        if (patch.index !== undefined) {
          commands.push({ type: "move-layer", layerId: info.id, index: patch.index });
        }
        const nextName =
          patch.name === undefined
            ? info.name
            : patch.name === null
              ? undefined
              : patch.name.trim() || undefined;
        if (patch.name !== undefined && nextName !== info.name) {
          commands.push({ type: "set-layer-name", layerId: info.id, name: patch.name });
        }
        const nextOpacity =
          patch.opacity === undefined
            ? info.opacity
            : patch.opacity === null
              ? 1
              : patch.opacity;
        if (patch.opacity !== undefined && nextOpacity !== info.opacity) {
          commands.push({ type: "set-layer-opacity", layerId: info.id, opacity: patch.opacity });
        }
        if (
          patch.pointerEvents !== undefined &&
          patch.pointerEvents !== info.pointerEvents
        ) {
          commands.push({
            type: "set-layer-pointer-events",
            layerId: info.id,
            pointerEvents: patch.pointerEvents,
          });
        }
        if (patch.follow !== undefined && patch.follow !== info.follow) {
          commands.push({
            type: "set-layer-follow",
            layerId: info.id,
            follow: patch.follow,
          });
        }
        if (commands.length > 0) dispatch(commands);
        const fallback: LayerInfo = {
          ...info,
          ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
          ...(patch.index !== undefined ? { index: patch.index } : {}),
          ...(patch.opacity !== undefined ? { opacity: nextOpacity } : {}),
          ...(patch.pointerEvents !== undefined ? { pointerEvents: patch.pointerEvents } : {}),
          ...(patch.follow !== undefined ? { follow: patch.follow } : {}),
        };
        if (patch.name !== undefined) {
          if (nextName === undefined) delete fallback.name;
          else fallback.name = nextName;
        }
        fallback.interactive =
          fallback.visible && !fallback.detached && fallback.pointerEvents !== "none";
        return refreshLayer(info.id, fallback);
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
  };
}
