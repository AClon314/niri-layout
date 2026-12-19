import type { LayoutNode, Pane } from "@niri-layout/core";
import type { MountHooks, PaneRenderContext, StripChipContext } from "./mount-options.ts";

/** Host-defined pane type choice shown in the settings `newPaneType` radio rows and toolbars. */
export interface PaneTypeOption {
  id: string;
  label?: string;
  /**
   * Built-in/library-provided pane type (rendered in the first settings row).
   * Host-injected types (default) render in the second row.
   */
  builtin?: boolean;
}

/**
 * One pane type factory definition. Hooks are factories called when a pane of
 * this type is rendered; returning a cleanup disposes host resources when the
 * pane is removed/rebuilt. Nothing here is persisted in `LayoutDoc`.
 */
export interface PaneTypeDefinition {
  id: string;
  label?: string | (() => string);
  /** Built-in/library type (first chooser row); host types default to the second row. */
  builtin?: boolean;
  /** Optional title applied by host factories when `pane.title` is omitted. */
  defaultTitle?: string;
  renderPane?: MountHooks["renderPane"];
  renderPaneTitle?: MountHooks["renderPaneTitle"];
  renderPaneActions?: MountHooks["renderPaneActions"];
  renderStripChip?: MountHooks["renderStripChip"];
  /** mark this pane type as owning raw input (layout drag/wheel/shortcuts yield). */
  exclusive?: boolean | ((pane: Pane) => boolean);
}

export interface PaneTypeRegistryOptions {
  /** Entry id used when a pane has no `paneType` or an unknown one. */
  fallback?: string;
  /** Custom resolution (e.g. demo's stable id-hash fallback for legacy panes). */
  resolve?: (pane: Pane, registry: PaneTypeRegistry) => PaneTypeDefinition | undefined;
}

export interface PaneTypeRegistry {
  readonly entries: readonly PaneTypeDefinition[];
  get(id: string | undefined): PaneTypeDefinition | undefined;
  resolve(pane: Pane): PaneTypeDefinition | undefined;
  options(): PaneTypeOption[];
  hooks(): Pick<
    MountHooks,
    "renderPane" | "renderPaneTitle" | "renderPaneActions" | "renderStripChip" | "paneExclusive"
  >;
}

/**
 * Create a formal pane-type registry from factory definitions. The renderer
 * will invoke the definitions through `hooks()`; host instances never enter the
 * document. Kept DOM-free so tests/headless tooling can inspect options/hooks.
 */
export function createPaneTypeRegistry(
  definitions: readonly PaneTypeDefinition[],
  config: PaneTypeRegistryOptions = {},
): PaneTypeRegistry {
  const entries: PaneTypeDefinition[] = [];
  const byId = new Map<string, PaneTypeDefinition>();
  for (const definition of definitions) {
    if (!definition.id || byId.has(definition.id)) continue;
    byId.set(definition.id, definition);
    entries.push(definition);
  }
  const resolve = (pane: Pane): PaneTypeDefinition | undefined => {
    const custom = config.resolve?.(pane, registry);
    if (custom) return custom;
    if (pane.paneType) {
      const declared = byId.get(pane.paneType);
      if (declared) return declared;
    }
    return config.fallback ? byId.get(config.fallback) : undefined;
  };
  const registry: PaneTypeRegistry = {
    entries,
    get(id) {
      return id ? byId.get(id) : undefined;
    },
    resolve,
    options() {
      return entries.map((entry) => {
        const label =
          typeof entry.label === "function" ? entry.label() : (entry.label ?? entry.id);
        return {
          id: entry.id,
          label,
          builtin: entry.builtin === true,
        };
      });
    },
    hooks() {
      const resolvePane = (pane: Pane): PaneTypeDefinition | undefined => resolve(pane);
      const resolveNode = (node: LayoutNode): PaneTypeDefinition | undefined =>
        node.kind === "pane" ? resolve(node) : undefined;
      const hasStripChip = entries.some((entry) => typeof entry.renderStripChip === "function");
      return {
        renderPane(pane, slot, context: PaneRenderContext) {
          return resolvePane(pane)?.renderPane?.(pane, slot, context);
        },
        renderPaneTitle(pane, slot, context: PaneRenderContext) {
          const entry = resolvePane(pane);
          return entry?.renderPaneTitle ? entry.renderPaneTitle(pane, slot, context) : false;
        },
        renderPaneActions(pane, slot, context: PaneRenderContext) {
          return resolvePane(pane)?.renderPaneActions?.(pane, slot, context);
        },
        ...(hasStripChip
          ? {
              renderStripChip(node: LayoutNode, content: HTMLElement, context: StripChipContext) {
                const entry = resolveNode(node);
                return entry?.renderStripChip ? entry.renderStripChip(node, content, context) : false;
              },
            }
          : {}),
        paneExclusive(pane) {
          const entry = resolvePane(pane);
          if (!entry) return false;
          return typeof entry.exclusive === "function"
            ? entry.exclusive(pane)
            : entry.exclusive === true;
        },
      };
    },
  };
  return registry;
}
