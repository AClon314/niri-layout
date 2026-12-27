import { describe, expect, test } from "bun:test";
import { renderHistoryPane } from "../src/extraPanes.ts";

class FakeElement {
  className = "";
  textContent = "";
  readonly dataset: Record<string, string> = {};
  readonly children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly listeners = new Map<string, Set<() => void>>();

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

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }
}

function withFakeDom(run: () => void): void {
  const g = globalThis as { document?: unknown; window?: unknown };
  const previousDocument = g.document;
  const previousWindow = g.window;
  const win = {
    listeners: new Map<string, Set<() => void>>(),
    addEventListener(type: string, listener: () => void): void {
      let set = win.listeners.get(type);
      if (!set) {
        set = new Set();
        win.listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: () => void): void {
      win.listeners.get(type)?.delete(listener);
    },
  };
  g.document = {
    createElement: (tag: string) => new FakeElement(tag),
  };
  g.window = win;
  try {
    run();
  } finally {
    if (previousDocument === undefined) delete g.document;
    else g.document = previousDocument;
    if (previousWindow === undefined) delete g.window;
    else g.window = previousWindow;
  }
}

describe("demo history pane chrome", () => {
  test("localizes the tag badge and omits the internal root-settings id", () => {
    withFakeDom(() => {
      const slot = new FakeElement("div");
      const env = {
        history: { canUndo: false, canRedo: false, entries: [], futureEntries: [] },
        describe: () => "edit",
        undo: () => undefined,
        redo: () => undefined,
        undoTo: () => undefined,
        t: (key: string, params?: Record<string, string | number>) => {
          if (key === "demo.historyPane.tag") return "历史";
          if (key === "demo.historyPane.count") {
            return `${params?.past} undo · ${params?.future} redo`;
          }
          return key;
        },
      };
      const cleanup = renderHistoryPane(
        "root-settings",
        slot as unknown as HTMLElement,
        env as never,
      );
      const root = slot.children[0]!;
      const head = root.children[0]!;
      const tag = head.children[0]!;
      const foot = root.children[3]!;
      const footRight = foot.children[1]!;
      expect(tag.textContent).toBe("历史");
      expect(footRight.textContent).toBe("");
      if (typeof cleanup === "function") cleanup();

      const otherSlot = new FakeElement("div");
      const otherCleanup = renderHistoryPane(
        "other",
        otherSlot as unknown as HTMLElement,
        { ...env, t: undefined } as never,
      );
      const otherRoot = otherSlot.children[0]!;
      expect(otherRoot.children[0]!.children[0]!.textContent).toBe("History");
      expect(otherRoot.children[3]!.children[1]!.textContent).toBe("other");
      if (typeof otherCleanup === "function") otherCleanup();
    });
  });
});
