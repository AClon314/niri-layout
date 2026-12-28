import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createLayerManagerDataSource,
  createLayout,
  type LayoutCommand,
  type LayoutDoc,
  type Pipe,
  type StackNode,
} from "@niri-layout/core";
import { createI18n, en_US, zh_CN } from "@niri-layout/i18n";
import { mountLayout } from "../src/mount.ts";
import { renderPipeFieldsPane } from "../src/settings-fields.ts";
import {
  collectSettingsLayersModel,
  planAddStackItem,
} from "../src/settings-layers.ts";
import { PipeSettingsState } from "../src/settings-state.ts";
import { mountLayerManager } from "../src/layer-manager.ts";
import {
  SETTINGS_PANE_PREFIX,
  SETTINGS_PIPE_ID,
  buildSettingsPipeModel,
  renderSettingsTabsSection,
} from "../src/settings-ui.ts";
import { LAYOUT_STYLES } from "../src/styles.ts";
import {
  DEFAULT_TREE_PAGE_SIZE,
  collectLazyTreePage,
  createAsyncTreeSearcher,
  createLazyTreeState,
  growLazyTreePage,
} from "../src/tree-view.ts";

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
  value = "";
  checked = false;
  disabled = false;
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
    if (name === "class") this.className = String(value);
    if (name.startsWith("data-")) {
      const key = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name: string): string | null {
    if (name === "class") return this.className || null;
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
    if (name === "class") this.className = "";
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
    for (const match of rest.matchAll(
      /\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g,
    )) {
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
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  blur(): void {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
  }
}

class FakeHTMLElement extends FakeElement {}
class FakeInputElement extends FakeHTMLElement {}
class FakeSelectElement extends FakeHTMLElement {}
class FakeFormElement extends FakeHTMLElement {}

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
  getComputedStyle(): {
    maxHeight: string;
    getPropertyValue(name: string): string;
  } {
    return { maxHeight: "none", getPropertyValue: () => "" };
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
    let element: FakeElement;
    if (tag === "input") element = new FakeInputElement(tag);
    else if (tag === "select") element = new FakeSelectElement(tag);
    else if (tag === "form") element = new FakeFormElement(tag);
    else element = new FakeHTMLElement(tag);
    element.ownerDocument = this;
    return element;
  }
  createElementNS(_ns: string, tag: string): FakeElement {
    const element = new FakeHTMLElement(tag);
    element.ownerDocument = this;
    return element;
  }
  getElementById(id: string): FakeElement | null {
    return this.documentElement.querySelectorAll<FakeElement>(`#${id}`)[0] ?? null;
  }
  elementFromPoint(): Element | null {
    return null;
  }
  elementsFromPoint(): Element[] {
    return [];
  }
}

function installGlobals(win: FakeWindow, doc: FakeDocument): () => void {
  const g = globalThis as Record<string, unknown>;
  const keys = [
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLSelectElement",
    "HTMLFormElement",
    "HTMLTextAreaElement",
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "document",
    "window",
  ] as const;
  const previous = new Map<string, unknown>();
  for (const key of keys) previous.set(key, g[key]);
  g.Element = FakeElement;
  g.HTMLElement = FakeHTMLElement;
  g.HTMLInputElement = FakeInputElement;
  g.HTMLSelectElement = FakeSelectElement;
  g.HTMLFormElement = FakeFormElement;
  g.HTMLTextAreaElement = FakeHTMLElement;
  g.getComputedStyle = () => ({
    getPropertyValue: () => "",
    maxHeight: "none",
  });
  g.document = doc;
  g.window = win;
  g.requestAnimationFrame = (callback: (time: number) => void) =>
    setTimeout(() => callback(performance.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) =>
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  return () => {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete g[key];
      else g[key] = value;
    }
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
  env: { win: FakeWindow },
  type: string,
  props: Record<string, unknown> = {},
): Record<string, unknown> {
  const event = makeEvent(type, props);
  for (const listener of env.win.listeners.get(type) ?? []) {
    if (typeof listener === "function") (listener as (ev: unknown) => void)(event);
    else listener.handleEvent(event as unknown as Event);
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

function mountInEnv(
  initialDoc: LayoutDoc,
  viewport = { width: 800, height: 600 },
): {
  env: { win: FakeWindow; doc: FakeDocument; root: FakeElement };
  restore: () => void;
  getDoc: () => LayoutDoc;
  handle: ReturnType<typeof mountLayout>;
} {
  const win = new FakeWindow();
  const fakeDoc = new FakeDocument(win);
  win.document = fakeDoc;
  const restore = installGlobals(win, fakeDoc);
  const root = new FakeHTMLElement("div");
  root.className = "nl-root";
  root.ownerDocument = fakeDoc;
  root.clientWidth = viewport.width;
  root.clientHeight = viewport.height;
  root.setRect({
    left: 0,
    top: 0,
    right: viewport.width,
    bottom: viewport.height,
    width: viewport.width,
    height: viewport.height,
  });
  fakeDoc.body.appendChild(root);
  let doc = initialDoc;
  let handle: ReturnType<typeof mountLayout>;
  handle = mountLayout(root as unknown as HTMLElement, {
    doc,
    callbacks: {
      onCommand: (command: LayoutCommand) => {
        doc = applyCommand(doc, command);
        handle.layout.update(doc);
      },
    },
    geometry: {
      measure: false,
      autoResize: false,
      options: {
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        padding: 0,
        scrollPadding: 0,
      },
    },
    appearance: { injectStyles: false },
    interaction: { dragBackend: "pointer" },
  });
  return { env: { win, doc: fakeDoc, root }, restore, getDoc: () => doc, handle };
}

const i18n = createI18n({ locale: "en_US", catalogs: { en_US, zh_CN } });
const t = (key: string, params?: Record<string, string | number>): string =>
  i18n.t(key, params);

function flushTimers(ms = 20): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function treeDoc(paneCount = 700): LayoutDoc {
  const children = Array.from({ length: paneCount }, (_, index) => ({
    kind: "pane" as const,
    id: `p${index}`,
    title: index % 2 === 0 ? `Match item ${index}` : `Other item ${index}`,
  }));
  return createLayout({
    layers: [
      {
        id: "L",
        activePaneId: "p0",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children,
        },
      },
    ],
  });
}

describe("Phase 2 settings gear icon and flat preferences form", () => {
  test("open-pipe settings button renders a crisp special-character gear with sized CSS", () => {
    const win = new FakeWindow();
    const doc = new FakeDocument(win);
    win.document = doc;
    const restore = installGlobals(win, doc);
    try {
      const layoutDoc = createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [
                { kind: "pane", id: "a", title: "A" },
                {
                  kind: "pipe",
                  id: "child",
                  flowAxis: "y",
                  label: "Child",
                  children: [{ kind: "pane", id: "b", title: "B" }],
                },
              ],
            },
          },
        ],
      });
      const slot = doc.createElement("div");
      const state = new PipeSettingsState();
      renderSettingsTabsSection(slot as unknown as HTMLElement, {
        pipe: layoutDoc.nodes.root as Pipe,
        pipeId: "root",
        children: ["a", "child"],
        activeChild: "a",
        treeRows: [
          {
            key: "node:a",
            id: "a",
            kind: "pane",
            title: "A",
            depth: 0,
            collapsed: false,
            activePath: true,
            childCount: 0,
            hiddenPrefix: false,
            closeable: true,
            ungroupable: true,
          },
          {
            key: "node:child",
            id: "child",
            kind: "pipe",
            title: "Child",
            depth: 0,
            collapsed: false,
            activePath: false,
            childCount: 1,
            hiddenPrefix: false,
            closeable: true,
            ungroupable: true,
          },
        ],
        allDescendantIds: ["a", "child", "b"],
        state,
        t,
        rootPipe: true,
        fillState: "",
        expanded: false,
        cameraCenterMode: "off",
        treeHasMore: false,
        treeQuery: "",
        treePending: false,
        treeSearchMeta: "",
      });
      const button = slot.querySelector<FakeElement>('[data-settings-open-pipe="child"]')!;
      expect(button).not.toBeNull();
      expect(button.querySelector<FakeElement>("svg")).toBeNull();
      const icon = button.querySelector<FakeElement>(".nl-icon-gear")!;
      expect(icon).not.toBeNull();
      expect(icon.tagName.toLowerCase()).toBe("span");
      expect(icon.getAttribute("aria-hidden")).toBe("true");
      expect(icon.textContent).toBe("\u2699\uFE0E");
      expect(LAYOUT_STYLES).toContain(".nl-icon-gear");
      expect(LAYOUT_STYLES).toContain("display: inline-flex");
      expect(LAYOUT_STYLES).toContain("align-items: center");
      expect(LAYOUT_STYLES).toContain("justify-content: center");
      expect(LAYOUT_STYLES).toContain("calc(var(--layout-font-size) * 1.35)");
      expect(LAYOUT_STYLES).toContain("min-width: 15px");
      expect(LAYOUT_STYLES).toContain("min-height: 15px");
      expect(LAYOUT_STYLES).toContain("line-height: 1");
      expect(LAYOUT_STYLES).toContain("font-style: normal");
      expect(LAYOUT_STYLES).toContain("overflow: visible");
      expect(LAYOUT_STYLES).not.toContain("nl-pipe-settings-fieldset");
      expect(LAYOUT_STYLES).not.toContain("nl-pipe-settings-legend");
      expect(LAYOUT_STYLES).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch)\(/i);
      expect(LAYOUT_STYLES).not.toMatch(/\bin\s+srgb\b/i);
    } finally {
      restore();
    }
  });

  test("preferences form is flat (zero fieldset/section) and host preferences append inside it", () => {
    const win = new FakeWindow();
    const doc = new FakeDocument(win);
    win.document = doc;
    const restore = installGlobals(win, doc);
    try {
      const layoutDoc = createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [
                { kind: "pane", id: "a", title: "A" },
                {
                  kind: "pipe",
                  id: "child",
                  flowAxis: "y",
                  children: [{ kind: "pane", id: "b", title: "B" }],
                },
              ],
            },
          },
        ],
      });
      const slot = doc.createElement("div");
      const ctx = {
        doc: () => layoutDoc,
        t,
        detectorState: new Map(),
        paneTypes: () => [],
        gap: 8,
        onCommand: () => undefined,
        render: () => undefined,
        renderPreferences: (hostSlot: HTMLElement) => {
          const marker = doc.createElement("div");
          marker.setAttribute("data-host-pref", "true");
          marker.textContent = "host prefs";
          (hostSlot as unknown as FakeElement).appendChild(marker);
        },
      };
      renderPipeFieldsPane(
        ctx as never,
        slot as unknown as HTMLElement,
        layoutDoc.nodes.root as Pipe,
        "root",
      );
      const form = slot.querySelector<FakeElement>("form.nl-pipe-settings-form")!;
      expect(form.dataset.settingsForm).toBe("pipe");
      expect(form.querySelectorAll<FakeElement>("fieldset")).toEqual([]);
      expect(form.querySelectorAll<FakeElement>("legend")).toEqual([]);
      expect(form.querySelectorAll<FakeElement>("[data-settings-section]")).toEqual([]);
      const prefs = form.querySelector<FakeElement>('[data-settings-preferences="host"]')!;
      expect(prefs).not.toBeNull();
      expect(prefs.parentElement).toBe(form);
      expect(prefs.querySelector<FakeElement>('[data-host-pref="true"]')).not.toBeNull();
      const requiredFields = [
        "label",
        "color",
        "flowAxis",
        "flow",
        "stripPosition",
        "resizeMode",
        "titleDoubleClick",
        "singleTabsBar",
        "dragOutPopout",
        "dragBackend",
        "inputPriorityShortcuts",
        "inputPriorityGestures",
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
      for (const field of requiredFields) {
        expect(
          form.querySelectorAll<FakeElement>(`[data-settings-field="${field}"]`).length,
        ).toBeGreaterThan(0);
      }
      const rootAxis = form.querySelectorAll<FakeElement>(
        'input[type="radio"][data-settings-field="flowAxis"]',
      );
      expect(rootAxis.map((input) => input.getAttribute("value"))).toEqual(["x", "y"]);
      expect(rootAxis[0]!.checked).toBe(true);
      const childSlot = doc.createElement("div");
      renderPipeFieldsPane(
        ctx as never,
        childSlot as unknown as HTMLElement,
        layoutDoc.nodes.child as Pipe,
        "child",
      );
      expect(childSlot.querySelectorAll<FakeElement>("fieldset")).toEqual([]);
      expect(childSlot.querySelectorAll<FakeElement>("[data-settings-section]")).toEqual([]);
      expect(childSlot.querySelectorAll<FakeElement>('[data-settings-preferences="host"]')).toEqual([]);
      const childFields = childSlot
        .querySelectorAll<FakeElement>("input, select")
        .map((item) => item.dataset.settingsField)
        .filter(Boolean);
      for (const field of [
        "flowAxis",
        "flow",
        "stripPosition",
        "resizeMode",
        "titleDoubleClick",
        "singleTabsBar",
        "dragOutPopout",
        "dragBackend",
        "inputPriorityShortcuts",
        "inputPriorityGestures",
        "doubleClickInterval",
        "longPressDuration",
        "gap",
        "defaultLength",
        "fillMinLength",
        "minLength",
        "maxLength",
        "newPaneType",
        "autoCloseEmpty",
      ]) {
        expect(childFields).toContain(field);
      }
      const childAxis = childSlot.querySelectorAll<FakeElement>(
        'input[type="radio"][data-settings-field="flowAxis"]',
      );
      expect(childAxis.map((input) => input.getAttribute("value"))).toEqual(["x", "y"]);
      expect(childAxis.some((input) => input.getAttribute("value") === "")).toBe(false);
    } finally {
      restore();
    }
  });

  test("flowAxis radio switches x/y on root and nested pipes via setPipeFlowAxis", async () => {
    const env = mountInEnv(
      createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [
                { kind: "pane", id: "a", title: "A" },
                {
                  kind: "pipe",
                  id: "child",
                  flowAxis: "x",
                  label: "Child",
                  children: [{ kind: "pane", id: "b", title: "B" }],
                },
              ],
            },
          },
        ],
      }),
    );
    try {
      env.handle.overlays.openPipeSettings("root", "fields");
      env.handle.layout.update(env.getDoc());
      let panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      const rootAxes = panel.querySelectorAll<FakeElement>(
        'input[type="radio"][data-settings-field="flowAxis"]',
      );
      expect(rootAxes.map((input) => input.getAttribute("value"))).toEqual(["x", "y"]);
      const rootY = rootAxes[1]!;
      rootY.value = "y";
      rootY.checked = true;
      fireElement(rootY, "change");
      await flushTimers(5);
      expect((env.getDoc().nodes.root as Pipe).flowAxis).toBe("y");

      env.handle.overlays.openPipeSettings("child", "fields");
      env.handle.layout.update(env.getDoc());
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      const childAxes = panel.querySelectorAll<FakeElement>(
        'input[type="radio"][data-settings-field="flowAxis"]',
      );
      expect(childAxes.map((input) => input.getAttribute("value"))).toEqual(["x", "y"]);
      expect(childAxes.some((input) => input.getAttribute("value") === "")).toBe(false);
      const childY = childAxes[1]!;
      childY.value = "y";
      childY.checked = true;
      fireElement(childY, "change");
      await flushTimers(5);
      expect((env.getDoc().nodes.child as Pipe).flowAxis).toBe("y");
      expect((env.getDoc().nodes.root as Pipe).flowAxis).toBe("y");
    } finally {
      env.handle.destroy();
      env.restore();
    }
  });
});

describe("Phase 2 pipe-scoped settings layers tab", () => {
  function layeredDoc(): LayoutDoc {
    return createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a1",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              {
                kind: "pipe",
                id: "alpha",
                flowAxis: "y",
                label: "Alpha",
                children: [{ kind: "pane", id: "a1", title: "A1" }],
              },
              {
                kind: "pipe",
                id: "beta",
                flowAxis: "y",
                label: "Beta",
                children: [{ kind: "pane", id: "b1", title: "B1" }],
              },
            ],
          },
        },
      ],
    });
  }

  test("buildSettingsPipeModel protects the layers tab (closeable:false, ungroupable:false)", () => {
    const model = buildSettingsPipeModel({
      tabs: [
        { id: "tabs", label: "tabs" },
        { id: "fields", label: "preferences" },
      ],
      label: "Settings",
      flow: "scroll",
      stripPosition: "bottom",
    });
    expect(model.pipe.id).toBe(SETTINGS_PIPE_ID);
    expect(model.pipe.ungroupable).toBe(false);
    expect(model.pipe.children).toEqual([
      `${SETTINGS_PANE_PREFIX}tabs`,
      `${SETTINGS_PANE_PREFIX}layers`,
      `${SETTINGS_PANE_PREFIX}fields`,
    ]);
    expect(model.panes.every((pane) => pane.closeable === false)).toBe(true);
  });

  test("unified mountLayerManager keeps pipe scope isolated from external layers", () => {
    const win = new FakeWindow();
    const doc = new FakeDocument(win);
    win.document = doc;
    const restore = installGlobals(win, doc);
    try {
      let current: LayoutDoc = createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a1",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              children: [
                {
                  kind: "pipe",
                  id: "alpha",
                  flowAxis: "y",
                  label: "Alpha",
                  children: [{ kind: "pane", id: "a1", title: "A1" }],
                },
                {
                  kind: "pipe",
                  id: "beta",
                  flowAxis: "y",
                  label: "Beta",
                  children: [{ kind: "pane", id: "b1", title: "B1" }],
                },
              ],
            },
          },
        ],
      });
      const slot = doc.createElement("div");
      doc.body.appendChild(slot);
      const tree = createLazyTreeState();
      const dataSource = createLayerManagerDataSource(() => current, {
        kind: "pipe",
        pipeId: "alpha",
      });
      const commands: LayoutCommand[] = [];
      mountLayerManager(slot as unknown as HTMLElement, {
        dataSource,
        variant: "settings",
        t,
        getDoc: () => current,
        settings: {
          pipeId: "alpha",
          adapter: {
            tree,
            getShowHidden: () => false,
            setShowHidden: () => undefined,
          },
          onCommands: (batch) => {
            for (const command of batch) {
              commands.push(command);
              current = applyCommand(current, command);
            }
          },
        },
      });
      const initialIds = slot
        .querySelectorAll<FakeElement>("[data-settings-layers-id]")
        .map((row) => row.dataset.settingsLayersId);
      expect(initialIds).toContain("a1");
      expect(initialIds).not.toContain("b1");
      expect(initialIds).not.toContain("beta");

      fireElement(
        slot.querySelector<FakeElement>("[data-settings-layers-add-stack]")!,
        "click",
      );
      const alphaStack = (current.nodes.alpha as Pipe).children.find(
        (id) => current.nodes[id]?.kind === "stack",
      )!;
      expect(alphaStack).toBeTruthy();
      expect(
        (current.nodes.beta as Pipe).children.some(
          (id) => current.nodes[id]?.kind === "stack",
        ),
      ).toBe(false);
      expect(commands.every((command) => command.type === "insertStack")).toBe(true);

      fireElement(
        slot.querySelector<FakeElement>(
          '[data-settings-layers-action="attachStack"][data-settings-layers-target="a1"]',
        )!,
        "click",
      );
      const a1 = current.nodes.a1;
      expect(a1?.kind === "pane" && typeof a1.stackId === "string").toBe(true);
      // Scoped source rejects external targets outright.
      expect(
        dataSource.planAction({ type: "removeStack", stackId: alphaStack }),
      ).not.toBeNull();
    } finally {
      restore();
    }
  });

  test("layers tab renders on root & nested pipes and mutates only the owning pipe subtree", async () => {
    const env = mountInEnv(layeredDoc());
    try {
      env.handle.overlays.openPipeSettings("root");
      env.handle.layout.update(env.getDoc());
      let panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      expect(panel).not.toBeNull();
      const tabs = panel
        .querySelectorAll<FakeElement>("[data-settings-embed-tab]")
        .map((item) => item.dataset.settingsEmbedTab);
      expect(tabs.slice(0, 3)).toEqual(["tabs", "layers", "fields"]);
      const layersPane = panel.querySelector<FakeElement>(
        '[data-settings-panel="layers"]',
      )!;
      expect(layersPane.dataset.closeable).toBe("false");
      expect(layersPane.dataset.protected).toBe("true");
      expect(layersPane.querySelector<FakeElement>("[data-settings-layers-empty]")).not.toBeNull();
      expect(layersPane.querySelector<FakeElement>("[data-settings-layers-search]")).not.toBeNull();
      expect(layersPane.querySelector<FakeElement>("[data-settings-layers-show-hidden]")).not.toBeNull();

      // Add a stack inside the root pipe.
      fireElement(layersPane.querySelector<FakeElement>("[data-settings-layers-add-stack]")!, "click");
      await flushTimers(5);
      let doc = env.getDoc();
      const rootPipe = doc.nodes.root as Pipe;
      const addedStackId = rootPipe.children.find(
        (id) => doc.nodes[id]?.kind === "stack",
      )!;
      expect(addedStackId).toBeTruthy();
      expect(doc.nodes[addedStackId]?.kind).toBe("stack");

      // Add two items to the new stack.
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      let layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(
        layersPaneNow.querySelector<FakeElement>(
          `[data-settings-layers-action="addItem"][data-settings-layers-target="${addedStackId}"]`,
        )!,
        "click",
      );
      await flushTimers(5);
      doc = env.getDoc();
      let stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items).toHaveLength(1);
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(
        layersPaneNow.querySelector<FakeElement>(
          `[data-settings-layers-action="addItem"][data-settings-layers-target="${addedStackId}"]`,
        )!,
        "click",
      );
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items).toHaveLength(2);
      const firstItemId = stack.items[0]!.id;
      const secondItemId = stack.items[1]!.id;

      // Toggle visible / lock / follow / opacity on the first item.
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      const findItemButton = (action: string, itemId: string): FakeElement =>
        layersPaneNow.querySelector<FakeElement>(
          `[data-settings-layers-action="${action}"][data-settings-layers-stack="${addedStackId}"][data-settings-layers-item="${itemId}"]`,
        )!;
      fireElement(findItemButton("toggleVisible", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items[0]!.visible).toBe(false);

      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(findItemButton("toggleLock", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items[0]!.pointerEvents).toBe("none");

      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(findItemButton("toggleFollow", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items[0]!.follow).toBe(false);

      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(findItemButton("opacityDown", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items[0]!.opacity).toBeCloseTo(0.9, 5);

      // Reorder: move the first (bottom) item up toward the top (higher index).
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(findItemButton("moveUp", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items.map((item) => item.id)).toEqual([secondItemId, firstItemId]);

      // Remove the first item and then the stack.
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(findItemButton("removeItem", firstItemId), "click");
      await flushTimers(5);
      doc = env.getDoc();
      stack = doc.nodes[addedStackId] as StackNode;
      expect(stack.items.map((item) => item.id)).toEqual([secondItemId]);
      expect(doc.nodes[firstItemId]).toBeUndefined();

      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(
        layersPaneNow.querySelector<FakeElement>(
          `[data-settings-layers-action="removeStack"][data-settings-layers-target="${addedStackId}"]`,
        )!,
        "click",
      );
      await flushTimers(5);
      doc = env.getDoc();
      expect(doc.nodes[addedStackId]).toBeUndefined();

      // Nested pipe has its own layers tab and creates stacks strictly inside itself.
      env.handle.overlays.openPipeSettings("alpha");
      env.handle.layout.update(env.getDoc());
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      expect(
        panel.querySelector<FakeElement>('[data-settings-embed-tab="layers"]'),
      ).not.toBeNull();
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      fireElement(layersPaneNow.querySelector<FakeElement>("[data-settings-layers-add-stack]")!, "click");
      await flushTimers(5);
      doc = env.getDoc();
      const alphaStackId = (doc.nodes.alpha as Pipe).children.find(
        (id) => doc.nodes[id]?.kind === "stack",
      )!;
      expect(alphaStackId).toBeTruthy();
      expect((doc.nodes.beta as Pipe).children.some((id) => doc.nodes[id]?.kind === "stack")).toBe(
        false,
      );
      expect((doc.nodes.root as Pipe).children).not.toContain(alphaStackId);

      // Attach an overlay stack to a pane inside the nested pipe.
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      layersPaneNow = panel.querySelector<FakeElement>('[data-settings-panel="layers"]')!;
      const attachOverlay = layersPaneNow.querySelector<FakeElement>(
        '[data-settings-layers-action="attachStack"][data-settings-layers-target="a1"]',
      );
      expect(attachOverlay).not.toBeNull();
      fireElement(attachOverlay!, "click");
      await flushTimers(5);
      doc = env.getDoc();
      const a1Node = doc.nodes.a1;
      expect(a1Node?.kind).toBe("pane");
      const overlayStackId = a1Node?.kind === "pane" ? a1Node.stackId : undefined;
      expect(overlayStackId).toBeTruthy();
      expect(doc.nodes[overlayStackId!]?.kind).toBe("stack");

      // Overlay stack attach on pane & scoped model only exposes the subtree.
      const state = new PipeSettingsState();
      const tree = state.layersTreeFor("alpha");
      const model = collectSettingsLayersModel(doc, "alpha", tree, false, undefined);
      const ids = new Set(model.rows.map((row) => row.id));
      expect(ids.has("a1")).toBe(true);
      expect(ids.has("b1")).toBe(false);
      expect(ids.has("beta")).toBe(false);
      const plan = planAddStackItem(doc, alphaStackId, t);
      expect(plan).not.toBeNull();
      expect(plan!.command.type).toBe("insertStackItem");
    } finally {
      env.handle.destroy();
      env.restore();
    }
  });
});

describe("Phase C settings LayoutDoc mount", () => {
  test("DOM settings panel mounts a real protected buildSettingsLayoutDoc LayoutDoc", async () => {
    const env = mountInEnv(
      createLayout({
        layers: [
          {
            id: "L",
            activePaneId: "a",
            root: {
              kind: "pipe",
              id: "root",
              flowAxis: "x",
              label: "Root",
              children: [
                { kind: "pane", id: "a", title: "A" },
                {
                  kind: "pipe",
                  id: "child",
                  flowAxis: "y",
                  label: "Child",
                  children: [{ kind: "pane", id: "b", title: "B" }],
                },
              ],
            },
          },
        ],
      }),
    );
    try {
      const docBefore = JSON.stringify(env.getDoc());
      env.handle.overlays.openPipeSettings("root", "fields");
      await flushTimers(5);
      const panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      expect(panel).toBeTruthy();
      const settingsPipe = panel.querySelector<FakeElement>(".nl-pipe-settings-pipe")!;
      expect(settingsPipe).toBeTruthy();
      expect(settingsPipe.getAttribute("data-node-id")).toBe("_settings");
      expect(settingsPipe.getAttribute("data-ungroupable")).toBe("false");
      expect(settingsPipe.classList.contains("is-non-ungroupable")).toBe(true);
      expect(settingsPipe.getAttribute("data-settings-embed")).toBe("pipe");
      expect(settingsPipe.getAttribute("data-protected")).toBe("true");
      // The real mount adds protected pane classes/data and omits close chrome.
      const panes = panel.querySelectorAll<FakeElement>(".nl-settings-pane");
      expect(panes.length).toBeGreaterThanOrEqual(3);
      for (const pane of panes) {
        expect(pane.dataset.protected).toBe("true");
        expect(pane.dataset.closeable).toBe("false");
        expect(pane.dataset.settingsPanel).toBeTruthy();
        expect(pane.querySelector(".nl-pane-close")).toBeNull();
        expect(pane.querySelector("[data-window-action]")).toBeNull();
      }
      expect(panel.querySelectorAll<FakeElement>(".nl-pane-close")).toEqual([]);
      expect(panel.querySelectorAll<FakeElement>(".nl-pipe-strip-add")).toEqual([]);
      expect(panel.querySelectorAll<FakeElement>(".nl-pipe-strip-label")).toEqual([]);
      const chips = panel.querySelectorAll<FakeElement>("[data-settings-embed-tab]");
      expect(chips.map((chip) => chip.dataset.settingsEmbedTab)).toEqual([
        "tabs",
        "layers",
        "fields",
      ]);
      const splitters = panel.querySelectorAll<FakeElement>(".nl-settings-splitter");
      expect(splitters).toHaveLength(3);
      expect(splitters.every((splitter) => splitter.classList.contains("nl-splitter"))).toBe(true);
      // Switching a settings tab only touches the ephemeral settings LayoutDoc.
      fireElement(panel.querySelector<FakeElement>('[data-settings-embed-tab="fields"]')!, "click");
      await flushTimers(5);
      expect(JSON.stringify(env.getDoc())).toBe(docBefore);
      expect(
        panel.querySelector<FakeElement>('.nl-settings-pane[data-settings-panel="fields"]')!
          .classList.contains("is-settings-focus"),
      ).toBe(true);
      // The real settings LayoutDoc splitter resize keeps the outer doc intact.
      const splitter = panel.querySelector<FakeElement>(
        '.nl-settings-splitter[data-settings-splitter="tabs"]',
      )!;
      fireElement(splitter, "keydown", { key: "ArrowDown" });
      await flushTimers(5);
      expect(JSON.stringify(env.getDoc())).toBe(docBefore);
    } finally {
      env.handle.destroy();
      env.restore();
    }
  });
});

describe("Phase 2 lazy pagination and cancellable async tree search", () => {
  test("collectLazyTreePage paginates 700 rows lazily and grows with Load more", () => {
    const doc = treeDoc(700);
    const state = createLazyTreeState();
    expect(state.pageLimit).toBe(DEFAULT_TREE_PAGE_SIZE);
    const first = collectLazyTreePage(doc, { kind: "pipe-tabs", pipeId: "root" }, state);
    expect(first.rows).toHaveLength(DEFAULT_TREE_PAGE_SIZE);
    expect(first.hasMore).toBe(true);
    expect(state.initialized).toBe(true);
    growLazyTreePage(state);
    expect(state.pageLimit).toBe(DEFAULT_TREE_PAGE_SIZE * 2);
    const second = collectLazyTreePage(doc, { kind: "pipe-tabs", pipeId: "root" }, state);
    expect(second.rows).toHaveLength(DEFAULT_TREE_PAGE_SIZE * 2);
    expect(second.rows[0]!.id).toBe("p0");
    expect(second.rows.at(-1)!.id).toBe(`p${DEFAULT_TREE_PAGE_SIZE * 2 - 1}`);
    expect(second.hasMore).toBe(true);
  });

  test("createAsyncTreeSearcher aborts stale queries and caps results early", async () => {
    const doc = treeDoc(700);
    const results: Array<{ matches: number; visited: number; truncated: boolean; labels: string[] }> = [];
    const searcher = createAsyncTreeSearcher({
      getDoc: () => doc,
      scope: { kind: "pipe-tabs", pipeId: "root" },
      limit: 5,
      chunkSize: 32,
      yieldToHost: () => Promise.resolve(),
      onResult: (result) => {
        results.push({
          matches: result.matches.length,
          visited: result.visited,
          truncated: result.truncated,
          labels: result.matches.map((row) => row.label),
        });
      },
    });
    searcher.search("match");
    searcher.search("other");
    expect(searcher.pending).toBe(true);
    for (let i = 0; i < 200 && results.length === 0; i += 1) {
      await Promise.resolve();
    }
    expect(results).toHaveLength(1);
    expect(results[0]!.matches).toBe(5);
    expect(results[0]!.truncated).toBe(true);
    expect(results[0]!.labels.every((label) => label.startsWith("Other"))).toBe(true);
    expect(results[0]!.visited).toBeLessThan(200);

    // Cancel drops an in-flight result and clears pending.
    const cancelled: number[] = [];
    const secondSearcher = createAsyncTreeSearcher({
      getDoc: () => doc,
      scope: { kind: "pipe-tabs", pipeId: "root" },
      limit: 5,
      chunkSize: 16,
      yieldToHost: () => Promise.resolve(),
      onResult: () => cancelled.push(1),
    });
    secondSearcher.search("match");
    secondSearcher.cancel();
    await Promise.resolve();
    await Promise.resolve();
    expect(cancelled).toEqual([]);
    expect(secondSearcher.pending).toBe(false);
  });
});

describe("Phase 2 settings tabs tree pagination and search UI", () => {
  test("renders Load more and search box, grows rows, and shows async search matches", async () => {
    const env = mountInEnv(treeDoc(100));
    try {
      env.handle.overlays.openPipeSettings("root");
      env.handle.layout.update(env.getDoc());
      let panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      let tabsPane = panel.querySelector<FakeElement>('[data-settings-panel="tabs"]')!;
      expect(tabsPane.querySelector<FakeElement>("[data-settings-tree-search]")).not.toBeNull();
      expect(
        tabsPane.querySelectorAll<FakeElement>(".nl-pipe-settings-tree-row").length,
      ).toBe(DEFAULT_TREE_PAGE_SIZE);
      const more = tabsPane.querySelector<FakeElement>("[data-settings-tree-more]");
      expect(more).not.toBeNull();
      fireElement(more!, "click");
      await flushTimers(5);
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      tabsPane = panel.querySelector<FakeElement>('[data-settings-panel="tabs"]')!;
      expect(
        tabsPane.querySelectorAll<FakeElement>(".nl-pipe-settings-tree-row").length,
      ).toBe(100);
      expect(tabsPane.querySelector<FakeElement>("[data-settings-tree-more]")).toBeNull();

      const search = tabsPane.querySelector<FakeElement>("[data-settings-tree-search]")!;
      search.value = "match item 10";
      fireElement(search, "input");
      await flushTimers(20);
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      tabsPane = panel.querySelector<FakeElement>('[data-settings-panel="tabs"]')!;
      const results = tabsPane.querySelectorAll<FakeElement>("[data-settings-search-result]");
      expect(results).toHaveLength(1);
      expect(results[0]!.querySelector<FakeElement>(".nl-pipe-settings-name")?.textContent).toBe(
        "Match item 10",
      );

      // Clearing the search returns to the paginated tree.
      const clearedSearch = tabsPane.querySelector<FakeElement>("[data-settings-tree-search]")!;
      clearedSearch.value = "";
      fireElement(clearedSearch, "input");
      await flushTimers(5);
      panel = env.env.root.querySelector<FakeElement>(".nl-pipe-settings")!;
      tabsPane = panel.querySelector<FakeElement>('[data-settings-panel="tabs"]')!;
      expect(tabsPane.querySelectorAll<FakeElement>("[data-settings-search-result]")).toHaveLength(0);
      expect(
        tabsPane.querySelectorAll<FakeElement>(".nl-pipe-settings-tree-row").length,
      ).toBe(100);
    } finally {
      env.handle.destroy();
      env.restore();
    }
  });
});

describe("Phase 2 in-pane resize crosshair", () => {
  test("crosshair updates width/height live during resize and header-tail stays empty", async () => {
    const doc = createLayout({
      layers: [
        {
          id: "L",
          activePaneId: "a",
          root: {
            kind: "pipe",
            id: "root",
            flowAxis: "x",
            children: [
              { kind: "pane", id: "a", title: "A", size: 300 },
              { kind: "pane", id: "b", title: "B", size: 500 },
            ],
          },
        },
      ],
    });
    const env = mountInEnv(doc);
    try {
      const paneEl = env.handle.dom.getPaneElement("a") as unknown as FakeElement;
      expect(paneEl).not.toBeNull();
      const crosshair = paneEl.querySelector<FakeElement>(".nl-pane-resize-crosshair")!;
      expect(crosshair).not.toBeNull();
      expect(crosshair.getAttribute("data-nl-part")).toBe("resize-crosshair");
      expect(crosshair.getAttribute("aria-hidden")).toBe("true");
      const widthDim = crosshair.querySelector<FakeElement>('[data-resize-dim="width"]')!;
      const heightDim = crosshair.querySelector<FakeElement>('[data-resize-dim="height"]')!;
      expect(widthDim).not.toBeNull();
      expect(heightDim).not.toBeNull();
      const tail = paneEl.querySelector<FakeElement>(".nl-pane-header-tail")!;
      expect(tail).not.toBeNull();
      expect(tail.textContent).toBe("");

      const widthBefore = widthDim.textContent;
      const heightBefore = heightDim.textContent;
      expect(widthBefore).toMatch(/^\d+px$/);
      expect(heightBefore).toMatch(/^\d+px$/);
      expect(crosshair.getAttribute("data-resize-width")).toBe(widthBefore);
      expect(crosshair.getAttribute("data-resize-height")).toBe(heightBefore);

      const splitter = env.env.root.querySelector<FakeElement>('.nl-splitter[data-node-id="a"]')!;
      expect(splitter).not.toBeNull();
      fireElement(splitter, "pointerdown", pointerProps({ clientX: 300, clientY: 100 }));
      expect(env.env.root.classList.contains("is-resizing")).toBe(false);
      fireWindow(env.env, "pointermove", pointerProps({ clientX: 360, clientY: 100 }));
      expect(env.env.root.classList.contains("is-resizing")).toBe(true);
      await flushTimers(20);
      expect(widthDim.textContent).not.toBe(widthBefore);
      expect(widthDim.textContent).toBe(`${Number.parseInt(widthBefore, 10) + 60}px`);
      expect(crosshair.getAttribute("data-resize-width")).toBe(widthDim.textContent);
      expect(heightDim.textContent).toBe(heightBefore);
      expect(tail.textContent).toBe("");
      fireWindow(env.env, "pointerup", pointerProps({ clientX: 360, clientY: 100 }));
      expect(env.env.root.classList.contains("is-resizing")).toBe(false);

      // CSS hides the crosshair in document/print projections and keeps the header tail out of resizing.
      expect(LAYOUT_STYLES).toContain(".nl-pane-resize-crosshair");
      expect(LAYOUT_STYLES).toContain(".nl-root.is-resizing .nl-pane-resize-crosshair");
      expect(LAYOUT_STYLES).toContain(".nl-resize-crosshair-center");
      expect(LAYOUT_STYLES).not.toContain(".nl-root.is-resizing .nl-pane-header-tail");
    } finally {
      env.handle.destroy();
      env.restore();
    }
  });
});
