import { describe, expect, test } from "bun:test";
import {
  computeGeometry,
  createLayout,
  parseBranchPayload,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  NATIVE_DRAG_KIND_MIME,
  NATIVE_DRAG_MIME,
  NATIVE_DRAG_ORIGIN_MIME,
  normalizeDragBackend,
  parseNativeDragOrigin,
  resolveEffectiveDragBackend,
  resolveNativeDragConfig,
  selectDragBackendForEnvironment,
  serializeNativeDragOrigin,
} from "../src/index.ts";
import { createInteractions } from "../src/pointer.ts";
import { buildBranchDragData } from "../src/dnd/native.ts";
import type { InteractionHost } from "../src/dnd/types.ts";
import { resolveMountOptions } from "../src/mount-options-resolve.ts";

function sampleDoc(): LayoutDoc {
  return createLayout({
    ui: { theme: "warm", dragPreview: "element" },
    layers: [
      {
        id: "L",
        activePaneId: "a",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            { kind: "pane", id: "a", title: "A" },
            { kind: "pane", id: "b", title: "B" },
          ],
        },
      },
    ],
  });
}

describe("drag backend options and pure helpers", () => {
  test("normalizeDragBackend preserves explicit values and falls back to environment default", () => {
    const androidChrome = {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
    };
    const desktopChrome = {
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    };
    expect(normalizeDragBackend("pointer", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("native", desktopChrome)).toBe("native");
    expect(normalizeDragBackend(undefined, desktopChrome)).toBe("native");
    expect(normalizeDragBackend(null, androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("bogus", desktopChrome)).toBe("native");
    expect(normalizeDragBackend("bogus", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend(undefined)).toBe(selectDragBackendForEnvironment());
    expect(normalizeDragBackend(null)).toBe(selectDragBackendForEnvironment());
  });

  test("resolveNativeDragConfig keeps MIME defaults and trims custom names", () => {
    expect(resolveNativeDragConfig()).toEqual({
      mimeType: NATIVE_DRAG_MIME,
      kindMimeType: NATIVE_DRAG_KIND_MIME,
      originMimeType: NATIVE_DRAG_ORIGIN_MIME,
    });
    expect(
      resolveNativeDragConfig({ mimeType: "  ", kindMimeType: "", originMimeType: " " }),
    ).toEqual({
      mimeType: NATIVE_DRAG_MIME,
      kindMimeType: NATIVE_DRAG_KIND_MIME,
      originMimeType: NATIVE_DRAG_ORIGIN_MIME,
    });
    expect(
      resolveNativeDragConfig({
        mimeType: " application/x-custom ",
        kindMimeType: "x/kind",
        originMimeType: " x/origin ",
      }),
    ).toEqual({
      mimeType: "application/x-custom",
      kindMimeType: "x/kind",
      originMimeType: "x/origin",
    });
  });

  test("native drag origin serializes and parses strictly", () => {
    expect(NATIVE_DRAG_ORIGIN_MIME).toBe("application/x-niri-layout+origin");
    const origin = { layerId: "L", nodeId: "a", kind: "pane" as const };
    const json = serializeNativeDragOrigin(origin);
    expect(json).toBe(
      JSON.stringify({
        format: "niri-layout/origin",
        version: 1,
        layerId: "L",
        nodeId: "a",
        kind: "pane",
      }),
    );
    expect(parseNativeDragOrigin(json!)).toEqual(origin);
    expect(parseNativeDragOrigin(serializeNativeDragOrigin({ ...origin, kind: "pipe" })!)).toEqual({
      ...origin,
      kind: "pipe",
    });
    for (const invalid of [
      "",
      "null",
      "[]",
      "{}",
      JSON.stringify({ format: "niri-layout/origin", version: 1, layerId: "L", nodeId: "a" }),
      JSON.stringify({
        format: "niri-layout/origin",
        version: 2,
        layerId: "L",
        nodeId: "a",
        kind: "pane",
      }),
      JSON.stringify({
        format: "other",
        version: 1,
        layerId: "L",
        nodeId: "a",
        kind: "pane",
      }),
      JSON.stringify({
        format: "niri-layout/origin",
        version: 1,
        layerId: "",
        nodeId: "a",
        kind: "pane",
      }),
      JSON.stringify({
        format: "niri-layout/origin",
        version: 1,
        layerId: "L",
        nodeId: "   ",
        kind: "pane",
      }),
      JSON.stringify({
        format: "niri-layout/origin",
        version: 1,
        layerId: "L",
        nodeId: "a",
        kind: "tab",
      }),
      JSON.stringify({
        format: "niri-layout/origin",
        version: 1,
        layerId: "L",
        nodeId: "a",
        kind: "pane",
        extra: true,
      }),
      '{"format":"niri-layout/origin","version":1,"layerId":"L","nodeId":"a","kind":"pane","__proto__":{"polluted":true}}',
    ]) {
      expect(parseNativeDragOrigin(invalid)).toBeNull();
    }
    expect(serializeNativeDragOrigin({ layerId: "", nodeId: "a", kind: "pane" })).toBeNull();
  });

  test("effective backend prefers doc explicit value, then host config, then environment", () => {
    const androidChrome = {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36",
    };
    const desktopChrome = {
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    };
    const pointerDoc = createLayout({ dragBackend: "pointer" });
    const nativeDoc = createLayout({ dragBackend: "native" });
    const autoDoc = createLayout();
    expect(resolveEffectiveDragBackend(pointerDoc, "native", desktopChrome)).toBe("pointer");
    expect(resolveEffectiveDragBackend(nativeDoc, "pointer", androidChrome)).toBe("native");
    expect(resolveEffectiveDragBackend(autoDoc, "pointer", desktopChrome)).toBe("pointer");
    expect(resolveEffectiveDragBackend(autoDoc, "native", androidChrome)).toBe("native");
    expect(resolveEffectiveDragBackend(autoDoc, "auto", androidChrome)).toBe("pointer");
    expect(resolveEffectiveDragBackend(autoDoc, undefined, desktopChrome)).toBe("native");
    expect(normalizeDragBackend("auto", androidChrome)).toBe("pointer");
    expect(normalizeDragBackend("auto", desktopChrome)).toBe("native");
  });

  test("buildBranchDragData serializes a bridge payload accepted by core parsing", () => {
    const doc = sampleDoc();
    const built = buildBranchDragData(doc, "a");
    expect(built?.kind).toBe("pane");
    expect(built).not.toBeNull();
    const parsed = parseBranchPayload(built!.json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.payload.rootKind).toBe("pane");
      expect(parsed.payload.nodes.a).toMatchObject({ kind: "pane", id: "a", title: "A" });
      // Runtime UI preferences are never part of a branch payload.
      expect(JSON.stringify(parsed.payload)).not.toContain("dragPreview");
    }
    expect(buildBranchDragData(doc, "missing")).toBeNull();
    const pipe = buildBranchDragData(doc, "root");
    expect(pipe?.kind).toBe("pipe");
    const parsedPipe = parseBranchPayload(pipe!.json);
    expect(parsedPipe.ok).toBe(true);
  });

  test("resolveMountOptions preserves drag backend and native drag config", () => {
    const reservedNodeIds = () => ["import-pane-1"];
    const resolved = resolveMountOptions({
      doc: sampleDoc(),
      interaction: {
        dragBackend: "native",
        nativeDrag: {
          mimeType: "application/x-custom",
          kindMimeType: "x/kind",
          reservedNodeIds,
        },
      },
    });
    expect(resolved.interactive).toMatchObject({
      dragBackend: "native",
      nativeDrag: { mimeType: "application/x-custom", kindMimeType: "x/kind" },
    });
    if (resolved.interactive === false) throw new Error("expected interaction config");
    expect(resolved.interactive.nativeDrag?.reservedNodeIds).toBe(reservedNodeIds);
  });
});

describe("interaction backend switching", () => {
  function fakeEnvironment() {
    const doc = sampleDoc();
    const rootListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const data = new Map<string, string>();
    const dataset: Record<string, string> = {};
    const classList = {
      add: () => undefined,
      remove: () => undefined,
      toggle: () => undefined,
      contains: () => false,
    };
    const add = (
      map: Map<string, Set<EventListenerOrEventListenerObject>>,
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      let set = map.get(type);
      if (!set) {
        set = new Set();
        map.set(type, set);
      }
      set.add(listener);
    };
    const remove = (
      map: Map<string, Set<EventListenerOrEventListenerObject>>,
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      map.get(type)?.delete(listener);
    };
    const win = {
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        add(winListeners, type, listener),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        remove(winListeners, type, listener),
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
      clearTimeout: (id: number) => clearTimeout(id),
    };
    const root = {
      ownerDocument: {
        defaultView: win,
        elementFromPoint: () => null,
        elementsFromPoint: () => [],
      },
      dataset,
      classList,
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        add(rootListeners, type, listener),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        remove(rootListeners, type, listener),
      querySelectorAll: () => [],
      querySelector: () => null,
      contains: () => false,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    };
    const host = {
      root,
      getDoc: () => doc,
      getGeometry: () => {
        throw new Error("geometry should not be read by backend switching");
      },
      getBounds: () => {
        throw new Error("bounds should not be read by backend switching");
      },
      announce: (message: string) => {
        data.set("announce", message);
      },
      getNodeElement: () => null,
      getPaneElement: () => null,
      getScrollElement: () => null,
      getParentScrollChain: () => [],
      emit: () => undefined,
      activate: () => null,
      setDragging: () => undefined,
      setResizing: () => undefined,
      previewSizes: () => undefined,
      addPaneToPipe: () => undefined,
      toggleTabGroup: () => undefined,
      pipeLabelClick: () => undefined,
      setPipeSettings: () => undefined,
      activateDefaultFill: () => undefined,
      exitFill: () => false,
      collapseExpanded: () => false,
      clampSize: (value: number) => value,
      isPaneExclusive: () => false,
    };
    return {
      host: host as unknown as InteractionHost,
      rootListeners,
      winListeners,
      dataset,
      data,
    };
  }

  test("defaults to environment backend, switches runtime backend/dataset/listeners and cleans on destroy", () => {
    const env = fakeEnvironment();
    const expectedDefault = selectDragBackendForEnvironment();
    const interactions = createInteractions(env.host);
    expect(interactions.dragBackend).toBe(expectedDefault);
    expect(env.dataset.dragBackend).toBe(expectedDefault);
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(
      expectedDefault === "native" ? 1 : 0,
    );

    interactions.setDragBackend("pointer");
    expect(interactions.dragBackend).toBe("pointer");
    expect(env.dataset.dragBackend).toBe("pointer");
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(0);
    expect(env.winListeners.get("dragend")?.size ?? 0).toBe(0);

    interactions.setDragBackend("native");
    expect(interactions.dragBackend).toBe("native");
    expect(env.dataset.dragBackend).toBe("native");
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(1);
    expect(env.winListeners.get("dragend")?.size ?? 0).toBe(1);

    interactions.setDragBackend("pointer");
    expect(interactions.dragBackend).toBe("pointer");
    expect(env.dataset.dragBackend).toBe("pointer");
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(0);
    expect(env.winListeners.get("dragend")?.size ?? 0).toBe(0);

    interactions.destroy();
    expect(env.dataset.dragBackend).toBeUndefined();
    expect(env.rootListeners.get("pointerdown")?.size ?? 0).toBe(0);
    expect(env.winListeners.get("pointermove")?.size ?? 0).toBe(0);
  });

  test("invalid config dragBackend falls back to environment default", () => {
    const env = fakeEnvironment();
    const expectedDefault = selectDragBackendForEnvironment();
    const interactions = createInteractions(env.host, {
      dragBackend: "bogus" as never,
    });
    expect(interactions.dragBackend).toBe(expectedDefault);
    expect(env.dataset.dragBackend).toBe(expectedDefault);
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(
      expectedDefault === "native" ? 1 : 0,
    );
    interactions.destroy();
  });

  test("config dragBackend pointer keeps pointer listeners even in the default native environment", () => {
    const env = fakeEnvironment();
    const interactions = createInteractions(env.host, { dragBackend: "pointer" });
    expect(interactions.dragBackend).toBe("pointer");
    expect(env.dataset.dragBackend).toBe("pointer");
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(0);
    interactions.destroy();
  });

  test("config dragBackend native attaches immediately and destroy restores all", () => {
    const env = fakeEnvironment();
    const interactions = createInteractions(env.host, { dragBackend: "native" });
    expect(interactions.dragBackend).toBe("native");
    expect(env.dataset.dragBackend).toBe("native");
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(1);
    interactions.syncAfterRender();
    interactions.destroy();
    expect(env.rootListeners.get("dragstart")?.size ?? 0).toBe(0);
    expect(env.winListeners.get("dragover")?.size ?? 0).toBe(0);
    expect(env.dataset.dragBackend).toBeUndefined();
  });
});


describe("native external drop origin and host hook", () => {
  class DropElement {
    dataset: Record<string, string> = {};
    readonly classList = {
      add: () => undefined,
      remove: () => undefined,
      toggle: () => undefined,
      contains: () => false,
    };
    tag: string;
    root: DropElement | null = null;
    constructor(tag: string) {
      this.tag = tag;
      if (tag === "root") this.root = this;
    }
    closest(selector: string): DropElement | null {
      if (selector === ".nl-root") return this.root;
      if (selector === ".nl-pipe") return this.tag === "pipe" ? this : null;
      return null;
    }
    contains(node: unknown): boolean {
      return node === this || node === this.pipeChild;
    }
    pipeChild: DropElement | null = null;
    addEventListener(): void {}
    removeEventListener(): void {}
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 };
    }
  }

  function harness(doc: LayoutDoc) {
    const previousElement = (globalThis as { Element?: unknown }).Element;
    (globalThis as { Element?: unknown }).Element = DropElement;
    const root = new DropElement("root") as unknown as HTMLElement & DropElement;
    const rootEl = root as unknown as DropElement;
    const pipeEl = new DropElement("pipe");
    pipeEl.dataset.nodeId = "root";
    pipeEl.root = rootEl;
    rootEl.pipeChild = pipeEl;
    const rootListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const add = (
      map: Map<string, Set<EventListenerOrEventListenerObject>>,
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      let set = map.get(type);
      if (!set) {
        set = new Set();
        map.set(type, set);
      }
      set.add(listener);
    };
    const remove = (
      map: Map<string, Set<EventListenerOrEventListenerObject>>,
      type: string,
      listener: EventListenerOrEventListenerObject,
    ) => {
      map.get(type)?.delete(listener);
    };
    const win = {
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        add(winListeners, type, listener),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        remove(winListeners, type, listener),
      setTimeout: (fn: () => void) => setTimeout(fn, 0),
      clearTimeout: (id: number) => clearTimeout(id),
      innerWidth: 1000,
      innerHeight: 800,
    };
    const fakeDoc = {
      defaultView: win,
      elementFromPoint: () => pipeEl,
      elementsFromPoint: () => [pipeEl],
    };
    Object.assign(rootEl, {
      ownerDocument: fakeDoc,
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        add(rootListeners, type, listener),
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) =>
        remove(rootListeners, type, listener),
      querySelectorAll: () => [],
      querySelector: () => null,
    });
    const geometry = computeGeometry(doc);
    const emitted: unknown[] = [];
    const host = {
      root,
      getDoc: () => doc,
      getGeometry: () => geometry,
      getBounds: () => ({ minPipeSize: 0 }),
      announce: () => undefined,
      getNodeElement: () => null,
      getPaneElement: () => null,
      getScrollElement: () => null,
      getParentScrollChain: () => [],
      emit: (command: unknown) => emitted.push(command),
      activate: () => null,
      setDragging: () => undefined,
      setResizing: () => undefined,
      previewSizes: () => undefined,
      addPaneToPipe: () => undefined,
      toggleTabGroup: () => undefined,
      pipeLabelClick: () => undefined,
      setPipeSettings: () => undefined,
      activateDefaultFill: () => undefined,
      exitFill: () => false,
      collapseExpanded: () => false,
      clampSize: (value: number) => value,
      isPaneExclusive: () => false,
    };
    function drop(data: Record<string, string>) {
      const transfer = {
        types: Object.keys(data),
        dropEffect: "",
        effectAllowed: "",
        getData: (mime: string) => data[mime] ?? "",
        setData: () => undefined,
      };
      const event = {
        target: root,
        clientX: 10,
        clientY: 10,
        dataTransfer: transfer,
        preventDefault: () => undefined,
        shiftKey: false,
      };
      for (const listener of rootListeners.get("drop") ?? []) {
        if (typeof listener === "function") listener(event as unknown as Event);
        else listener.handleEvent(event as unknown as Event);
      }
    }
    const restore = () => {
      (globalThis as { Element?: unknown }).Element = previousElement;
    };
    return { host: host as unknown as InteractionHost, emitted, drop, restore };
  }

  test("onExternalDrop receives origin and returning true skips default copy", () => {
    const doc = sampleDoc();
    const branch = buildBranchDragData(doc, "b")!;
    const h = harness(doc);
    try {
      const seen: unknown[] = [];
      const interactions = createInteractions(h.host, {
        dragBackend: "native",
        nativeDrag: {
          originMimeType: NATIVE_DRAG_ORIGIN_MIME,
          onExternalDrop: (info) => {
            seen.push(info);
            return true;
          },
        },
      });
      h.drop({
        [NATIVE_DRAG_MIME]: branch.json,
        [NATIVE_DRAG_KIND_MIME]: branch.kind,
        [NATIVE_DRAG_ORIGIN_MIME]: serializeNativeDragOrigin({
          layerId: "L",
          nodeId: "b",
          kind: "pane",
        })!,
      });
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({
        payload: { rootId: "b", rootKind: "pane" },
        target: { parentId: "root" },
        origin: { layerId: "L", nodeId: "b", kind: "pane" },
      });
      expect(h.emitted).toEqual([]);
      interactions.destroy();
    } finally {
      h.restore();
    }
  });

  test("invalid/mismatched origin becomes null and host hook fallback keeps default copy", () => {
    const doc = sampleDoc();
    const branch = buildBranchDragData(doc, "b")!;
    const h = harness(doc);
    try {
      let seenOrigin: unknown = "unset";
      const interactions = createInteractions(h.host, {
        dragBackend: "native",
        nativeDrag: {
          onExternalDrop: ({ origin }) => {
            seenOrigin = origin;
            return false;
          },
        },
      });
      h.drop({
        [NATIVE_DRAG_MIME]: branch.json,
        [NATIVE_DRAG_KIND_MIME]: branch.kind,
        [NATIVE_DRAG_ORIGIN_MIME]: serializeNativeDragOrigin({
          layerId: "L",
          nodeId: "different",
          kind: "pane",
        })!,
      });
      expect(seenOrigin).toBeNull();
      expect(
        h.emitted.some(
          (command) => (command as { type?: string }).type === "insert-branch",
        ),
      ).toBe(true);
      interactions.destroy();

      const h2 = harness(doc);
      try {
        const interactions2 = createInteractions(h2.host, {
          dragBackend: "native",
          nativeDrag: {
            onExternalDrop: () => undefined,
          },
        });
        h2.drop({
          [NATIVE_DRAG_MIME]: branch.json,
          [NATIVE_DRAG_KIND_MIME]: branch.kind,
        });
        expect(
          h2.emitted.some(
            (command) => (command as { type?: string }).type === "insert-branch",
          ),
        ).toBe(true);
        interactions2.destroy();
      } finally {
        h2.restore();
      }
    } finally {
      // h.restore already restored previous Element; restore() is idempotent.
      h.restore();
    }
  });
});
