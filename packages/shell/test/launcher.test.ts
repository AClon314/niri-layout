import { describe, expect, test } from "bun:test";
import { applyCommand, createLayout, type LayoutCommand, type LayoutDoc } from "@niri-layout/core";
import {
  collectLauncherItems,
  createShellSession,
  fuzzyScore,
  searchLauncherItems,
  type LauncherItem,
  type ShellHost,
} from "@niri-layout/shell";

function makeHost() {
  let doc: LayoutDoc = createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        name: "Main",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "Graph view", paneType: "graph" },
            { kind: "pipe", id: "group", flowAxis: "y", label: "Editors", children: [] },
          ],
        },
      },
      {
        id: "_hidden",
        visible: false,
        root: { kind: "pipe", id: "_hidden-root", flowAxis: "x", children: [] },
      },
    ],
  });
  const commands: LayoutCommand[] = [];
  const actions: string[] = [];
  const added: Array<string | undefined> = [];
  const host: ShellHost = {
    kinds: ["graph", "blank"],
    actions: ["help", "theme"],
    addPane(kind) {
      added.push(kind);
      return `${kind ?? "default"}-new`;
    },
    addPipe() {
      return "pipe-new";
    },
    runAction(id) {
      actions.push(id);
      return true;
    },
    closeAll() {},
    getDoc: () => doc,
    dispatch(batch) {
      for (const command of batch) {
        commands.push(command);
        doc = applyCommand(doc, command);
      }
      return true;
    },
  };
  return { host, commands, actions, added, getDoc: () => doc };
}

describe("fuzzyScore", () => {
  test("orders exact, prefix, word-boundary, substring and subsequence matches", () => {
    expect(fuzzyScore("", "anything")).toBe(0);
    expect(fuzzyScore("zzz", "anything")).toBe(-1);
    const exact = fuzzyScore("pane", "pane");
    const prefix = fuzzyScore("pa", "pane");
    const boundary = fuzzyScore("view", "Graph view");
    const substring = fuzzyScore("ra", "Graph");
    const subsequence = fuzzyScore("gv", "Graph view");
    expect(exact).toBeGreaterThan(prefix);
    expect(prefix).toBeGreaterThan(boundary);
    expect(boundary).toBeGreaterThan(substring);
    expect(substring).toBeGreaterThan(subsequence);
    expect(subsequence).toBeGreaterThan(0);
  });

  test("searchLauncherItems sorts by descending score and filters misses", () => {
    const items: LauncherItem[] = [
      { id: "a", kind: "command", label: "theme", execute: () => 1 },
      { id: "b", kind: "command", label: "toggle theme", execute: () => 2 },
      { id: "c", kind: "command", label: "unrelated", execute: () => 3 },
    ];
    expect(searchLauncherItems(items, "theme").map((item) => item.id)).toEqual(["a", "b"]);
    expect(searchLauncherItems(items, "xyz")).toEqual([]);
  });
});

describe("collectLauncherItems", () => {
  test("collects actions, pane types, live panes/pipes/layers and skips hidden ids", () => {
    const { host, commands, actions, added } = makeHost();
    const items = collectLauncherItems(host);
    expect(items.map((item) => item.id)).toEqual([
      "action:help",
      "action:theme",
      "pane-type:graph",
      "pane-type:blank",
      "layer:main",
      "pipe:root",
      "pane:p1",
      "pipe:group",
    ]);
    expect(collectLauncherItems(host, undefined, { includeHidden: true }).some((item) => item.id === "layer:_hidden")).toBe(true);

    items.find((item) => item.id === "action:help")!.execute();
    expect(actions).toEqual(["help"]);
    items.find((item) => item.id === "pane-type:blank")!.execute();
    expect(added).toEqual(["blank"]);
    items.find((item) => item.id === "pane:p1")!.execute();
    expect(commands).toContainEqual({ type: "focus-pane", paneId: "p1" });
    items.find((item) => item.id === "pipe:group")!.execute();
    expect(commands).toContainEqual({ type: "focus-pane", paneId: "p1" });
    items.find((item) => item.id === "layer:main")!.execute();
    expect(commands).toContainEqual({ type: "focus-layer", layerId: "main" });
  });
});

describe("createShellSession", () => {
  test("navigates history, searches, completes and executes code headlessly", async () => {
    const { host } = makeHost();
    const session = createShellSession(host, { maxHistory: 2 });
    session.pushHistory("1 + 1");
    session.pushHistory("2 + 2");
    session.pushHistory("3 + 3");
    expect(session.getHistory()).toEqual(["2 + 2", "3 + 3"]);
    expect(session.historyPrev()).toBe("3 + 3");
    expect(session.historyPrev()).toBe("2 + 2");
    expect(session.historyPrev()).toBeNull();
    expect(session.historyNext()).toBe("3 + 3");
    expect(session.historyNext()).toBeNull();

    expect(session.search("theme").map((item) => item.id)).toEqual(["action:theme"]);
    expect(session.complete("niri.", 5)?.options[0]?.label).toBe("pane");

    const result = await session.execute("1 + 2");
    expect(result.error).toBeUndefined();
    expect(result.output).toBe("3");
    expect(result.entries).toHaveLength(1);
    expect(session.getOutput()).toBe("3");
    expect(session.getHistory()).toEqual(["3 + 3", "1 + 2"]);

    const failed = await session.execute("throw new Error('boom')");
    expect(failed.error).toContain("boom");
    expect(failed.entries[0]?.kind).toBe("error");
    expect(session.getEntries().length).toBe(2);

    const item = session.search("help").find((entry) => entry.id === "action:help")!;
    expect(session.executeLauncherItem(item)).toBe(true);

    session.clear();
    expect(session.getEntries()).toEqual([]);
    expect(session.getOutput()).toBe("");
  });
});
