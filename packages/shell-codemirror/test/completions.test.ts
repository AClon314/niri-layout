import { describe, expect, test } from "bun:test";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { createNiriCompletionSource } from "../src/completions.ts";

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
