import { describe, expect, test } from "bun:test";
import { createLayout } from "@niri-layout/core";
import { createI18n } from "@niri-layout/i18n";
import { createMemoryShellStateStore, type ShellHost } from "@niri-layout/shell";
import { mountShellPane, SHELL_STYLES } from "@niri-layout/dom/shell";

class FakeElement {
  className = "";
  id = "";
  textContent = "";
  hidden = false;
  disabled = false;
  value = "";
  type = "";
  title = "";
  placeholder = "";
  spellcheck = false;
  readonly dataset: Record<string, string> = {};
  readonly style = {
    removeProperty: () => {},
  };
  readonly attrs = new Map<string, string>();
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  ownerDocument: FakeDocument | null = null;

  constructor(readonly tagName: string) {}

  appendChild(child: FakeElement): FakeElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  replaceChildren(...nodes: FakeElement[]): void {
    this.children.length = 0;
    for (const node of nodes) this.appendChild(node);
  }

  remove(): void {
    if (!this.parentElement) return;
    const index = this.parentElement.children.indexOf(this);
    if (index >= 0) this.parentElement.children.splice(index, 1);
    this.parentElement = null;
  }

  contains(node: FakeElement | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((child) => child.contains(node));
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  focus(): void {}
}

interface FakeDocument {
  head: FakeElement;
  activeElement: FakeElement | null;
  createElement(tag: string): FakeElement;
  createTextNode(text: string): FakeElement;
  getElementById(id: string): FakeElement | null;
}

function withFakeDom(run: (doc: FakeDocument) => void): void {
  const g = globalThis as { document?: unknown };
  const previous = g.document;
  const head = new FakeElement("head");
  const doc: FakeDocument = {
    head,
    activeElement: null,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => {
      const node = new FakeElement("#text");
      node.textContent = text;
      return node;
    },
    getElementById: (id) => head.children.find((child) => child.id === id) ?? null,
  };
  g.document = doc;
  try {
    run(doc);
  } finally {
    if (previous === undefined) delete g.document;
    else g.document = previous;
  }
}

describe("@niri-layout/dom/shell", () => {
  test("exports OKLCH shell styles and mounts the textarea fallback", () => {
    expect(SHELL_STYLES).toContain("oklch(");
    expect(SHELL_STYLES).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    withFakeDom((doc) => {
      const host: ShellHost = {
        kinds: ["shell"],
        addPane: () => "p",
        addPipe: () => null,
        runAction: () => true,
        closeAll: () => {},
      };
      const slot = new FakeElement("div");
      slot.ownerDocument = doc;
      const store = createMemoryShellStateStore();
      const pane = createLayout({
        layers: [{
          id: "main",
          root: { kind: "pipe", id: "root", flowAxis: "x", children: [{ kind: "pane", id: "p", title: "JS" }] },
        }],
      }).nodes["p"]!;
      const cleanup = mountShellPane(slot as unknown as HTMLElement, {
        pane: pane as never,
        host,
        store,
        i18n: createI18n(),
      });
      const root = slot.children[0]!;
      expect(root.className).toBe("nl-shell");
      expect(root.dataset.pane).toBe("p");
      expect(store.get("p")?.runtime).toBe("browser");
      expect(doc.getElementById("nl-shell-styles")).not.toBeNull();
      cleanup();
      expect(slot.children).toHaveLength(0);
    });
  });
});
