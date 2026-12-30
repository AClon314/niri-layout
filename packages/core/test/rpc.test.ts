import { describe, expect, test } from "bun:test";
import { applyCommand, type LayoutCommand } from "../src/commands.ts";
import { createLayout } from "../src/doc.ts";
import {
  LAYER_STAGE_CAPABILITY,
  PIPE_LAYOUT_CAPABILITY,
  createPipeLayoutRpcPlugin,
  type PipeLayoutRpcPluginOptions,
  type PipeLayoutSnapshot,
  type PipeSummary,
  type RpcHost,
  type RpcMethodTable,
  type RpcPeer,
  type RpcPluginSpec,
  type RpcSignal,
  type RpcWantSpec,
} from "../src/rpc.ts";

const RPC_SYMBOL = Symbol.for("addonrpc.v1");

interface EmittedEvent {
  capability: string;
  event: string;
  payload: any;
}

function createSignal(): RpcSignal {
  return {
    aborted: false,
    addEventListener() {},
    removeEventListener() {},
  };
}

function createMockHost(): { host: RpcHost; emitted: EmittedEvent[] } {
  const emitted: EmittedEvent[] = [];
  const host: RpcHost = {
    id: "host-1",
    name: "test-host",
    signal: createSignal(),
    emit(capability, event, payload) {
      emitted.push({ capability, event, payload });
    },
    onDispose() {
      return () => {};
    },
  };
  return { host, emitted };
}

function createMockPeer(): {
  peer: RpcPeer;
  calls: Array<{ method: string; params: any }>;
  emit: (event: string, payload?: any) => void;
  dispose: () => void;
} {
  const calls: Array<{ method: string; params: any }> = [];
  const listeners = new Map<string, Set<(payload: any, event: string) => void>>();
  const disposers: Array<() => void> = [];
  let disposed = false;

  const peer: RpcPeer = {
    capability: LAYER_STAGE_CAPABILITY,
    remoteId: "stage-1",
    remoteName: "layer-stage",
    signal: createSignal(),
    call(method, params) {
      calls.push({ method, params });
      return Promise.resolve({ ok: true });
    },
    notify() {},
    on(event, handler) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(handler);
      return () => {
        set!.delete(handler);
      };
    },
    onDispose(undo) {
      if (disposed) {
        undo();
        return () => {};
      }
      disposers.push(undo);
      return () => {
        const index = disposers.indexOf(undo);
        if (index >= 0) disposers.splice(index, 1);
      };
    },
  };

  return {
    peer,
    calls,
    emit(event, payload) {
      for (const handler of [...(listeners.get(event) ?? [])]) handler(payload, event);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const undo of disposers.splice(0).reverse()) undo();
    },
  };
}

function mountPlugin(options?: PipeLayoutRpcPluginOptions): {
  plugin: ReturnType<typeof createPipeLayoutRpcPlugin>;
  spec: RpcPluginSpec;
  host: RpcHost;
  emitted: EmittedEvent[];
} {
  const plugin = createPipeLayoutRpcPlugin(options);
  const factory = (plugin as Record<symbol, ((host: RpcHost) => RpcPluginSpec) | undefined>)[
    RPC_SYMBOL
  ];
  expect(typeof factory).toBe("function");
  if (!factory) throw new Error("missing addonrpc factory");
  const { host, emitted } = createMockHost();
  return { plugin, spec: factory(host), host, emitted };
}

function methodsOf(spec: RpcPluginSpec): RpcMethodTable {
  const table = spec.provides?.[PIPE_LAYOUT_CAPABILITY];
  expect(table).toBeDefined();
  return table!;
}

function invoke<T>(table: RpcMethodTable, method: string, ...args: any[]): T {
  const handler = table[method];
  expect(typeof handler).toBe("function");
  return (handler as (...callArgs: any[]) => T)(...args);
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return Object.freeze(value);
}

describe("@niri-layout/core/rpc plugin", () => {
  test("mounts with Symbol.for('addonrpc.v1') and exposes the pipe layout contract", () => {
    const { spec, emitted } = mountPlugin();

    expect(spec.name).toBe("pipe-layout");
    expect(Object.keys(spec.provides ?? {})).toEqual([PIPE_LAYOUT_CAPABILITY]);

    const methods = methodsOf(spec);
    for (const method of [
      "getSnapshot",
      "dispatch",
      "listPipes",
      "setPipeFlow",
      "addPane",
      "focusPane",
      "undo",
      "redo",
    ]) {
      expect(typeof methods[method]).toBe("function");
    }

    const snapshot = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(snapshot.activeLayerId).toBeTruthy();
    expect(snapshot.activeLayerId).toBe(snapshot.doc.activeLayerId);
    expect(snapshot.activePaneId).toBeNull();
    expect(snapshot.pipeIds).toHaveLength(1);
    expect(snapshot.paneIds).toEqual([]);
    expect(snapshot.stageConnected).toBe(false);
    expect(snapshot.stageSummary).toBeNull();
    expect(snapshot.doc.version).toBeDefined();

    const pipes = invoke<PipeSummary[]>(methods, "listPipes");
    expect(pipes).toEqual([
      {
        id: snapshot.pipeIds[0]!,
        flow: "scroll",
        flowAxis: "x",
        childrenCount: 0,
        label: "niri",
      },
    ]);

    // Optional stage want is present but standalone use needs no stage provider.
    expect(spec.wants?.[`${LAYER_STAGE_CAPABILITY}?`]).toBeDefined();
    expect(emitted).toHaveLength(0);
  });

  test("supports addPane, setPipeFlow, focusPane, dispatch, undo/redo, and changed events", () => {
    const { spec, emitted } = mountPlugin();
    const methods = methodsOf(spec);

    const initial = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    const rootPipeId = initial.pipeIds[0]!;

    const changedEvents = (): EmittedEvent[] =>
      emitted.filter(
        (entry) =>
          entry.capability === PIPE_LAYOUT_CAPABILITY && entry.event === "changed",
      );

    expect(invoke<boolean>(methods, "addPane", { title: "First" })).toBe(true);
    let changed = changedEvents();
    expect(changed).toHaveLength(1);
    const afterFirst = changed[0]!.payload as PipeLayoutSnapshot;
    expect(afterFirst.paneIds).toHaveLength(1);
    expect(afterFirst.activePaneId).toBe(afterFirst.paneIds[0]!);
    const firstPaneId = afterFirst.activePaneId!;
    expect(afterFirst.doc.nodes[firstPaneId]).toMatchObject({
      kind: "pane",
      title: "First",
    });
    expect(invoke<PipeSummary[]>(methods, "listPipes")[0]!.childrenCount).toBe(1);

    expect(
      invoke<boolean>(methods, "setPipeFlow", { pipeId: rootPipeId, flow: "tabs" }),
    ).toBe(true);
    changed = changedEvents();
    expect(changed).toHaveLength(2);
    expect(changed[1]!.payload.doc.nodes[rootPipeId].flow).toBe("tabs");
    expect(
      invoke<PipeSummary[]>(methods, "listPipes").find((pipe) => pipe.id === rootPipeId)
        ?.flow,
    ).toBe("tabs");

    expect(
      invoke<boolean>(methods, "addPane", { title: "Second", targetPipeId: rootPipeId }),
    ).toBe(true);
    const afterSecond = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(afterSecond.paneIds).toHaveLength(2);
    const secondPaneId = afterSecond.activePaneId!;
    expect(secondPaneId).not.toBe(firstPaneId);
    expect(afterSecond.doc.nodes[secondPaneId]).toMatchObject({
      kind: "pane",
      title: "Second",
    });

    expect(invoke<boolean>(methods, "focusPane", { paneId: firstPaneId })).toBe(true);
    expect(invoke<PipeLayoutSnapshot>(methods, "getSnapshot").activePaneId).toBe(
      firstPaneId,
    );

    const beforeUndoEvents = changedEvents().length;
    expect(invoke<boolean>(methods, "undo")).toBe(true);
    expect(changedEvents().length).toBe(beforeUndoEvents + 1);
    expect(invoke<PipeLayoutSnapshot>(methods, "getSnapshot").activePaneId).toBe(
      secondPaneId,
    );

    expect(invoke<boolean>(methods, "redo")).toBe(true);
    expect(invoke<PipeLayoutSnapshot>(methods, "getSnapshot").activePaneId).toBe(
      firstPaneId,
    );

    // Generic dispatch executes real LayoutCommand values.
    const beforeDispatchEvents = changedEvents().length;
    expect(
      invoke<boolean>(methods, "dispatch", {
        command: { type: "focusPane", paneId: secondPaneId },
      }),
    ).toBe(true);
    expect(changedEvents().length).toBe(beforeDispatchEvents + 1);
    expect(invoke<PipeLayoutSnapshot>(methods, "getSnapshot").activePaneId).toBe(
      secondPaneId,
    );

    // Invalid commands are rejected without emitting.
    const beforeInvalid = changedEvents().length;
    expect(
      invoke<boolean>(methods, "dispatch", {
        command: { type: "focusPane", paneId: "missing-pane" },
      }),
    ).toBe(false);
    expect(changedEvents().length).toBe(beforeInvalid);
  });

  test("optional layer.stage want registers, syncs reverse methods, relays changed, and cleans up", async () => {
    const { spec, emitted } = mountPlugin();
    const methods = methodsOf(spec);
    const wants = spec.wants?.[`${LAYER_STAGE_CAPABILITY}?`];
    expect(wants).toBeDefined();
    const wantSpec = wants as RpcWantSpec;
    expect(typeof wantSpec.match).toBe("function");
    expect(wantSpec.methods).toBeDefined();

    const reverse = wantSpec.methods!;
    expect(invoke(reverse, "getPipeSummary")).toEqual({
      kind: "pipe",
      pipeCount: 1,
      paneCount: 0,
      activePaneId: null,
    });

    const beforeMatch = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(beforeMatch.stageConnected).toBe(false);

    const mock = createMockPeer();
    await wantSpec.match!(mock.peer);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]).toEqual({
      method: "registerNodeType",
      params: { kind: "pipe", label: "Pipe Tiling" },
    });

    const connected = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(connected.stageConnected).toBe(true);

    expect(
      invoke(reverse, "onStageSync", { activeLayerId: "L9", layerCount: 4 }),
    ).toEqual({ ok: true, synced: true });
    expect(invoke<PipeLayoutSnapshot>(methods, "getSnapshot").stageSummary).toEqual({
      activeLayerId: "L9",
      layerCount: 4,
    });

    mock.emit("changed", { activeLayerId: "L2", layerCount: 3 });
    const synced = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(synced.stageConnected).toBe(true);
    expect(synced.stageSummary).toEqual({ activeLayerId: "L2", layerCount: 3 });

    const stageEvents = emitted.filter(
      (entry) =>
        entry.capability === PIPE_LAYOUT_CAPABILITY && entry.event === "stageChanged",
    );
    expect(stageEvents).toHaveLength(1);
    expect(stageEvents[0]!.payload).toEqual({ activeLayerId: "L2", layerCount: 3 });

    expect(
      invoke(reverse, "getPipeSummary"),
    ).toEqual({
      kind: "pipe",
      pipeCount: 1,
      paneCount: 0,
      activePaneId: null,
    });

    mock.dispose();
    const afterDispose = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(afterDispose.stageConnected).toBe(false);
    expect(afterDispose.stageSummary).toBeNull();
  });

  test("returns frozen-safe pure JSON clones", () => {
    const { spec } = mountPlugin();
    const methods = methodsOf(spec);

    const snapshot = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    const frozen = deepFreeze(snapshot);
    const rootPipeId = frozen.pipeIds[0]!;

    expect(Object.isFrozen(frozen)).toBe(true);
    expect(Object.isFrozen(frozen.doc)).toBe(true);

    // Internal mutable state must remain independent of the frozen snapshot.
    expect(invoke<boolean>(methods, "addPane", { title: "After freeze" })).toBe(true);
    expect(
      invoke<boolean>(methods, "setPipeFlow", { pipeId: rootPipeId, flow: "tabs" }),
    ).toBe(true);

    const next = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(next).not.toBe(frozen);
    expect(next.doc).not.toBe(frozen.doc);
    expect(Object.isFrozen(next)).toBe(false);
    expect(Object.isFrozen(next.doc)).toBe(false);
    expect(next.paneIds).toHaveLength(1);
    expect(next.doc.nodes[rootPipeId]).toMatchObject({ flow: "tabs" });

    const pipes = invoke<PipeSummary[]>(methods, "listPipes");
    expect(pipes).not.toBe(frozen);
    expect(pipes[0]!.flow).toBe("tabs");
  });

  test("supports external getDoc and dispatch callbacks", () => {
    let doc = createLayout({
      layers: [
        {
          id: "external-layer",
          root: {
            kind: "pipe",
            id: "external-root",
            flowAxis: "x",
            children: [],
          },
        },
      ],
    });
    const dispatched: LayoutCommand[] = [];
    const { spec, emitted } = mountPlugin({
      getDoc: () => doc,
      dispatch: (command) => {
        dispatched.push(command);
        const next = applyCommand(doc, command);
        if (next === doc) return false;
        doc = next;
        return true;
      },
    });
    const methods = methodsOf(spec);

    expect(
      invoke<boolean>(methods, "addPane", { title: "External pane" }),
    ).toBe(true);
    expect(dispatched.map((command) => command.type)).toEqual([
      "insertPane",
      "focusPane",
    ]);
    const snapshot = invoke<PipeLayoutSnapshot>(methods, "getSnapshot");
    expect(snapshot.activeLayerId).toBe("external-layer");
    expect(snapshot.paneIds).toHaveLength(1);
    expect(snapshot.activePaneId).toBe(snapshot.paneIds[0]!);
    expect(
      emitted.filter((entry) => entry.event === "changed"),
    ).toHaveLength(1);
  });
});
