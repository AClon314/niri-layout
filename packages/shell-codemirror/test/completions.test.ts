import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { createI18n, zh_CN } from "@niri-layout/i18n";
import { createNiriCompletionSource } from "../src/completions.ts";
import { matchesEditorKeybinding } from "../src/index.ts";

function complete(doc: string, host: Parameters<typeof createNiriCompletionSource>[0]) {
  const state = EditorState.create({ doc });
  return createNiriCompletionSource(host)(new CompletionContext(state, doc.length, false));
}

describe("shell niri completion source", () => {
  const host = { kinds: ["graph", "shell", "blank"], actions: ["help", "theme"] };

  test("completes niri members from after the dot", () => {
    const result = complete("niri.", host);
    expect(result?.from).toBe(5);
    expect(result?.options.map((option) => option.label)).toEqual([
      "pane",
      "pipe",
      "layer",
      "action",
      "help",
      "kinds",
      "addPane",
      "addPipe",
      "runAction",
      "close_all",
      "closeAll",
    ]);
  });

  test("completes pane kinds inside addPane/addPipe first string argument", () => {
    for (const doc of ['niri.addPane("', "niri.addPipe('sh"]) {
      const result = complete(doc, host);
      expect(result?.options.map((option) => option.label)).toEqual(host.kinds);
    }
    const result = complete('niri.addPane("', host);
    expect(result?.from).toBe('niri.addPane("'.length);
  });

  test("completes host action ids inside runAction string", () => {
    const result = complete('niri.runAction("', host);
    expect(result?.options.map((option) => option.label)).toEqual(host.actions);
  });

  test("completes option keys, console methods and injected globals", () => {
    const keys = complete("niri.addPane({ ", host);
    expect(keys?.options.map((option) => option.label)).toEqual(["id", "title", "size", "pipeId"]);
    const consoleMembers = complete("console.", host);
    expect(consoleMembers?.options.map((option) => option.label)).toEqual([
      "log",
      "info",
      "warn",
      "error",
      "debug",
      "table",
    ]);
    const globals = complete("con", host);
    expect(globals?.options.map((option) => option.label)).toEqual(["niri", "console", "print"]);
  });

  test("does not suggest globals after an arbitrary member dot", () => {
    expect(complete("other.", host)).toBeNull();
  });
});


describe("shell completion i18n", () => {
  test("uses injected zh_CN catalog for info/detail while keeping labels stable", () => {
    const host = { kinds: ["graph", "iframe"], actions: ["help"] };
    const i18n = createI18n({ locale: "zh_CN", catalogs: { zh_CN } });
    const doc = "niri.";
    const state = EditorState.create({ doc });
    const result = createNiriCompletionSource(host, i18n)(new CompletionContext(state, doc.length, false));
    const addPane = result?.options.find((option) => option.label === "addPane");
    expect(addPane?.label).toBe("addPane");
    expect(addPane?.detail).toBe("(kind?, options?) ⇒ paneId");
    expect(addPane?.info).toContain("插入");
    const kindsDoc = 'niri.addPane("';
    const kindsState = EditorState.create({ doc: kindsDoc });
    const kinds = createNiriCompletionSource(host, i18n)(
      new CompletionContext(kindsState, kindsDoc.length, false),
    );
    expect(kinds?.options.find((option) => option.label === "iframe")?.detail).toBe("窗格类型");
  });
});

describe("CodeMirror default editor keybindings", () => {
  const key = (
    eventKey: string,
    modifiers: Partial<Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey">> = {},
  ) => ({
    key: eventKey,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
  });

  test("matches Shift+Backspace, Alt+Space and Mod+Enter", () => {
    expect(matchesEditorKeybinding(key("Backspace", { shiftKey: true }), "Shift+Backspace")).toBe(true);
    expect(matchesEditorKeybinding(key("Backspace"), "Shift+Backspace")).toBe(false);
    expect(matchesEditorKeybinding(key(" ", { altKey: true }), "Alt+Space")).toBe(true);
    expect(matchesEditorKeybinding(key(" ", { ctrlKey: true }), "Alt+Space")).toBe(false);
    expect(matchesEditorKeybinding(key("Enter", { ctrlKey: true }), "Mod+Enter")).toBe(true);
    expect(matchesEditorKeybinding(key("Enter", { metaKey: true }), "Mod+Enter")).toBe(true);
    expect(matchesEditorKeybinding(key("Enter"), "Mod+Enter")).toBe(false);
  });
});
