import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  createLayout,
  type LayoutCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import { createNiriShellApi, type ShellHost } from "../src/index.ts";

function makeLayerHost(docRef: { current: LayoutDoc }) {
  const commands: LayoutCommand[] = [];
  const host: ShellHost = {
    kinds: ["shell"],
    addPane() {
      return "p";
    },
    addPipe() {
      return "pipe";
    },
    runAction() {
      return true;
    },
    closeAll() {},
    getDoc: () => docRef.current,
    dispatch(list) {
      for (const command of list) {
        commands.push(command);
        docRef.current = applyCommand(docRef.current, command);
      }
    },
  };
  return { host, commands };
}

describe("shell layer primitives for layer metadata", () => {
  test("LayerInfo exposes resolved name/opacity/pointerEvents/interactive", () => {
    const docRef = {
      current: createLayout({
        activeLayerId: "main",
        layers: [
          {
            id: "main",
            name: "Main Layer",
            opacity: 0.5,
            world: { x: 10, y: 20 },
            root: { kind: "pipe", id: "r-main", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
          },
          {
            id: "through",
            pointerEvents: "none",
            root: { kind: "pipe", id: "r-through", flowAxis: "x", children: [] },
          },
          {
            id: "plain",
            root: { kind: "pipe", id: "r-plain", flowAxis: "x", children: [] },
          },
        ],
      }),
    };
    const { host } = makeLayerHost(docRef);
    const api = createNiriShellApi(host);
    const list = api.layer.list();
    const main = list.find((layer) => layer.id === "main")!;
    const through = list.find((layer) => layer.id === "through")!;
    const plain = list.find((layer) => layer.id === "plain")!;
    expect(main).toMatchObject({
      name: "Main Layer",
      opacity: 0.5,
      pointerEvents: "auto",
      interactive: true,
      visible: true,
      detached: false,
      active: true,
    });
    expect(through).toMatchObject({
      opacity: 1,
      pointerEvents: "none",
      interactive: false,
    });
    expect("name" in through).toBe(false);
    expect(plain).toMatchObject({
      opacity: 1,
      pointerEvents: "auto",
      interactive: true,
    });
    expect("name" in plain).toBe(false);

    // Search by name, target string name and interactive/pointerEvents filters.
    expect(api.layer.search({ name: "Main" }).map((layer) => layer.id)).toEqual(["main"]);
    expect(api.layer.get("Main Layer")?.id).toBe("main");
    expect(api.layer.search({ interactive: false }).map((layer) => layer.id)).toEqual(["through"]);
    expect(api.layer.search({ pointerEvents: "none" }).map((layer) => layer.id)).toEqual(["through"]);
    expect(api.layer.get()?.id).toBe("main");
    expect(api.layer.search({ opacity: "0.5" }).map((layer) => layer.id)).toEqual(["main"]);
  });

  test("layer.set dispatches name/opacity/pointerEvents core commands and no-ops unchanged values", () => {
    const docRef = {
      current: createLayout({
        activeLayerId: "main",
        layers: [
          {
            id: "main",
            root: { kind: "pipe", id: "r-main", flowAxis: "x", children: [{ kind: "pane", id: "a" }] },
          },
          {
            id: "other",
            root: { kind: "pipe", id: "r-other", flowAxis: "x", children: [] },
          },
        ],
      }),
    };
    const { host, commands } = makeLayerHost(docRef);
    const api = createNiriShellApi(host);

    const renamed = api.layer.set("main", {
      name: "  Renamed  ",
      opacity: 0.25,
      pointerEvents: "none",
    });
    expect(renamed).toMatchObject({
      id: "main",
      name: "Renamed",
      opacity: 0.25,
      pointerEvents: "none",
      interactive: false,
      active: false,
    });
    expect(commands).toContainEqual({ type: "set-layer-name", layerId: "main", name: "  Renamed  " });
    expect(commands).toContainEqual({ type: "set-layer-opacity", layerId: "main", opacity: 0.25 });
    expect(commands).toContainEqual({
      type: "set-layer-pointer-events",
      layerId: "main",
      pointerEvents: "none",
    });
    expect(docRef.current.activeLayerId).toBe("other");
    // Locked layer cannot be activated through the API (no command dispatched).
    const beforeActivate = commands.length;
    expect(api.layer.activate("main")).toMatchObject({ id: "main", active: false, interactive: false });
    expect(commands.length).toBe(beforeActivate);

    // Same values do not dispatch new commands; null clears name/opacity and auto unlocks.
    const beforeClear = commands.length;
    api.layer.set("main", { name: "Renamed", opacity: 0.25, pointerEvents: "none" });
    expect(commands.length).toBe(beforeClear);
    const cleared = api.layer.set("main", { name: null, opacity: null, pointerEvents: "auto" });
    expect("name" in cleared!).toBe(false);
    expect(cleared).toMatchObject({ opacity: 1, pointerEvents: "auto", interactive: true });
    expect(commands).toContainEqual({ type: "set-layer-name", layerId: "main", name: null });
    expect(commands).toContainEqual({ type: "set-layer-opacity", layerId: "main", opacity: null });
    expect(commands).toContainEqual({
      type: "set-layer-pointer-events",
      layerId: "main",
      pointerEvents: "auto",
    });
    // Unlocking does not steal focus.
    expect(docRef.current.activeLayerId).toBe("other");
    // Unlocked layer can now be activated from the API.
    expect(api.layer.activate("main")).toMatchObject({ id: "main", active: true });
    expect(commands).toContainEqual({ type: "focus-layer", layerId: "main" });
    expect(api.help()).toContain("pointerEvents?");
  });
});
