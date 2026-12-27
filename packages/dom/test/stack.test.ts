import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createLayout,
  type LayoutDoc,
  type LayoutNode,
} from "@niri-layout/core";
import { mountLayout } from "../src/mount.ts";
import { LAYOUT_STYLES } from "../src/styles.ts";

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
  dispatchEvent(event: { type: string }): boolean {
    const set = this.listeners.get(event.type);
    if (!set) return true;
    for (const listener of [...set]) {
      if (typeof listener === "function") listener(event as Event);
      else listener.handleEvent(event as Event);
    }
    return true;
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

  focus(): void {}
  blur(): void {}
}

class FakeHTMLElement extends FakeElement {}

class FakeWindow {
  listeners = new Map<string, Set<Listener>>();
  innerWidth = 1000;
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

function installFakeDom(): {
  win: FakeWindow;
  doc: FakeDocument;
  container: FakeElement;
  restore: () => void;
} {
  const win = new FakeWindow();
  const doc = new FakeDocument(win);
  win.document = doc;
  const g = globalThis as Record<string, unknown>;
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

  const container = doc.createElement("div");
  container.clientWidth = 1000;
  container.clientHeight = 600;
  doc.body.appendChild(container);

  return {
    win,
    doc,
    container,
    restore: () => {
      g.Element = previous.Element;
      g.HTMLElement = previous.HTMLElement;
      g.getComputedStyle = previous.getComputedStyle;
      g.requestAnimationFrame = previous.requestAnimationFrame;
      g.cancelAnimationFrame = previous.cancelAnimationFrame;
      g.document = previous.document;
      g.window = previous.window;
    },
  };
}

describe("DOM StackNode rendering & nested scroll-following", () => {
  test("top-level Layer Group renders .nl-stack/.nl-stack-item, preserves hidden DOM, handles pointer-through/window and pins follow:false on camera pan", () => {
    const env = installFakeDom();
    try {
      let layoutDoc = createLayout({
        activeLayerId: "base",
        layers: [
          {
            id: "base",
            name: "Base",
            world: { x: 0, y: 0 },
            root: {
              kind: "pipe",
              id: "r-base",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p-base", title: "Base Pane" }],
            },
          },
          {
            id: "hud",
            name: "Pinned HUD",
            follow: false,
            world: { x: 24, y: 16 },
            window: { width: 260, height: 140 },
            root: {
              kind: "pipe",
              id: "r-hud",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p-hud", title: "HUD Pane" }],
            },
          },
          {
            id: "ghost",
            name: "Ghost",
            pointerEvents: "none",
            opacity: 0.5,
            root: {
              kind: "pipe",
              id: "r-ghost",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p-ghost", title: "Ghost Pane" }],
            },
          },
        ],
      });

      layoutDoc = applyCommand(layoutDoc, {
        type: "group-layers",
        layerIds: ["base", "hud", "ghost"],
        groupLayerId: "group-1",
        stackId: "stack-1",
        name: "Scene",
      });
      // Give the group layer a world offset to test camera - groupWorld math.
      layoutDoc = applyCommand(layoutDoc, {
        type: "set-layer-world",
        layerId: "group-1",
        world: { x: 50, y: 30 },
      });

      const handle = mountLayout(env.container as unknown as HTMLElement, {
        doc: layoutDoc,
        appearance: { injectStyles: false },
        geometry: {
          measure: false,
          autoResize: false,
          options: { viewportWidth: 1000, viewportHeight: 600 },
        },
        interaction: false,
      });

      const stackEl = handle.dom.getNodeElement("stack-1") as unknown as FakeElement;
      expect(stackEl).toBeTruthy();
      expect(stackEl.classList.contains("nl-stack")).toBe(true);
      expect(stackEl.getAttribute("data-nl-part")).toBe("stack");
      expect(stackEl.dataset.stackOverlay).toBeUndefined();

      const items = stackEl.querySelectorAll<FakeElement>(".nl-stack-item");
      expect(items.map((el) => el.dataset.stackItemId)).toEqual(["base", "hud", "ghost"]);

      const [baseItem, hudItem, ghostItem] = items as [FakeElement, FakeElement, FakeElement];
      expect(baseItem.dataset.stackFollow).toBe("true");
      expect(baseItem.style.zIndex).toBe("2");
      expect(baseItem.style.opacity).toBe("1");
      expect(baseItem.dataset.layerPointerEvents).toBe("auto");
      expect(baseItem.inert).toBe(false);
      expect(baseItem.getAttribute("aria-hidden")).toBe("false");

      expect(hudItem.dataset.stackFollow).toBe("false");
      expect(hudItem.classList.contains("is-window")).toBe(true);
      expect(hudItem.dataset.layerWindow).toBe("true");
      expect(hudItem.dataset.windowState).toBe("normal");
      expect(hudItem.style.left).toBe("24px");
      expect(hudItem.style.top).toBe("16px");
      expect(hudItem.style.width).toBe("260px");
      expect(hudItem.style.height).toBe("140px");
      // Initial camera is (0, 0), group world is (50, 30) -> counter-offset (-50, -30).
      expect(hudItem.style.transform).toBe("translate3d(-50px, -30px, 0)");

      expect(ghostItem.dataset.layerPointerEvents).toBe("none");
      expect(ghostItem.style.opacity).toBe("0.5");
      expect(ghostItem.inert).toBe(true);
      expect(ghostItem.getAttribute("aria-hidden")).toBe("true");

      // Pan the canvas camera: follow:false item counter-offsets to stay pinned; follow:true does not.
      handle.controls.setCamera({ x: 200, y: 110 });
      expect(hudItem.style.transform).toBe("translate3d(150px, 80px, 0)");
      expect(baseItem.style.transform).toBe("");

      // Hide base item: its DOM stays mounted with hidden classes & inert, never unmounted!
      const basePaneBefore = handle.dom.getPaneElement("p-base");
      const hiddenDoc = applyCommand(layoutDoc, {
        type: "set-stack-item",
        stackId: "stack-1",
        itemId: "base",
        patch: { visible: false },
      });
      handle.layout.update(hiddenDoc);
      expect(handle.dom.getPaneElement("p-base")).toBe(basePaneBefore);
      expect(baseItem.classList.contains("is-layer-hidden")).toBe(true);
      expect(baseItem.dataset.layerHidden).toBe("true");
      expect(baseItem.inert).toBe(true);
      expect(baseItem.getAttribute("aria-hidden")).toBe("true");

      // Minimize window item: stays mounted with is-layer-minimized + inert.
      const minimizedDoc = applyCommand(hiddenDoc, {
        type: "set-stack-item",
        stackId: "stack-1",
        itemId: "hud",
        patch: { window: { width: 260, height: 140, state: "minimized" } },
      });
      handle.layout.update(minimizedDoc);
      expect(hudItem.classList.contains("is-layer-minimized")).toBe(true);
      expect(hudItem.dataset.layerMinimized).toBe("true");
      expect(hudItem.dataset.windowState).toBe("minimized");
      expect(hudItem.inert).toBe(true);

      // Reorder items in stack: DOM elements are reordered in-place without recreating.
      const reorderedDoc = applyCommand(minimizedDoc, {
        type: "move-stack-item",
        stackId: "stack-1",
        itemId: "base",
        index: 2,
      });
      handle.layout.update(reorderedDoc);
      const afterOrder = stackEl.querySelectorAll<FakeElement>(".nl-stack-item");
      expect(afterOrder.map((el) => el.dataset.stackItemId)).toEqual(["hud", "ghost", "base"]);
      expect(afterOrder[2]).toBe(baseItem);

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("nested StackNode inside scrollable Pipe and Pane.stackId overlay track follow:true vs follow:false on ancestor scroll", () => {
    const env = installFakeDom();
    try {
      const nodes: Record<string, LayoutNode> = {
        "root-pipe": {
          kind: "pipe",
          id: "root-pipe",
          flowAxis: "x",
          label: "niri",
          children: ["host-pane", "nested-stack", "tail-pane"],
        },
        "host-pane": {
          kind: "pane",
          id: "host-pane",
          title: "Host Pane",
          size: 500,
          stackId: "pane-overlay",
        },
        "pane-overlay": {
          kind: "stack",
          id: "pane-overlay",
          items: [
            {
              id: "ov-scroll",
              nodeId: "p-ov-scroll",
              follow: true,
              world: { x: 10, y: 12 },
              window: { width: 120, height: 60 },
            },
            {
              id: "ov-pin",
              nodeId: "p-ov-pin",
              follow: false,
              world: { x: 16, y: 8 },
              window: { width: 140, height: 50 },
            },
          ],
        },
        "p-ov-scroll": { kind: "pane", id: "p-ov-scroll", title: "Scrolling Badge" },
        "p-ov-pin": { kind: "pane", id: "p-ov-pin", title: "Pinned HUD" },
        "nested-stack": {
          kind: "stack",
          id: "nested-stack",
          size: 600,
          items: [
            {
              id: "ns-follow",
              nodeId: "p-ns-follow",
              follow: true,
              world: { x: 20, y: 10 },
              window: { width: 180, height: 100 },
            },
            {
              id: "ns-pin",
              nodeId: "p-ns-pin",
              follow: false,
              world: { x: 12, y: 14 },
              window: { width: 180, height: 100 },
            },
          ],
        },
        "p-ns-follow": { kind: "pane", id: "p-ns-follow", title: "Follows Pipe" },
        "p-ns-pin": { kind: "pane", id: "p-ns-pin", title: "Pinned In Pipe" },
        "tail-pane": { kind: "pane", id: "tail-pane", title: "Tail", size: 600 },
      };

      const doc: LayoutDoc = {
        version: "0.1.0",
        layers: [{ id: "main", rootId: "root-pipe", activePaneId: "host-pane" }],
        nodes,
        activeLayerId: "main",
      };

      const handle = mountLayout(env.container as unknown as HTMLElement, {
        doc,
        appearance: { injectStyles: false },
        geometry: {
          measure: false,
          autoResize: false,
          options: { viewportWidth: 1000, viewportHeight: 600 },
        },
        interaction: false,
      });

      // 1) Pane overlay stack is mounted inside .nl-pane-body with data-stack-overlay="true".
      const hostPaneParts = handle.dom.getPaneParts("host-pane")!;
      const paneBody = hostPaneParts.body as unknown as FakeElement;
      const overlayEl = handle.dom.getNodeElement("pane-overlay") as unknown as FakeElement;
      expect(overlayEl.parentElement).toBe(paneBody);
      expect(overlayEl.dataset.stackOverlay).toBe("true");

      const ovScrollEl = overlayEl.querySelector<FakeElement>('[data-stack-item-id="ov-scroll"]')!;
      const ovPinEl = overlayEl.querySelector<FakeElement>('[data-stack-item-id="ov-pin"]')!;
      expect(ovScrollEl.style.left).toBe("10px");
      expect(ovScrollEl.style.top).toBe("12px");
      expect(ovScrollEl.style.transform).toBe("");
      expect(ovPinEl.style.left).toBe("16px");
      expect(ovPinEl.style.top).toBe("8px");
      expect(ovPinEl.style.transform).toBe("translate3d(0px, 0px, 0)");

      // Scroll the pane body: follow:false counter-offsets; follow:true keeps relative coords.
      paneBody.scrollLeft = 45;
      paneBody.scrollTop = 120;
      paneBody.dispatchEvent({ type: "scroll" });
      expect(ovScrollEl.style.transform).toBe("");
      expect(ovPinEl.style.transform).toBe("translate3d(45px, 120px, 0)");

      // 2) StackNode inside scrollable Pipe: scroll .nl-pipe-body.
      const rootPipeParts = handle.dom.getPipeParts("root-pipe")!;
      const pipeBody = rootPipeParts.body as unknown as FakeElement;
      const nestedStackEl = handle.dom.getNodeElement("nested-stack") as unknown as FakeElement;
      expect(nestedStackEl.dataset.stackOverlay).toBeUndefined();

      const nsFollowEl = nestedStackEl.querySelector<FakeElement>('[data-stack-item-id="ns-follow"]')!;
      const nsPinEl = nestedStackEl.querySelector<FakeElement>('[data-stack-item-id="ns-pin"]')!;
      expect(nsFollowEl.style.left).toBe("20px");
      expect(nsFollowEl.style.top).toBe("10px");
      expect(nsPinEl.style.left).toBe("12px");
      expect(nsPinEl.style.top).toBe("14px");

      pipeBody.scrollLeft = 280;
      pipeBody.scrollTop = 0;
      pipeBody.dispatchEvent({ type: "scroll" });
      expect(nsFollowEl.style.transform).toBe("");
      expect(nsPinEl.style.transform).toBe("translate3d(280px, 0px, 0)");

      // Document presentation clears counter-offset transforms; returning to layout restores them.
      handle.controls.setPresentation("document");
      expect(ovPinEl.style.transform).toBe("");
      expect(nsPinEl.style.transform).toBe("");
      handle.controls.setPresentation("layout");
      expect(ovPinEl.style.transform).toBe("translate3d(45px, 120px, 0)");
      expect(nsPinEl.style.transform).toBe("translate3d(280px, 0px, 0)");

      // Switching follow back to true clears transform and removes unused scroll listener.
      const unpinnedDoc = applyCommand(doc, {
        type: "set-stack-item",
        stackId: "nested-stack",
        itemId: "ns-pin",
        patch: { follow: true },
      });
      handle.layout.update(unpinnedDoc);
      expect(nsPinEl.dataset.stackFollow).toBe("true");
      expect(nsPinEl.style.transform).toBe("");
      expect(pipeBody.listeners.get("scroll")?.size ?? 0).toBe(0);

      // Destroy removes remaining scroll listeners cleanly.
      expect(paneBody.listeners.get("scroll")?.size ?? 0).toBe(1);
      handle.destroy();
      expect(paneBody.listeners.get("scroll")?.size ?? 0).toBe(0);
    } finally {
      env.restore();
    }
  });

  test("nested Layer Group preserves rootStripPosition and camera-pins nested follow:false items", () => {
    const env = installFakeDom();
    try {
      let layoutDoc = createLayout({
        activeLayerId: "inner-a",
        layers: [
          {
            id: "inner-a",
            name: "Inner Pipe",
            world: { x: 10, y: 20 },
            root: {
              kind: "pipe",
              id: "r-inner-a",
              flowAxis: "x",
              stripPosition: "left",
              children: [{ kind: "pane", id: "p-inner-a", title: "Inner A" }],
            },
          },
          {
            id: "inner-hud",
            name: "Inner HUD",
            follow: false,
            world: { x: 15, y: 25 },
            window: { width: 200, height: 100 },
            root: {
              kind: "pipe",
              id: "r-inner-hud",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p-inner-hud", title: "Inner HUD" }],
            },
          },
          {
            id: "outer-bg",
            name: "Outer BG",
            root: {
              kind: "pipe",
              id: "r-outer-bg",
              flowAxis: "x",
              children: [{ kind: "pane", id: "p-outer-bg", title: "Outer BG" }],
            },
          },
        ],
      });

      layoutDoc = applyCommand(layoutDoc, {
        type: "group-layers",
        layerIds: ["inner-a", "inner-hud"],
        groupLayerId: "inner-group",
        stackId: "inner-stack",
        name: "Inner Group",
      });
      layoutDoc = applyCommand(layoutDoc, {
        type: "set-layer-world",
        layerId: "inner-group",
        world: { x: 30, y: 40 },
      });
      layoutDoc = applyCommand(layoutDoc, {
        type: "group-layers",
        layerIds: ["outer-bg", "inner-group"],
        groupLayerId: "outer-group",
        stackId: "outer-stack",
        name: "Outer Group",
      });
      layoutDoc = applyCommand(layoutDoc, {
        type: "set-layer-world",
        layerId: "outer-group",
        world: { x: 100, y: 50 },
      });

      const handle = mountLayout(env.container as unknown as HTMLElement, {
        doc: layoutDoc,
        appearance: { injectStyles: false },
        geometry: {
          measure: false,
          autoResize: false,
          options: { viewportWidth: 1000, viewportHeight: 600 },
        },
        interaction: false,
      });

      // rootStripPosition resolves recursively through nested StackNode groups to inner-a's "left".
      expect(env.container.dataset.rootStripPosition).toBe("left");

      // Nested camera-space StackNode follow:false item counter-offsets by camera - (outerWorld + innerWorld) = (0,0) - (130, 90).
      const innerStackEl = handle.dom.getNodeElement("inner-stack") as unknown as FakeElement;
      const innerHudEl = innerStackEl.querySelector<FakeElement>('[data-stack-item-id="inner-hud"]')!;
      expect(innerHudEl.style.transform).toBe("translate3d(-130px, -90px, 0)");

      // Pan camera -> nested follow:false item tracks camera cleanly.
      handle.controls.setCamera({ x: 300, y: 200 });
      expect(innerHudEl.style.transform).toBe("translate3d(170px, 110px, 0)");

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  test("stack CSS uses OKLCH/OKLab tokens only and includes overlay & document projection rules", () => {
    expect(LAYOUT_STYLES).toContain(".nl-root .nl-stack");
    expect(LAYOUT_STYLES).toContain('.nl-root .nl-stack[data-stack-overlay="true"]');
    expect(LAYOUT_STYLES).toContain(".nl-root .nl-stack-item");
    expect(LAYOUT_STYLES).toContain(".nl-root .nl-stack-item.is-layer-hidden");
    expect(LAYOUT_STYLES).toContain(".nl-root .nl-stack-item.is-layer-minimized");
    expect(LAYOUT_STYLES).toContain('.nl-root .nl-stack-item[data-layer-pointer-events="none"]');
    expect(LAYOUT_STYLES).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(LAYOUT_STYLES).not.toMatch(/\b(?:rgba?|hsla?|srgb)\(/i);
    expect(LAYOUT_STYLES).not.toMatch(/in srgb/i);
  });
});
