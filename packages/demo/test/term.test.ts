import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  activeLayer,
  applyCommand,
  findNodePosition,
  getLayer,
  getNode,
  getPipe,
  neighborPane,
  resolvePipeTraits,
  type Pipe,
} from "@niri-layout/core";
import {
  createTermSession,
  parseTerminalInput,
  seedDoc,
  TERM_ACTION_KEYS,
  termGeometry,
  type TermSession,
} from "../src/term.ts";
import { DEFAULT_ACTION_KEYS, LAYOUT_KEYBINDINGS } from "../src/keymap.ts";

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");
}

function activePane(session: TermSession): string | null {
  return activeLayer(session.history.doc)?.activePaneId ?? null;
}

function type(session: TermSession, input: string): void {
  session.pressChunk(input);
}

describe("TUI terminal parser", () => {
  test("parses Alt, Alt+Shift, CSI arrows and multi-key chunks", () => {
    expect(parseTerminalInput("\u001bh")).toEqual(["Alt+H"]);
    expect(parseTerminalInput("\u001bH")).toEqual(["Alt+Shift+H"]);
    expect(parseTerminalInput("\u001b[1;4C")).toEqual(["Alt+Shift+ArrowRight"]);
    expect(parseTerminalInput("\u001b[1;7D")).toEqual(["Alt+Control+ArrowLeft"]);
    expect(parseTerminalInput("\u001b[D")).toEqual(["ArrowLeft"]);
    expect(parseTerminalInput("\u001b-\u001b+")).toEqual(["Alt+Minus", "Alt+Equal"]);
    expect(parseTerminalInput("?1\u0003")).toEqual(["?", "1", "Ctrl+C"]);
    expect(parseTerminalInput("\u001b")).toEqual(["Escape"]);
  });
});

describe("TUI / Web keymap parity", () => {
  test("shared layout and action bindings stay identical", () => {
    for (const [action, keys] of Object.entries(LAYOUT_KEYBINDINGS)) {
      expect(TERM_ACTION_KEYS[action]).toEqual([...keys]);
    }
    for (const action of [
      "add-pane",
      "add-pipe",
      "close-pane",
      "close-pipe",
      "undo",
      "redo",
      "pipe-flow",
      "group-meta",
      "strip-cycle",
      "layer-prev",
      "layer-next",
      "overlay",
      "help",
    ] as const) {
      if (DEFAULT_ACTION_KEYS[action]) {
        expect(TERM_ACTION_KEYS[action]).toEqual([...DEFAULT_ACTION_KEYS[action]!]);
      }
    }
  });
});

describe("TUI session parity with Web flows", () => {
  test("focus/move use Alt+Shift; focus stays out of undo; undo/redo references", () => {
    const initial = seedDoc();
    const session = createTermSession(initial, 110, 32);
    const geometry = session.geometry();
    const initialActive = activePane(session)!;
    const target = neighborPane(geometry, initialActive, "right")!;
    type(session, "\u001bl");
    expect(activePane(session)).toBe(target);
    expect(session.history.entries).toHaveLength(0);

    const beforeMove = session.history.doc;
    type(session, "\u001bL");
    expect(session.history.doc).not.toBe(beforeMove);
    expect(session.history.entries.at(-1)?.label).toContain("move-pane");
    expect(session.history.entries.at(-1)?.label).toBe(session.note);

    type(session, "\u001bz");
    expect(session.history.doc).toBe(beforeMove);
    type(session, "\u001bZ");
    expect(session.history.doc).not.toBe(beforeMove);
  });

  test("resize ±2 cells and flow toggle use resolved inherited traits", () => {
    const session = createTermSession(seedDoc(), 110, 32);
    type(session, "\u001bl");
    type(session, "\u001bl");
    type(session, "\u001b=");
    const active = activePane(session)!;
    const resized = Object.values(session.history.doc.nodes).find(
      (node) => node.kind === "pane" && node.id === active,
    );
    expect(resized).toBeDefined();
    expect(typeof getNode(session.history.doc, active)?.size).toBe("number");

    // p-editor has flow:"tabs"; pane p-main inherits it. Toggle must emit scroll.
    const state = session.history.doc;
    const active2 = activePane(session)!;
    const p = findNodePosition(state, active2)!;
    const pipe = getPipe(state, p.parentId)!;
    const beforeFlow = resolvePipeTraits(state, pipe.id).flow;
    type(session, "\u001bW");
    expect(resolvePipeTraits(session.history.doc, pipe.id).flow).toBe(
      beforeFlow === "tabs" ? "scroll" : "tabs",
    );
  });

  test("strip cycle + inherited flow + geometry-aware rendering (all four strip edges)", () => {
    const focusedDoc = applyCommand(seedDoc(), { type: "focus-pane", paneId: "p-lint" });
    const session = createTermSession(focusedDoc, 110, 32);
    const doc = session.history.doc;
    const pipe = getPipe(doc, "p-tools") as Pipe;
    expect(resolvePipeTraits(doc, pipe.id).stripPosition).toBe("bottom");
    const edges = ["top", "left", "right", "bottom"] as const;
    for (const edge of edges) {
      type(session, "\u001bs");
      expect(resolvePipeTraits(session.history.doc, pipe.id).stripPosition).toBe(edge);
      const geo = termGeometry(session.history.doc, 110, 32);
      const box = geo.byId.get(pipe.id)!;
      expect(box.stripRect).not.toBeNull();
      if (edge === "top") expect(box.stripRect!.y).toBe(box.y);
      if (edge === "bottom") expect(box.stripRect!.y + box.stripRect!.height).toBeCloseTo(box.y + box.height, 0);
      if (edge === "left") expect(box.stripRect!.x).toBe(box.x);
      if (edge === "right") expect(box.stripRect!.x + box.stripRect!.width).toBeCloseTo(box.x + box.width, 0);
      expect(box.inner.height).toBeLessThanOrEqual(box.height);
      expect(box.inner.width).toBeLessThanOrEqual(box.width);
      const frame = stripAnsi(session.frame());
      expect(frame).toContain("Tools");
    }
  });

  test("add/close pane & pipe are one undo step per action and normalize singletons", () => {
    const session = createTermSession(seedDoc(), 110, 32);
    const countPanes = () =>
      Object.values(session.history.doc.nodes).filter((node) => node.kind === "pane").length;
    const before = countPanes();
    type(session, "\u001bt");
    expect(countPanes()).toBe(before + 1);
    expect(session.history.entries.at(-1)?.label).toContain("insert-");
    const added = activePane(session)!;
    expect(added).not.toBe("p-main");
    type(session, "\u001bq");
    expect(countPanes()).toBe(before);
    type(session, "\u001bz");
    expect(countPanes()).toBe(before + 1);
    expect(getNode(session.history.doc, added)).toBeDefined();

    const pipesBefore = Object.values(session.history.doc.nodes).filter((n) => n.kind === "pipe").length;
    type(session, "\u001bT");
    const pipesAfter = Object.values(session.history.doc.nodes).filter((n) => n.kind === "pipe").length;
    expect(pipesAfter).toBe(pipesBefore + 1);
    type(session, "\u001bQ");
    expect(Object.values(session.history.doc.nodes).filter((n) => n.kind === "pipe").length).toBe(
      pipesBefore,
    );
  });

  test("newPaneType trait drives TUI add-pane/add-pipe and sets paneType", () => {
    const base = seedDoc();
    const root = base.layers.find((layer) => layer.id === base.activeLayerId)!.rootId;
    const doc = applyCommand(base, {
      type: "set-pipe-traits",
      pipeId: root,
      patches: [{ trait: "newPaneType", value: "graph" }],
    });
    const session = createTermSession(doc, 110, 32);
    const countPanes = () =>
      Object.values(session.history.doc.nodes).filter((node) => node.kind === "pane");
    type(session, "\u001bt");
    const addedPane = getNode(session.history.doc, activePane(session)!) as { paneType?: string };
    expect(addedPane.paneType).toBe("graph");
    type(session, "\u001bT");
    const addedPipePane = getNode(session.history.doc, activePane(session)!) as { paneType?: string };
    expect(addedPipePane.paneType).toBe("graph");
    expect(countPanes().length).toBeGreaterThan(0);
  });

  test("progressive render hooks override pane title/lines and chip label with fallback", () => {
    const session = createTermSession(seedDoc(), 110, 32, {
      paneTitle: (pane) => (pane.id === "p-main" ? "TUI CUSTOM TITLE" : undefined),
      paneLines: (pane) => (pane.id === "p-main" ? ["TUI LINE ONE", "TUI LINE TWO"] : undefined),
      chipLabel: (node) => (node.kind === "pipe" ? "CUSTOM CHIP" : undefined),
    });
    const frame = stripAnsi(session.frame());
    expect(frame).toContain("TUI CUSTOM TITLE");
    expect(frame).toContain("TUI LINE ONE");
    expect(frame).toContain("TUI LINE TWO");
    expect(frame).toContain("CUSTOM CHIP");
    // A hook that declines (undefined) falls back to default titles/content.
    const fallback = createTermSession(seedDoc(), 110, 32, {
      paneTitle: () => undefined,
      paneLines: () => undefined,
      chipLabel: () => undefined,
    });
    expect(stripAnsi(fallback.frame())).toContain("p-main");
  });

  test("layers: overlay toggle, layer next/prev, layers panel and help panel", () => {
    const session = createTermSession(undefined, 110, 32);
    expect(session.history.doc.layers.length).toBe(2);
    expect(session.history.doc.activeLayerId).toBe("workbench");
    type(session, "\u001bu");
    expect(session.history.doc.activeLayerId).toBe("overlay");
    type(session, "\u001bi");
    expect(session.history.doc.activeLayerId).toBe("workbench");

    type(session, "\u001bo");
    expect(getLayer(session.history.doc, "overlay")?.style?.opacity).toBe("0");
    expect(session.history.doc.activeLayerId).toBe("workbench");
    type(session, "\u001bo");
    expect(getLayer(session.history.doc, "overlay")?.style?.opacity).toBe("1");

    type(session, "\u001bO");
    expect(session.panel).toBe("layers");
    expect(stripAnsi(session.frame())).toContain("workbench");
    expect(stripAnsi(session.frame())).toContain("overlay");
    type(session, "\u001b");
    expect(session.panel).toBeNull();

    type(session, "\u001b?");
    expect(session.panel).toBe("help");
    expect(stripAnsi(session.frame())).toContain("Focus");
    type(session, "\u001b");
    expect(session.panel).toBeNull();
  });

  test("painting respects hidden/detached layers and uses box.inner for children", () => {
    const session = createTermSession(seedDoc(), 110, 32);
    session.press("Alt+O");
    // overlay doesn't exist in seedDoc; no-op note but doc unchanged
    expect(session.history.doc.layers.length).toBe(1);
    const geo = session.geometry();
    const root = geo.byId.get("root")!;
    const inner = root.inner;
    expect(inner.x).toBeGreaterThanOrEqual(root.x);
    expect(inner.width).toBeLessThanOrEqual(root.width);
    const frame = stripAnsi(session.frame());
    expect(frame).toContain("▸ source");
  });

  test("singleton pipe chips show the member title while retaining their stored pipeName", () => {
    const session = createTermSession(seedDoc(), 110, 32);
    const doc = session.history.doc;
    // g-prev is a singleton pipe with label "Preview" and pane "graph.svg".
    expect((getPipe(doc, "g-prev") as Pipe).label).toBe("Preview");
    const frame = stripAnsi(session.frame());
    expect(frame).toContain("graph.svg");
    expect(frame).not.toContain("Preview");
  });

  test("CLI scripted mode exits 0 and reports undo-to-seed reference", async () => {
    const entry = resolve(import.meta.dir, "../src/term.ts");
    const proc = Bun.spawn([process.execPath, "run", entry, "--script"], {
      cwd: resolve(import.meta.dir, "../../.."),
      env: { ...process.env, COLUMNS: "100", LINES: "28" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("same reference: yes");
  });
});
