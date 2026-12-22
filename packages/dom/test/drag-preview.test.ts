import { describe, expect, test } from "bun:test";
import type { LayoutI18n } from "../src/i18n.ts";
import type { DragSourceInfo, InteractionHost } from "../src/dnd/types.ts";
import {
  applyDragPreviewDetach,
  buildDragPreview,
  createDragPreviewScene,
  createPointerDragPreview,
  presentNativeDragPreview,
  resolveDragPreviewSourceElement,
  snapshotDragPreviewTokens,
  stripCloneIdentity,
} from "../src/drag-preview.ts";

class FakeClassList {
  constructor(private owner: FakeElement) {}
  private names(): string[] {
    return this.owner.className.split(/\s+/).filter(Boolean);
  }
  add(...values: string[]): void {
    const set = new Set(this.names());
    for (const value of values) set.add(value);
    this.owner.className = [...set].join(" ");
  }
  remove(...values: string[]): void {
    const remove = new Set(values);
    this.owner.className = this.names().filter((name) => !remove.has(name)).join(" ");
  }
  toggle(name: string, force?: boolean): boolean {
    const next = force ?? !this.contains(name);
    if (next) this.add(name);
    else this.remove(name);
    return next;
  }
  contains(name: string): boolean {
    return this.names().includes(name);
  }
}

class FakeElement {
  className = "";
  readonly classList = new FakeClassList(this);
  readonly dataset: Record<string, string>;
  readonly style: Record<string, string> = {};
  textContent = "";
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  readonly attributes = new Map<string, string>();
  constructor(readonly tagName: string) {
    const attrKey = (prop: string): string =>
      `data-${prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_target, prop) => this.attributes.get(attrKey(String(prop))),
      set: (_target, prop, value) => {
        this.attributes.set(attrKey(String(prop)), String(value));
        return true;
      },
      deleteProperty: (_target, prop) => {
        this.attributes.delete(attrKey(String(prop)));
        return true;
      },
    });
  }

  get isConnected(): boolean {
    return this.tagName === "BODY" || Boolean(this.parent?.isConnected);
  }
  getAttribute(name: string): string | null {
    return this.attributes.has(name) ? this.attributes.get(name)! : null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove(): void {
    if (!this.parent) return;
    const index = this.parent.children.indexOf(this);
    if (index >= 0) this.parent.children.splice(index, 1);
    this.parent = null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    if (selector !== "*") return [];
    const result: FakeElement[] = [];
    const visit = (node: FakeElement): void => {
      for (const child of node.children) {
        result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  cloneNode(deep: boolean): FakeElement {
    const clone = new FakeElement(this.tagName);
    clone.className = this.className;
    clone.textContent = this.textContent;
    Object.assign(clone.style, this.style);
    for (const [name, value] of this.attributes) clone.attributes.set(name, value);
    if (deep) {
      for (const child of this.children) clone.appendChild(child.cloneNode(true));
    }
    return clone;
  }
  getBoundingClientRect(): {
    left: number;
    top: number;
    width: number;
    height: number;
    right: number;
    bottom: number;
  } {
    return this.rect ?? { left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150 };
  }
  rect: {
    left: number;
    top: number;
    width: number;
    height: number;
    right: number;
    bottom: number;
  } | null = null;
}

class FakeWindow {
  timers = new Map<number, () => void>();
  cleared: number[] = [];
  private nextId = 1;
  setTimeout(fn: () => void, _ms?: number): number {
    const id = this.nextId++;
    this.timers.set(id, fn);
    return id;
  }
  clearTimeout(id: number): void {
    this.cleared.push(id);
    this.timers.delete(id);
  }
  flushTimers(): void {
    for (const [id, fn] of [...this.timers]) {
      this.timers.delete(id);
      fn();
    }
  }
}

interface FakeDoc extends Document {
  fakeBody: FakeElement;
  fakeWindow: FakeWindow;
}

function fakeDocument(): FakeDoc {
  const win = new FakeWindow();
  const body = new FakeElement("BODY");
  const doc = {
    body,
    defaultView: win,
    createElement(tag: string) {
      return new FakeElement(tag.toUpperCase());
    },
  };
  return Object.assign(doc, { fakeBody: body, fakeWindow: win }) as unknown as FakeDoc;
}

const t = ((key: string) => {
  const map: Record<string, string> = {
    "dom.drop.popout": "pop out",
    "dom.drop.popoutKinds.pip": "PiP",
    "dom.drop.popoutKinds.window": "window",
    "dom.drop.popoutKinds.tab": "tab",
    "dom.drop.detachPane": "detach pane",
    "dom.drop.detachPipe": "detach pipe",
  };
  return map[key] ?? key;
}) as unknown as LayoutI18n["t"];

function sourceInfo(overrides: Partial<DragSourceInfo> = {}): DragSourceInfo {
  return {
    source: "pane",
    nodeId: "p1",
    isPipe: false,
    sourcePipeId: "pipe-1",
    label: "Pane One",
    ...overrides,
  };
}

function fakeHost(root: FakeElement, overrides: Partial<InteractionHost> = {}): InteractionHost {
  return {
    root,
    getNodeElement: () => null,
    getPaneElement: () => null,
    ...overrides,
  } as unknown as InteractionHost;
}

describe("shared drag preview builder", () => {
  test("builds a label ghost without positioning or appending it", () => {
    const doc = fakeDocument();
    const built = buildDragPreview({
      doc,
      sourceEl: null,
      label: "list · symbols",
      mode: "label",
      isPipe: false,
      nodeId: "p1",
      theme: "warm",
      density: "compact",
      splitters: "visible",
      pointerX: 180,
      pointerY: 90,
    });
    expect(built.mode).toBe("label");
    expect(built.element.className).toBe("nl-drag-ghost");
    expect(built.element.textContent).toBe("list · symbols");
    expect(built.element.dataset.theme).toBe("warm");
    expect(built.element.dataset.density).toBe("compact");
    expect(built.geometry.offsetX).toBe(24);
    expect(built.geometry.offsetY).toBe(16);
    expect(built.element.style.transform).toBeUndefined();
    expect(doc.fakeBody.children).toHaveLength(0);
  });

  test("builds an element ghost with stripped identity, tokens and clamped offsets", () => {
    const doc = fakeDocument();
    const source = new FakeElement("SECTION");
    source.className = "nl-pane is-active is-drag-source is-drop-target";
    source.dataset.nodeId = "p1";
    source.dataset.paneId = "p1";
    source.setAttribute("role", "region");
    source.setAttribute("tabindex", "0");
    source.rect = { left: 100, top: 50, width: 200, height: 100, right: 300, bottom: 150 };
    const child = new FakeElement("SPAN");
    child.dataset.nodeId = "p1";
    child.dataset.paneId = "p1";
    child.setAttribute("id", "inner");
    child.dataset.keep = "yes";
    source.appendChild(child);

    const scene = {
      doc,
      sourceEl: source as unknown as HTMLElement,
      label: "graph · call graph",
      mode: "element" as const,
      isPipe: false,
      nodeId: "p1",
      theme: "night",
      density: "touch",
      splitters: "visible",
      pointerX: 150,
      pointerY: 80,
    };
    const built = buildDragPreview(scene);
    expect(built.mode).toBe("element");
    expect(built.element.className).toBe("nl-drag-ghost is-element nl-root");
    expect(built.element.dataset.theme).toBe("night");
    expect(built.element.dataset.density).toBe("touch");
    expect(built.element.dataset.splitters).toBe("visible");
    expect(built.geometry).toMatchObject({
      offsetX: 50,
      offsetY: 30,
      width: 200,
      height: 100,
    });
    expect(built.element.style.transform).toBeUndefined();
    expect(doc.fakeBody.children).toHaveLength(0);

    const clone = built.element.children[0] as unknown as FakeElement;
    expect(clone.className).toBe("nl-pane");
    expect(clone.dataset.nodeId).toBeUndefined();
    expect(clone.dataset.paneId).toBeUndefined();
    expect(clone.getAttribute("role")).toBeNull();
    expect(clone.getAttribute("tabindex")).toBeNull();
    expect(clone.getAttribute("aria-hidden")).toBeNull();
    expect(clone.style.position).toBe("relative");
    expect(clone.style.width).toBe("200px");
    expect(clone.style.height).toBe("100px");
    const cloneChild = clone.children[0]!
    expect(cloneChild.dataset.nodeId).toBeUndefined();
    expect(cloneChild.dataset.paneId).toBeUndefined();
    expect(cloneChild.getAttribute("id")).toBeNull();
    expect(cloneChild.getAttribute("aria-hidden")).toBe("true");
    expect(cloneChild.dataset.keep).toBe("yes");
    // Source element keeps its own identity/classes.
    expect(source.dataset.nodeId).toBe("p1");
    expect(source.classList.contains("is-active")).toBe(true);

    const clamped = buildDragPreview({ ...scene, pointerX: -50, pointerY: 999 });
    expect(clamped.geometry.offsetX).toBe(0);
    expect(clamped.geometry.offsetY).toBe(100);
  });

  test("stripCloneIdentity removes layout ids but preserves unrelated attributes", () => {
    const root = new FakeElement("DIV");
    root.setAttribute("data-node-id", "n");
    root.setAttribute("data-layer-id", "l");
    const child = new FakeElement("DIV");
    child.setAttribute("data-pipe-id", "p");
    child.setAttribute("data-child-id", "c");
    child.setAttribute("data-keep", "yes");
    root.appendChild(child);
    stripCloneIdentity(root as unknown as HTMLElement);
    expect(root.getAttribute("data-node-id")).toBeNull();
    expect(root.getAttribute("aria-hidden")).toBe("true");
    expect(child.getAttribute("data-pipe-id")).toBeNull();
    expect(child.getAttribute("data-child-id")).toBeNull();
    expect(child.getAttribute("data-keep")).toBe("yes");
  });
});

describe("shared scene source, tokens and detach visuals", () => {
  test("resolves source elements with shared pane/module fallback priority", () => {
    const paneEl = new FakeElement("PANE");
    const nodeEl = new FakeElement("NODE");
    const grabEl = new FakeElement("GRAB");
    const host = fakeHost(new FakeElement("ROOT"), {
      getPaneElement: () => paneEl as unknown as HTMLElement,
      getNodeElement: () => nodeEl as unknown as HTMLElement,
    });
    expect(
      resolveDragPreviewSourceElement(
        host,
        sourceInfo({ source: "pane" }),
        grabEl as unknown as HTMLElement,
      ),
    ).toBe(paneEl as unknown as HTMLElement);
    expect(
      resolveDragPreviewSourceElement(
        host,
        sourceInfo({ source: "chip", isPipe: true }),
        grabEl as unknown as HTMLElement,
      ),
    ).toBe(nodeEl as unknown as HTMLElement);
    const noPane = fakeHost(new FakeElement("ROOT"), {
      getPaneElement: () => null,
      getNodeElement: () => nodeEl as unknown as HTMLElement,
    });
    expect(
      resolveDragPreviewSourceElement(
        noPane,
        sourceInfo({ source: "pane" }),
        grabEl as unknown as HTMLElement,
      ),
    ).toBe(nodeEl as unknown as HTMLElement);
    const none = fakeHost(new FakeElement("ROOT"));
    expect(
      resolveDragPreviewSourceElement(
        none,
        sourceInfo({ source: "label", isPipe: true }),
        grabEl as unknown as HTMLElement,
      ),
    ).toBe(grabEl as unknown as HTMLElement);
  });

  test("snapshots root tokens and builds a scene with source resolution", () => {
    const doc = fakeDocument();
    const root = new FakeElement("DIV");
    root.dataset.theme = "warm";
    root.dataset.density = "compact";
    root.dataset.splitters = "visible";
    expect(snapshotDragPreviewTokens(root as unknown as HTMLElement)).toEqual({
      theme: "warm",
      density: "compact",
      splitters: "visible",
    });
    const paneEl = new FakeElement("PANE");
    const host = fakeHost(root, {
      getPaneElement: () => paneEl as unknown as HTMLElement,
    });
    const scene = createDragPreviewScene({
      doc,
      host,
      source: sourceInfo({ nodeId: "pane-1" }),
      grabEl: new FakeElement("GRAB") as unknown as HTMLElement,
      mode: "element",
      pointerX: 12,
      pointerY: 34,
    });
    expect(scene).toMatchObject({
      doc,
      sourceEl: paneEl as unknown as HTMLElement,
      label: "Pane One",
      mode: "element",
      isPipe: false,
      nodeId: "pane-1",
      theme: "warm",
      density: "compact",
      splitters: "visible",
      pointerX: 12,
      pointerY: 34,
    });
  });

  test("applies detach class and localized label copy; element mode only toggles class", () => {
    const doc = fakeDocument();
    const label = buildDragPreview({
      doc,
      sourceEl: null,
      label: "Pane One",
      mode: "label",
      isPipe: false,
      nodeId: "p1",
    });
    applyDragPreviewDetach(label.element, { label: "Pane One", isPipe: false }, true, null, t);
    expect(label.element.classList.contains("is-detach")).toBe(true);
    expect(label.element.textContent).toBe("Pane One · detach pane");
    applyDragPreviewDetach(label.element, { label: "Pane One", isPipe: true }, true, "pip", t);
    expect(label.element.textContent).toBe("Pane One · pop out · PiP");
    applyDragPreviewDetach(label.element, { label: "Pane One", isPipe: true }, false, null, t);
    expect(label.element.classList.contains("is-detach")).toBe(false);
    expect(label.element.textContent).toBe("Pane One");

    const source = new FakeElement("SECTION");
    source.rect = { left: 0, top: 0, width: 100, height: 80, right: 100, bottom: 80 };
    const element = buildDragPreview({
      doc,
      sourceEl: source as unknown as HTMLElement,
      label: "Whole",
      mode: "element",
      isPipe: false,
      nodeId: "p1",
    });
    applyDragPreviewDetach(element.element, { label: "Whole", isPipe: false }, true, "window", t);
    expect(element.element.classList.contains("is-detach")).toBe(true);
    expect(element.element.textContent).toBe("");
  });
});

describe("drag preview presenters", () => {
  test("pointer presenter appends, follows cursor, updates detach and destroys idempotently", () => {
    const doc = fakeDocument();
    const handle = createPointerDragPreview(
      {
        doc,
        sourceEl: null,
        label: "Chip",
        mode: "label",
        isPipe: false,
        nodeId: "p1",
        pointerX: 100,
        pointerY: 80,
      },
      t,
    );
    expect(doc.fakeBody.children).toEqual([handle.element as unknown as FakeElement]);
    expect(handle.offsetX).toBe(24);
    expect(handle.offsetY).toBe(16);
    expect(handle.element.style.transform).toBe("translate3d(76px, 64px, 0)");
    handle.position(300, 200);
    expect(handle.element.style.transform).toBe("translate3d(276px, 184px, 0)");
    handle.setDetach(true, "pip");
    expect(handle.element.classList.contains("is-detach")).toBe(true);
    expect(handle.element.textContent).toBe("Chip · pop out · PiP");
    handle.destroy();
    handle.destroy();
    expect(doc.fakeBody.children).toHaveLength(0);
    handle.setDetach(true, null);
    expect(handle.element.classList.contains("is-detach")).toBe(true);
  });

  test("native presenter calls setDragImage at viewport origin and removes next task", () => {
    const doc = fakeDocument();
    const calls: Array<{ element: unknown; x: number; y: number }> = [];
    const dataTransfer = {
      setDragImage(element: unknown, x: number, y: number) {
        calls.push({ element, x, y });
      },
    } as unknown as DataTransfer;
    const handle = presentNativeDragPreview(
      {
        doc,
        sourceEl: null,
        label: "Pane One",
        mode: "label",
        isPipe: false,
        nodeId: "p1",
        theme: "day",
        density: "default",
        pointerX: 400,
        pointerY: 300,
      },
      dataTransfer,
    )!;
    expect(handle).not.toBeNull();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.element).toBe(handle.element);
    expect(calls[0]!.x).toBe(24);
    expect(calls[0]!.y).toBe(16);
    expect(handle.element.style.transform).toBe("translate3d(0px, 0px, 0)");
    expect(handle.element.isConnected).toBe(true);
    expect(doc.fakeBody.children).toEqual([handle.element as unknown as FakeElement]);
    expect(doc.fakeWindow.timers.size).toBe(1);
    // Must stay connected during the dragstart turn for browser snapshotting.
    expect(doc.fakeBody.children).toHaveLength(1);
    doc.fakeWindow.flushTimers();
    expect(doc.fakeBody.children).toHaveLength(0);
    handle.destroy();
    expect(doc.fakeBody.children).toHaveLength(0);
  });

  test("native presenter swallows setDragImage failures and immediate destroy clears timer", () => {
    const doc = fakeDocument();
    const throwing = {
      setDragImage() {
        throw new Error("synthetic DataTransfer");
      },
    } as unknown as DataTransfer;
    let handle: ReturnType<typeof presentNativeDragPreview> = null;
    expect(() => {
      handle = presentNativeDragPreview(
        {
          doc,
          sourceEl: null,
          label: "Broken",
          mode: "label",
          isPipe: false,
          nodeId: "p1",
        },
        throwing,
      );
    }).not.toThrow();
    expect(handle).not.toBeNull();
    expect(doc.fakeBody.children).toHaveLength(1);
    expect(doc.fakeWindow.timers.size).toBe(1);
    handle!.destroy();
    expect(doc.fakeBody.children).toHaveLength(0);
    expect(doc.fakeWindow.timers.size).toBe(0);
    expect(doc.fakeWindow.cleared).toHaveLength(1);
    // Running the cleared timer must not throw or affect anything.
    doc.fakeWindow.flushTimers();
    expect(doc.fakeBody.children).toHaveLength(0);
  });
});
