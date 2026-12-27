/**
 * Fresh demo plugin coverage:
 * 1. Programmatic host wiring against a mock Fresh editor (commands, clicks,
 *    overlays, pick/drop, localization/CJK alignment, theme cycle, teardown).
 * 2. Bundled IIFE evaluated in a minimal Fresh-like sandbox.
 * 3. Real local `fresh 0.5.13` smoke run in an isolated XDG temp directory.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findNodePosition } from "@niri-layout/core";
import {
  charDisplayWidth,
  stringDisplayWidth,
  type TuiHitTarget,
} from "@niri-layout/tui";
import type {
  FreshCreateVirtualBufferOptions,
  FreshRegisterHandler,
  FreshScreenSize,
  FreshTextPropertyEntry,
  FreshViewportInfo,
  FreshVirtualBufferResult,
} from "@niri-layout/fresh";
import {
  FRESH_DEMO_COMMANDS,
  registerNiriFreshPlugin,
  type FreshDemoActiveSession,
  type FreshDemoEditorLike,
  type FreshDemoPluginHandle,
} from "../src/fresh/index.ts";
import { utf8ByteOffsetToDisplayCol } from "@niri-layout/fresh";

// ---------------------------------------------------------------------------
// Mock Fresh runtime
// ---------------------------------------------------------------------------

interface MockBuffer {
  id: number;
  name: string;
  mode: string | undefined;
  entries: FreshTextPropertyEntry[];
  content: string;
  closed: boolean;
  writes: number;
  readOnly: boolean;
  editingDisabled: boolean;
}

interface MockCommand {
  name: string;
  description: string;
  handlerName: string;
  context: string | null;
}

class MockFreshEditor implements FreshDemoEditorLike {
  commands = new Map<string, MockCommand>();
  handlers = new Map<string, (...args: any[]) => unknown>();
  eventListeners = new Map<string, Set<string>>();
  modes = new Map<string, string[][]>();
  buffers = new Map<number, MockBuffer>();
  nextId = 7;
  viewport: FreshViewportInfo | null = { width: 140, height: 40, topLine: 0, leftColumn: 0 };
  screen: FreshScreenSize | null = { width: 140, height: 40 };
  activeBufferId: number | null = null;
  closeCalls = 0;
  showCalls = 0;
  statusCalls: string[] = [];

  async createVirtualBuffer(
    opts: FreshCreateVirtualBufferOptions,
  ): Promise<FreshVirtualBufferResult> {
    const id = this.nextId;
    this.nextId += 1;
    const entries = opts.entries ? [...opts.entries] : [];
    this.buffers.set(id, {
      id,
      name: opts.name,
      mode: opts.mode,
      entries,
      content: entries.map((entry) => entry.text).join(""),
      closed: false,
      writes: 0,
      readOnly: opts.readOnly === true,
      editingDisabled: opts.editingDisabled === true,
    });
    this.activeBufferId = id;
    return { bufferId: id, splitId: 11 };
  }

  setVirtualBufferContent(bufferId: number, entriesArr: FreshTextPropertyEntry[]): boolean {
    const buffer = this.buffers.get(bufferId);
    if (!buffer || buffer.closed) return false;
    buffer.entries = entriesArr;
    buffer.content = entriesArr.map((entry) => entry.text).join("");
    buffer.writes += 1;
    return true;
  }

  defineMode(
    name: string,
    bindingsArr: string[][],
    _readOnly?: boolean,
    _allowTextInput?: boolean,
    _inheritNormalBindings?: boolean,
    _holdKeys?: boolean,
  ): boolean {
    this.modes.set(name, bindingsArr);
    return true;
  }

  on(eventName: string, handlerName: string): void {
    let set = this.eventListeners.get(eventName);
    if (!set) {
      set = new Set();
      this.eventListeners.set(eventName, set);
    }
    set.add(handlerName);
  }

  off(eventName: string, handlerName: string): void {
    this.eventListeners.get(eventName)?.delete(handlerName);
  }

  getViewport(): FreshViewportInfo | null {
    return this.viewport;
  }

  getScreenSize(): FreshScreenSize | null {
    return this.screen;
  }

  getActiveBufferId(): number | null {
    return this.activeBufferId;
  }

  setStatus(message: string): void {
    this.statusCalls.push(message);
  }

  registerCommand(
    name: string,
    description: string,
    handlerName: string,
    context?: string | null,
  ): unknown {
    this.commands.set(name, {
      name,
      description,
      handlerName,
      context: context ?? null,
    });
    return true;
  }

  showBuffer(bufferId: number): boolean {
    const buffer = this.buffers.get(bufferId);
    if (!buffer || buffer.closed) return false;
    this.showCalls += 1;
    this.activeBufferId = bufferId;
    return true;
  }

  listBuffers(): ReadonlyArray<{ id: number; name: string; is_virtual: boolean }> {
    return [...this.buffers.values()]
      .filter((buffer) => !buffer.closed)
      .map((buffer) => ({ id: buffer.id, name: buffer.name, is_virtual: true }));
  }

  closeBuffer(bufferId: number, _force?: boolean | null): boolean {
    this.closeCalls += 1;
    const buffer = this.buffers.get(bufferId);
    if (!buffer || buffer.closed) return false;
    buffer.closed = true;
    if (this.activeBufferId === bufferId) this.activeBufferId = null;
    this.fire("buffer_closed", { buffer_id: bufferId });
    return true;
  }

  registerHandler(name: string, fn: (...args: any[]) => unknown): void {
    this.handlers.set(name, fn);
  }

  fire(eventName: string, payload: unknown): void {
    const names = [...(this.eventListeners.get(eventName) ?? [])];
    for (const name of names) {
      const handler = this.handlers.get(name);
      if (handler) handler(payload);
    }
  }

  async runCommand(name: string): Promise<unknown> {
    const command = this.commands.get(name);
    if (!command) throw new Error(`missing Fresh command: ${name}`);
    const handler = this.handlers.get(command.handlerName);
    if (!handler) throw new Error(`missing Fresh handler: ${command.handlerName}`);
    return await handler();
  }

  invokeKey(freshKey: string, mode = "niri-layout-demo"): unknown {
    const binding = this.modes.get(mode)?.find(([key]) => key === freshKey);
    if (!binding) throw new Error(`missing Fresh key binding: ${freshKey}`);
    const handler = this.handlers.get(binding[1] ?? "");
    if (!handler) throw new Error(`missing Fresh handler: ${binding[1] ?? ""}`);
    return handler();
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function registerPlugin(
  editor: MockFreshEditor,
  defaults?: Parameters<typeof registerNiriFreshPlugin>[2],
): FreshDemoPluginHandle {
  const registerHandler: FreshRegisterHandler = (name, fn) => editor.registerHandler(name, fn);
  return registerNiriFreshPlugin(editor, registerHandler, defaults);
}

function bufferContent(editor: MockFreshEditor, bufferId: number): string {
  const buffer = editor.buffers.get(bufferId);
  if (!buffer) throw new Error(`missing mock buffer ${bufferId}`);
  return buffer.content;
}

function displayColToByteOffset(line: string, displayCol: number): number {
  if (displayCol <= 0) return 0;
  let bytes = 0;
  let col = 0;
  for (const ch of line) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    const width = charDisplayWidth(cp);
    if (col + width > displayCol) break;
    bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    col += width;
    if (col >= displayCol) break;
  }
  return bytes;
}

function clickFresh(
  editor: MockFreshEditor,
  session: FreshDemoActiveSession,
  predicate: (hit: TuiHitTarget) => boolean,
  options: { requireCjkByteOffset?: boolean } = {},
): TuiHitTarget {
  session.demo.render();
  const result = session.demo.getLayoutHandle().getLastRender();
  if (!result) throw new Error("clickFresh: no TUI render result");
  const targets = result.hitMap.all().filter(predicate);
  for (const target of targets) {
    const x0 = Math.max(0, target.rect.x);
    const y0 = Math.max(0, target.rect.y);
    const x1 = Math.min(result.grid.cols - 1, target.rect.x + target.rect.width - 1);
    const y1 = Math.min(result.grid.rows - 1, target.rect.y + target.rect.height - 1);
    for (let row = y0; row <= y1; row += 1) {
      const line = session.getLineTexts()[row] ?? "";
      for (let col = x0; col <= x1; col += 1) {
        const hit = result.hitMap.hitTest(col, row);
        if (!hit || !predicate(hit)) continue;
        const byteCol = displayColToByteOffset(line, col);
        if (options.requireCjkByteOffset === true && byteCol === col) continue;
        const mappedCol = utf8ByteOffsetToDisplayCol(line, byteCol);
        const mappedHit = result.hitMap.hitTest(mappedCol, row);
        if (!mappedHit || !predicate(mappedHit)) continue;
        editor.fire("mouse_click", {
          buffer_id: session.bufferId,
          buffer_row: row,
          buffer_col: byteCol,
          column: mappedCol,
          row,
          button: "left",
          modifiers: "",
        });
        return hit;
      }
    }
  }
  throw new Error("clickFresh: matching hit target not found");
}

function activePaneId(session: FreshDemoActiveSession): string | null {
  const doc = session.demo.getDoc();
  const layer = doc.layers.find((entry) => entry.id === doc.activeLayerId);
  return layer?.activePaneId ?? null;
}

// ---------------------------------------------------------------------------
// Programmatic plugin integration
// ---------------------------------------------------------------------------

describe("Fresh demo plugin", () => {
  test("registers commands, mounts the demo, handles clicks/localization/theme and closes cleanly", async () => {
    const editor = new MockFreshEditor();
    const plugin = registerPlugin(editor, {
      scenario: "code-graph",
      locale: "en_US",
      theme: "day",
    });

    expect([...editor.commands.keys()]).toEqual([
      FRESH_DEMO_COMMANDS.open,
      FRESH_DEMO_COMMANDS.openBlender,
      FRESH_DEMO_COMMANDS.toggleLanguage,
      FRESH_DEMO_COMMANDS.cycleTheme,
    ]);
    for (const command of editor.commands.values()) {
      expect(editor.handlers.has(command.handlerName)).toBe(true);
    }
    expect(plugin.commandNames).toEqual([...editor.commands.keys()]);
    expect(plugin.getActiveSession()).toBeNull();

    // Open the default code-graph scenario in a virtual buffer.
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
    const session = plugin.getActiveSession();
    expect(session).not.toBeNull();
    if (!session) throw new Error("active session missing after open");
    expect(session.scenario).toBe("code-graph");
    expect(session.locale).toBe("en_US");
    expect(session.theme).toBe("day");
    expect(editor.activeBufferId).toBe(session.bufferId);
    expect(editor.modes.has("niri-layout-demo")).toBe(true);

    const buffer = editor.buffers.get(session.bufferId);
    expect(buffer).toBeDefined();
    if (!buffer) throw new Error("mock buffer missing");
    expect(buffer.name).toBe("*niri-layout*");
    expect(buffer.mode).toBe("niri-layout-demo");
    expect(buffer.readOnly).toBe(true);
    expect(buffer.editingDisabled).toBe(true);
    expect(buffer.writes).toBe(0);
    expect(buffer.content).toContain("[Scenario: code-graph]");
    expect(buffer.content).toContain("[+Pane]");
    expect(buffer.content).toContain("loadLayout");
    expect(buffer.content).toContain("computeGeometry");
    expect(buffer.content).toContain("geometry.ts:42");
    expect(buffer.content).toContain("OUTLINE");
    expect(buffer.content).toContain("workbench");
    expect(buffer.entries.some((entry) => entry.style?.fg !== undefined)).toBe(true);
    const lineTexts = session.getLineTexts();
    expect(lineTexts.length).toBe(40);
    for (const line of lineTexts) {
      expect(stringDisplayWidth(line)).toBe(140);
    }
    expect(session.demo.getLayoutHandle().controls.getTheme()).toBe("day");
    expect(editor.statusCalls.at(-1)).toBe("Niri Layout: code-graph (en_US, day)");

    // Click toolbar buttons: Layers, Settings, Help and Launcher.
    clickFresh(editor, session, (hit) => hit.action === "toolbar:layers");
    expect(session.demo.getLayoutHandle().overlays.isLayersOpen()).toBe(true);
    expect(bufferContent(editor, session.bufferId)).toContain("Layers");
    clickFresh(editor, session, (hit) => hit.action === "layers-close");
    expect(session.demo.getLayoutHandle().overlays.isLayersOpen()).toBe(false);

    clickFresh(editor, session, (hit) => hit.action === "toolbar:settings");
    expect(session.demo.getLayoutHandle().overlays.getSettingsState().open).toBe(true);
    expect(bufferContent(editor, session.bufferId)).toContain("⚙ niri · Settings");
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(session.demo.getLayoutHandle().overlays.getSettingsState().open).toBe(false);

    clickFresh(editor, session, (hit) => hit.action === "toolbar:help");
    expect(session.demo.getLayoutHandle().overlays.isHelpOpen()).toBe(true);
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(session.demo.getLayoutHandle().overlays.isHelpOpen()).toBe(false);

    clickFresh(editor, session, (hit) => hit.action === "toolbar:launcher");
    expect(session.demo.isLauncherOpen()).toBe(true);
    expect(bufferContent(editor, session.bufferId)).toContain("Launcher");
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(session.demo.isLauncherOpen()).toBe(false);

    // Click a strip tab to focus the source pane, then Pick -> Drop into Editors.
    clickFresh(
      editor,
      session,
      (hit) => hit.kind === "strip-tab" && hit.nodeId === "source",
    );
    expect(activePaneId(session)).toBe("source");
    expect(session.demo.runAction("pick")).toBe(true);
    session.session.refresh();
    expect(session.demo.getLayoutHandle().controls.getPickedNodeId()).toBe("source");
    clickFresh(
      editor,
      session,
      (hit) => hit.kind === "strip-tab" && hit.nodeId === "editors",
    );
    expect(session.demo.getLayoutHandle().controls.getPickedNodeId()).toBeNull();
    expect(findNodePosition(session.demo.getDoc(), "source")?.parentId).toBe("editors");

    // Toggle language: zh_CN content renders and CJK byte-offset clicks align.
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.toggleLanguage)).toBe(true);
    expect(session.locale).toBe("zh_CN");
    expect(session.demo.getLocale()).toBe("zh_CN");
    clickFresh(editor, session, (hit) => hit.action === "toolbar:settings");
    expect(bufferContent(editor, session.bufferId)).toContain("⚙ niri · 设置");
    const settingsLineHasCjk = session
      .getLineTexts()
      .some((line) => /[\u4e00-\u9fff]/.test(line));
    expect(settingsLineHasCjk).toBe(true);
    clickFresh(
      editor,
      session,
      (hit) => hit.action === "settings-tab" && hit.meta?.tab === "preferences",
      { requireCjkByteOffset: true },
    );
    expect(session.demo.getLayoutHandle().overlays.getSettingsState().activeTab).toBe(
      "preferences",
    );
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.toggleLanguage)).toBe(true);
    expect(session.locale).toBe("en_US");
    expect(bufferContent(editor, session.bufferId)).toContain("⚙ niri · Settings");
    expect(editor.invokeKey("Esc")).toBe(true);
    expect(session.demo.getLayoutHandle().overlays.getSettingsState().open).toBe(false);

    // Theme command cycles day -> night -> warm -> day.
    const themes: string[] = [];
    for (const expected of ["night", "warm", "day"] as const) {
      expect(await editor.runCommand(FRESH_DEMO_COMMANDS.cycleTheme)).toBe(true);
      themes.push(session.demo.getLayoutHandle().controls.getTheme());
      expect(session.theme).toBe(expected);
      expect(session.demo.getDoc().ui?.theme).toBe(expected);
    }
    expect(themes).toEqual(["night", "warm", "day"]);

    // Blender command switches the existing buffer cleanly; re-opening focuses it.
    const originalBufferId = session.bufferId;
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.openBlender)).toBe(true);
    expect(plugin.getActiveSession()?.bufferId).toBe(originalBufferId);
    expect(session.scenario).toBe("blender");
    expect(bufferContent(editor, originalBufferId)).toContain("[Scenario: blender]");
    expect(bufferContent(editor, originalBufferId)).toContain("User Perspective");
    expect(bufferContent(editor, originalBufferId)).toContain("Cube");
    expect(bufferContent(editor, originalBufferId)).toContain("Scene Collection");
    expect(bufferContent(editor, originalBufferId)).toContain("frame 42");
    expect(editor.buffers.size).toBe(1);

    const showCallsBefore = editor.showCalls;
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.openBlender)).toBe(true);
    expect(editor.showCalls).toBe(showCallsBefore + 1);
    expect(editor.buffers.size).toBe(1);

    // Open Demo returns to the configured default scenario in the same buffer.
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
    expect(session.scenario).toBe("code-graph");
    expect(bufferContent(editor, originalBufferId)).toContain("[Scenario: code-graph]");
    expect(editor.buffers.size).toBe(1);

    // Quit action closes the virtual buffer and tears down listeners.
    expect(session.demo.runAction("quit")).toBe(true);
    expect(editor.buffers.get(originalBufferId)?.closed).toBe(true);
    expect(plugin.getActiveSession()).toBeNull();
    expect(editor.eventListeners.get("mouse_click")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("mouse_scroll")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("resize")?.size ?? 0).toBe(0);
    expect(editor.eventListeners.get("buffer_closed")?.size ?? 0).toBe(0);

    // Re-opening after close creates a fresh buffer; plugin.destroy() cleans up.
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
    const reopened = plugin.getActiveSession();
    expect(reopened).not.toBeNull();
    if (!reopened) throw new Error("session should reopen after close");
    expect(reopened.bufferId).not.toBe(originalBufferId);
    expect(bufferContent(editor, reopened.bufferId)).toContain("[Scenario: code-graph]");
    plugin.destroy();
    expect(plugin.getActiveSession()).toBeNull();
    expect(editor.buffers.get(reopened.bufferId)?.closed).toBe(true);
  });

  test("defaults configure initial scenario, locale and theme", async () => {
    const editor = new MockFreshEditor();
    const plugin = registerPlugin(editor, {
      scenario: "blender",
      locale: "zh_CN",
      theme: "warm",
    });
    expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
    const session = plugin.getActiveSession();
    expect(session).not.toBeNull();
    if (!session) throw new Error("active session missing");
    expect(session.scenario).toBe("blender");
    expect(session.locale).toBe("zh_CN");
    expect(session.theme).toBe("warm");
    expect(bufferContent(editor, session.bufferId)).toContain("[Scenario: blender]");
    expect(bufferContent(editor, session.bufferId)).toContain("Cube");
    expect(editor.statusCalls.at(-1)).toBe("Niri Layout: blender (zh_CN, warm)");
    plugin.destroy();
  });
});

// ---------------------------------------------------------------------------
// Bundled IIFE evaluation
// ---------------------------------------------------------------------------

let bundleCache: { path: string; text: string } | null = null;

function ensureFreshBundle(): { path: string; text: string } {
  if (bundleCache !== null) return bundleCache;
  const root = resolve(import.meta.dir, "../../..");
  const result = spawnSync("bun", ["run", "fresh:build"], {
    cwd: root,
    encoding: "utf8",
    timeout: 120_000,
  });
  expect(result.status, result.stderr).toBe(0);
  const bundlePath = resolve(import.meta.dir, "../dist-fresh/niri-layout.js");
  expect(existsSync(bundlePath)).toBe(true);
  const text = readFileSync(bundlePath, "utf8");
  expect(text.length).toBeGreaterThan(10_000);
  bundleCache = { path: bundlePath, text };
  return bundleCache;
}

const freshVersion = (() => {
  try {
    const result = spawnSync("fresh", ["--version"], { encoding: "utf8", timeout: 5000 });
    if (result.status !== 0) return null;
    const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
})();

describe("Fresh bundled plugin", () => {
  test(
    "fresh:build emits a self-contained IIFE that runs with only Fresh globals",
    async () => {
      const { text } = ensureFreshBundle();
      expect(text.trimStart().startsWith("(() =>")).toBe(true);
      expect(text).not.toContain("require(");
      expect(text).not.toMatch(/\bprocess\./);
      expect(text).not.toMatch(/(?:["'`]node:|from\s+["']node:|\bimport\s*\(\s*["']node:)/);
      expect(text).toContain(FRESH_DEMO_COMMANDS.open);
      expect(text).toContain(FRESH_DEMO_COMMANDS.openBlender);

      for (const file of ["index.ts", "plugin.ts"]) {
        const source = readFileSync(join(import.meta.dir, "../src/fresh", file), "utf8");
        expect(source).not.toMatch(
          /\bprocess\b|\bBuffer\b|\bwindow\b|\bdocument\b|\bsetTimeout\b|\bsetInterval\b|node:/,
        );
      }

      const editor = new MockFreshEditor();
      const sandbox = new Function("getEditor", "registerHandler", text);
      sandbox(
        () => editor,
        (name: string, fn: (...args: any[]) => unknown) => editor.registerHandler(name, fn),
      );

      expect([...editor.commands.keys()]).toEqual([
        FRESH_DEMO_COMMANDS.open,
        FRESH_DEMO_COMMANDS.openBlender,
        FRESH_DEMO_COMMANDS.toggleLanguage,
        FRESH_DEMO_COMMANDS.cycleTheme,
      ]);
      expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
      const buffer = [...editor.buffers.values()][0];
      expect(buffer).toBeDefined();
      if (!buffer) throw new Error("sandbox buffer missing");
      expect(buffer.content).toContain("[Scenario: code-graph]");
      expect(buffer.content).toContain("loadLayout");
      expect(buffer.entries.some((entry) => entry.style?.fg !== undefined)).toBe(true);
      expect(editor.statusCalls.at(-1)).toBe("Niri Layout: code-graph (en_US, night)");

      expect(await editor.runCommand(FRESH_DEMO_COMMANDS.openBlender)).toBe(true);
      expect(buffer.content).toContain("[Scenario: blender]");
      expect(await editor.runCommand(FRESH_DEMO_COMMANDS.toggleLanguage)).toBe(true);
      expect(await editor.runCommand(FRESH_DEMO_COMMANDS.cycleTheme)).toBe(true);
      expect(editor.statusCalls.at(-1)).toBe("Niri Layout: theme warm");
    },
    60_000,
  );

  test(
    "plugin entry reads NIRI_LAYOUT_FRESH_* runtime configuration globals",
    async () => {
      const { text } = ensureFreshBundle();
      const target = globalThis as Record<string, unknown>;
      const keys = [
        "NIRI_LAYOUT_FRESH_SCENARIO",
        "NIRI_LAYOUT_FRESH_LANG",
        "NIRI_LAYOUT_FRESH_THEME",
      ] as const;
      const previous = new Map<string, unknown>();
      for (const key of keys) previous.set(key, target[key]);
      try {
        target.NIRI_LAYOUT_FRESH_SCENARIO = "blender";
        target.NIRI_LAYOUT_FRESH_LANG = "zh_CN";
        target.NIRI_LAYOUT_FRESH_THEME = "warm";
        const editor = new MockFreshEditor();
        const sandbox = new Function("getEditor", "registerHandler", text);
        sandbox(
          () => editor,
          (name: string, fn: (...args: any[]) => unknown) => editor.registerHandler(name, fn),
        );
        expect(await editor.runCommand(FRESH_DEMO_COMMANDS.open)).toBe(true);
        const buffer = [...editor.buffers.values()][0];
        expect(buffer).toBeDefined();
        if (!buffer) throw new Error("sandbox buffer missing");
        expect(buffer.content).toContain("[Scenario: blender]");
        expect(buffer.content).toContain("Cube");
        expect(editor.statusCalls.at(-1)).toBe("Niri Layout: blender (zh_CN, warm)");
        expect(editor.invokeKey("A-s")).toBe(true);
        expect(buffer.content).toContain("· 设置");
      } finally {
        for (const [key, value] of previous) {
          if (value === undefined) delete target[key];
          else target[key] = value;
        }
      }
    },
    60_000,
  );
});

// ---------------------------------------------------------------------------
// Real fresh 0.5.13 smoke test (isolated XDG temp dir)
// ---------------------------------------------------------------------------

interface SmokeStep {
  step: string;
  [key: string]: unknown;
}

interface SmokeEvidence {
  ok?: boolean;
  error?: string | null;
  steps?: SmokeStep[];
}

function collectFreshLogs(dir: string): string {
  const logsDir = join(dir, "state", "fresh", "logs");
  if (!existsSync(logsDir)) return "";
  const parts: string[] = [];
  for (const entry of readdirSync(logsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".log")) continue;
    parts.push(`--- ${entry.name} ---\n${readFileSync(join(logsDir, entry.name), "utf8")}`);
  }
  return parts.join("\n");
}

describe("Fresh real binary smoke test", () => {
  test.skipIf(freshVersion === null)(
    "fresh 0.5.13 loads the built IIFE plugin, renders the demo buffer and runs commands",
    async () => {
      const { text: bundleText } = ensureFreshBundle();
      const dir = mkdtempSync(join(tmpdir(), "niri-layout-fresh-smoke-"));
      const configDir = join(dir, "config", "fresh");
      const pluginsDir = join(configDir, "plugins");
      const evidencePath = join(dir, "evidence.json");
      mkdirSync(pluginsDir, { recursive: true });
      mkdirSync(join(dir, "data"), { recursive: true });
      mkdirSync(join(dir, "state"), { recursive: true });
      mkdirSync(join(dir, "cache"), { recursive: true });
      writeFileSync(join(pluginsDir, "niri-layout.ts"), bundleText);
      writeFileSync(
        join(configDir, "init.ts"),
        `const editor = getEditor();
(async function () {
  const result = { ok: false, steps: [], error: null };
  try {
    const opened = await editor.runCommand(${JSON.stringify(FRESH_DEMO_COMMANDS.open)});
    await editor.flush();
    const bufferId = editor.getActiveBufferId();
    const text = await editor.getBufferText(bufferId);
    result.steps.push({
      step: "open",
      opened: opened === true,
      bufferId,
      length: text.length,
      lineCount: text.split("\\n").length,
      hasScenario: text.indexOf("[Scenario: code-graph]") >= 0,
      hasFrameContent:
        text.indexOf("loadLayout") >= 0 || text.indexOf("computeGeometry") >= 0,
    });
    const reopened = await editor.runCommand(${JSON.stringify(FRESH_DEMO_COMMANDS.open)});
    await editor.flush();
    result.steps.push({
      step: "reopen",
      reopened: reopened === true,
      sameBuffer: editor.getActiveBufferId() === bufferId,
    });
    const blender = await editor.runCommand(${JSON.stringify(FRESH_DEMO_COMMANDS.openBlender)});
    await editor.flush();
    const blenderText = await editor.getBufferText(editor.getActiveBufferId());
    result.steps.push({
      step: "blender",
      ran: blender === true,
      hasScenario: blenderText.indexOf("[Scenario: blender]") >= 0,
      hasCube: blenderText.indexOf("Cube") >= 0,
    });
    const lang = await editor.runCommand(${JSON.stringify(FRESH_DEMO_COMMANDS.toggleLanguage)});
    const theme = await editor.runCommand(${JSON.stringify(FRESH_DEMO_COMMANDS.cycleTheme)});
    await editor.flush();
    result.steps.push({
      step: "toggle",
      lang: lang === true,
      theme: theme === true,
    });
    result.ok = true;
  } catch (error) {
    result.error = String(error) + " " + (error && error.stack ? error.stack : "");
  }
  editor.writeFile(${JSON.stringify(evidencePath)}, JSON.stringify(result));
})();
`,
      );

      const env: Record<string, string | undefined> = {
        ...process.env,
        HOME: dir,
        XDG_CONFIG_HOME: join(dir, "config"),
        XDG_DATA_HOME: join(dir, "data"),
        XDG_STATE_HOME: join(dir, "state"),
        XDG_CACHE_HOME: join(dir, "cache"),
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
      };
      delete env.FRESH_SESSION;

      const proc = Bun.spawn(["fresh", "--no-restore"], {
        cwd: dir,
        env,
        terminal: { cols: 120, rows: 36 },
      });
      try {
        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline && !existsSync(evidencePath)) {
          await Bun.sleep(50);
        }
        await Bun.sleep(150);
        if (!existsSync(evidencePath)) {
          throw new Error(
            `fresh smoke evidence was not written\n${collectFreshLogs(dir).slice(-4000)}`,
          );
        }
        const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as SmokeEvidence;
        expect(evidence.error ?? null).toBeNull();
        expect(evidence.ok).toBe(true);
        const steps = evidence.steps ?? [];
        const openStep = steps.find((step) => step.step === "open");
        expect(openStep).toMatchObject({
          opened: true,
          hasScenario: true,
          hasFrameContent: true,
        });
        expect(Number(openStep?.length)).toBeGreaterThan(500);
        expect(Number(openStep?.lineCount)).toBeGreaterThan(20);
        expect(steps.find((step) => step.step === "reopen")).toMatchObject({
          reopened: true,
          sameBuffer: true,
        });
        expect(steps.find((step) => step.step === "blender")).toMatchObject({
          ran: true,
          hasScenario: true,
          hasCube: true,
        });
        expect(steps.find((step) => step.step === "toggle")).toMatchObject({
          lang: true,
          theme: true,
        });

        const logs = collectFreshLogs(dir);
        expect(logs).not.toMatch(/JS error in|Uncaught|SyntaxError|ReferenceError|TypeError/);
        expect(logs).not.toMatch(/\b[1-9]\d* errors\b/);
        expect(logs).toMatch(/Discovered 1 plugins, 0 errors/);
      } finally {
        try {
          proc.kill("SIGTERM");
        } catch {
          // Process may already have exited.
        }
        const exited = await Promise.race([
          proc.exited.then(() => true),
          Bun.sleep(1500).then(() => false),
        ]);
        if (!exited) {
          try {
            proc.kill("SIGKILL");
          } catch {
            // Ignore kill errors during cleanup.
          }
          await proc.exited;
        }
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
