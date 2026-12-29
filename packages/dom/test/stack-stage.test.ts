import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  DEFAULT_INPUT_PRIORITY,
  PIPE_NODE_SPEC,
  PIPE_NODE_SPECS,
  createPipe,
  getPipe,
  type LayoutDoc as CoreLayoutDoc,
  type Pipe,
} from "@niri-layout/core";
import {
  cloneLayoutDoc,
  createStackLayerManagerDataSource,
  getNodeChildIds,
  planMove,
  validateStackLayoutDoc,
} from "@addonrpc/layer-layout";
import { mountStage as mountLayerLayoutStage } from "@addonrpc/layer-layout/dom";
import {
  applyStackCommand,
  applyStackCommands,
  createStackLayout,
  type LayoutDoc,
  type StackCommand,
} from "@niri-layout/core/stack";
import {
  DENSITY_NAMES,
  STAGE_STYLES,
  THEME_NAMES,
  ensureStageStyles,
  mountStackLayerManager,
  mountStage,
  resolveDensity,
  resolveTheme,
  type StageHandle,
} from "@niri-layout/dom/stack";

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

interface FakeEvent {
  type: string;
  target?: unknown;
  currentTarget?: unknown;
  defaultPrevented?: boolean;
  propagationStopped?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
  [key: string]: unknown;
}

class FakeElement {
  tagName: string;
  ownerDocument!: FakeDocument;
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
  private ownText = "";
  value = "";
  type = "";
  placeholder = "";
  spellcheck = false;
  autocomplete = "";
  title = "";
  tabIndex = -1;
  inert = false;
  hidden = false;
  disabled = false;
  clientWidth = 0;
  clientHeight = 0;
  scrollTop = 0;
  scrollLeft = 0;
  private captured = new Set<number>();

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

  get textContent(): string {
    if (this.children.length === 0) return this.ownText;
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value: string) {
    this.ownText = value === null || value === undefined ? "" : String(value);
    for (const child of [...this.children]) child.parentElement = null;
    this.children = [];
  }
  get className(): string {
    return [...this.classList.set].join(" ");
  }
  set className(value: string) {
    this.classList.set.clear();
    for (const token of String(value).split(/\s+/).filter(Boolean)) this.classList.add(token);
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
  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }
  get firstElementChild(): FakeElement | null {
    return this.children[0] ?? null;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  get isConnected(): boolean {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor === this.ownerDocument.documentElement) return true;
      cursor = cursor.parentElement;
    }
    return false;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
    if (name.startsWith("data-")) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
    if (name === "id") this.attributes.set("id", String(value));
  }
  getAttribute(name: string): string | null {
    if (this.attributes.has(name)) return this.attributes.get(name)!;
    if (name.startsWith("data-")) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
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
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      delete this.dataset[key];
    }
  }
  toggleAttribute(name: string, force?: boolean): boolean {
    const want = force === undefined ? !this.hasAttribute(name) : force;
    if (want) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return want;
  }

  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    void options;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    void options;
    this.listeners.get(type)?.delete(listener);
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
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
    if (!parent || this.ownerDocument?.activeElement === this) {
      this.parentElement = null;
      return;
    }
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
      if (!trimmed || trimmed.includes(">")) return false;
      const tokens = trimmed.split(/\s+/).filter(Boolean);
      if (tokens.length === 0) return false;
      if (!this.matchesCompound(tokens[tokens.length - 1]!)) return false;
      let cursor = this.parentElement;
      for (let i = tokens.length - 2; i >= 0; i -= 1) {
        const wanted = tokens[i]!;
        let matched = false;
        while (cursor) {
          if (cursor.matchesCompound(wanted)) {
            matched = true;
            cursor = cursor.parentElement;
            break;
          }
          cursor = cursor.parentElement;
        }
        if (!matched) return false;
      }
      return true;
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

  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  blur(): void {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
  }
  select(): void {}
  setPointerCapture(pointerId: number): void {
    this.captured.add(pointerId);
  }
  hasPointerCapture(pointerId: number): boolean {
    return this.captured.has(pointerId);
  }
  releasePointerCapture(pointerId: number): void {
    this.captured.delete(pointerId);
  }
}

class FakeWindow {
  listeners = new Map<string, Set<Listener>>();
  innerWidth = 1000;
  innerHeight = 800;
  document!: FakeDocument;
  matchMedia(query: string): { matches: boolean; media: string; addEventListener: () => void; removeEventListener: () => void } {
    void query;
    return { matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
  }
  addEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    void options;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }
  removeEventListener(type: string, listener: Listener, options?: boolean | { capture?: boolean }): void {
    void options;
    this.listeners.get(type)?.delete(listener);
  }
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
  requestAnimationFrame(callback: (time: number) => void): number {
    return setTimeout(() => callback(0), 0) as unknown as number;
  }
  cancelAnimationFrame(id: number): void {
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }
}

class FakeDocument {
  documentElement: FakeElement;
  body: FakeElement;
  head: FakeElement;
  activeElement: FakeElement | null = null;
  defaultView: FakeWindow;
  constructor(win: FakeWindow) {
    this.defaultView = win;
    this.documentElement = new FakeElement("html");
    this.documentElement.ownerDocument = this;
    this.head = new FakeElement("head");
    this.head.ownerDocument = this;
    this.head.parentElement = this.documentElement;
    this.documentElement.children.push(this.head);
    this.body = new FakeElement("body");
    this.body.ownerDocument = this;
    this.body.parentElement = this.documentElement;
    this.documentElement.children.push(this.body);
  }
  createElement(tag: string): FakeElement {
    const el = new FakeElement(tag);
    el.ownerDocument = this;
    return el;
  }
  getElementById(id: string): FakeElement | null {
    const visit = (node: FakeElement): FakeElement | null => {
      if (node.id === id) return node;
      for (const child of node.children) {
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this.documentElement);
  }
  addEventListener(): void {}
  removeEventListener(): void {}
}

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  observed: FakeElement[] = [];
  disconnected = false;
  constructor(public callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }
  observe(el: FakeElement): void {
    this.observed.push(el);
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

function makeEvent(type: string, props: Record<string, unknown> = {}): FakeEvent {
  const event: FakeEvent = {
    type,
    ...props,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      event.propagationStopped = true;
    },
  };
  return event;
}

function fireOn(target: FakeElement, type: string, props: Record<string, unknown> = {}): FakeEvent {
  const event = makeEvent(type, props);
  event.target = target;
  let cursor: FakeElement | null = target;
  while (cursor) {
    event.currentTarget = cursor;
    const set = cursor.listeners.get(type);
    if (set) {
      for (const listener of [...set]) {
        if (event.propagationStopped) break;
        if (typeof listener === "function") listener(event as unknown as Event);
        else listener.handleEvent(event as unknown as Event);
      }
    }
    if (event.propagationStopped || props.bubbles === false) break;
    cursor = cursor.parentElement;
  }
  return event;
}

function fireWindow(win: FakeWindow, type: string, props: Record<string, unknown> = {}): FakeEvent {
  const event = makeEvent(type, props);
  const set = win.listeners.get(type);
  if (set) {
    for (const listener of [...set]) {
      if (typeof listener === "function") listener(event as unknown as Event);
      else listener.handleEvent(event as unknown as Event);
    }
  }
  return event;
}

interface Env {
  win: FakeWindow;
  doc: FakeDocument;
  container: FakeElement;
  restore: () => void;
}

function setupEnv(width = 800, height = 600): Env {
  const win = new FakeWindow();
  const doc = new FakeDocument(win);
  win.document = doc;
  const container = doc.createElement("div");
  container.clientWidth = width;
  container.clientHeight = height;
  doc.body.appendChild(container);
  const g = globalThis as Record<string, unknown>;
  const previous = {
    window: g.window,
    document: g.document,
    ResizeObserver: g.ResizeObserver,
  };
  g.window = win;
  g.document = doc;
  g.ResizeObserver = FakeResizeObserver;
  FakeResizeObserver.instances = [];
  return {
    win,
    doc,
    container,
    restore: () => {
      g.window = previous.window;
      g.document = previous.document;
      g.ResizeObserver = previous.ResizeObserver;
    },
  };
}

function asElement<T = FakeElement>(value: unknown): T {
  return value as unknown as T;
}

function pushCommands(
  sink: StackCommand[],
  command: StackCommand | readonly StackCommand[],
): void {
  if (Array.isArray(command)) sink.push(...(command as readonly StackCommand[]));
  else sink.push(command as StackCommand);
}

function makeBaseDoc(): LayoutDoc {
  return createStackLayout({
    activeLayerId: "L1",
    layers: [
      {
        id: "L1",
        name: "Base",
        activePaneId: "p1",
        world: { x: 10, y: 20 },
        root: {
          kind: "stack",
          id: "s1",
          label: "Root Stack",
          items: [
            {
              id: "i1",
              name: "One",
              world: { x: 5, y: 6 },
              node: { kind: "pane", id: "p1", title: "P1" },
            },
            {
              id: "i2",
              name: "Pinned",
              follow: false,
              world: { x: 15, y: 25 },
              opacity: 0.7,
              pointerEvents: "none",
              node: { kind: "pane", id: "p2", title: "P2" },
            },
            {
              id: "i3",
              name: "Hidden",
              visible: false,
              node: { kind: "pane", id: "p3", title: "P3" },
            },
            {
              id: "i4",
              name: "Item Window",
              window: { width: 220, height: 140 },
              node: { kind: "pane", id: "p4", title: "P4" },
            },
          ],
        },
      },
      {
        id: "L2",
        name: "Through",
        opacity: 0.5,
        pointerEvents: "none",
        root: { kind: "pane", id: "p5", title: "P5" },
      },
      {
        id: "L3",
        name: "Hidden Layer",
        visible: false,
        root: { kind: "pane", id: "p6", title: "P6" },
      },
    ],
  });
}

function makeWindowDoc(
  windowState?: "minimized" | "maximized",
  activeLayerId = "W",
): LayoutDoc {
  return createStackLayout({
    activeLayerId,
    layers: [
      {
        id: "B",
        name: "Base",
        root: { kind: "pane", id: "pb", title: "Base Pane" },
      },
      {
        id: "W",
        name: "Float",
        world: { x: 40, y: 30 },
        window: {
          width: 400,
          height: 300,
          ...(windowState !== undefined ? { state: windowState } : {}),
        },
        root: { kind: "pane", id: "pw", title: "Window Pane" },
      },
    ],
  });
}

describe("@niri-layout/dom/stack mountStage", () => {
  test("renders layers, z-stack, hidden DOM/inert, pointer-through, StackNode items and follow pinning", () => {
    const env = setupEnv();
    try {
      const doc = makeBaseDoc();
      const handle = mountStage(asElement<HTMLElement>(env.container), doc);
      expect(env.container.classList.contains("nl-root")).toBe(true);
      expect(env.container.querySelector(".nl-background")).not.toBeNull();
      expect(env.container.querySelector(".nl-canvas")).not.toBeNull();
      const styleEl = env.doc.getElementById("niri-layout-stage-styles");
      expect(styleEl).not.toBeNull();
      expect(styleEl!.textContent).toBe(STAGE_STYLES);

      const layerEls = env.container
        .querySelectorAll(".nl-layer")
        .map((el) => asElement(el).getAttribute("data-layer-id"));
      expect(layerEls).toEqual(["L1", "L2", "L3"]);
      const l1 = asElement(handle.getLayerElement("L1"));
      const l2 = asElement(handle.getLayerElement("L2"));
      const l3 = asElement(handle.getLayerElement("L3"));
      expect(l1.style.zIndex).toBe("1");
      expect(l2.style.zIndex).toBe("2");
      expect(l3.style.zIndex).toBe("3");
      expect(l1.classList.contains("is-active")).toBe(true);
      expect(l1.dataset.layerName).toBe("Base");
      expect(l2.dataset.layerPointerEvents).toBe("none");
      expect(l2.dataset.layerOpacity).toBe("0.5");
      expect(l2.style.opacity).toBe("0.5");
      expect(l3.dataset.layerHidden).toBe("true");
      expect(l3.classList.contains("is-layer-hidden")).toBe(true);
      expect(l3.hasAttribute("inert")).toBe(true);
      expect(l3.getAttribute("aria-hidden")).toBe("true");
      expect(l3.style.left).toBe("0px");

      // Hidden layer keeps DOM; unhide clears hidden/inert without recreating.
      const p6El = asElement(handle.getPaneElement("p6"));
      const next = applyStackCommand(doc, {
        type: "setLayerVisible",
        layerId: "L3",
        visible: true,
      });
      handle.update(next);
      expect(handle.getPaneElement("p6")).toBe(p6El as unknown as HTMLElement);
      expect(l3.dataset.layerHidden).toBeUndefined();
      expect(l3.classList.contains("is-layer-hidden")).toBe(false);
      expect(l3.hasAttribute("inert")).toBe(false);
      expect(l3.getAttribute("aria-hidden")).toBe("false");

      // StackNode nested rendering with item properties.
      const stackEl = l1.querySelector(".nl-stack");
      expect(stackEl).not.toBeNull();
      expect(stackEl!.getAttribute("data-node-id")).toBe("s1");
      const items = l1.querySelectorAll(".nl-stack-item");
      expect(items).toHaveLength(4);
      const item1 = asElement(l1.querySelector('[data-stack-item-id="i1"]'));
      expect(item1.style.left).toBe("5px");
      expect(item1.style.top).toBe("6px");
      expect(item1.style.zIndex).toBe("1");
      const p1 = asElement(handle.getPaneElement("p1"));
      expect(p1.classList.contains("nl-stage-pane")).toBe(true);
      expect(p1.classList.contains("is-active")).toBe(true);
      expect(p1.parentElement).toBe(item1);
      expect(p1.querySelector(".nl-stage-pane-title")?.textContent).toBe("P1");

      const item2 = asElement(l1.querySelector('[data-stack-item-id="i2"]'));
      expect(item2.dataset.stackFollow).toBe("false");
      expect(item2.classList.contains("is-layer-pinned")).toBe(true);
      expect(item2.dataset.layerPointerEvents).toBe("none");
      expect(item2.style.opacity).toBe("0.7");
      expect(item2.hasAttribute("inert")).toBe(true);
      // root layer world (10,20) vs camera (0,0): pinned item counter-offset.
      expect(item2.style.transform).toBe("translate3d(-10px, -20px, 0)");

      const item3 = asElement(l1.querySelector('[data-stack-item-id="i3"]'));
      expect(item3.dataset.layerHidden).toBe("true");
      expect(item3.hasAttribute("inert")).toBe(true);

      const item4 = asElement(l1.querySelector('[data-stack-item-id="i4"]'));
      expect(item4.classList.contains("is-window")).toBe(true);
      expect(item4.dataset.layerWindow).toBe("true");
      expect(item4.dataset.windowState).toBe("normal");
      expect(item4.style.width).toBe("220px");
      expect(item4.style.height).toBe("140px");
      expect(item4.querySelector(".nl-window-bar")).not.toBeNull();
      expect(item4.querySelector(".nl-window-body")).not.toBeNull();

      // Camera movement updates canvas transform + pinned stack item.
      handle.controls.setCamera({ x: 30, y: 40 });
      expect(handle.controls.getCamera()).toEqual({ x: 30, y: 40 });
      const canvas = asElement(env.container.querySelector(".nl-canvas"));
      expect(canvas.style.transform).toBe("translate3d(-30px, -40px, 0)");
      expect(item2.style.transform).toBe("translate3d(20px, 20px, 0)");

      handle.destroy();
      expect(env.container.children).toHaveLength(0);
      expect(env.container.classList.contains("nl-root")).toBe(false);
      expect(FakeResizeObserver.instances[0]?.disconnected).toBe(true);
    } finally {
      env.restore();
    }
  });

  test("renderPane hook supports returned DOM/cleanup, re-mount cleanup, renderBackground and destroy cleanup", () => {
    const env = setupEnv();
    try {
      const calls: string[] = [];
      const cleanups: string[] = [];
      let backgroundCalls = 0;
      let backgroundCleanup = 0;
      const doc = createStackLayout({
        activeLayerId: "L1",
        layers: [
          {
            id: "L1",
            root: {
              kind: "stack",
              id: "s1",
              items: [
                { id: "i1", node: { kind: "pane", id: "p1", title: "P1" } },
                { id: "i2", node: { kind: "pane", id: "p2", title: "P2" } },
                { id: "i3", node: { kind: "pane", id: "p3", title: "P3" } },
              ],
            },
          },
        ],
      });
      const handle = mountStage(asElement<HTMLElement>(env.container), doc, {
        styleNonce: "test-nonce",
        theme: "warm",
        density: "compact",
        renderBackground(slot, context) {
          backgroundCalls += 1;
          expect(context.root).toBe(asElement(env.container));
          const bg = env.doc.createElement("div");
          bg.className = "bg-marker";
          slot.appendChild(bg as unknown as Node);
          return () => {
            backgroundCleanup += 1;
          };
        },
        renderPane(pane, context) {
          calls.push(pane.id);
          expect(context.pane).toBe(pane);
          expect(context.paneId).toBe(pane.id);
          expect(context.layerId).toBe("L1");
          expect(context.layer.id).toBe("L1");
          expect(context.element).toBe(context.root);
          expect(context.slot).toBe(context.body);
          if (pane.id === "p1") {
            const node = env.doc.createElement("div");
            node.className = "custom-p1";
            node.textContent = "P1 CONTENT";
            return asElement<HTMLElement>(node);
          }
          if (pane.id === "p2") {
            context.body.textContent = "P2 CONTENT";
            return () => {
              cleanups.push(pane.id);
            };
          }
          const node = env.doc.createElement("div");
          node.className = "custom-p3";
          context.body.appendChild(node as unknown as Node);
          return () => {
            cleanups.push(pane.id);
          };
        },
      });
      expect(backgroundCalls).toBe(1);
      expect(calls).toEqual(["p1", "p2", "p3"]);
      expect(env.doc.getElementById("niri-layout-styles" as string)).toBeNull();
      const styleEl = env.doc.getElementById("niri-layout-stage-styles");
      expect(styleEl?.getAttribute("nonce")).toBe("test-nonce");
      expect(env.container.dataset.theme).toBe("warm");
      expect(env.container.dataset.density).toBe("compact");
      expect(env.doc.getElementById("niri-layout-stage-styles")?.textContent).toContain(
        "--layout-bg:",
      );
      expect(
        asElement(handle.getPaneElement("p1")).querySelector(".nl-stage-pane-body .custom-p1"),
      ).not.toBeNull();
      expect(handle.getPaneElement("p2")?.querySelector(".nl-stage-pane-body")?.textContent).toBe(
        "P2 CONTENT",
      );

      // Removing item i2 disposes pane p2 and calls its cleanup.
      const withoutP2 = applyStackCommand(doc, {
        type: "removeStackItem",
        stackId: "s1",
        itemId: "i2",
      });
      handle.update(withoutP2);
      expect(cleanups).toEqual(["p2"]);
      expect(handle.getPaneElement("p2")).toBeNull();

      handle.controls.setTheme("night");
      expect(handle.controls.themeMode).toBe("night");
      expect(handle.controls.theme).toBe("night");
      expect(env.container.dataset.theme).toBe("night");
      handle.controls.setDensity("touch");
      expect(handle.controls.densityMode).toBe("touch");
      expect(handle.controls.density).toBe("touch");
      expect(env.container.dataset.density).toBe("touch");

      handle.destroy();
      expect(cleanups).toEqual(["p2", "p3"]);
      expect(backgroundCleanup).toBe(1);
    } finally {
      env.restore();
    }
  });

  test("camera bounds, pan/set/fit/reveal and Alt+middle panning with cancellation", () => {
    const env = setupEnv();
    try {
      const doc = createStackLayout({
        activeLayerId: "L1",
        layers: [
          {
            id: "L1",
            name: "Canvas",
            world: { x: 100, y: 200 },
            root: { kind: "pane", id: "p1" },
          },
          {
            id: "L2",
            name: "Window",
            world: { x: 500, y: 400 },
            window: { width: 300, height: 200 },
            root: { kind: "pane", id: "p2" },
          },
        ],
      });
      const handle = mountStage(asElement<HTMLElement>(env.container), doc);
      expect(handle.controls.getCamera()).toEqual({ x: 0, y: 0 });
      const bounds = handle.controls.getCanvasBounds();
      expect(bounds).toEqual({ left: 100, top: 200, right: 900, bottom: 800 });
      // Returned bounds are copies.
      bounds!.left = -999;
      expect(handle.controls.getCanvasBounds()!.left).toBe(100);

      handle.controls.panCamera(50, 60);
      expect(handle.controls.getCamera()).toEqual({ x: 50, y: 60 });
      handle.controls.setCamera({ x: 5000, y: -5000 });
      expect(handle.controls.getCamera()).toEqual({ x: 900, y: -400 });
      handle.controls.fitCamera();
      expect(handle.controls.getCamera()).toEqual({ x: 100, y: 200 });
      expect(handle.controls.getViewport?.()).toEqual({ width: 800, height: 600 });

      // revealLayer moves only when the layer frame is not fully visible.
      handle.controls.setCamera({ x: 100, y: 200 });
      handle.controls.revealLayer("L1");
      expect(handle.controls.getCamera()).toEqual({ x: 100, y: 200 });
      handle.controls.setCamera({ x: -700, y: -400 });
      handle.controls.revealLayer("L2");
      expect(handle.controls.getCamera()).toEqual({ x: 250, y: 200 });
      handle.controls.revealLayer("missing");
      expect(handle.controls.getCamera()).toEqual({ x: 250, y: 200 });

      // Alt+middle pans the infinite canvas and clamps to content bounds.
      const down = fireOn(env.container, "pointerdown", {
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
        pointerId: 7,
        target: env.container,
      });
      expect(down.defaultPrevented).toBe(true);
      expect(env.container.dataset.canvasPanning).toBe("true");
      fireWindow(env.win, "pointermove", {
        clientX: 130,
        clientY: 120,
        pointerId: 7,
      });
      expect(handle.controls.getCamera()).toEqual({ x: 220, y: 180 });
      fireWindow(env.win, "pointerup", { pointerId: 7 });
      expect(env.container.dataset.canvasPanning).toBeUndefined();
      expect(handle.controls.getCamera()).toEqual({ x: 220, y: 180 });

      // Escape / pointercancel / blur clean up the pan state.
      fireOn(env.container, "pointerdown", {
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
        pointerId: 8,
      });
      expect(env.container.dataset.canvasPanning).toBe("true");
      fireWindow(env.win, "keydown", { key: "Escape" });
      expect(env.container.dataset.canvasPanning).toBeUndefined();

      fireOn(env.container, "pointerdown", {
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
        pointerId: 9,
      });
      fireWindow(env.win, "pointercancel", { pointerId: 9 });
      expect(env.container.dataset.canvasPanning).toBeUndefined();

      fireOn(env.container, "pointerdown", {
        button: 1,
        altKey: true,
        clientX: 100,
        clientY: 100,
        pointerId: 10,
      });
      fireWindow(env.win, "blur", {});
      expect(env.container.dataset.canvasPanning).toBeUndefined();

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("floating window layer renders bar/handles, drags/resizes with single commits, cancels and min/max", () => {
    const env = setupEnv();
    try {
      const commands: StackCommand[] = [];
      let doc = makeWindowDoc();
      const handle: StageHandle = mountStage(asElement<HTMLElement>(env.container), doc, {
        onCommand: (command) => pushCommands(commands, command),
      });
      let layerEl = asElement<FakeElement>(handle.getLayerElement("W"));
      expect(layerEl.classList.contains("is-window")).toBe(true);
      expect(layerEl.dataset.layerWindow).toBe("true");
      expect(layerEl.dataset.windowState).toBe("normal");
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("30px");
      expect(layerEl.style.width).toBe("400px");
      expect(layerEl.style.height).toBe("300px");
      const track = asElement(layerEl.querySelector(".nl-layer-track"));
      expect(track.style.width).toBe("400px");
      expect(track.style.height).toBe("300px");
      const bar = asElement(layerEl.querySelector(".nl-window-bar"));
      expect(bar.querySelector(".nl-window-title")?.textContent).toBe("Float");
      expect(layerEl.querySelector(".nl-window-body")).not.toBeNull();
      const handles = layerEl.querySelectorAll(".nl-window-resize");
      expect(handles.map((item) => asElement(item).getAttribute("data-window-resize"))).toEqual([
        "e",
        "s",
        "se",
      ]);

      // Drag bar: preview, single setLayerWorld on release, style restored.
      const down = fireOn(bar, "pointerdown", {
        button: 0,
        clientX: 100,
        clientY: 60,
        pointerId: 1,
      });
      expect(down.defaultPrevented).toBe(true);
      expect(env.container.dataset.windowDrag).toBe("true");
      fireWindow(env.win, "pointermove", { clientX: 130, clientY: 80, pointerId: 1 });
      expect(layerEl.style.left).toBe("70px");
      expect(layerEl.style.top).toBe("50px");
      fireWindow(env.win, "pointerup", { pointerId: 1 });
      expect(env.container.dataset.windowDrag).toBeUndefined();
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("30px");
      expect(commands).toEqual([
        { type: "setLayerWorld", layerId: "W", world: { x: 70, y: 50 } },
      ]);
      doc = applyStackCommands(doc, commands);
      handle.update(doc);
      layerEl = asElement(handle.getLayerElement("W"));
      expect(layerEl.style.left).toBe("70px");
      expect(layerEl.style.top).toBe("50px");

      // pointercancel restores without committing.
      fireOn(bar, "pointerdown", { button: 0, clientX: 200, clientY: 200, pointerId: 2 });
      fireWindow(env.win, "pointermove", { clientX: 220, clientY: 230, pointerId: 2 });
      expect(layerEl.style.left).toBe("90px");
      fireWindow(env.win, "pointercancel", { pointerId: 2 });
      expect(layerEl.style.left).toBe("70px");
      expect(commands).toHaveLength(1);

      // A non-active window requests focusLayer when dragging starts.
      const inactive = applyStackCommand(doc, { type: "focusLayer", layerId: "B" });
      handle.update(inactive);
      doc = inactive;
      fireOn(bar, "pointerdown", { button: 0, clientX: 200, clientY: 200, pointerId: 3 });
      expect(commands.at(-1)).toEqual({ type: "focusLayer", layerId: "W" });
      fireWindow(env.win, "pointerup", { pointerId: 3 });
      // Re-activate W for resize tests.
      doc = applyStackCommand(doc, { type: "focusLayer", layerId: "W" });
      handle.update(doc);
      layerEl = asElement(handle.getLayerElement("W"));
      const activeBar = asElement(layerEl.querySelector(".nl-window-bar"));
      const activeHandles = layerEl.querySelectorAll(".nl-window-resize");
      const handleE = asElement(activeHandles[0]);

      // Resize e previews width and commits once.
      const beforeResize = commands.length;
      fireOn(handleE, "pointerdown", { button: 0, clientX: 300, clientY: 150, pointerId: 4 });
      fireWindow(env.win, "pointermove", { clientX: 330, clientY: 150, pointerId: 4 });
      expect(layerEl.style.width).toBe("430px");
      expect(layerEl.style.height).toBe("300px");
      expect(track.style.width).toBe("430px");
      fireWindow(env.win, "pointerup", { pointerId: 4 });
      expect(layerEl.style.width).toBe("400px");
      expect(commands.slice(beforeResize)).toEqual([
        { type: "setLayerWindow", layerId: "W", window: { width: 430, height: 300 } },
      ]);
      doc = applyStackCommands(doc, commands.slice(beforeResize));
      handle.update(doc);
      layerEl = asElement(handle.getLayerElement("W"));

      // Clamp to min window size during preview and commit clamped value.
      const resizeHandles = layerEl.querySelectorAll(".nl-window-resize");
      const se = asElement(resizeHandles[2]);
      const beforeClamp = commands.length;
      fireOn(se, "pointerdown", { button: 0, clientX: 400, clientY: 300, pointerId: 5 });
      fireWindow(env.win, "pointermove", { clientX: -200, clientY: -200, pointerId: 5 });
      expect(layerEl.style.width).toBe("160px");
      expect(layerEl.style.height).toBe("120px");
      fireWindow(env.win, "pointerup", { pointerId: 5 });
      expect(commands.slice(beforeClamp)).toEqual([
        { type: "setLayerWindow", layerId: "W", window: { width: 160, height: 120 } },
      ]);

      // Maximized pins to visual viewport and tracks camera; minimized hides/inerts but keeps DOM.
      doc = applyStackCommand(doc, {
        type: "setLayerWindowState",
        layerId: "W",
        state: "maximized",
      });
      handle.update(doc);
      layerEl = asElement(handle.getLayerElement("W"));
      expect(layerEl.dataset.windowState).toBe("maximized");
      expect(layerEl.style.width).toBe("800px");
      expect(layerEl.style.height).toBe("600px");
      handle.controls.setCamera({ x: 40, y: -25 });
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("-25px");
      expect((layerEl.querySelector(".nl-layer-track") as FakeElement).style.width).toBe("800px");
      doc = applyStackCommand(doc, {
        type: "setLayerWindowState",
        layerId: "W",
        state: "minimized",
      });
      handle.update(doc);
      layerEl = asElement(handle.getLayerElement("W"));
      expect(layerEl.dataset.windowState).toBe("minimized");
      expect(layerEl.dataset.layerMinimized).toBe("true");
      expect(layerEl.classList.contains("is-layer-minimized")).toBe(true);
      expect(layerEl.dataset.layerHidden).toBeUndefined();
      expect(layerEl.hasAttribute("inert")).toBe(true);
      expect(layerEl.getAttribute("aria-hidden")).toBe("true");
      expect(layerEl.parentElement).not.toBeNull();
      void activeBar;

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("pane clicks emit focusLayer/focusPane commands", () => {
    const env = setupEnv();
    try {
      const commands: StackCommand[] = [];
      const doc = createStackLayout({
        activeLayerId: "L1",
        layers: [
          {
            id: "L1",
            activePaneId: "p1",
            root: {
              kind: "stack",
              id: "s1",
              items: [
                { id: "i1", node: { kind: "pane", id: "p1" } },
                { id: "i2", node: { kind: "pane", id: "p2" } },
              ],
            },
          },
          {
            id: "L2",
            root: { kind: "stack", id: "s2", items: [{ id: "i3", node: { kind: "pane", id: "p3" } }] },
          },
        ],
      });
      const handle = mountStage(asElement<HTMLElement>(env.container), doc, {
        onCommand: (command) => pushCommands(commands, command),
      });
      const p2 = asElement(handle.getPaneElement("p2"));
      fireOn(p2, "click");
      expect(commands).toEqual([{ type: "focusPane", paneId: "p2" }]);
      const p3 = asElement(handle.getPaneElement("p3"));
      fireOn(p3, "click");
      expect(commands).toEqual([
        { type: "focusPane", paneId: "p2" },
        { type: "focusLayer", layerId: "L2" },
      ]);
      handle.destroy();
    } finally {
      env.restore();
    }
  });
});

describe("@niri-layout/dom/stack mountStackLayerManager", () => {
  function makeManagerDoc(): LayoutDoc {
    return createStackLayout({
      activeLayerId: "L2",
      layers: [
        {
          id: "L1",
          name: "Alpha",
          root: {
            kind: "stack",
            id: "s1",
            items: [{ id: "i1", name: "PanelItem", node: { kind: "pane", id: "p1", title: "PanelTarget" } }],
          },
        },
        {
          id: "L2",
          name: "Beta",
          root: {
            kind: "stack",
            id: "s2",
            items: [{ id: "i2", name: "BetaItem", node: { kind: "pane", id: "p2", title: "BetaPane" } }],
          },
        },
      ],
    });
  }

  test("renders rows/tree, toggles visibility/lock, creates/duplicates/deletes, renames, searches and destroys", () => {
    const env = setupEnv();
    try {
      let doc = makeManagerDoc();
      const commands: StackCommand[] = [];
      const selected: string[] = [];
      let handle: ReturnType<typeof mountStackLayerManager>;
      handle = mountStackLayerManager(asElement<HTMLElement>(env.container), {
        getDoc: () => doc,
        commit: (list) => {
          commands.push(...list);
          doc = applyStackCommands(doc, list);
        },
        onSelectLayer: (layerId) => selected.push(layerId),
      });
      expect(env.container.classList.contains("stack-layer-manager")).toBe(true);
      const search = asElement<HTMLInputElement>(env.container.querySelector("[data-layers-search]"));
      expect(search).not.toBeNull();
      const layerRows = env.container.querySelectorAll(".stack-layer-row[data-layer-id]");
      expect(layerRows.map((row) => asElement(row).dataset.layerId)).toEqual(["L2", "L1"]);
      // Stack-root layers auto-expand to show stack/items.
      expect(env.container.querySelector('[data-stack-id="s2"]')).not.toBeNull();
      expect(env.container.querySelector('[data-stack-item-id="i2"]')).not.toBeNull();
      expect(env.container.textContent).toContain("PanelItem");
      expect(env.container.textContent).toContain("BetaPane");

      const l2Row = env.container.querySelector('[data-layer-id="L2"]') as FakeElement;
      const l2Eye = l2Row.querySelector('[data-layer-action="visibility"]') as FakeElement;
      fireOn(l2Eye, "click");
      expect(commands.at(-1)).toEqual({ type: "setLayerVisible", layerId: "L2", visible: false });
      expect(doc.layers.find((layer) => layer.id === "L2")?.visible).toBe(false);
      const l2RowHidden = env.container.querySelector('[data-layer-id="L2"]') as FakeElement;
      fireOn(l2RowHidden.querySelector('[data-layer-action="visibility"]') as FakeElement, "click");
      expect(doc.layers.find((layer) => layer.id === "L2")?.visible).toBeUndefined();

      const l2RowLock = env.container.querySelector('[data-layer-id="L2"]') as FakeElement;
      fireOn(l2RowLock.querySelector('[data-layer-action="lock"]') as FakeElement, "click");
      expect(commands.at(-1)).toEqual({
        type: "setLayerPointerEvents",
        layerId: "L2",
        pointerEvents: "none",
      });
      expect(doc.layers.find((layer) => layer.id === "L2")?.pointerEvents).toBe("none");
      const l2RowUnlock = env.container.querySelector('[data-layer-id="L2"]') as FakeElement;
      fireOn(l2RowUnlock.querySelector('[data-layer-action="lock"]') as FakeElement, "click");
      expect(doc.layers.find((layer) => layer.id === "L2")?.pointerEvents).toBeUndefined();

      // Select/activate L2 (L1 became active when L2 was locked) and rename L1 inline.
      const l2Name = asElement(
        env.container.querySelector('[data-layer-id="L2"] .stack-layer-name'),
      );
      fireOn(l2Name, "click");
      expect(selected.at(-1)).toBe("L2");
      expect(commands.at(-1)).toEqual({ type: "focusLayer", layerId: "L2" });

      const l1Row = env.container.querySelector('[data-layer-id="L1"]') as FakeElement;
      const l1Name = l1Row.querySelector(".stack-layer-name") as FakeElement;
      fireOn(l1Name, "click");
      expect(selected.at(-1)).toBe("L1");
      expect(commands.at(-1)).toEqual({ type: "focusLayer", layerId: "L1" });
      expect(doc.activeLayerId).toBe("L1");
      const l1RowAgain = env.container.querySelector('[data-layer-id="L1"]') as FakeElement;
      fireOn(l1RowAgain.querySelector(".stack-layer-name") as FakeElement, "dblclick");
      const renameInput = env.container.querySelector(
        ".stack-layer-rename-input",
      ) as FakeElement;
      expect(renameInput).not.toBeNull();
      renameInput.value = "Renamed Alpha";
      fireOn(renameInput, "keydown", { key: "Enter" });
      expect(commands.at(-1)).toEqual({
        type: "setLayerName",
        layerId: "L1",
        name: "Renamed Alpha",
      });
      expect(doc.layers.find((layer) => layer.id === "L1")?.name).toBe("Renamed Alpha");
      expect(env.container.textContent).toContain("Renamed Alpha");

      // Escape cancels rename.
      const l1RowCancel = env.container.querySelector('[data-layer-id="L1"]') as FakeElement;
      fireOn(l1RowCancel.querySelector(".stack-layer-name") as FakeElement, "dblclick");
      const cancelInput = env.container.querySelector(".stack-layer-rename-input") as FakeElement;
      cancelInput.value = "Should Not Commit";
      const beforeCancel = commands.length;
      fireOn(cancelInput, "keydown", { key: "Escape" });
      expect(commands).toHaveLength(beforeCancel);
      expect(doc.layers.find((layer) => layer.id === "L1")?.name).toBe("Renamed Alpha");

      // New layer (selected automatically) / duplicate / delete.
      const beforeNew = doc.layers.length;
      fireOn(env.container.querySelector('[data-layer-action="new"]') as FakeElement, "click");
      expect(commands.at(-1)?.type).toBe("insertLayer");
      expect(doc.layers).toHaveLength(beforeNew + 1);
      expect(selected).toHaveLength(3);
      const createdId = selected.at(-1)!;
      expect(doc.layers.some((layer) => layer.id === createdId)).toBe(true);

      const beforeDup = doc.layers.length;
      fireOn(env.container.querySelector('[data-layer-action="duplicate"]') as FakeElement, "click");
      expect(commands.at(-1)?.type).toBe("insertLayer");
      expect(doc.layers).toHaveLength(beforeDup + 1);
      const duplicateId = selected.at(-1)!;
      expect(duplicateId).not.toBe(createdId);

      const beforeDelete = doc.layers.length;
      fireOn(env.container.querySelector('[data-layer-action="delete"]') as FakeElement, "click");
      expect(commands.at(-1)?.type).toBe("removeLayer");
      expect(doc.layers).toHaveLength(beforeDelete - 1);

      // Search filters rows and clearing restores them.
      search.value = "PanelTarget";
      fireOn(search as unknown as FakeElement, "input");
      const filteredText = env.container.textContent ?? "";
      expect(filteredText).toContain("PanelTarget");
      expect(filteredText).not.toContain("BetaPane");
      search.value = "";
      fireOn(search as unknown as FakeElement, "input");
      expect(env.container.textContent).toContain("BetaPane");

      // Stack item eye/lock actions use setStackItem.
      const itemRow = env.container.querySelector('[data-stack-item-id="i2"]') as FakeElement;
      expect(itemRow).not.toBeNull();
      const itemEye = itemRow.querySelector('[data-stack-item-action="toggleVisible"]') as FakeElement;
      fireOn(itemEye, "click");
      expect(commands.at(-1)).toEqual({
        type: "setStackItem",
        stackId: "s2",
        itemId: "i2",
        patch: { visible: false },
      });
      const itemRowLock = env.container.querySelector('[data-stack-item-id="i2"]') as FakeElement;
      fireOn(
        itemRowLock.querySelector('[data-stack-item-action="toggleLock"]') as FakeElement,
        "click",
      );
      expect(commands.at(-1)).toEqual({
        type: "setStackItem",
        stackId: "s2",
        itemId: "i2",
        patch: { pointerEvents: "none" },
      });

      // Tree toggle and pagination/load-more behavior are wired.
      const l1ToggleRow = env.container.querySelector('[data-layer-id="L1"]') as FakeElement;
      const toggle = l1ToggleRow.querySelector("[data-layer-tree-toggle]") as FakeElement;
      fireOn(toggle, "click");
      expect(env.container.querySelector('[data-stack-id="s1"]')).toBeNull();
      const l1ToggleRow2 = env.container.querySelector('[data-layer-id="L1"]') as FakeElement;
      fireOn(l1ToggleRow2.querySelector("[data-layer-tree-toggle]") as FakeElement, "click");
      expect(env.container.querySelector('[data-stack-id="s1"]')).not.toBeNull();

      handle.destroy();
      expect(env.container.children).toHaveLength(0);
      expect(env.container.classList.contains("stack-layer-manager")).toBe(false);
    } finally {
      env.restore();
    }
  });

  test("paginates large layer lists with data-layers-tree-more and protects the last layer from deletion", () => {
    const env = setupEnv();
    try {
      const layers = Array.from({ length: 65 }, (_, index) => ({
        id: `L${index + 1}`,
        name: `Layer ${index + 1}`,
        root: { kind: "stack" as const, id: `s${index + 1}`, items: [] },
      }));
      let doc = createStackLayout({ activeLayerId: "L1", layers });
      const commands: StackCommand[] = [];
      const handle = mountStackLayerManager(asElement<HTMLElement>(env.container), {
        getDoc: () => doc,
        commit: (list) => {
          commands.push(...list);
          doc = applyStackCommands(doc, list);
        },
      });
      // Stack-root layers auto-expand (layer + stack = 2 rows each); default page size 60 shows 30 layers (60 rows).
      expect(env.container.querySelectorAll(".stack-layer-row[data-layer-id]")).toHaveLength(30);
      const more = env.container.querySelector("[data-layers-tree-more]") as FakeElement;
      expect(more).not.toBeNull();
      fireOn(more, "click");
      expect(env.container.querySelectorAll(".stack-layer-row[data-layer-id]")).toHaveLength(60);
      fireOn(env.container.querySelector("[data-layers-tree-more]") as FakeElement, "click");
      expect(env.container.querySelectorAll(".stack-layer-row[data-layer-id]")).toHaveLength(65);
      expect(env.container.querySelector("[data-layers-tree-more]")).toBeNull();

      // Single-layer doc: delete is rejected (no command committed).
      let single = createStackLayout({
        activeLayerId: "Only",
        layers: [{ id: "Only", root: { kind: "stack", id: "sOnly", items: [] } }],
      });
      const singleCommands: StackCommand[] = [];
      const singleHandle = mountStackLayerManager(asElement<HTMLElement>(env.doc.createElement("div")), {
        getDoc: () => single,
        commit: (list) => {
          singleCommands.push(...list);
          single = applyStackCommands(single, list);
        },
      });
      const container2 = singleHandle.element as unknown as FakeElement;
      fireOn(container2.querySelector('[data-layer-action="delete"]') as FakeElement, "click");
      expect(singleCommands).toHaveLength(0);
      expect(single.layers).toHaveLength(1);
      singleHandle.destroy();
      handle.destroy();
    } finally {
      env.restore();
    }
  });
});

describe("PIPE_NODE_SPECS @addonrpc/layer-layout end-to-end integration", () => {
  function pipeDoc(): CoreLayoutDoc {
    return {
      version: "0.1.0",
      activeLayerId: "L1",
      layers: [
        {
          id: "L1",
          name: "Pipe Layer",
          rootId: "pipe-root",
          activePaneId: "pane-1",
        },
      ],
      nodes: {
        "pipe-root": createPipe({
          id: "pipe-root",
          flowAxis: "x",
          label: "Main Pipe",
          children: ["stack-1"],
        }),
        "stack-1": {
          kind: "stack",
          id: "stack-1",
          label: "Inner Stack",
          items: [{ id: "item-1", nodeId: "pane-1" }],
        },
        "pane-1": { kind: "pane", id: "pane-1", title: "Content" },
      },
    };
  }

  test("validates, clones, lists, plans moves and renders Layer -> Pipe -> StackNode -> Pane", () => {
    const doc = pipeDoc();
    expect(validateStackLayoutDoc(doc, PIPE_NODE_SPECS)).toEqual({ ok: true, errors: [] });
    // Without the Pipe spec, the generic layer kernel cannot traverse pipes.
    expect(validateStackLayoutDoc(doc).ok).toBe(false);

    const cloned = cloneLayoutDoc(doc, PIPE_NODE_SPECS);
    expect(cloned).not.toBe(doc);
    const originalPipe = getPipe(doc, "pipe-root");
    expect(originalPipe).not.toBeNull();
    const clonedPipe = cloned.nodes["pipe-root"]!;
    expect(clonedPipe).not.toBe(originalPipe);
    const clonedPipeChildren = getNodeChildIds(clonedPipe, PIPE_NODE_SPECS);
    const originalPipeChildren = originalPipe!.children;
    expect(clonedPipeChildren).toEqual(["stack-1"]);
    expect(clonedPipeChildren).not.toBe(originalPipeChildren);
    expect(cloned.nodes["stack-1"]).not.toBe(doc.nodes["stack-1"]);
    expect(cloned.nodes["pane-1"]).not.toBe(doc.nodes["pane-1"]);
    expect(validateStackLayoutDoc(cloned, PIPE_NODE_SPECS)).toEqual({ ok: true, errors: [] });

    const ds = createStackLayerManagerDataSource(() => doc, PIPE_NODE_SPECS);
    const rows = ds.getRows({
      expandedKeys: new Set([
        "layer:L1",
        "node:pipe-root",
        "node:stack-1",
        "stack-item:stack-1:item-1",
      ]),
    }).rows;
    expect(rows.find((row) => row.kind === "custom" && row.id === "pipe-root")?.label).toBe(
      "Main Pipe",
    );
    expect(rows.some((row) => row.kind === "stack" && row.id === "stack-1")).toBe(true);
    expect(rows.some((row) => row.kind === "pane" && row.id === "pane-1")).toBe(true);

    const movedTargets: Array<{ nodeId: string; layerId: string | null }> = [];
    const plan = planMove(
      doc,
      {
        action: "moveElements",
        targets: [{ kind: "node", nodeId: "pane-1" }],
        delta: { dx: 5, dy: 7 },
        options: {
          nodeAdapter: ({ nodeId, layerId }) => {
            movedTargets.push({ nodeId, layerId });
            return [];
          },
        },
      },
      PIPE_NODE_SPECS,
    );
    expect(plan.nodeTargets).toEqual(["pane-1"]);
    expect(movedTargets).toEqual([{ nodeId: "pane-1", layerId: "L1" }]);

    const env = setupEnv();
    try {
      const renderCalls: Array<{ nodeId: string; kind: string; specKind: string | undefined }> = [];
      let cleanups = 0;
      const handle = mountLayerLayoutStage(asElement<HTMLElement>(env.container), doc, {
        nodeSpecs: PIPE_NODE_SPECS,
        renderNode(ctx) {
          renderCalls.push({ nodeId: ctx.nodeId, kind: ctx.kind, specKind: ctx.spec?.kind });
          ctx.onDestroy(() => {
            cleanups += 1;
          });
          const marker = env.doc.createElement("div");
          marker.className = "pipe-node-marker";
          marker.textContent = ctx.spec?.label?.(ctx.node) ?? ctx.nodeId;
          return asElement<HTMLElement>(marker);
        },
      });
      expect(PIPE_NODE_SPEC.kind).toBe("pipe");
      expect(renderCalls).toEqual([{ nodeId: "pipe-root", kind: "pipe", specKind: "pipe" }]);
      const customEl = handle.getCustomNodeElement("pipe-root");
      expect(customEl).not.toBeNull();
      expect(customEl!.querySelector(".pipe-node-marker")?.textContent).toBe("Main Pipe");
      expect(customEl!.querySelector("[data-pane-id=\"pane-1\"]")).not.toBeNull();
      expect(handle.getPaneElement("pane-1")).not.toBeNull();
      handle.destroy();
      expect(cleanups).toBe(1);
    } finally {
      env.restore();
    }
  });

  test("PIPE_NODE_SPEC validates malformed children, deep-clones inputPriority and remaps child ids", () => {
    const pipe = {
      ...createPipe({
        id: "pipe-root",
        flowAxis: "x",
        label: "Main",
        children: ["stack-1"],
      }),
      inputPriority: {
        shortcuts: [...DEFAULT_INPUT_PRIORITY.shortcuts],
        gestures: [...DEFAULT_INPUT_PRIORITY.gestures],
      },
    } as Pipe;
    const cloned = PIPE_NODE_SPEC.clone!(pipe);
    expect(cloned).not.toBe(pipe);
    expect(cloned.children).toEqual(["stack-1"]);
    expect(cloned.children).not.toBe(pipe.children);
    expect(cloned.inputPriority).toEqual(pipe.inputPriority);
    expect(cloned.inputPriority).not.toBe(pipe.inputPriority);
    expect(cloned.inputPriority!.shortcuts).not.toBe(pipe.inputPriority!.shortcuts);
    expect(cloned.inputPriority!.gestures).not.toBe(pipe.inputPriority!.gestures);

    const mapped = PIPE_NODE_SPEC.mapChildIds!(pipe, (id) =>
      id === "stack-1" ? "stack-2" : null,
    );
    expect(mapped.children).toEqual(["stack-2"]);

    const malformed = { ...pipe, children: "bad" } as unknown as Pipe;
    expect(PIPE_NODE_SPEC.childIds(malformed)).toEqual([]);
    expect(PIPE_NODE_SPEC.validate!(malformed, pipeDoc())).toBe("children must be an array");

    const invalidEntry = { ...pipe, children: ["stack-1", 42] } as unknown as Pipe;
    expect(PIPE_NODE_SPEC.validate!(invalidEntry, pipeDoc())).toBe(
      "children must contain non-empty node ids",
    );

    const doc = pipeDoc();
    const danglingDoc: CoreLayoutDoc = {
      ...doc,
      layers: doc.layers,
      nodes: {
        ...doc.nodes,
        "pipe-root": createPipe({
          id: "pipe-root",
          flowAxis: "x",
          children: ["missing-node"],
        }),
      },
    };
    const result = validateStackLayoutDoc(danglingDoc, PIPE_NODE_SPECS);
    expect(result.ok).toBe(false);
    expect(
      result.errors.some((error) => error.includes("unknown child node missing-node")),
    ).toBe(true);
  });
});

describe("@niri-layout/dom/stack bundle & styles", () => {
  test("stage styles use OKLCH/OKLab only and resolve theme/density helpers", () => {
    expect(THEME_NAMES).toEqual(["night", "day", "warm"]);
    expect(DENSITY_NAMES).toEqual(["compact", "default", "touch"]);
    expect(resolveTheme("auto")).toBe("day");
    expect(resolveTheme("night")).toBe("night");
    expect(resolveDensity("auto")).toBe("default");
    expect(resolveDensity("touch")).toBe("touch");
    expect(STAGE_STYLES).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(STAGE_STYLES).not.toMatch(/\b(?:rgba?|hsla?)\s*\(/i);
    expect(STAGE_STYLES).not.toMatch(/in srgb/i);
    expect(STAGE_STYLES).toContain(".nl-root .nl-canvas");
    expect(STAGE_STYLES).toContain(".nl-root .nl-layer");
    expect(STAGE_STYLES).not.toContain(".nl-pipe-strip");
    expect(STAGE_STYLES).not.toContain(".nl-pipe-settings");
    const env = setupEnv();
    try {
      ensureStageStyles(env.doc as unknown as Document, { nonce: "n" });
      const first = env.doc.getElementById("niri-layout-stage-styles");
      expect(first).not.toBeNull();
      expect(first!.getAttribute("nonce")).toBe("n");
      ensureStageStyles(env.doc as unknown as Document, { nonce: "n2" });
      expect(env.doc.getElementById("niri-layout-stage-styles")?.getAttribute("nonce")).toBe("n2");
    } finally {
      env.restore();
    }
  });

  test("ensureStyles removes the lightweight stage stylesheet and keeps stage surfaces styled", async () => {
    const { ensureStyles, LAYOUT_STYLES } = await import("../src/styles.ts");
    for (const selector of [
      ".nl-stage-pane",
      ".nl-stage-pane-body",
      ".nl-custom-node",
      ".nl-stage-overlay",
    ]) {
      expect(LAYOUT_STYLES).toContain(selector);
    }
    const env = setupEnv();
    try {
      ensureStageStyles(env.doc as unknown as Document);
      expect(env.doc.getElementById("niri-layout-stage-styles")).not.toBeNull();
      ensureStyles(env.doc as unknown as Document);
      expect(env.doc.getElementById("niri-layout-stage-styles")).toBeNull();
      const base = env.doc.getElementById("niri-layout-base-styles");
      expect(base).not.toBeNull();
      for (const selector of [
        ".nl-stage-pane",
        ".nl-stage-pane-body",
        ".nl-custom-node",
        ".nl-stage-overlay",
      ]) {
        expect(base!.textContent).toContain(selector);
      }
      // Stage styles stay suppressed once full styles are installed.
      ensureStageStyles(env.doc as unknown as Document);
      expect(env.doc.getElementById("niri-layout-stage-styles")).toBeNull();
      expect(env.doc.getElementById("niri-layout-base-styles")).not.toBeNull();
    } finally {
      env.restore();
    }
  });

  test("Bun.build bundles dom/stack with zero Pipe symbols and much smaller size", async () => {
    const stackResult = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../src/stack/index.ts")],
      format: "esm",
      target: "browser",
      minify: true,
    });
    expect(stackResult.success).toBe(true);
    const stackText = await stackResult.outputs[0]!.text();
    for (const keyword of [
      "nl-pipe-strip",
      "nl-pipe-settings",
      "resolvePipeTraits",
      "fillMinLength",
      "equalizePipe",
      "mountLayout",
    ]) {
      expect(stackText.includes(keyword)).toBe(false);
    }
    expect(stackText.length).toBeGreaterThan(0);

    const fullResult = await Bun.build({
      entrypoints: [resolve(import.meta.dir, "../src/index.ts")],
      format: "esm",
      target: "browser",
      minify: true,
    });
    expect(fullResult.success).toBe(true);
    const fullText = await fullResult.outputs[0]!.text();
    expect(fullText).toContain("nl-pipe-strip");
    expect(fullText).toContain("mountLayout");
    expect(stackText.length).toBeLessThan(fullText.length * 0.35);
  });
});
