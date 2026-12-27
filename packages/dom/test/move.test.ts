import { describe, expect, test } from "bun:test";
import {
  applyCommands,
  computeGeometry,
  createLayout,
  resolveLayerWorld,
  type CanvasBounds,
  type CanvasCamera,
  type LayerId,
  type LayerWorld,
  type LayoutCommand,
  type LayoutDoc,
  type MoveTarget,
} from "@niri-layout/core";
import { createMoveController } from "../src/move.ts";
import { mountLayout } from "../src/mount.ts";

type Listener = EventListenerOrEventListenerObject;

class FakeClassList {
  readonly set = new Set<string>();
  add(...names: string[]): void {
    for (const name of names) if (name) this.set.add(name);
  }
  remove(...names: string[]): void {
    for (const name of names) this.set.delete(name);
  }
  toggle(name: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(name)) {
        this.set.delete(name);
        return false;
      }
      this.set.add(name);
      return true;
    }
    if (force) this.set.add(name);
    else this.set.delete(name);
    return force;
  }
  contains(name: string): boolean {
    return this.set.has(name);
  }
}

class FakeElement {
  tagName: string;
  parentElement: FakeElement | null = null;
  children: FakeElement[] = [];
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  classList = new FakeClassList();
  style: Record<string, unknown> & {
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
  };
  listeners = new Map<string, Set<Listener>>();
  ownerDocument!: FakeDocument;
  textContent = "";
  tabIndex = -1;
  inert = false;
  clientWidth = 0;
  clientHeight = 0;
  scrollWidth = 0;
  scrollHeight = 0;
  scrollLeft = 0;
  scrollTop = 0;
  offsetTop = 0;
  offsetLeft = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  private captured = new Set<number>();
  private rect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };

  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    const style: Record<string, unknown> = {
      setProperty: (name: string, value: string) => {
        style[name] = value;
      },
      removeProperty: (name: string) => {
        delete style[name];
      },
    };
    this.style = style as FakeElement["style"];
  }

  get className(): string {
    return [...this.classList.set].join(" ");
  }
  set className(value: string) {
    this.classList.set.clear();
    for (const token of String(value).split(/\s+/).filter(Boolean)) this.classList.set.add(token);
  }

  get id(): string {
    return this.getAttribute("id") ?? "";
  }
  set id(value: string) {
    this.setAttribute("id", value);
  }

  get parentNode(): FakeElement | null {
    return this.parentElement;
  }
  get offsetParent(): FakeElement | null {
    return this.parentElement;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get isConnected(): boolean {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor === this.ownerDocument.documentElement) return true;
      cursor = cursor.parentElement;
    }
    return false;
  }

  setRect(rect: Partial<typeof this.rect>): void {
    this.rect = { ...this.rect, ...rect };
    this.rect.x = this.rect.left;
    this.rect.y = this.rect.top;
  }
  getBoundingClientRect(): typeof this.rect {
    return { ...this.rect };
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name.startsWith("data-")) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name: string): string | null {
    if (this.attributes.has(name)) return this.attributes.get(name)!;
    if (name.startsWith("data-")) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      if (Object.prototype.hasOwnProperty.call(this.dataset, key)) return this.dataset[key]!;
    }
    return null;
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
    if (name.startsWith("data-")) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[key];
    }
  }
  toggleAttribute(name: string, force?: boolean): boolean {
    const want = force === undefined ? !this.hasAttribute(name) : force;
    if (want) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return want;
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  appendChild(child: FakeElement): FakeElement {
    if (child.parentElement) {
      const index = child.parentElement.children.indexOf(child);
      if (index >= 0) child.parentElement.children.splice(index, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }
  insertBefore(child: FakeElement, reference: FakeElement | null): FakeElement {
    if (!reference) return this.appendChild(child);
    if (child.parentElement) {
      const old = child.parentElement.children.indexOf(child);
      if (old >= 0) child.parentElement.children.splice(old, 1);
    }
    const index = this.children.indexOf(reference);
    child.parentElement = this;
    if (index < 0) this.children.push(child);
    else this.children.splice(index, 0, child);
    return child;
  }
  remove(): void {
    const parent = this.parentElement;
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parentElement = null;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of [...this.children]) child.parentElement = null;
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  contains(node: unknown): boolean {
    if (!(node instanceof FakeElement)) return false;
    let cursor: FakeElement | null = node;
    while (cursor) {
      if (cursor === this) return true;
      cursor = cursor.parentElement;
    }
    return false;
  }

  private matchesCompound(compound: string): boolean {
    let rest = compound.trim();
    if (!rest) return false;
    const tag = /^[a-zA-Z][\w-]*/.exec(rest);
    if (tag) {
      if (this.tagName.toLowerCase() !== tag[0].toLowerCase()) return false;
      rest = rest.slice(tag[0].length);
    }
    for (const match of rest.matchAll(/\.([\w-]+)/g)) {
      if (!this.classList.contains(match[1]!)) return false;
    }
    for (const match of rest.matchAll(/#([\w-]+)/g)) {
      if (this.id !== match[1]) return false;
    }
    for (const match of rest.matchAll(/\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g)) {
      const name = match[1]!.trim();
      const wanted = match[2] ?? match[3] ?? match[4];
      if (wanted === undefined) {
        if (!this.hasAttribute(name)) return false;
      } else if (this.getAttribute(name) !== wanted) {
        return false;
      }
    }
    return true;
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const trimmed = part.trim();
      if (!trimmed) return false;
      if (trimmed.includes(">") || /\s/.test(trimmed)) return false;
      return this.matchesCompound(trimmed);
    });
  }

  closest<T = HTMLElement>(selector: string): T | null {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor.matches(selector)) return cursor as unknown as T;
      cursor = cursor.parentElement;
    }
    return null;
  }

  querySelectorAll<T = HTMLElement>(selector: string): T[] {
    const out: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out as unknown as T[];
  }

  querySelector<T = HTMLElement>(selector: string): T | null {
    return this.querySelectorAll<T>(selector)[0] ?? null;
  }

  setPointerCapture(pointerId: number): void {
    this.captured.add(pointerId);
  }
  hasPointerCapture(pointerId: number): boolean {
    return this.captured.has(pointerId);
  }
  releasePointerCapture(pointerId: number): void {
    this.captured.delete(pointerId);
  }
  focus(): void {}
  blur(): void {}
}

class FakeHTMLElement extends FakeElement {}

class FakeWindow {
  listeners = new Map<string, Set<Listener>>();
  innerWidth = 800;
  innerHeight = 600;
  document!: FakeDocument;
  matchMedia(): {
    matches: boolean;
    media: string;
    addEventListener: () => void;
    removeEventListener: () => void;
  } {
    return {
      matches: false,
      media: "",
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  }
  requestAnimationFrame(callback: (time: number) => void): number {
    return setTimeout(() => callback(performance.now()), 0) as unknown as number;
  }
  cancelAnimationFrame(id: number): void {
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }
  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  setTimeout(fn: () => void, ms?: number): number {
    return setTimeout(fn, ms) as unknown as number;
  }
  clearTimeout(id: number): void {
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }
}

class FakeDocument {
  documentElement: FakeElement;
  body: FakeElement;
  head: FakeElement;
  activeElement: FakeElement | null = null;
  listeners = new Map<string, Set<Listener>>();
  constructor(public defaultView: FakeWindow) {
    this.documentElement = new FakeHTMLElement("html");
    this.documentElement.ownerDocument = this;
    this.head = new FakeHTMLElement("head");
    this.head.ownerDocument = this;
    this.head.parentElement = this.documentElement;
    this.documentElement.children.push(this.head);
    this.body = new FakeHTMLElement("body");
    this.body.ownerDocument = this;
    this.body.parentElement = this.documentElement;
    this.documentElement.children.push(this.body);
  }
  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  createElement(tag: string): FakeElement {
    const element = new FakeHTMLElement(tag);
    element.ownerDocument = this;
    return element;
  }
}

function installGlobals(win: FakeWindow, doc: FakeDocument): () => void {
  const g = globalThis as {
    Element?: unknown;
    HTMLElement?: unknown;
    getComputedStyle?: unknown;
    requestAnimationFrame?: unknown;
    cancelAnimationFrame?: unknown;
    document?: unknown;
    window?: unknown;
  };
  const previous = {
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    document: g.document,
    window: g.window,
  };
  g.Element = FakeElement;
  g.HTMLElement = FakeHTMLElement;
  g.getComputedStyle = () => ({ getPropertyValue: () => "" });
  g.document = doc;
  g.window = win;
  g.requestAnimationFrame = (callback: (time: number) => void) =>
    setTimeout(() => callback(performance.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) =>
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  return () => {
    g.Element = previous.Element;
    g.HTMLElement = previous.HTMLElement;
    g.getComputedStyle = previous.getComputedStyle;
    g.requestAnimationFrame = previous.requestAnimationFrame;
    g.cancelAnimationFrame = previous.cancelAnimationFrame;
    g.document = previous.document;
    g.window = previous.window;
  };
}

function twoLayerDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        name: "Main",
        world: { x: 0, y: 0 },
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "r-main",
          flowAxis: "x",
          label: "niri",
          children: [{ kind: "pane", id: "p1", title: "Main Pane" }],
        },
      },
      {
        id: "hud",
        name: "HUD",
        follow: false,
        world: { x: 40, y: 25 },
        window: { width: 300, height: 200 },
        activePaneId: "p2",
        root: {
          kind: "pipe",
          id: "r-hud",
          flowAxis: "x",
          label: "hud",
          children: [{ kind: "pane", id: "p2", title: "HUD Pane" }],
        },
      },
    ],
  });
}

function makeEvent(type: string, props: Record<string, unknown> = {}): Record<string, unknown> {
  const event: Record<string, unknown> = {
    type,
    target: null,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      event.stopped = true;
    },
    stopImmediatePropagation() {
      event.stopped = true;
    },
    ...props,
  };
  return event;
}

function fireElement(
  target: FakeElement,
  type: string,
  props: Record<string, unknown> = {},
): Record<string, unknown> {
  const event = makeEvent(type, { ...props, target });
  let cursor: FakeElement | null = target;
  while (cursor) {
    for (const listener of cursor.listeners.get(type) ?? []) {
      if (typeof listener === "function") (listener as (ev: unknown) => void)(event);
      else listener.handleEvent(event as unknown as Event);
    }
    if (event.stopped) break;
    cursor = cursor.parentElement;
  }
  return event;
}

function fireWindow(
  win: FakeWindow,
  type: string,
  props: Record<string, unknown> = {},
): Record<string, unknown> {
  const event = makeEvent(type, props);
  for (const listener of win.listeners.get(type) ?? []) {
    if (typeof listener === "function") (listener as (ev: unknown) => void)(event);
    else listener.handleEvent(event as unknown as Event);
  }
  return event;
}

function setupMounted(initialDoc: LayoutDoc) {
  const win = new FakeWindow();
  const fakeDoc = new FakeDocument(win);
  win.document = fakeDoc;
  const restore = installGlobals(win, fakeDoc);
  const root = new FakeHTMLElement("div");
  root.ownerDocument = fakeDoc;
  root.clientWidth = 800;
  root.clientHeight = 600;
  root.setRect({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 });
  fakeDoc.body.appendChild(root);

  let doc = initialDoc;
  const batches: Array<readonly LayoutCommand[]> = [];
  const singles: LayoutCommand[] = [];

  const handle = mountLayout(root as unknown as HTMLElement, {
    doc,
    geometry: {
      measure: false,
      autoResize: false,
      options: { viewportWidth: 800, viewportHeight: 600, padding: 0, scrollPadding: 0 },
    },
    camera: { animation: false },
    appearance: { injectStyles: false },
    interaction: { dragBackend: "pointer" },
    callbacks: {
      onCommand(command) {
        singles.push(command);
        doc = applyCommands(doc, [command]).doc;
        handle.layout.update(doc);
      },
      onCommands(commands) {
        batches.push(commands);
        doc = applyCommands(doc, commands).doc;
        handle.layout.update(doc);
      },
    },
  });

  return {
    win,
    root,
    handle,
    getDoc: () => doc,
    setDoc: (next: LayoutDoc) => {
      doc = next;
      handle.layout.update(doc);
    },
    batches,
    singles,
    cleanup: () => {
      handle.destroy();
      restore();
    },
  };
}

describe("createMoveController", () => {
  test("panCanvas updates clamped camera without emitting commands", () => {
    const doc = twoLayerDoc();
    const geometry = computeGeometry(doc, { viewportWidth: 800, viewportHeight: 600 });
    let camera: CanvasCamera = { x: 0, y: 0 };
    const emitted: Array<readonly LayoutCommand[]> = [];
    const previews: Array<Readonly<Record<LayerId, LayerWorld>> | null> = [];
    const bounds: CanvasBounds | null = geometry.canvasBounds;

    const controller = createMoveController({
      getDoc: () => doc,
      getCamera: () => camera,
      setCamera: (next) => {
        camera = next;
      },
      getCanvasBounds: () => bounds,
      getViewport: () => ({ width: 800, height: 600 }),
      emitBatch: (commands) => emitted.push(commands),
      previewLayerWorlds: (next) => previews.push(next),
    });

    const plan = controller.panCanvas({ dx: 120, dy: -60 });
    expect(plan.action).toBe("pan-canvas");
    expect(plan.commands).toEqual([]);
    expect(camera).toEqual({ x: 120, y: -60 });
    expect(emitted).toEqual([]);
    expect(previews).toEqual([]);

    // Far delta clamps to bounds expanded by 100% viewport.
    controller.panCanvas({ dx: 99999, dy: -99999 });
    expect(camera).toEqual({ x: bounds!.right, y: bounds!.top - 600 });
  });

  test("previewElementsMove, clearPreview and moveElements commit one atomic batch including follow:false", () => {
    const doc = twoLayerDoc();
    const emitted: Array<readonly LayoutCommand[]> = [];
    const previews: Array<Readonly<Record<LayerId, LayerWorld>> | null> = [];

    const controller = createMoveController({
      getDoc: () => doc,
      getCamera: () => ({ x: 0, y: 0 }),
      setCamera: () => undefined,
      getCanvasBounds: () => null,
      getViewport: () => ({ width: 800, height: 600 }),
      emitBatch: (commands) => emitted.push(commands),
      previewLayerWorlds: (next) => previews.push(next),
    });

    const targets: MoveTarget[] = [
      { kind: "layer", layerId: "main" },
      { kind: "layer", layerId: "hud" },
    ];
    const previewPlan = controller.previewElementsMove(targets, { dx: 12.4, dy: -8.6 }, { round: false });
    expect(previewPlan.layerPreviews).toEqual({
      main: { x: 12.4, y: -8.6 },
      hud: { x: 52.4, y: 16.4 },
    });
    expect(previews.at(-1)).toEqual(previewPlan.layerPreviews);
    expect(emitted).toHaveLength(0);

    controller.clearPreview();
    expect(previews.at(-1)).toBeNull();

    // Unknown target passes null preview.
    controller.previewElementsMove([{ kind: "layer", layerId: "missing" }], { dx: 10, dy: 10 });
    expect(previews.at(-1)).toBeNull();

    const commitPlan = controller.moveElements(targets, { dx: 30.2, dy: -15.6 }, { round: true });
    expect(previews.at(-1)).toBeNull();
    expect(commitPlan.commands).toEqual([
      { type: "set-layer-world", layerId: "main", world: { x: 30, y: -16 } },
      { type: "set-layer-world", layerId: "hud", world: { x: 70, y: 9 } },
    ]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual(commitPlan.commands);
  });
});

describe("mounted follow:false pinning, controls.moveElements and Alt+middle routing", () => {
  test("follow:false layer stays pinned at cam + world during setCamera and panCamera", () => {
    const mounted = setupMounted(twoLayerDoc());
    try {
      const mainEl = mounted.handle.dom.getLayerElement("main") as unknown as FakeElement;
      const hudEl = mounted.handle.dom.getLayerElement("hud") as unknown as FakeElement;

      expect(mainEl.dataset.layerFollow).toBe("true");
      expect(mainEl.classList.contains("is-layer-pinned")).toBe(false);
      expect(mainEl.style.left).toBe("0px");
      expect(mainEl.style.top).toBe("0px");

      expect(hudEl.dataset.layerFollow).toBe("false");
      expect(hudEl.classList.contains("is-layer-pinned")).toBe(true);
      expect(hudEl.style.left).toBe("40px");
      expect(hudEl.style.top).toBe("25px");

      mounted.handle.controls.setCamera({ x: 180, y: 90 });
      expect(mounted.handle.controls.getCamera()).toEqual({ x: 180, y: 90 });
      expect(mainEl.style.left).toBe("0px");
      expect(mainEl.style.top).toBe("0px");
      expect(hudEl.style.left).toBe("220px"); // 180 + 40
      expect(hudEl.style.top).toBe("115px"); // 90 + 25

      mounted.handle.controls.panCamera(50, -30);
      expect(mounted.handle.controls.getCamera()).toEqual({ x: 230, y: 60 });
      expect(hudEl.style.left).toBe("270px"); // 230 + 40
      expect(hudEl.style.top).toBe("85px"); // 60 + 25

      // Live preview on a pinned layer adds camera offset too, and null restores.
      mounted.handle.controls.previewLayerWorlds({ hud: { x: 100, y: 50 } });
      expect(hudEl.style.left).toBe("330px");
      expect(hudEl.style.top).toBe("110px");
      mounted.handle.controls.previewLayerWorlds(null);
      expect(hudEl.style.left).toBe("270px");
      expect(hudEl.style.top).toBe("85px");
    } finally {
      mounted.cleanup();
    }
  });

  test("controls.moveElements commits atomic batch and setMoveLinkedLayers filters unknown/removed layers", () => {
    const mounted = setupMounted(twoLayerDoc());
    try {
      mounted.handle.controls.setMoveLinkedLayers(["main", "missing", "hud"]);
      expect(mounted.handle.controls.getMoveLinkedLayers()).toEqual(["main", "hud"]);

      const plan = mounted.handle.controls.moveElements(
        [
          { kind: "layer", layerId: "main" },
          { kind: "layer", layerId: "hud" },
        ],
        { dx: 75, dy: -20 },
      );
      expect(plan.commands).toHaveLength(2);
      expect(mounted.batches).toHaveLength(1);
      expect(mounted.singles).toHaveLength(0);
      expect(resolveLayerWorld(mounted.getDoc().layers[0]!)).toEqual({ x: 75, y: -20 });
      expect(resolveLayerWorld(mounted.getDoc().layers[1]!)).toEqual({ x: 115, y: 5 });

      // Removing a linked layer prunes it from getMoveLinkedLayers.
      const withoutHud = applyCommands(mounted.getDoc(), [{ type: "remove-layer", layerId: "hud" }]).doc;
      mounted.setDoc(withoutHud);
      expect(mounted.handle.controls.getMoveLinkedLayers()).toEqual(["main"]);
    } finally {
      mounted.cleanup();
    }
  });

  test("Alt+middle dispatches pan-canvas when unlinked vs move-elements when linked (including follow:false) and Escape cancels cleanly", () => {
    const mounted = setupMounted(twoLayerDoc());
    try {
      const mainEl = mounted.handle.dom.getLayerElement("main") as unknown as FakeElement;
      const hudEl = mounted.handle.dom.getLayerElement("hud") as unknown as FakeElement;

      // 1. No linked layers -> Alt+middle pans canvas and keeps pinned layer at cam + world.
      fireElement(mainEl, "pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        button: 1,
        altKey: true,
        clientX: 200,
        clientY: 200,
      });
      expect(mounted.root.dataset.canvasPanning).toBe("true");
      expect(mounted.root.dataset.elementsMoving).toBeUndefined();

      fireWindow(mounted.win, "pointermove", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 120,
        clientY: 160,
      });
      expect(mounted.handle.controls.getCamera()).toEqual({ x: 80, y: 40 });
      expect(hudEl.style.left).toBe("120px"); // 80 + 40
      expect(hudEl.style.top).toBe("65px"); // 40 + 25

      fireWindow(mounted.win, "pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 120,
        clientY: 160,
      });
      expect(mounted.root.dataset.canvasPanning).toBeUndefined();
      expect(mounted.batches).toHaveLength(0);
      expect(mounted.singles).toHaveLength(0);

      // 2. Link both main + pinned hud -> Alt+middle moves both layers without changing camera.
      mounted.handle.controls.setMoveLinkedLayers(["main", "hud"]);
      const camBeforeMove = mounted.handle.controls.getCamera();

      fireElement(mainEl, "pointerdown", {
        pointerId: 2,
        pointerType: "mouse",
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
      });
      expect(mounted.root.dataset.elementsMoving).toBe("true");
      expect(mounted.root.dataset.canvasPanning).toBeUndefined();

      fireWindow(mounted.win, "pointermove", {
        pointerId: 2,
        pointerType: "mouse",
        clientX: 160,
        clientY: 145,
      });
      // Camera unchanged; both layers preview live (hud keeps camera offset).
      expect(mounted.handle.controls.getCamera()).toEqual(camBeforeMove);
      expect(mainEl.style.left).toBe("60px");
      expect(mainEl.style.top).toBe("45px");
      expect(hudEl.style.left).toBe("180px"); // cam 80 + world 40 + dx 60
      expect(hudEl.style.top).toBe("110px"); // cam 40 + world 25 + dy 45
      expect(mounted.batches).toHaveLength(0);

      fireWindow(mounted.win, "pointerup", {
        pointerId: 2,
        pointerType: "mouse",
        clientX: 160,
        clientY: 145,
      });
      expect(mounted.root.dataset.elementsMoving).toBeUndefined();
      expect(mounted.batches).toHaveLength(1);
      expect(mounted.batches[0]).toEqual([
        { type: "set-layer-world", layerId: "main", world: { x: 60, y: 45 } },
        { type: "set-layer-world", layerId: "hud", world: { x: 100, y: 70 } },
      ]);
      expect(resolveLayerWorld(mounted.getDoc().layers[0]!)).toEqual({ x: 60, y: 45 });
      expect(resolveLayerWorld(mounted.getDoc().layers[1]!)).toEqual({ x: 100, y: 70 });
      expect(mounted.handle.controls.getCamera()).toEqual(camBeforeMove);

      // 3. Escape cancels an in-flight Alt+middle move without mutating doc or leaving previews.
      const docBeforeCancel = mounted.getDoc();
      fireElement(mainEl, "pointerdown", {
        pointerId: 3,
        pointerType: "mouse",
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
      });
      expect(mounted.root.dataset.elementsMoving).toBe("true");
      fireWindow(mounted.win, "pointermove", {
        pointerId: 3,
        pointerType: "mouse",
        clientX: 250,
        clientY: 220,
      });
      expect(mainEl.style.left).toBe("210px");

      fireWindow(mounted.win, "keydown", { key: "Escape" });
      expect(mounted.root.dataset.elementsMoving).toBeUndefined();
      expect(mainEl.style.left).toBe("60px");
      expect(mainEl.style.top).toBe("45px");
      expect(hudEl.style.left).toBe("180px"); // cam 80 + world 100
      expect(hudEl.style.top).toBe("110px"); // cam 40 + world 70
      expect(mounted.getDoc()).toBe(docBeforeCancel);
      expect(mounted.batches).toHaveLength(1);
    } finally {
      mounted.cleanup();
    }
  });
});
