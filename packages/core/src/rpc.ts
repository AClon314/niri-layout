/**
 * Optional `@niri-layout/core/rpc` subpath: a zero-dependency addonRPC plugin
 * for pipe-layout documents.
 *
 * The plugin speaks only plain JSON values and local structural RPC types. It
 * never imports `@addonrpc/addonrpc` and does not touch any host globals, so it
 * runs in Node, Bun, browsers, workers, and QuickJS.
 */
import type { LayoutCommand } from "./commands.ts";
import {
  activePaneId,
  allPaneIds,
  createLayout,
  createPane,
  nextId,
  paneCount,
  resolvePipeTraits,
  type LayoutDoc,
  type NodeId,
  type PaneId,
  type PipeFlow,
  type PipeId,
} from "./doc.ts";
import { createHistory, type LayoutHistory } from "./history.ts";
import { activeLayerId, insertionCommands, planPaneInsertion } from "./operations.ts";

/** Capability provided by pipe-layout to stage / orchestration peers. */
export const PIPE_LAYOUT_CAPABILITY = "pipe.layout@1";
/** Capability owned by the layer stage (wanted optionally). */
export const LAYER_STAGE_CAPABILITY = "layer.stage@1";
/** Shared addonRPC plugin mount symbol. */
export const RPC_SYMBOL = Symbol.for("addonrpc.v1");

export type RpcJsonValue =
  | string
  | number
  | boolean
  | null
  | RpcJsonObject
  | readonly RpcJsonValue[];
export interface RpcJsonObject {
  readonly [key: string]: RpcJsonValue | undefined;
}

export interface RpcSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: "abort", listener: () => void): void;
}

export interface RpcCallOptions {
  readonly signal?: RpcSignal;
}
export interface RpcEventOptions {
  readonly signal?: RpcSignal;
}

export interface RpcPeer {
  readonly capability: string;
  readonly remoteId: string;
  readonly remoteName: string;
  readonly signal: RpcSignal;
  call(method: string, params?: any, options?: RpcCallOptions): Promise<any>;
  notify(event: string, payload?: any): void;
  on(
    event: string,
    handler: (payload: any, event: string) => void,
    options?: RpcEventOptions,
  ): () => void;
  onDispose(undo: () => void): () => void;
}

export interface RpcMethodContext {
  readonly peer: RpcPeer;
  readonly signal: RpcSignal;
}

export type RpcMethodHandler<P = any, R = any> = (params: P, ctx: RpcMethodContext) => R;
export type RpcMethodTable = Record<string, RpcMethodHandler<any, any>>;
export type RpcWantHandler = (peer: RpcPeer) => void | Promise<void>;

export interface RpcWantSpec {
  methods?: RpcMethodTable;
  match?: RpcWantHandler;
}
export type RpcWantValue = RpcWantHandler | RpcWantSpec;

export interface RpcHost {
  readonly id: string;
  readonly name: string;
  readonly signal: RpcSignal;
  emit(capability: string, event: string, payload?: any): void;
  onDispose(undo: () => void): () => void;
}

export interface RpcPluginSpec {
  name?: string;
  provides?: Record<string, RpcMethodTable | undefined>;
  wants?: Record<string, RpcWantValue | undefined>;
}

export interface PipeLayoutRpcPlugin {
  (host: RpcHost): RpcPluginSpec;
  readonly [RPC_SYMBOL]: (host: RpcHost) => RpcPluginSpec;
  readonly [key: symbol]: ((host: RpcHost) => RpcPluginSpec) | undefined;
}

export interface PipeLayoutRpcPluginOptions {
  /** Initial document. When omitted, `createLayout()` is used. */
  doc?: LayoutDoc;
  /** External document getter (usually paired with `dispatch`). */
  getDoc?: () => LayoutDoc;
  /** External command dispatcher. When omitted, the plugin owns history. */
  dispatch?: (command: LayoutCommand) => boolean | void;
  /** Optional external undo/redo callbacks for external-dispatch mode. */
  undo?: () => boolean;
  redo?: () => boolean;
  /** Plugin name exposed to addonRPC. Default `"pipe-layout"`. */
  name?: string;
  /** Maximum internal undo depth. Default `200`. */
  maxHistory?: number;
}

export interface PipeSummary {
  id: PipeId;
  flow: PipeFlow;
  flowAxis: "x" | "y";
  childrenCount: number;
  label: string;
}

export interface StageSummary {
  activeLayerId: string | null;
  layerCount: number;
}

export interface StageSyncParams {
  activeLayerId: string | null;
  layerCount: number;
}

export interface PipeLayoutSnapshot {
  activeLayerId: string | null;
  activePaneId: PaneId | null;
  pipeIds: PipeId[];
  paneIds: PaneId[];
  stageConnected: boolean;
  stageSummary: StageSummary | null;
  doc: LayoutDoc;
}

export interface PipeSummaryInfo {
  kind: "pipe";
  pipeCount: number;
  paneCount: number;
  activePaneId: PaneId | null;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function collectPipeIds(doc: LayoutDoc): PipeId[] {
  const ids: PipeId[] = [];
  for (const id of Object.keys(doc.nodes)) {
    const node = doc.nodes[id];
    if (node?.kind === "pipe") ids.push(node.id);
  }
  return ids;
}

function parseStageSummary(value: unknown): StageSummary | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const nested = record["summary"];
  const source =
    nested !== null && typeof nested === "object" && !Array.isArray(nested)
      ? (nested as Record<string, unknown>)
      : record;
  const hasActive = typeof source["activeLayerId"] === "string";
  const hasCount =
    typeof source["layerCount"] === "number" && Number.isFinite(source["layerCount"]);
  if (!hasActive && !hasCount) return null;
  return {
    activeLayerId: hasActive ? (source["activeLayerId"] as string) : null,
    layerCount: hasCount ? (source["layerCount"] as number) : 0,
  };
}

function normalizeStageSync(params: unknown): StageSummary {
  const parsed = parseStageSummary(params);
  return parsed ?? { activeLayerId: null, layerCount: 0 };
}

function uniqueNodeId(doc: LayoutDoc, prefix: string): string {
  for (;;) {
    const id: NodeId = nextId(prefix);
    if (!Object.prototype.hasOwnProperty.call(doc.nodes, id)) return id;
  }
}

/**
 * Create a pipe-layout addonRPC plugin object.
 *
 * Mount it directly with `hub.mount(createPipeLayoutRpcPlugin())`: the returned
 * object carries the standard `[Symbol.for("addonrpc.v1")](host)` factory.
 */
export function createPipeLayoutRpcPlugin(
  options: PipeLayoutRpcPluginOptions = {},
): PipeLayoutRpcPlugin {
  const externalDispatch = options.dispatch;
  const initialDoc =
    options.doc ??
    (options.getDoc !== undefined && externalDispatch === undefined
      ? options.getDoc()
      : undefined) ??
    createLayout();

  const history: LayoutHistory | null =
    externalDispatch === undefined
      ? createHistory(
          initialDoc,
          options.maxHistory === undefined ? {} : { limit: options.maxHistory },
        )
      : null;

  let stageConnected = false;
  let stageSummary: StageSummary | null = null;
  let currentStageToken: object | null = null;

  const readDoc = (): LayoutDoc => {
    if (externalDispatch !== undefined) {
      return options.getDoc !== undefined ? options.getDoc() : initialDoc;
    }
    return history!.doc;
  };

  const createSnapshot = (): PipeLayoutSnapshot => {
    const doc = readDoc();
    return cloneJson<PipeLayoutSnapshot>({
      activeLayerId: activeLayerId(doc),
      activePaneId: activePaneId(doc),
      pipeIds: collectPipeIds(doc),
      paneIds: allPaneIds(doc),
      stageConnected,
      stageSummary: stageSummary === null ? null : cloneJson(stageSummary),
      doc,
    });
  };

  const listPipes = (): PipeSummary[] => {
    const doc = readDoc();
    const pipes: PipeSummary[] = [];
    for (const id of Object.keys(doc.nodes)) {
      const node = doc.nodes[id];
      if (!node || node.kind !== "pipe") continue;
      pipes.push({
        id: node.id,
        flow: resolvePipeTraits(doc, node.id).flow,
        flowAxis: node.flowAxis,
        childrenCount: node.children.length,
        label: node.label ?? "",
      });
    }
    return pipes;
  };

  const getPipeSummary = (): PipeSummaryInfo => {
    const doc = readDoc();
    return {
      kind: "pipe",
      pipeCount: collectPipeIds(doc).length,
      paneCount: paneCount(doc),
      activePaneId: activePaneId(doc),
    };
  };

  const applyCommands = (commands: readonly LayoutCommand[]): boolean => {
    if (commands.length === 0) return false;
    if (externalDispatch !== undefined) {
      let changed = false;
      for (const command of commands) {
        const before = readDoc();
        const result = externalDispatch(command);
        if (result === false) continue;
        if (result === true) {
          changed = true;
          continue;
        }
        const after = readDoc();
        if (after !== before) changed = true;
      }
      return changed;
    }
    if (commands.length === 1) return history!.apply(commands[0]!);
    return history!.applyBatch(commands);
  };

  const factory = (host: RpcHost): RpcPluginSpec => {
    const emitChanged = (): void => {
      host.emit(PIPE_LAYOUT_CAPABILITY, "changed", createSnapshot());
    };

      const runAndEmit = (commands: readonly LayoutCommand[]): boolean => {
        const changed = applyCommands(commands);
        if (changed) emitChanged();
        return changed;
      };

      const provides: RpcMethodTable = {
        getSnapshot(): PipeLayoutSnapshot {
          return createSnapshot();
        },
        dispatch(params: { command: LayoutCommand }): boolean {
          if (!params || typeof params !== "object") return false;
          return runAndEmit([params.command]);
        },
        listPipes(): PipeSummary[] {
          return listPipes();
        },
        setPipeFlow(params: { pipeId: PipeId; flow: PipeFlow }): boolean {
          if (!params || typeof params !== "object") return false;
          const { pipeId, flow } = params;
          if (typeof pipeId !== "string") return false;
          if (flow !== "scroll" && flow !== "tabs") return false;
          return runAndEmit([
            { type: "setPipeTraits", pipeId, patches: [{ trait: "flow", value: flow }] },
          ]);
        },
        addPane(params: { title?: string; targetPipeId?: PipeId } = {}): boolean {
          const doc = readDoc();
          const targetPipeId =
            params && typeof params === "object" ? params.targetPipeId : undefined;
          const plan = planPaneInsertion(
            doc,
            targetPipeId === undefined ? {} : { targetPipeId },
          );
          if (!plan) return false;
          const paneType = resolvePipeTraits(doc, plan.traitPipeId).newPaneType;
          const title =
            params && typeof params === "object" && typeof params.title === "string"
              ? params.title
              : undefined;
          const pane = createPane({
            id: uniqueNodeId(doc, "p"),
            ...(title === undefined ? {} : { title }),
            paneType,
          });
          return runAndEmit(insertionCommands(plan, pane));
        },
        focusPane(params: { paneId: PaneId }): boolean {
          if (!params || typeof params !== "object") return false;
          if (typeof params.paneId !== "string") return false;
          return runAndEmit([{ type: "focusPane", paneId: params.paneId }]);
        },
        undo(): boolean {
          if (externalDispatch !== undefined) {
            const changed = options.undo !== undefined ? options.undo() : false;
            if (changed) emitChanged();
            return changed;
          }
          const changed = history!.undo();
          if (changed) emitChanged();
          return changed;
        },
        redo(): boolean {
          if (externalDispatch !== undefined) {
            const changed = options.redo !== undefined ? options.redo() : false;
            if (changed) emitChanged();
            return changed;
          }
          const changed = history!.redo();
          if (changed) emitChanged();
          return changed;
        },
      };

      const reverseMethods: RpcMethodTable = {
        getPipeSummary(): PipeSummaryInfo {
          return getPipeSummary();
        },
        onStageSync(params: StageSyncParams): { ok: true; synced: true } {
          stageSummary = normalizeStageSync(params);
          return { ok: true, synced: true };
        },
      };

      return {
        name: options.name ?? "pipe-layout",
        provides: {
          [PIPE_LAYOUT_CAPABILITY]: provides,
        },
        wants: {
          [`${LAYER_STAGE_CAPABILITY}?`]: {
            methods: reverseMethods,
            async match(peer: RpcPeer): Promise<void> {
              const token = {};
              currentStageToken = token;
              stageConnected = true;

              const cleanup = (): void => {
                if (currentStageToken !== token) return;
                currentStageToken = null;
                stageConnected = false;
                stageSummary = null;
              };

              peer.on("changed", (payload: unknown) => {
                if (currentStageToken !== token) return;
                const next = parseStageSummary(payload);
                if (next === null) return;
                stageSummary = next;
                host.emit(
                  PIPE_LAYOUT_CAPABILITY,
                  "stageChanged",
                  cloneJson(next),
                );
              });
              peer.onDispose(cleanup);

              try {
                await peer.call("registerNodeType", {
                  kind: "pipe",
                  label: "Pipe Tiling",
                });
              } catch (error) {
                cleanup();
                throw error;
              }
            },
          },
        },
      };
  };

  return Object.assign(factory, {
    [RPC_SYMBOL]: factory,
  }) as PipeLayoutRpcPlugin;
}
