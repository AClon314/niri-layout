import { describe, expect, test } from "bun:test";
import {
  DEFAULT_BOUNDS,
  computeGeometry,
  createLayout,
  type LayoutDoc,
  type LayoutGeometry,
  type LayoutOptions,
  type LayoutCommand,
} from "@niri-layout/core";
import { createInteractions, DEFAULT_MODIFIER_KEY } from "../src/pointer.ts";
import { mountLayout } from "../src/mount.ts";
import { resolveMountOptions } from "../src/mount-options-resolve.ts";
import { filterDocForLayer } from "../src/surface.ts";
import { LAYOUT_STYLES } from "../src/styles.ts";
import { renderPipeFieldsPane } from "../src/settings-fields.ts";
import {
  selectDragBackendForEnvironment,
  selectPopoutForEnvironment,
} from "../src/dnd/environment.ts";
import { createI18n, en_US, zh_CN } from "@niri-layout/i18n";
import type { InteractionHost } from "../src/dnd/types.ts";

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
    if (!parent) return;
    const index = parent.children.indexOf(this);
    if (index >= 0) parent.children.splice(index, 1);
    this.parentElement = null;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of [...this.children]) {
      child.parentElement = null;
    }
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
    const all = this.querySelectorAll<T>(selector);
    return all[0] ?? null;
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
  innerWidth = 1000;
  innerHeight = 800;
  document!: FakeDocument;
  reducedMotion = false;
  matchMedia(query: string): {
    matches: boolean;
    media: string;
    addEventListener: () => void;
    removeEventListener: () => void;
  } {
    return {
      matches: query.includes("prefers-reduced-motion") ? this.reducedMotion : false,
      media: query,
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
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

class FakeDocument {
  documentElement: FakeElement;
  body: FakeElement;
  head: FakeElement;
  activeElement: FakeElement | null = null;
  stack: FakeElement[] = [];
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
  elementsFromPoint(): FakeElement[] {
    return [...this.stack];
  }
  elementFromPoint(): Element | null {
    return (this.stack[0] as unknown as Element) ?? null;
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
  const previousElement = g.Element;
  const previousHTMLElement = g.HTMLElement;
  const previousComputedStyle = g.getComputedStyle;
  const previousRaf = g.requestAnimationFrame;
  const previousCancelRaf = g.cancelAnimationFrame;
  const previousDocument = g.document;
  const previousWindow = g.window;
  g.Element = FakeElement;
  g.HTMLElement = FakeHTMLElement;
  g.getComputedStyle = () => ({
    getPropertyValue: () => "",
  });
  g.document = doc;
  g.window = win;
  g.requestAnimationFrame = (callback: (time: number) => void) =>
    setTimeout(() => callback(performance.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) =>
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  void win;
  void doc;
  return () => {
    g.Element = previousElement;
    g.HTMLElement = previousHTMLElement;
    g.getComputedStyle = previousComputedStyle;
    g.requestAnimationFrame = previousRaf;
    g.cancelAnimationFrame = previousCancelRaf;
    g.document = previousDocument;
    g.window = previousWindow;
  };
}

function sampleDoc(options: { activeLayer?: string; pointerEvents?: "none" } = {}): LayoutDoc {
  return createLayout({
    ...(options.activeLayer !== undefined ? { activeLayerId: options.activeLayer } : {}),
    layers: [
      {
        id: "L",
        name: "Main Layer",
        opacity: 0.6,
        pointerEvents: options.pointerEvents,
        world: { x: 12, y: -8 },
        activePaneId: "a",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            { kind: "pane", id: "a", title: "A", size: 300, crossSize: 240 },
            {
              kind: "pipe",
              id: "grp",
              flowAxis: "y",
              label: "Group",
              children: [
                { kind: "pane", id: "b", title: "B", size: 200, crossSize: 200 },
                { kind: "pane", id: "c", title: "C", size: 180, crossSize: 180 },
              ],
            },
          ],
        },
      },
    ],
  });
}

function windowLayerInput(
  state?: "minimized" | "maximized",
  stripPosition: "bottom" | "top" = "bottom",
) {
  return {
    id: "L",
    name: "Window",
    window: { width: 420, height: 260, ...(state ? { state } : {}) },
    world: { x: 40, y: 30 },
    activePaneId: "w",
    root: {
      kind: "pipe" as const,
      id: "wroot",
      flowAxis: "x" as const,
      label: "win",
      stripPosition,
      children: [{ kind: "pane" as const, id: "w", title: "W" }],
    },
  };
}

function baseLayerInput() {
  return {
    id: "B",
    activePaneId: "b",
    root: {
      kind: "pipe" as const,
      id: "broot",
      flowAxis: "x" as const,
      label: "base",
      children: [{ kind: "pane" as const, id: "b", title: "B" }],
    },
  };
}

function singleWindowDoc(state?: "minimized" | "maximized"): LayoutDoc {
  return createLayout({
    layers: [windowLayerInput(state)],
    activeLayerId: "L",
  });
}

function windowWithBaseDoc(state?: "minimized" | "maximized"): LayoutDoc {
  if (state === "maximized") return singleWindowDoc(state);
  const layers =
    state === "minimized"
      ? [windowLayerInput(state), baseLayerInput()]
      : [baseLayerInput(), windowLayerInput(state)];
  return createLayout({
    layers,
    activeLayerId: state === "minimized" ? "B" : "L",
  });
}

function yParentDoc(): LayoutDoc {
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "niri",
          children: [
            {
              kind: "pipe",
              id: "col",
              flowAxis: "y",
              label: "Column",
              children: [
                { kind: "pane", id: "p1", title: "P1", size: 180, crossSize: 300 },
                { kind: "pane", id: "p2", title: "P2", size: 140, crossSize: 280 },
              ],
            },
          ],
        },
      },
    ],
  });
}

interface Env {
  restore: () => void;
  win: FakeWindow;
  doc: FakeDocument;
  root: FakeElement;
  layerEl: FakeElement;
  elements: Map<string, FakeElement>;
  host: InteractionHost;
  currentDoc: () => LayoutDoc;
  setDoc: (doc: LayoutDoc) => void;
  emitted: LayoutCommand[];
  previews: Array<ReadonlyArray<{ nodeId: string; size?: number; crossSize?: number }> | null>;
  resizing: boolean[];
  dragging: boolean[];
  activations: () => number;
  camera: () => { x: number; y: number };
  cancelCameraCount: () => number;
  setCamera: (camera: { x: number; y: number }) => void;
  geometry: () => LayoutGeometry;
  options: Partial<LayoutOptions>;
}

function createEnv(doc: LayoutDoc, options: Partial<LayoutOptions> = {}): Env {
  const win = new FakeWindow();
  const fakeDoc = new FakeDocument(win);
  win.document = fakeDoc;
  const root = new FakeHTMLElement("div");
  root.className = "nl-root";
  root.ownerDocument = fakeDoc;
  root.setRect({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 });
  fakeDoc.body.appendChild(root);
  let currentDoc = doc;
  const geometryOptions: Partial<LayoutOptions> = {
    viewportWidth: 800,
    viewportHeight: 600,
    padding: 0,
    scrollPadding: 0,
    ...options,
  };
  const elements = new Map<string, FakeElement>();
  const layerEl = new FakeHTMLElement("div");
  layerEl.className = "nl-layer is-active";
  layerEl.dataset.layerId = doc.layers[0]?.id ?? "L";
  layerEl.ownerDocument = fakeDoc;
  root.appendChild(layerEl);
  const track = new FakeHTMLElement("div");
  track.className = "nl-layer-track";
  layerEl.appendChild(track);

  const buildNode = (id: string, parentEl: FakeElement): void => {
    const node = currentDoc.nodes[id];
    if (!node) return;
    const el = new FakeHTMLElement("div");
    el.className = node.kind === "pipe" ? "nl-pipe" : "nl-pane";
    el.dataset.nodeId = id;
    if (node.kind === "pane") el.dataset.paneId = id;
    if (node.kind === "pipe" && id === currentDoc.layers[0]?.rootId) el.classList.add("is-root");
    const rect = computeGeometry(currentDoc, geometryOptions).byId.get(id);
    if (rect) {
      el.setRect({
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        right: rect.x + rect.width,
        bottom: rect.y + rect.height,
      });
    }
    elements.set(id, el);
    parentEl.appendChild(el);
    if (node.kind === "pipe") {
      const body = new FakeHTMLElement("div");
      body.className = "nl-pipe-body";
      el.appendChild(body);
      const pipeTrack = new FakeHTMLElement("div");
      pipeTrack.className = "nl-pipe-track";
      body.appendChild(pipeTrack);
      for (const childId of node.children) buildNode(childId, pipeTrack);
    }
  };
  const rootId = currentDoc.layers[0]?.rootId;
  if (rootId) buildNode(rootId, track);

  const emitted: LayoutCommand[] = [];
  const previews: Env["previews"] = [];
  const resizing: boolean[] = [];
  const dragging: boolean[] = [];
  let activationCount = 0;
  let camera = { x: 100, y: 50 };
  let cancelCameraCount = 0;
  const geometry = (): LayoutGeometry => computeGeometry(currentDoc, geometryOptions);
  const host: InteractionHost = {
    root: root as unknown as HTMLElement,
    getDoc: () => currentDoc,
    getGeometry: geometry,
    getBounds: () => DEFAULT_BOUNDS,
    announce: () => undefined,
    getNodeElement: (id) => (elements.get(id) as unknown as HTMLElement) ?? null,
    getPaneElement: (id) => {
      const node = currentDoc.nodes[id];
      return node?.kind === "pane" ? ((elements.get(id) as unknown as HTMLElement) ?? null) : null;
    },
    getScrollElement: () => null,
    getParentScrollChain: () => [],
    emit: (command) => {
      emitted.push(command);
    },
    activate: () => {
      activationCount += 1;
      return null;
    },
    setDragging: (value) => {
      dragging.push(value);
      root.classList.toggle("is-dragging", value);
    },
    setResizing: (value) => {
      resizing.push(value);
      root.classList.toggle("is-resizing", value);
    },
    previewSizes: (entries) => {
      previews.push(entries as typeof previews[number]);
    },
    addPaneToPipe: () => undefined,
    toggleTabGroup: () => undefined,
    pipeLabelClick: () => undefined,
    setPipeSettings: () => undefined,
    activateDefaultFill: () => undefined,
    exitFill: () => false,
    collapseExpanded: () => false,
    clampSize: (value) => value,
    isPaneExclusive: () => false,
    getCanvasCamera: () => ({ ...camera }),
    setCanvasCamera: (next) => {
      camera = { x: next.x, y: next.y };
    },
    cancelCanvasCameraAnimation: () => {
      cancelCameraCount += 1;
    },
  };
  return {
    restore: installGlobals(win, fakeDoc),
    win,
    doc: fakeDoc,
    root,
    layerEl,
    elements,
    host,
    currentDoc: () => currentDoc,
    setDoc: (next) => {
      currentDoc = next;
    },
    emitted,
    previews,
    resizing,
    dragging,
    activations: () => activationCount,
    camera: () => ({ ...camera }),
    cancelCameraCount: () => cancelCameraCount,
    setCamera: (next) => {
      camera = { ...next };
    },
    geometry,
    options: geometryOptions,
  };
}

function makeEvent(type: string, props: Record<string, unknown> = {}): Record<string, unknown> {
  const event: Record<string, unknown> = {
    type,
    target: null,
    currentTarget: null,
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
      event.immediateStopped = true;
    },
    ...props,
  };
  return event;
}

function fireWindow(env: Env, type: string, props: Record<string, unknown> = {}): Record<string, unknown> {
  const event = makeEvent(type, props);
  for (const listener of env.win.listeners.get(type) ?? []) {
    if (typeof listener === "function") (listener as (ev: unknown) => void)(event);
    else listener.handleEvent(event as unknown as Event);
  }
  return event;
}

function fireElement(
  _env: Env,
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

function pointerProps(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    clientX: 100,
    clientY: 100,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

describe("modifier gestures and canvas runtime bridge", () => {
  test("mount options default modifierKey to Alt and preserve explicit null", () => {
    const doc = sampleDoc();
    const defaultResolved = resolveMountOptions({ doc });
    expect(defaultResolved.interactive).not.toBe(false);
    if (defaultResolved.interactive !== false) {
      expect(defaultResolved.interactive.modifierKey).toBe(DEFAULT_MODIFIER_KEY);
    }
    const disabled = resolveMountOptions({ doc, interaction: { modifierKey: null } });
    expect(disabled.interactive).not.toBe(false);
    if (disabled.interactive !== false) {
      expect(disabled.interactive.modifierKey).toBeNull();
    }
  });

  test("filterDocForLayer strips world/opacity/pointerEvents but keeps layer name and original doc", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          name: "  Main Layer  ",
          opacity: 0.4,
          pointerEvents: "none",
          world: { x: 10, y: -20 },
          window: { width: 400, height: 300 },
          follow: false,
          root: { kind: "pipe", id: "r1", flowAxis: "x", children: [{ kind: "pane", id: "p1" }] },
        },
        {
          id: "M",
          activePaneId: "p2",
          root: { kind: "pipe", id: "r2", flowAxis: "x", children: [{ kind: "pane", id: "p2" }] },
        },
      ],
      activeLayerId: "M",
    });
    const slice = filterDocForLayer(doc, "L");
    const layer = slice.layers[0]!;
    expect(layer.name).toBe("Main Layer");
    expect("world" in layer).toBe(false);
    expect("opacity" in layer).toBe(false);
    expect("pointerEvents" in layer).toBe(false);
    expect("window" in layer).toBe(false);
    expect("follow" in layer).toBe(false);
    expect("visible" in layer).toBe(false);
    expect("detached" in layer).toBe(false);
    const original = doc.layers[0]!;
    expect(original.world).toEqual({ x: 10, y: -20 });
    expect(original.opacity).toBe(0.4);
    expect(original.pointerEvents).toBe("none");
    expect(original.window).toEqual({ width: 400, height: 300 });
    expect(original.follow).toBe(false);
  });

  test("keydown creates shield immediately; pointermove selects deepest, wheel walks path boundaries, keyup clears", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host);
      const rootEvent = fireWindow(env, "keydown", {
        key: "Alt",
        altKey: true,
        target: env.root,
      });
      expect(rootEvent.defaultPrevented).toBe(true);
      expect(env.root.dataset.modActive).toBe("true");
      expect(env.layerEl.querySelector(".nl-mod-shield")).not.toBeNull();
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      expect(interactions.modifierKey).toBe("Alt");

      // Pointer move over pane b activates selection (deepest node).
      env.doc.stack = [env.elements.get("b")!];
      const move = fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        target: shield,
      });
      expect(move.defaultPrevented).toBe(false);
      expect(env.elements.get("b")!.classList.contains("is-mod-target")).toBe(true);
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(false);

      // Wheel up becomes shallower: pane b → group pipe grp.
      const wheelUp = fireElement(env, shield, "wheel", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        deltaY: -100,
        deltaX: 0,
      });
      expect(wheelUp.defaultPrevented).toBe(true);
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);
      expect(env.elements.get("b")!.classList.contains("is-mod-target")).toBe(false);

      // Wheel up at root direct child boundary still prevents default.
      const wheelUpBoundary = fireElement(env, shield, "wheel", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        deltaY: -100,
        deltaX: 0,
      });
      expect(wheelUpBoundary.defaultPrevented).toBe(true);
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);

      // Wheel down goes deeper again; boundary prevents default too.
      fireElement(env, shield, "wheel", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        deltaY: 100,
        deltaX: 0,
      });
      expect(env.elements.get("b")!.classList.contains("is-mod-target")).toBe(true);
      const wheelDownBoundary = fireElement(env, shield, "wheel", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        deltaY: 100,
        deltaX: 0,
      });
      expect(wheelDownBoundary.defaultPrevented).toBe(true);
      expect(env.elements.get("b")!.classList.contains("is-mod-target")).toBe(true);

      // Preserve selected pipe while moving to another descendant; reset on leaving subtree.
      fireElement(env, shield, "wheel", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 140 }),
        deltaY: -100,
        deltaX: 0,
      });
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);
      env.doc.stack = [env.elements.get("c")!];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 260, clientY: 220 }),
        target: shield,
      });
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);
      env.doc.stack = [env.elements.get("a")!];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: shield,
      });
      expect(env.elements.get("a")!.classList.contains("is-mod-target")).toBe(true);

      // Keyup cancels modifier state, shield and highlight.
      fireWindow(env, "keyup", { key: "Alt", target: env.root });
      expect(env.root.dataset.modActive).toBeUndefined();
      expect(env.layerEl.querySelector(".nl-mod-shield")).toBeNull();
      expect(env.elements.get("a")!.classList.contains("is-mod-target")).toBe(false);
      interactions.destroy();
      expect(env.root.dataset.modActive).toBeUndefined();
    } finally {
      env.restore();
    }
  });

  test("modifier pointerdown left uses drag core pointer path and reports dragging without native dragstart", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host, { dragBackend: "native" });
      expect(env.root.listenerCount("dragstart")).toBe(1);
      env.doc.stack = [env.elements.get("a")!];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: env.elements.get("a")!,
      });
      expect(env.elements.get("a")!.classList.contains("is-mod-target")).toBe(true);
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      const down = fireElement(env, shield, "pointerdown", {
        ...pointerProps({ altKey: true, button: 0, clientX: 90, clientY: 90 }),
      });
      expect(down.defaultPrevented).toBe(true);
      expect(down.stopped).toBe(true);
      expect(env.activations()).toBe(0);
      expect(shield.style.pointerEvents).toBe("none");

      // Keep drop hit-test empty so the drag core resolves no target.
      env.doc.stack = [];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 120, clientY: 120 }),
        target: shield,
      });
      expect(interactions.dragging).toBe(true);
      expect(env.dragging[0]).toBe(true);
      const ghost = env.doc.body.children.find((el) => el.classList.contains("nl-drag-ghost"));
      expect(ghost?.textContent).toBe("A");
      // Mod drag forces the pointer backend even with a native backend configured.
      expect(env.root.classList.contains("is-native-dragging")).toBe(false);

      env.doc.stack = [env.elements.get("a")!];
      fireWindow(env, "pointerup", {
        ...pointerProps({ altKey: true, button: 0, clientX: 120, clientY: 120 }),
        target: shield,
      });
      expect(interactions.dragging).toBe(false);
      expect(shield.style.pointerEvents).toBe("");
      expect(env.elements.get("a")!.classList.contains("is-mod-target")).toBe(true);
      expect(env.emitted).toEqual([]);
      interactions.destroy();
      expect(env.root.listenerCount("dragstart")).toBe(0);
    } finally {
      env.restore();
    }
  });

  test("modifier drag can target a pipe (nested pipe) and restores highlight after release", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host, { dragBackend: "native" });
      env.doc.stack = [env.elements.get("grp")!];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 220, clientY: 200 }),
        target: env.elements.get("grp")!,
      });
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      fireElement(env, shield, "pointerdown", {
        ...pointerProps({ altKey: true, button: 0, clientX: 220, clientY: 200 }),
      });
      env.doc.stack = [];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 250, clientY: 220 }),
        target: shield,
      });
      const ghost = env.doc.body.children.find((el) => el.classList.contains("nl-drag-ghost"));
      expect(ghost?.textContent).toBe("Group");
      env.doc.stack = [env.elements.get("grp")!];
      fireWindow(env, "pointerup", {
        ...pointerProps({ altKey: true, button: 0, clientX: 250, clientY: 220 }),
        target: shield,
      });
      expect(env.emitted).toEqual([]);
      expect(env.elements.get("grp")!.classList.contains("is-mod-target")).toBe(true);
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("modifier right drag resizes relative size/crossSize from start, previews changed fields, commits once and suppresses contextmenu", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host);
      const a = env.elements.get("a")!;
      const start = env.geometry().byId.get("a")!;
      env.doc.stack = [a];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      const down = fireElement(env, shield, "pointerdown", {
        ...pointerProps({ altKey: true, button: 2, clientX: 100, clientY: 100 }),
      });
      expect(down.defaultPrevented).toBe(true);
      expect(down.stopped).toBe(true);
      expect(env.activations()).toBe(0);
      expect(env.resizing).toEqual([]);

      // dx=40, dy=0: parent root flows x → only size changes.
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: 140, clientY: 100 }),
        target: shield,
      });
      expect(env.resizing).toEqual([true]);
      expect(env.previews.at(-1)).toEqual([
        { nodeId: "a", size: Math.round(start.width + 40) },
      ]);
      const context = fireElement(env, shield, "contextmenu", {});
      expect(context.defaultPrevented).toBe(true);

      // Drag also vertically: both fields, cross capped to parent inner height.
      const parentInner = env.geometry().byId.get("root")!.inner;
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: 150, clientY: 900 }),
        target: shield,
      });
      const preview = env.previews.at(-1)!;
      expect(preview[0]!.nodeId).toBe("a");
      expect(preview[0]!.size).toBe(Math.round(start.width + 50));
      expect(preview[0]!.crossSize).toBe(Math.min(Math.round(start.height + 800), parentInner.height));

      // Return to a small delta so the commit is deterministic.
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: 140, clientY: 100 }),
        target: shield,
      });
      expect(env.previews.at(-1)).toEqual([
        { nodeId: "a", size: Math.round(start.width + 40) },
      ]);
      fireWindow(env, "pointerup", {
        ...pointerProps({ altKey: true, button: 2, clientX: 140, clientY: 100 }),
        target: shield,
      });
      expect(env.resizing).toEqual([true, false]);
      expect(env.previews.at(-1)).toBeNull();
      expect(env.emitted).toEqual([
        {
          type: "resizeNodes",
          sizes: [{ nodeId: "a", size: Math.round(start.width + 40) }],
        },
      ]);
      // contextmenu still suppressed right after release
      expect(fireElement(env, shield, "contextmenu", {}).defaultPrevented).toBe(true);
      expect(env.activations()).toBe(0);
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("modifier right drag maps y-parent flow to size and x delta to crossSize, and clamps minimums", () => {
    const env = createEnv(yParentDoc());
    try {
      const interactions = createInteractions(env.host);
      const p1 = env.elements.get("p1")!;
      const start = env.geometry().byId.get("p1")!;
      const parentInner = env.geometry().byId.get("col")!.inner;
      env.doc.stack = [p1];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 200, clientY: 80 }),
        target: p1,
      });
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      fireElement(env, shield, "pointerdown", {
        ...pointerProps({ altKey: true, button: 2, clientX: 200, clientY: 80 }),
      });
      // y parent: dy -> size, dx -> crossSize
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: 230, clientY: 110 }),
        target: shield,
      });
      expect(env.previews.at(-1)).toEqual([
        {
          nodeId: "p1",
          size: Math.round(start.height + 30),
          crossSize: Math.min(Math.round(start.width + 30), parentInner.width),
        },
      ]);
      // Huge negative drag clamps to minimums and still only commits changed fields.
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: -500, clientY: -500 }),
        target: shield,
      });
      const minPreview = env.previews.at(-1)![0]!;
      expect(minPreview.size).toBe(96);
      expect(minPreview.crossSize).toBe(120);
      fireWindow(env, "pointerup", {
        ...pointerProps({ altKey: true, button: 2, clientX: -500, clientY: -500 }),
        target: shield,
      });
      expect(env.emitted).toEqual([
        { type: "resizeNodes", sizes: [{ nodeId: "p1", size: 96, crossSize: 120 }] },
      ]);
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("right drag keyup/cancel abort without committing and clear preview", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host);
      const a = env.elements.get("a")!;
      env.doc.stack = [a];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      const shield = env.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
      fireElement(env, shield, "pointerdown", {
        ...pointerProps({ altKey: true, button: 2, clientX: 100, clientY: 100 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, button: 2, clientX: 160, clientY: 100 }),
        target: shield,
      });
      expect(env.previews.at(-1)).not.toBeNull();
      fireWindow(env, "keyup", { key: "Alt", target: env.root });
      expect(env.emitted).toEqual([]);
      expect(env.previews.at(-1)).toBeNull();
      expect(env.resizing).toEqual([true, false]);
      expect(env.root.dataset.modActive).toBeUndefined();

      // pointercancel also aborts an in-flight resize.
      const env2 = createEnv(sampleDoc());
      try {
        const interactions2 = createInteractions(env2.host);
        const a2 = env2.elements.get("a")!;
        env2.doc.stack = [a2];
        fireWindow(env2, "pointermove", {
          ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
          target: a2,
        });
        const shield2 = env2.layerEl.querySelector<FakeElement>(".nl-mod-shield")!;
        fireElement(env2, shield2, "pointerdown", {
          ...pointerProps({ altKey: true, button: 2, clientX: 100, clientY: 100 }),
        });
        fireWindow(env2, "pointermove", {
          ...pointerProps({ altKey: true, button: 2, clientX: 160, clientY: 100 }),
          target: shield2,
        });
        fireWindow(env2, "pointercancel", {
          ...pointerProps({ altKey: true, button: 2, pointerId: 1, clientX: 160, clientY: 100 }),
          target: shield2,
        });
        expect(env2.emitted).toEqual([]);
        expect(env2.previews.at(-1)).toBeNull();
        interactions2.destroy();
      } finally {
        env2.restore();
      }
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("Alt+middle pans camera with content following cursor and clamps through host; non-Alt middle keeps strip close", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host);
      const down = fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true, clientX: 300, clientY: 200 }),
      });
      expect(down.defaultPrevented).toBe(true);
      expect(down.stopped).toBe(true);
      expect(env.root.dataset.canvasPanning).toBe("true");
      expect(env.cancelCameraCount()).toBe(1);
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 1, altKey: true, clientX: 260, clientY: 180 }),
        target: env.root,
      });
      expect(env.camera()).toEqual({ x: 140, y: 70 });
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 1, altKey: true, clientX: 260, clientY: 180 }),
        target: env.root,
      });
      expect(env.root.dataset.canvasPanning).toBeUndefined();
      expect(env.activations()).toBe(0);

      // Escape also clears an active pan.
      fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true, clientX: 200, clientY: 200, pointerId: 2 }),
      });
      expect(env.root.dataset.canvasPanning).toBe("true");
      const escape = fireElement(env, env.root, "keydown", {
        key: "Escape",
        target: env.root,
      });
      expect(escape.defaultPrevented).toBe(true);
      expect(env.root.dataset.canvasPanning).toBeUndefined();

      // Non-Alt middle still closes a strip chip via middleClickClose.
      const chip = new FakeHTMLElement("button");
      chip.className = "nl-pipe-strip-tab";
      chip.dataset.childId = "a";
      chip.dataset.pipeId = "root";
      chip.ownerDocument = env.doc;
      env.elements.get("root")!.appendChild(chip);
      fireElement(env, chip, "pointerdown", {
        ...pointerProps({ button: 1, altKey: false }),
      });
      expect(env.emitted).toEqual([{ type: "removePane", paneId: "a" }]);
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("guards: inputExclusive, document presentation, pane-priority gestures, typing/settings targets disable modifier gestures", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host);
      const a = env.elements.get("a")!;
      // typing target blocks pointermove activation and keydown shield creation
      const input = new FakeHTMLElement("input");
      input.ownerDocument = env.doc;
      a.appendChild(input);
      env.doc.stack = [input];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 60, clientY: 60 }),
        target: input,
      });
      expect(env.root.dataset.modActive).toBeUndefined();
      const keyOnInput = fireWindow(env, "keydown", {
        key: "Alt",
        altKey: true,
        target: input,
      });
      expect(keyOnInput.defaultPrevented).toBe(false);
      expect(env.root.dataset.modActive).toBeUndefined();

      // settings area blocks activation
      const settings = new FakeHTMLElement("div");
      settings.className = "nl-pipe-settings";
      settings.ownerDocument = env.doc;
      a.appendChild(settings);
      env.doc.stack = [settings];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 70, clientY: 70 }),
        target: settings,
      });
      expect(env.root.dataset.modActive).toBeUndefined();

      // gestures[0] !== layout blocks modifier activation
      const prior = env.currentDoc();
      const priorRootId = prior.layers[0]!.rootId;
      env.setDoc({
        ...prior,
        nodes: {
          ...prior.nodes,
          [priorRootId]: {
            ...(prior.nodes[priorRootId] as { kind: "pipe" }),
            inputPriority: {
              shortcuts: ["layout", "pane", "host"],
              gestures: ["pane", "layout", "host"],
            },
          } as never,
        },
      });
      env.doc.stack = [a];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      expect(env.root.dataset.modActive).toBeUndefined();

      // restore layout priority, activate, then inputExclusive/document clear everything.
      env.setDoc(sampleDoc());
      env.doc.stack = [a];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      expect(env.root.dataset.modActive).toBe("true");
      interactions.setInputExclusive(true);
      expect(env.root.dataset.modActive).toBeUndefined();
      expect(env.layerEl.querySelector(".nl-mod-shield")).toBeNull();
      interactions.setInputExclusive(false);
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      expect(env.root.dataset.modActive).toBe("true");
      interactions.setPresentation("document");
      expect(env.root.dataset.modActive).toBeUndefined();
      expect(env.layerEl.querySelector(".nl-mod-shield")).toBeNull();

      // InputExclusive blocks Alt+middle pan too; non-mod settings target as well.
      interactions.setPresentation("layout");
      interactions.setInputExclusive(true);
      const noPan = fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true }),
      });
      expect(noPan.defaultPrevented).toBe(false);
      expect(env.root.dataset.canvasPanning).toBeUndefined();
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("modifierKey can be disabled with null and changed at runtime clearing state", () => {
    const env = createEnv(sampleDoc());
    try {
      const interactions = createInteractions(env.host, { modifierKey: null });
      const a = env.elements.get("a")!;
      env.doc.stack = [a];
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      expect(env.root.dataset.modActive).toBeUndefined();
      interactions.setModifierKey("Alt");
      expect(interactions.modifierKey).toBe("Alt");
      fireWindow(env, "pointermove", {
        ...pointerProps({ altKey: true, clientX: 80, clientY: 80 }),
        target: a,
      });
      expect(env.root.dataset.modActive).toBe("true");
      interactions.setModifierKey(null);
      expect(interactions.modifierKey).toBeNull();
      expect(env.root.dataset.modActive).toBeUndefined();
      expect(env.layerEl.querySelector(".nl-mod-shield")).toBeNull();
      interactions.destroy();
    } finally {
      env.restore();
    }
  });
});


function mountInEnv(
  doc: LayoutDoc,
  options: {
    cameraAnimation?: boolean;
    reducedMotion?: boolean;
    viewport?: { width: number; height: number };
    hooks?: Parameters<typeof mountLayout>[1]["hooks"];
  } = {},
): { env: Env; handle: ReturnType<typeof mountLayout>; presentationModes: string[] } {
  const env = createEnv(doc);
  const width = options.viewport?.width ?? 800;
  const height = options.viewport?.height ?? 600;
  env.win.innerWidth = width;
  env.win.innerHeight = height;
  env.win.reducedMotion = options.reducedMotion === true;
  env.root.replaceChildren();
  env.root.className = "nl-root";
  env.root.clientWidth = width;
  env.root.clientHeight = height;
  env.root.setRect({ left: 0, top: 0, right: width, bottom: height, width, height });
  const presentationModes: string[] = [];
  const handle = mountLayout(env.root as unknown as HTMLElement, {
    doc,
    geometry: {
      measure: false,
      autoResize: false,
      options: {
        viewportWidth: width,
        viewportHeight: height,
        padding: 0,
        scrollPadding: 0,
      },
    },
    camera: { animation: options.cameraAnimation ?? false },
    appearance: { injectStyles: false },
    interaction: { dragBackend: "pointer" },
    ...(options.hooks ? { hooks: options.hooks } : {}),
    callbacks: {
      onPresentationChange: (mode) => presentationModes.push(mode),
    },
  });
  return { env, handle, presentationModes };
}

function directChildWithClass(parent: FakeElement, className: string): FakeElement | null {
  return parent.children.find((child) => child.classList.contains(className)) ?? null;
}

describe("mount canvas stage, layer rendering and camera runtime", () => {
  test("stage wraps layers, applies layer metadata/frame and camera API clamps/fits/reveals", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          name: "Main",
          opacity: 0.5,
          world: { x: 10, y: -8 },
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
        {
          id: "H",
          visible: false,
          world: { x: 5000, y: 5000 },
          root: {
            kind: "pipe",
            id: "hroot",
            flowAxis: "x",
            children: [{ kind: "pane", id: "h", title: "Hidden" }],
          },
        },
      ],
      activeLayerId: "L",
    });
    const { env, handle } = mountInEnv(doc);
    try {
      const canvas = directChildWithClass(env.root, "nl-canvas");
      expect(canvas).not.toBeNull();
      expect(canvas!.parentElement).toBe(env.root);
      expect(directChildWithClass(env.root, "nl-background")).not.toBeNull();
      const layers = env.root.querySelectorAll<FakeElement>(".nl-layer");
      expect(layers).toHaveLength(2);
      for (const layerEl of layers) expect(layerEl.parentElement).toBe(canvas);

      const layerEl = handle.dom.getLayerElement("L") as unknown as FakeElement;
      expect(layerEl).not.toBeNull();
      expect(layerEl.style.left).toBe("10px");
      expect(layerEl.style.top).toBe("-8px");
      expect(layerEl.style.width).toBe("800px");
      expect(layerEl.style.height).toBe("600px");
      expect(layerEl.style.opacity).toBe("0.5");
      expect(layerEl.dataset.layerOpacity).toBe("0.5");
      expect(layerEl.dataset.layerPointerEvents).toBe("auto");
      expect(layerEl.dataset.layerWorldX).toBe("10");
      expect(layerEl.dataset.layerWorldY).toBe("-8");
      expect(layerEl.dataset.layerName).toBe("Main");
      expect(layerEl.getAttribute("aria-label")).toBe("Main");
      expect(handle.controls.modifierKey).toBe("Alt");
      handle.controls.setModifierKey(null);
      expect(handle.controls.modifierKey).toBeNull();
      handle.controls.setModifierKey("Alt");
      const hiddenEl = handle.dom.getLayerElement("H") as unknown as FakeElement;
      expect(hiddenEl.dataset.layerHidden).toBe("true");
      expect(hiddenEl.classList.contains("is-layer-hidden")).toBe(true);
      expect(hiddenEl.hasAttribute("inert")).toBe(true);

      // Hidden layer excluded from canvas bounds.
      expect(handle.controls.getCanvasBounds()).toEqual({
        left: 10,
        top: -8,
        right: 810,
        bottom: 592,
      });
      expect(handle.controls.getCamera()).toEqual({ x: 0, y: 0 });
      const cameraCopy = handle.controls.getCamera();
      cameraCopy.x = 999;
      expect(handle.controls.getCamera().x).toBe(0);

      // Clamp to content bbox expanded by one viewport in each direction.
      handle.controls.setCamera({ x: 9999, y: -9999 });
      expect(handle.controls.getCamera()).toEqual({ x: 810, y: -608 });
      expect(canvas!.style.transform).toBe("translate3d(-810px, 608px, 0)");
      handle.controls.setCamera({ x: -9999, y: 9999 });
      expect(handle.controls.getCamera()).toEqual({ x: -790, y: 592 });
      handle.controls.setCamera({ x: 0, y: 0 });
      handle.controls.panCamera(40, -30);
      expect(handle.controls.getCamera()).toEqual({ x: 40, y: -30 });
      handle.controls.fitCamera();
      expect(handle.controls.getCamera()).toEqual({ x: 10, y: -8 });
      handle.controls.setCamera({ x: 810, y: 592 });
      handle.controls.revealLayer("L");
      expect(handle.controls.getCamera()).toEqual({ x: 10, y: -8 });
      // Already fully visible → no camera change.
      const before = handle.controls.getCamera();
      handle.controls.revealLayer("L");
      expect(handle.controls.getCamera()).toEqual(before);
      // Hidden layer reveal is a no-op.
      handle.controls.revealLayer("H");
      expect(handle.controls.getCamera()).toEqual(before);

      handle.controls.setCamera({ x: 810, y: 592 }, { animate: true });
      expect(handle.controls.getCamera()).toEqual({ x: 810, y: 592 });
      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("doc updates, hidden layers and viewport resizes re-clamp camera and update layer frames", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          world: { x: 0, y: 0 },
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
        {
          id: "H",
          visible: false,
          world: { x: 4000, y: 4000 },
          root: {
            kind: "pipe",
            id: "hroot",
            flowAxis: "x",
            children: [{ kind: "pane", id: "h", title: "Hidden" }],
          },
        },
      ],
      activeLayerId: "L",
    });
    const { env, handle } = mountInEnv(doc);
    try {
      handle.controls.setCamera({ x: 800, y: 600 });
      expect(handle.controls.getCamera()).toEqual({ x: 800, y: 600 });
      // Move the only live layer far negative; current camera is immediately clamped.
      const updated = createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a",
            world: { x: -1000, y: -1000 },
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [{ kind: "pane", id: "a", title: "A" }],
            },
          },
          {
            id: "H",
            visible: false,
            world: { x: 4000, y: 4000 },
            root: {
              kind: "pipe",
              id: "hroot",
              flowAxis: "x",
              children: [{ kind: "pane", id: "h", title: "Hidden" }],
            },
          },
        ],
        activeLayerId: "L",
      });
      handle.layout.update(updated);
      expect(handle.controls.getCanvasBounds()).toEqual({
        left: -1000,
        top: -1000,
        right: -200,
        bottom: -400,
      });
      expect(handle.controls.getCamera()).toEqual({ x: -200, y: -400 });
      const layerEl = handle.dom.getLayerElement("L") as unknown as FakeElement;
      expect(layerEl.style.left).toBe("-1000px");
      expect(layerEl.style.top).toBe("-1000px");

      // Viewport shrink re-clamps and resizes the frame.
      handle.layout.setOptions({ viewportWidth: 400, viewportHeight: 300 });
      expect(handle.controls.getCanvasBounds()).toEqual({
        left: -1000,
        top: -1000,
        right: -600,
        bottom: -700,
      });
      expect(handle.controls.getCamera()).toEqual({ x: -600, y: -700 });
      expect(layerEl.style.width).toBe("400px");
      expect(layerEl.style.height).toBe("300px");
      const canvas = directChildWithClass(env.root, "nl-canvas")!;
      expect(canvas.style.transform).toBe("translate3d(600px, 700px, 0)");
      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("document/print presentation resets canvas transform and restores camera on layout", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
      ],
    });
    const { env, handle, presentationModes } = mountInEnv(doc);
    try {
      const canvas = directChildWithClass(env.root, "nl-canvas")!;
      handle.controls.setCamera({ x: 120, y: 80 });
      expect(canvas.style.transform).toBe("translate3d(-120px, -80px, 0)");
      handle.controls.setPresentation("document");
      expect(canvas.style.transform).toBe("none");
      expect(handle.controls.presentation).toBe("document");
      handle.controls.setPresentation("layout");
      expect(canvas.style.transform).toBe("translate3d(-120px, -80px, 0)");

      fireWindow(env, "beforeprint", {});
      expect(handle.controls.presentation).toBe("document");
      expect(canvas.style.transform).toBe("none");
      fireWindow(env, "afterprint", {});
      expect(handle.controls.presentation).toBe("layout");
      expect(canvas.style.transform).toBe("translate3d(-120px, -80px, 0)");
      expect(presentationModes).toEqual(["document", "layout", "document", "layout"]);
      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("Alt+middle synthetic pan moves runtime camera via mounted interactions; disabled under inputExclusive/document", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
      ],
    });
    const { env, handle } = mountInEnv(doc);
    try {
      const down = fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true, clientX: 300, clientY: 200 }),
      });
      expect(down.defaultPrevented).toBe(true);
      expect(env.root.dataset.canvasPanning).toBe("true");
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 1, altKey: true, clientX: 260, clientY: 170 }),
        target: env.root,
      });
      expect(handle.controls.getCamera()).toEqual({ x: 40, y: 30 });
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 1, altKey: true, clientX: 260, clientY: 170 }),
        target: env.root,
      });
      expect(env.root.dataset.canvasPanning).toBeUndefined();

      // Non-Alt middle does not pan.
      const before = handle.controls.getCamera();
      fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: false, clientX: 300, clientY: 200 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 1, altKey: false, clientX: 200, clientY: 100 }),
        target: env.root,
      });
      expect(handle.controls.getCamera()).toEqual(before);

      // inputExclusive / document presentation disable Alt+middle pan.
      handle.controls.setInputExclusive(true);
      fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true, clientX: 300, clientY: 200 }),
      });
      expect(env.root.dataset.canvasPanning).toBeUndefined();
      handle.controls.setInputExclusive(false);
      handle.controls.setPresentation("document");
      fireElement(env, env.root, "pointerdown", {
        ...pointerProps({ button: 1, altKey: true, clientX: 300, clientY: 200 }),
      });
      expect(env.root.dataset.canvasPanning).toBeUndefined();
      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("camera animation option and reduced motion fall back to immediate camera moves", () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [{ kind: "pane", id: "a", title: "A" }],
          },
        },
      ],
    });
    const off = mountInEnv(doc, { cameraAnimation: false });
    try {
      off.handle.controls.setCamera({ x: 50, y: 25 }, { animate: true });
      expect(off.handle.controls.getCamera()).toEqual({ x: 50, y: 25 });
      expect(off.handle.controls.cameraAnimation.enabled).toBe(false);
      off.handle.destroy();
    } finally {
      off.env.restore();
    }
    const reduced = mountInEnv(doc, { cameraAnimation: true, reducedMotion: true });
    try {
      expect(reduced.handle.controls.cameraAnimation.enabled).toBe(false);
      reduced.handle.controls.setCamera({ x: 60, y: 30 }, { animate: true });
      expect(reduced.handle.controls.getCamera()).toEqual({ x: 60, y: 30 });
      reduced.handle.destroy();
    } finally {
      reduced.env.restore();
    }
  });
});


describe("window layers DOM and pointer interactions", () => {
  test("normal window layer renders frame, window metadata, root strip, handles and pane layer context", () => {
    const contexts: Array<{
      paneId: string;
      layerId: string;
      layer: { id: string; window?: { width: number; height: number } };
    }> = [];
    const { env, handle } = mountInEnv(windowWithBaseDoc(), {
      hooks: {
        renderPaneActions: (_pane, _slot, context) => {
          contexts.push({
            paneId: context.paneId,
            layerId: context.layerId,
            layer: context.layer,
          });
        },
      },
    });
    try {
      const layerEl = handle.dom.getLayerElement("L") as unknown as FakeElement;
      expect(layerEl.classList.contains("is-window")).toBe(true);
      expect(layerEl.dataset.layerWindow).toBe("true");
      expect(layerEl.dataset.windowState).toBe("normal");
      expect(layerEl.dataset.layerMinimized).toBeUndefined();
      expect(layerEl.classList.contains("is-layer-minimized")).toBe(false);
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("30px");
      expect(layerEl.style.width).toBe("420px");
      expect(layerEl.style.height).toBe("260px");
      const handles = layerEl.querySelectorAll<FakeElement>(".nl-window-resize");
      expect(handles.map((item) => item.dataset.windowResize)).toEqual(["e", "s", "se"]);
      const track = layerEl.querySelector<FakeElement>(".nl-layer-track")!;
      expect(track.style.width).toBe("420px");
      expect(track.style.height).toBe("260px");
      const rootPipe = layerEl.querySelector<FakeElement>(".nl-pipe.is-root")!;
      const strip = rootPipe.querySelector<FakeElement>(".nl-pipe-strip");
      expect(strip).not.toBeNull();
      expect(strip!.parentElement).toBe(rootPipe);
      expect(rootPipe.dataset.stripPosition).toBe("bottom");

      // Non-window layer clears window metadata but still mounts handles
      // (CSS hides them for non-window layers).
      const baseEl = handle.dom.getLayerElement("B") as unknown as FakeElement;
      expect(baseEl.classList.contains("is-window")).toBe(false);
      expect(baseEl.dataset.layerWindow).toBeUndefined();
      expect(baseEl.dataset.windowState).toBeUndefined();
      expect(baseEl.querySelectorAll(".nl-window-resize")).toHaveLength(3);

      const paneContext = contexts.find((item) => item.paneId === "w");
      expect(paneContext?.layerId).toBe("L");
      expect(paneContext?.layer.id).toBe("L");
      expect(paneContext?.layer.window).toEqual({ width: 420, height: 260 });
    } finally {
      handle.destroy();
      env.restore();
    }
  });

  test("window root strip follows stripPosition and minimized windows are inert/hidden without hidden flag", () => {
    const topDoc = createLayout({
      layers: [windowLayerInput(undefined, "top")],
      activeLayerId: "L",
    });
    const top = mountInEnv(topDoc);
    try {
      const layerEl = top.handle.dom.getLayerElement("L") as unknown as FakeElement;
      const rootPipe = layerEl.querySelector<FakeElement>(".nl-pipe.is-root")!;
      expect(rootPipe.dataset.stripPosition).toBe("top");
      expect(rootPipe.querySelector(".nl-pipe-strip")).not.toBeNull();
    } finally {
      top.handle.destroy();
      top.env.restore();
    }

    const min = mountInEnv(windowWithBaseDoc("minimized"));
    try {
      const layerEl = min.handle.dom.getLayerElement("L") as unknown as FakeElement;
      expect(layerEl.classList.contains("is-window")).toBe(true);
      expect(layerEl.dataset.windowState).toBe("minimized");
      expect(layerEl.dataset.layerMinimized).toBe("true");
      expect(layerEl.classList.contains("is-layer-minimized")).toBe(true);
      expect(layerEl.dataset.layerHidden).toBeUndefined();
      expect(layerEl.classList.contains("is-layer-hidden")).toBe(false);
      expect(layerEl.hasAttribute("inert")).toBe(true);
      expect(layerEl.getAttribute("aria-hidden")).toBe("true");
      expect(layerEl.classList.contains("is-active")).toBe(false);
      // Minimized windows keep the normal frame geometry while hidden by CSS.
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("30px");
      expect(layerEl.style.width).toBe("420px");
      expect(layerEl.style.height).toBe("260px");
    } finally {
      min.handle.destroy();
      min.env.restore();
    }
  });

  test("maximized window pins to visual viewport as camera moves", () => {
    const { env, handle } = mountInEnv(singleWindowDoc("maximized"));
    try {
      const layerEl = handle.dom.getLayerElement("L") as unknown as FakeElement;
      expect(layerEl.dataset.windowState).toBe("maximized");
      expect(layerEl.style.left).toBe("0px");
      expect(layerEl.style.top).toBe("0px");
      expect(layerEl.style.width).toBe("800px");
      expect(layerEl.style.height).toBe("600px");
      handle.controls.setCamera({ x: 40, y: -25 });
      expect(handle.controls.getCamera()).toEqual({ x: 40, y: -25 });
      expect(layerEl.style.left).toBe("40px");
      expect(layerEl.style.top).toBe("-25px");
      expect(layerEl.style.width).toBe("800px");
      expect(layerEl.style.height).toBe("600px");
      const track = layerEl.querySelector<FakeElement>(".nl-layer-track")!;
      expect(track.style.width).toBe("800px");
      expect(track.style.height).toBe("600px");
      const canvas = directChildWithClass(env.root, "nl-canvas")!;
      expect(canvas.style.transform).toBe("translate3d(-40px, 25px, 0)");
    } finally {
      handle.destroy();
      env.restore();
    }
  });

  test("window drag from root strip previews world movement, commits once and cancels cleanly", () => {
    const env = createEnv(singleWindowDoc());
    try {
      env.layerEl.dataset.layerWindow = "true";
      env.layerEl.dataset.layerId = "L";
      env.layerEl.dataset.windowState = "normal";
      env.layerEl.style.left = "40px";
      env.layerEl.style.top = "30px";
      env.layerEl.style.width = "420px";
      env.layerEl.style.height = "260px";
      const rootPipe = env.elements.get("wroot")!;
      const strip = new FakeHTMLElement("div");
      strip.className = "nl-pipe-strip";
      strip.ownerDocument = env.doc;
      rootPipe.appendChild(strip);
      const interactions = createInteractions(env.host);

      const down = fireElement(env, strip, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
      });
      expect(down.defaultPrevented).toBe(true);
      expect(down.stopped).toBe(true);
      expect(env.root.dataset.windowDrag).toBe("true");
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 130, clientY: 80 }),
        target: strip,
      });
      expect(env.layerEl.style.left).toBe("70px");
      expect(env.layerEl.style.top).toBe("50px");
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 130, clientY: 80 }),
        target: strip,
      });
      expect(env.layerEl.style.left).toBe("40px");
      expect(env.layerEl.style.top).toBe("30px");
      expect(env.root.dataset.windowDrag).toBeUndefined();
      expect(env.emitted).toEqual([
        { type: "setLayerWorld", layerId: "L", world: { x: 70, y: 50 } },
      ]);

      // Scroll/swipe routing is skipped; cancel restores preview and styles.
      const down2 = fireElement(env, strip, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
      });
      expect(down2.defaultPrevented).toBe(true);
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 120, clientY: 70 }),
        target: strip,
      });
      expect(env.layerEl.style.left).toBe("60px");
      expect(env.layerEl.style.top).toBe("40px");
      fireWindow(env, "pointercancel", {
        ...pointerProps({ button: 0, clientX: 120, clientY: 70 }),
        target: strip,
      });
      expect(env.layerEl.style.left).toBe("40px");
      expect(env.layerEl.style.top).toBe("30px");
      expect(env.root.dataset.windowDrag).toBeUndefined();
      expect(env.emitted).toHaveLength(1);

      // Interactive/excluded strip controls never start a window drag.
      const button = new FakeHTMLElement("button");
      button.ownerDocument = env.doc;
      strip.appendChild(button);
      const onButton = fireElement(env, button, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
      });
      expect(onButton.defaultPrevented).toBe(false);
      expect(env.root.dataset.windowDrag).toBeUndefined();

      // A non-active normal window requests focusLayer on drag start.
      env.setDoc(
        createLayout({
          layers: [baseLayerInput(), windowLayerInput()],
          activeLayerId: "B",
        }),
      );
      fireElement(env, strip, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
      });
      expect(env.emitted.at(-1)).toEqual({ type: "focusLayer", layerId: "L" });
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
        target: strip,
      });
      // No movement -> no world command, and cleanup always clears dataset.
      expect(env.emitted).toHaveLength(2);
      expect(env.root.dataset.windowDrag).toBeUndefined();
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("window layer stylesheet keeps OKLCH/OKLab tokens, drag cursor and projection resets", () => {
    expect(LAYOUT_STYLES).toContain('.nl-root .nl-layer[data-layer-window="true"]');
    expect(LAYOUT_STYLES).toContain('.nl-window-resize[data-window-resize="e"]');
    expect(LAYOUT_STYLES).toContain('.nl-root[data-window-drag="true"]');
    expect(LAYOUT_STYLES).toContain("--layout-window-shadow");
    expect(LAYOUT_STYLES).toContain('data-layer-minimized="true"');
    expect(LAYOUT_STYLES).not.toMatch(/\b(?:rgba?|hsla?)\(/i);
    expect(LAYOUT_STYLES).not.toMatch(/\bin srgb\b/i);
  });

  test("window drag preview cleans up on input exclusive, document presentation, blur and lost capture", () => {
    const env = createEnv(singleWindowDoc());
    try {
      env.layerEl.dataset.layerWindow = "true";
      env.layerEl.dataset.layerId = "L";
      env.layerEl.dataset.windowState = "normal";
      env.layerEl.style.left = "40px";
      env.layerEl.style.top = "30px";
      const rootPipe = env.elements.get("wroot")!;
      const strip = new FakeHTMLElement("div");
      strip.className = "nl-pipe-strip";
      strip.ownerDocument = env.doc;
      rootPipe.appendChild(strip);
      const interactions = createInteractions(env.host);
      const startAndMove = (): void => {
        fireElement(env, strip, "pointerdown", {
          ...pointerProps({ button: 0, clientX: 100, clientY: 60 }),
        });
        fireWindow(env, "pointermove", {
          ...pointerProps({ button: 0, clientX: 125, clientY: 75 }),
          target: strip,
        });
        expect(env.layerEl.style.left).toBe("65px");
        expect(env.root.dataset.windowDrag).toBe("true");
      };
      const expectRestored = (): void => {
        expect(env.layerEl.style.left).toBe("40px");
        expect(env.layerEl.style.top).toBe("30px");
        expect(env.root.dataset.windowDrag).toBeUndefined();
        expect(env.emitted).toEqual([]);
      };

      startAndMove();
      interactions.setInputExclusive(true);
      expectRestored();
      interactions.setInputExclusive(false);

      startAndMove();
      interactions.setPresentation("document");
      expectRestored();
      interactions.setPresentation("layout");

      startAndMove();
      fireWindow(env, "blur", { target: env.win });
      expectRestored();

      startAndMove();
      fireElement(env, env.layerEl, "lostpointercapture", {
        ...pointerProps({ button: 0, clientX: 125, clientY: 75 }),
      });
      expectRestored();
      interactions.destroy();
    } finally {
      env.restore();
    }
  });

  test("window resize handles preview size, clamp minimums, commit once and ignore non-normal windows", () => {
    const env = createEnv(singleWindowDoc());
    try {
      env.layerEl.dataset.layerWindow = "true";
      env.layerEl.dataset.layerId = "L";
      env.layerEl.dataset.windowState = "normal";
      env.layerEl.style.width = "420px";
      env.layerEl.style.height = "260px";
      const track = env.layerEl.querySelector<FakeElement>(".nl-layer-track")!;
      track.style.width = "420px";
      track.style.height = "260px";
      const makeHandle = (direction: string): FakeElement => {
        const handle = new FakeHTMLElement("div");
        handle.className = "nl-window-resize";
        handle.dataset.windowResize = direction;
        handle.ownerDocument = env.doc;
        env.layerEl.appendChild(handle);
        return handle;
      };
      const se = makeHandle("se");
      const e = makeHandle("e");
      const s = makeHandle("s");
      const interactions = createInteractions(env.host);

      const seDown = fireElement(env, se, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 460, clientY: 290 }),
      });
      expect(seDown.defaultPrevented).toBe(true);
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      expect(env.layerEl.style.width).toBe("460px");
      expect(env.layerEl.style.height).toBe("310px");
      expect(track.style.width).toBe("460px");
      expect(track.style.height).toBe("310px");
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      expect(env.layerEl.style.width).toBe("420px");
      expect(env.layerEl.style.height).toBe("260px");
      expect(track.style.width).toBe("420px");
      expect(track.style.height).toBe("260px");
      expect(env.emitted).toEqual([
        { type: "setLayerWindow", layerId: "L", window: { width: 460, height: 310 } },
      ]);

      // Cancel restores preview without emitting.
      fireElement(env, se, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 460, clientY: 290 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      fireWindow(env, "pointercancel", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      expect(env.layerEl.style.width).toBe("420px");
      expect(env.layerEl.style.height).toBe("260px");
      expect(env.emitted).toHaveLength(1);

      // East edge changes only width; huge negative delta clamps to min width.
      fireElement(env, e, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 460, clientY: 200 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 50 }),
        target: e,
      });
      expect(env.layerEl.style.width).toBe("160px");
      expect(env.layerEl.style.height).toBe("260px");
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 100, clientY: 50 }),
        target: e,
      });
      expect(env.emitted.at(-1)).toEqual({
        type: "setLayerWindow",
        layerId: "L",
        window: { width: 160, height: 260 },
      });

      // South edge clamps height, width unchanged.
      fireElement(env, s, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 200, clientY: 290 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 400, clientY: 50 }),
        target: s,
      });
      expect(env.layerEl.style.width).toBe("420px");
      expect(env.layerEl.style.height).toBe("120px");
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 400, clientY: 50 }),
        target: s,
      });
      expect(env.emitted.at(-1)).toEqual({
        type: "setLayerWindow",
        layerId: "L",
        window: { width: 420, height: 120 },
      });

      // Maximized/minimized or non-window layers ignore resize handles.
      const emittedCount = env.emitted.length;
      env.setDoc(singleWindowDoc("maximized"));
      fireElement(env, se, "pointerdown", {
        ...pointerProps({ button: 0, clientX: 460, clientY: 290 }),
      });
      fireWindow(env, "pointermove", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      fireWindow(env, "pointerup", {
        ...pointerProps({ button: 0, clientX: 500, clientY: 340 }),
        target: se,
      });
      expect(env.emitted).toHaveLength(emittedCount);

      interactions.setPresentation("document");
      expect(env.root.dataset.windowDrag).toBeUndefined();
      interactions.destroy();
    } finally {
      env.restore();
    }
  });
});

describe("root strip position dataset and settings fields localization", () => {
  test("data-root-strip-position follows the active interactive layer root pipe and clears on destroy", () => {
    for (const pos of ["bottom", "top", "left", "right"] as const) {
      const doc = createLayout({
        activeLayerId: "L",
        layers: [
          {
            id: "L",
            activePaneId: "a",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              stripPosition: pos,
              children: [{ kind: "pane", id: "a" }],
            },
          },
        ],
      });
      const { env, handle } = mountInEnv(doc);
      try {
        expect(env.root.dataset.rootStripPosition).toBe(pos);
      } finally {
        handle.destroy();
        expect(env.root.dataset.rootStripPosition).toBeUndefined();
        env.restore();
      }
    }

    const base = createLayout({
      activeLayerId: "L",
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            stripPosition: "bottom",
            children: [{ kind: "pane", id: "a" }],
          },
        },
        {
          id: "W",
          activePaneId: "b",
          root: {
            kind: "pipe",
            id: "wroot",
            flowAxis: "x",
            stripPosition: "top",
            children: [{ kind: "pane", id: "b" }],
          },
        },
      ],
    });
    const { env, handle } = mountInEnv(base);
    try {
      expect(env.root.dataset.rootStripPosition).toBe("bottom");
      handle.layout.update({ ...base, activeLayerId: "W" });
      expect(env.root.dataset.rootStripPosition).toBe("top");
    } finally {
      handle.destroy();
      env.restore();
    }
  });

  test("settings fields localize resizeMode/flow/strip labels and resolved auto values", () => {
    const doc = createLayout({
      activeLayerId: "L",
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            flow: "tabs",
            stripPosition: "top",
            resizeMode: "split",
            titleDoubleClick: "screen",
            singleTabsBar: true,
            doubleClickInterval: 320,
            longPressDuration: 750,
            dragOutPopout: "pip",
            dragBackend: "pointer",
            inputPriority: {
              shortcuts: ["host", "layout", "pane"],
              gestures: ["pane", "host", "layout"],
            },
            children: [
              {
                kind: "pipe",
                id: "child",
                flowAxis: "y",
                children: [{ kind: "pane", id: "a" }],
              },
            ],
          },
        },
      ],
    });
    const env = createEnv(doc);
    try {
      const i18n = createI18n({ locale: "zh_CN", catalogs: { en_US, zh_CN } });
      const ctx = {
        doc: () => doc,
        t: (key: string, params?: Record<string, string | number>) => i18n.t(key, params),
        detectorState: new Map(),
        paneTypes: () => [],
        gap: 8,
        onCommand: () => undefined,
        render: () => undefined,
      };
      const slot = new FakeHTMLElement("div");
      const rootPipe = doc.nodes.root!;
      renderPipeFieldsPane(ctx as never, slot as unknown as HTMLElement, rootPipe as never, "root");
      const inputs = slot.querySelectorAll<FakeElement>("input");
      const radioLabel = (field: string, value: string): string | undefined => {
        const input = inputs.find(
          (item) => item.dataset.settingsField === field && item.getAttribute("value") === value,
        );
        return input?.parentElement?.querySelector<FakeElement>(".nl-pipe-settings-radio-text")
          ?.textContent;
      };
      expect(radioLabel("resizeMode", "push")).toBe("单侧推挤");
      expect(radioLabel("resizeMode", "split")).toBe("双侧联动");
      expect(radioLabel("flow", "scroll")).toBe("滚动");
      expect(radioLabel("flow", "tabs")).toBe("标签页");
      expect(radioLabel("stripPosition", "bottom")).toBe("底部");
      expect(radioLabel("stripPosition", "top")).toBe("顶部");
      expect(radioLabel("stripPosition", "left")).toBe("左侧");
      expect(radioLabel("stripPosition", "right")).toBe("右侧");

      const popoutResolved = selectPopoutForEnvironment();
      const backendResolved = selectDragBackendForEnvironment();
      expect(radioLabel("dragOutPopout", "auto")).toBe(
        i18n.t("dom.settings.fields.autoWith", {
          value: i18n.t(`dom.settings.fields.dragOutPopoutOptions.${popoutResolved}`),
        }),
      );
      expect(radioLabel("dragBackend", "auto")).toBe(
        i18n.t("dom.settings.fields.autoWith", {
          value: i18n.t(`dom.settings.fields.dragBackendOptions.${backendResolved}`),
        }),
      );

      // Non-root inherited flow/strip options show localized computed values.
      const childSlot = new FakeHTMLElement("div");
      renderPipeFieldsPane(
        ctx as never,
        childSlot as unknown as HTMLElement,
        doc.nodes.child as never,
        "child",
      );
      const childInputs = childSlot.querySelectorAll<FakeElement>("input");
      const inheritedLabel = (field: string): string | undefined => {
        const input = childInputs.find(
          (item) => item.dataset.settingsField === field && item.getAttribute("value") === "",
        );
        return input?.parentElement?.querySelector<FakeElement>(".nl-pipe-settings-radio-text")
          ?.textContent;
      };
      expect(inheritedLabel("flow")).toBe("沿用上级：标签页");
      expect(inheritedLabel("stripPosition")).toBe("沿用上级：顶部");
      // The flat preferences form renders ALL 16 inherited traits directly on
      // every pipe without fieldsets or section wrappers.
      const allTraitFields = [
        "flow",
        "stripPosition",
        "resizeMode",
        "titleDoubleClick",
        "singleTabsBar",
        "dragOutPopout",
        "dragBackend",
        "doubleClickInterval",
        "longPressDuration",
        "gap",
        "defaultLength",
        "fillMinLength",
        "minLength",
        "maxLength",
        "newPaneType",
        "autoCloseEmpty",
      ];
      for (const field of allTraitFields) {
        expect(inputs.some((item) => item.dataset.settingsField === field)).toBe(true);
        expect(childInputs.some((item) => item.dataset.settingsField === field)).toBe(true);
      }
      expect(
        childSlot
          .querySelectorAll<FakeElement>("select")
          .some((item) => item.dataset.settingsField === "inputPriorityShortcuts"),
      ).toBe(true);
      expect(
        childSlot
          .querySelectorAll<FakeElement>("select")
          .some((item) => item.dataset.settingsField === "inputPriorityGestures"),
      ).toBe(true);
      expect(
        childInputs.some(
          (item) => item.dataset.settingsField === "resizeMode" && item.getAttribute("value") === "",
        ),
      ).toBe(true);
      expect(slot.querySelectorAll<FakeElement>("fieldset")).toEqual([]);
      expect(childSlot.querySelectorAll<FakeElement>("fieldset")).toEqual([]);
      expect(slot.querySelectorAll<FakeElement>("[data-settings-section]")).toEqual([]);
      expect(childSlot.querySelectorAll<FakeElement>("[data-settings-section]")).toEqual([]);
      expect(slot.querySelectorAll<FakeElement>("legend")).toEqual([]);
      const rootForm = slot.querySelector<FakeElement>("form.nl-pipe-settings-form");
      expect(rootForm?.dataset.settingsForm).toBe("pipe");
    } finally {
      env.restore();
    }
  });
});

