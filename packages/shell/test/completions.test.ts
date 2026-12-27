import { describe, expect, test } from "bun:test";
import { createI18n, zh_CN } from "@niri-layout/i18n";
import { getShellCompletions } from "@niri-layout/shell";

const host = { kinds: ["graph", "shell", "blank"], actions: ["help", "theme"] };

describe("headless shell completions", () => {
  test("completes niri members, pane kinds and action ids", () => {
    expect(getShellCompletions("niri.", 5, host)?.from).toBe(5);
    expect(getShellCompletions("niri.", 5, host)?.options.map((o) => o.label)).toEqual([
      "pane",
      "pipe",
      "layer",
      "action",
      "help",
      "kinds",
    ]);
    const kind = getShellCompletions('niri.pane.add("', 'niri.pane.add("'.length, host);
    expect(kind?.options.map((o) => o.label)).toEqual(["graph", "shell", "blank"]);
    expect(kind?.from).toBe('niri.pane.add("'.length);
    const action = getShellCompletions('niri.action.run("', 'niri.action.run("'.length, host);
    expect(action?.options.map((o) => o.label)).toEqual(["help", "theme"]);
  });

  test("completes option keys, console methods and globals only in valid contexts", () => {
    expect(getShellCompletions("niri.pane.add({ ", 16, host)?.options.map((o) => o.label)).toEqual([
      "id",
      "title",
      "size",
      "pipeId",
    ]);
    expect(getShellCompletions("console.", 8, host)?.options.map((o) => o.label)).toEqual([
      "log",
      "info",
      "warn",
      "error",
      "debug",
      "table",
    ]);
    expect(getShellCompletions("con", 3, host)?.options.map((o) => o.label)).toEqual([
      "niri",
      "console",
      "print",
    ]);
    expect(getShellCompletions("other.", 6, host)).toBeNull();
  });

  test("uses injected i18n catalog for detail/info while labels stay stable", () => {
    const i18n = createI18n({ locale: "zh_CN", catalogs: { zh_CN } });
    const result = getShellCompletions("niri.", 5, { kinds: ["graph", "iframe"], actions: ["help"] }, i18n);
    const pane = result?.options.find((option) => option.label === "pane");
    expect(pane?.label).toBe("pane");
    expect(pane?.detail).toBe("命名空间");
    expect(pane?.info).toContain("窗格");
    const kindsDoc = 'niri.pane.add("';
    const kinds = getShellCompletions(kindsDoc, kindsDoc.length, host, i18n);
    expect(kinds?.options.find((option) => option.label === "graph")?.detail).toBe("窗格类型");
  });
});
