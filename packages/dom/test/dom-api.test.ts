import { describe, expect, test } from "bun:test";
import { emptyLayout, type LayoutNode } from "@niri-layout/core";
import { createPaneTypeRegistry, type PaneTypeDefinition } from "../src/pane-types.ts";
import { resolveMountOptions } from "../src/mount-options-resolve.ts";

describe("DOM package public API namespaces and pane type factories", () => {
  test("createPaneTypeRegistry exposes builtin/host rows, dynamic labels, factory cleanup and exclusivity", () => {
    let renders = 0;
    let disposed = 0;
    const defs: PaneTypeDefinition[] = [
      {
        id: "shell",
        builtin: true,
        label: () => "Shell!",
        renderPane: () => {
          renders += 1;
          return () => {
            disposed += 1;
          };
        },
        renderPaneTitle: () => () => undefined,
      },
      {
        id: "graph",
        label: "Graph",
        renderPaneActions: () => () => undefined,
        exclusive: (pane) => pane.id === "locked",
      },
      { id: "shell", label: "duplicate ignored", builtin: false },
    ];
    const registry = createPaneTypeRegistry(defs, { fallback: "shell" });
    expect(registry.entries.map((entry) => entry.id)).toEqual(["shell", "graph"]);
    expect(registry.options()).toEqual([
      { id: "shell", label: "Shell!", builtin: true },
      { id: "graph", label: "Graph", builtin: false },
    ]);
    const hooks = registry.hooks();
    const pane = { id: "p1", kind: "pane" as const, paneType: "shell", title: "P1" };
    const slot = null as unknown as HTMLElement;
    const context = null as unknown as never;
    const cleanup = hooks.renderPane?.(pane, slot, context);
    expect(renders).toBe(1);
    if (typeof cleanup === "function") cleanup();
    expect(disposed).toBe(1);
    expect(hooks.renderPaneTitle?.(pane, slot, context)).toBeInstanceOf(Function);
    expect(hooks.paneExclusive?.(pane)).toBe(false);
    const locked = { id: "locked", kind: "pane" as const, paneType: "graph" };
    expect(hooks.paneExclusive?.(locked)).toBe(true);
    // Missing/unknown types fall back deterministically.
    expect(registry.resolve({ id: "x", kind: "pane" as const })).toBe(registry.get("shell"));
    expect(registry.resolve({ id: "x", kind: "pane" as const, paneType: "unknown" })).toBe(
      registry.get("shell"),
    );
  });

  test("strip chips keep default titles for other pane types and pipes, but void takes over", () => {
    const cleanup = () => undefined;
    const { renderStripChip } = createPaneTypeRegistry([
      {
        id: "graph",
        renderStripChip(node) {
          if (node.id === "default") return false;
          if (node.id === "managed") return cleanup;
        },
      },
      { id: "blank" },
    ]).hooks();
    const render = (node: LayoutNode) => renderStripChip!(node, {} as HTMLElement, null as never);
    const graph = { kind: "pane" as const, paneType: "graph" };
    expect(render({ ...graph, id: "custom" })).toBeUndefined();
    expect(render({ ...graph, id: "default" })).toBe(false);
    expect(render({ ...graph, id: "managed" })).toBe(cleanup);
    expect(render({ kind: "pane", id: "b", paneType: "blank" })).toBe(false);
    expect(render({ kind: "pane", id: "untyped" })).toBe(false);
    expect(render({ kind: "pipe", id: "group", flowAxis: "x", children: [], label: "Group" })).toBe(false);
  });

  test("resolveMountOptions flattens namespaced groups and installs registry hooks", () => {
    const registry = createPaneTypeRegistry([
      { id: "blank", builtin: true, label: "Blank" },
      { id: "graph", label: "Graph" },
    ]);
    let commands = 0;
    const doc = emptyLayout();
    const resolved = resolveMountOptions({
      doc,
      geometry: { options: { padding: 0 }, bounds: { minPipeSize: 123 }, measure: false },
      camera: { animation: false, duration: 0, center: "continuous" },
      appearance: {
        theme: "warm",
        density: "compact",
        className: "host-surface",
        showSplitters: true,
      },
      interaction: false,
      hooks: { paneTypeRegistry: registry },
      callbacks: {
        onCommand: () => {
          commands += 1;
        },
      },
    });
    expect(resolved.options.padding).toBe(0);
    expect(resolved.bounds.minPipeSize).toBe(123);
    expect(resolved.measure).toBe(false);
    expect(resolved.cameraAnimation).toBe(false);
    expect(resolved.cameraDuration).toBe(0);
    expect(resolved.cameraCenter).toBe("continuous");
    expect(resolved.theme).toBe("warm");
    expect(resolved.density).toBe("compact");
    expect(resolved.className).toBe("host-surface");
    expect(resolved.showSplitters).toBe(true);
    expect(resolved.interactive).toBe(false);
    expect(typeof resolved.renderPane).toBe("function");
    const paneTypes =
      typeof resolved.paneTypes === "function" ? resolved.paneTypes() : resolved.paneTypes;
    expect(paneTypes).toEqual([
      { id: "blank", label: "Blank", builtin: true },
      { id: "graph", label: "Graph", builtin: false },
    ]);
    resolved.onCommand?.({ type: "set-title-double-click" as never } as never);
    expect(commands).toBe(1);
  });
});
