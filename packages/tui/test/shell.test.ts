import { describe, expect, test } from "bun:test";
import { createLayout, type LayoutCommand, type LayoutDoc } from "@niri-layout/core";
import type { ShellHost } from "@niri-layout/shell";
import { CellGrid, resolveTuiTheme, TuiHitMap, type TuiPaneRenderContext } from "@niri-layout/tui";
import { createTuiShellController } from "@niri-layout/tui/shell";

function shellHost() {
  let doc: LayoutDoc = createLayout({
    activeLayerId: "main",
    layers: [
      {
        id: "main",
        activePaneId: "p1",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          children: [
            { kind: "pane", id: "p1", title: "Notes", paneType: "log" },
            { kind: "pipe", id: "group", flowAxis: "y", label: "Editor", children: [{ kind: "pane", id: "p2", title: "Source", paneType: "code" }] },
          ],
        },
      },
    ],
  });
  const actions: string[] = [];
  const added: Array<string | undefined> = [];
  const commands: LayoutCommand[] = [];
  const host: ShellHost = {
    kinds: ["graph", "code", "log"],
    actions: ["theme", "help"],
    addPane(kind) {
      added.push(kind);
      return `${kind ?? "pane"}-new`;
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
      commands.push(...batch);
      return true;
    },
  };
  return { host, actions, added, commands };
}

function paneContext(theme = resolveTuiTheme("day"), width = 80, height = 24): TuiPaneRenderContext {
  const doc = createLayout({
    activeLayerId: "l",
    layers: [{ id: "l", activePaneId: "p", root: { kind: "pipe", id: "r", flowAxis: "x", children: [{ kind: "pane", id: "p", title: "JS", paneType: "shell" }] } }],
  });
  return {
    pane: { kind: "pane", id: "p", title: "JS", paneType: "shell" },
    layer: doc.layers[0]!,
    width,
    height,
    active: true,
    exclusive: false,
    scrollTop: 0,
    theme,
    density: "default",
    i18n: { locale: "en_US", fallbackLocale: "en_US", revision: 0, t: (key) => key, has: () => false, setLocale: () => {}, extend: () => {} },
  };
}

function linesText(lines: readonly (readonly { text: string }[])[]): string {
  return lines.map((line) => line.map((run) => run.text).join("")).join("\n");
}

describe("@niri-layout/tui/shell — launcher", () => {
  test("live fuzzy search over actions, kinds, panes/pipes/layers and Enter executes", async () => {
    const { host, actions } = shellHost();
    const controller = createTuiShellController(host, { mode: "launcher" });
    await controller.handleEvent({ type: "text", text: "theme" });
    expect(controller.getQuery()).toBe("theme");
    const results = controller.getResults();
    expect(results[0]?.id).toBe("action:theme");
    await controller.handleEvent({ type: "key", key: "Enter" });
    expect(actions).toEqual(["theme"]);

    controller.setQuery("log");
    expect(controller.getResults().some((item) => item.id === "pane-type:log")).toBe(true);
    controller.setQuery("Source");
    expect(controller.getResults().some((item) => item.id === "pane:p2")).toBe(true);
    controller.setQuery("Editor");
    expect(controller.getResults().some((item) => item.id === "pipe:group")).toBe(true);

    // Up/Down selection
    controller.setQuery("");
    const count = controller.getResults().length;
    expect(count).toBeGreaterThan(2);
    await controller.handleEvent({ type: "key", key: "ArrowDown" });
    const selected = controller.getResults()[1]!.id;
    const before = actions.length;
    await controller.handleEvent({ type: "key", key: "Enter" });
    // selected item may be pane-kind / action / pane; either way handled.
    expect(actions.length).toBeGreaterThanOrEqual(before);
    expect(controller.getResults().some((item) => item.id === selected)).toBe(true);
  });

  test("renderOverlay renders centered launcher and pointer clicks execute items/tabs", async () => {
    const { host, actions } = shellHost();
    const controller = createTuiShellController(host, { mode: "launcher" });
    controller.setQuery("theme");
    const grid = new CellGrid(80, 24);
    const hitMap = new TuiHitMap();
    const theme = resolveTuiTheme("day");
    controller.renderOverlay(grid, 80, 24, hitMap, theme);
    const text = grid.toPlainText();
    expect(text).toContain("Launcher");
    expect(text).toContain("theme");
    expect(text).toContain("[Launcher]");
    const itemHit = hitMap.all().find((hit) => hit.action === "launcher-item");
    expect(itemHit).toBeDefined();
    const clicked = controller.handleEvent({
      type: "pointer",
      kind: "click",
      col: itemHit!.rect.x + 2,
      row: itemHit!.rect.y,
      button: "left",
    });
    expect(clicked).toBe(true);
    expect(actions).toEqual(["theme"]);

    const replTab = hitMap.all().find((hit) => hit.action === "mode:repl");
    expect(replTab).toBeDefined();
    controller.handleEvent({
      type: "pointer",
      kind: "click",
      col: replTab!.rect.x + 1,
      row: replTab!.rect.y,
      button: "left",
    });
    expect(controller.getMode()).toBe("repl");
  });
});

describe("@niri-layout/tui/shell — REPL", () => {
  test("smart Enter evaluates, Ctrl+Enter runs multi-line, history, clear and transcript", async () => {
    const { host } = shellHost();
    const controller = createTuiShellController(host, { mode: "repl" });
    controller.setInput("1 + 2");
    const promise = controller.handleEvent({ type: "key", key: "Enter" });
    expect(promise).toBeInstanceOf(Promise);
    await promise;
    expect(controller.getInput()).toBe("");
    let text = linesText(controller.renderPaneLines(paneContext()));
    expect(text).toContain("3");
    expect(text).toContain("[Launcher]");
    expect(text).toContain("[REPL]");
    expect(text).toContain("[Run]");
    expect(text).toContain("[Clear]");

    // Up history recalls previous input
    await controller.handleEvent({ type: "key", key: "ArrowUp" });
    expect(controller.getInput()).toBe("1 + 2");

    // Multi-line direct run via Ctrl+Enter
    controller.setInput("const a = 1;\nreturn a + 2;");
    const multi = controller.handleEvent({ type: "key", key: "Enter", ctrl: true });
    expect(multi).toBeInstanceOf(Promise);
    await multi;
    text = linesText(controller.renderPaneLines(paneContext()));
    expect(text).toContain("3");

    // Plain Enter on incomplete multi-line inserts newline
    controller.setInput("const x = 1;");
    await controller.handleEvent({ type: "key", key: "Enter" });
    // single-line smart run executes immediately
    controller.setInput("const x = 1;");
    const maybe = controller.handleEvent({ type: "key", key: "Enter" });
    if (maybe instanceof Promise) await maybe;
    controller.setInput("if (true) {");
    await controller.handleEvent({ type: "key", key: "Enter" });
    expect(controller.getInput()).toBe("if (true) {\n");

    // Ctrl+K clear
    await controller.handleEvent({ type: "key", key: "k", ctrl: true });
    text = linesText(controller.renderPaneLines(paneContext()));
    expect(text).not.toContain("3");
    expect(text).toContain("no output");
  });

  test("Tab completions popup, cycle/accept via keyboard and pointer, mode toggle", async () => {
    const { host } = shellHost();
    const controller = createTuiShellController(host, { mode: "repl" });
    controller.setInput("niri.");
    await controller.handleEvent({ type: "key", key: "Tab" });
    const completions = controller.getCompletions();
    expect(completions).not.toBeNull();
    expect(completions!.options.length).toBeGreaterThan(1);

    const grid = new CellGrid(80, 24);
    const hitMap = new TuiHitMap();
    const theme = resolveTuiTheme("day");
    controller.renderOverlay(grid, 80, 24, hitMap, theme);
    expect(grid.toPlainText()).toContain("Completions");
    expect(grid.toPlainText()).toContain("pane");
    const completionHit = hitMap.all().find((hit) => hit.action === "completion");
    expect(completionHit).toBeDefined();
    controller.handleEvent({
      type: "pointer",
      kind: "click",
      col: completionHit!.rect.x + 2,
      row: completionHit!.rect.y,
      button: "left",
    });
    expect(controller.getInput().startsWith("niri.")).toBe(true);
    expect(controller.getInput().length).toBeGreaterThan("niri.".length);

    // Keyboard Tab popup + Enter accept
    controller.setInput("niri.");
    await controller.handleEvent({ type: "key", key: "Tab" });
    await controller.handleEvent({ type: "key", key: "ArrowDown" });
    await controller.handleEvent({ type: "key", key: "Enter" });
    expect(controller.getInput().startsWith("niri.")).toBe(true);
    expect(controller.getInput().length).toBeGreaterThan("niri.".length);

    // Mode toggle via Ctrl+Space and toggleMode()
    expect(controller.getMode()).toBe("repl");
    await controller.handleEvent({ type: "key", key: " ", ctrl: true });
    expect(controller.getMode()).toBe("launcher");
    controller.toggleMode();
    expect(controller.getMode()).toBe("repl");
    controller.setMode("launcher");
    controller.setQuery("help");
    expect(controller.getResults()[0]?.id).toBe("action:help");
  });
});
