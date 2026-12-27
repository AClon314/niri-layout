/**
 * Shared demo pane hooks used by the main window, pop-out window/tab and PiP.
 *
 * Formalized through `createPaneTypeRegistry` from `@niri-layout/dom`: every
 * demo pane kind is one factory definition (builtin vs host rows preserved for
 * settings/toolbar order), and the registry produces the `MountHooks` consumed
 * by the DOM adapter. Pane instances stay host-owned; hooks return cleanup.
 */
import { resolveLayerWindow, type LayerId } from "@niri-layout/core";
import {
  createPaneTypeRegistry,
  type MountHooks,
  type PaneTypeDefinition,
  type PaneTypeRegistry,
} from "@niri-layout/dom";
import { mountShellPane, type ShellEditorLoader } from "@niri-layout/dom/shell";
import type { ShellHost, ShellI18n, ShellStateStore } from "@niri-layout/shell";
import {
  ALL_PANE_KINDS,
  BUILTIN_PANE_KINDS,
  paneKindOf,
  renderIframeTitle,
  renderPaneContent,
} from "./layoutDoc.ts";

export interface DemoPaneHookEnv {
  i18n: ShellI18n;
  shellStore: ShellStateStore;
  shellHost: ShellHost;
  loadEditor?: ShellEditorLoader;
  /** Optional live preference: false forces the native plain-text fallback. */
  shouldLoadEditor?: () => boolean;
  /** Close button in the pane header (main commits, popouts post a command). */
  closePane: (paneId: string) => void;
  /** Window-layer controls shown before the pane close button. */
  windowLayerAction?: (
    action: "minimize" | "maximize" | "dock" | "close",
    layerId: LayerId,
  ) => void;
  /** Localized pane-kind label (registry choices stay dynamic across locale changes). */
  paneTypeLabel?: (kind: string) => string;
}

export interface DemoPaneHooks {
  registry: PaneTypeRegistry;
  hooks: MountHooks;
}

export function createDemoPaneHooks(env: DemoPaneHookEnv): DemoPaneHooks {
  const renderPane: NonNullable<MountHooks["renderPane"]> = (pane, slot, context) => {
    const kind = paneKindOf(pane);
    if (kind === "shell") {
      const titleSlot =
        context?.titleSlot ??
        slot.closest<HTMLElement>(".nl-pane")?.querySelector<HTMLElement>(
          ":scope > .nl-pane-header > .nl-pane-title > .nl-pane-title-slot",
        ) ??
        undefined;
      const loadEditor =
        env.loadEditor && (env.shouldLoadEditor?.() ?? true) ? env.loadEditor : undefined;
      return mountShellPane(slot, {
        pane,
        i18n: env.i18n,
        host: env.shellHost,
        store: env.shellStore,
        ...(loadEditor ? { loadEditor } : {}),
        ...(titleSlot ? { titleSlot } : {}),
      });
    }
    return renderPaneContent(pane, slot, context?.root);
  };
  const renderPaneTitle: NonNullable<MountHooks["renderPaneTitle"]> = (pane, slot, context) => {
    if (paneKindOf(pane) === "iframe") return renderIframeTitle(pane, slot, context?.root);
    return false;
  };
  const renderPaneActions: NonNullable<MountHooks["renderPaneActions"]> = (pane, slot, context) => {
    const tt = env.i18n;
    const title = pane.title ?? pane.id;
    const layerWindow = context ? resolveLayerWindow(context.layer) : null;
    if (layerWindow && env.windowLayerAction) {
      const layerId = context.layerId;
      const windowTitle = context.layer.name?.trim() || title;
      const maximized = layerWindow.state === "maximized";
      const controls: Array<{
        action: "minimize" | "maximize" | "dock" | "close";
        icon: string;
        labelKey: string;
        ariaKey: string;
        params: Record<string, string>;
      }> = [
        {
          action: "minimize",
          icon: "−",
          labelKey: "demo.window.actions.minimize",
          ariaKey: "demo.window.actions.minimizeAria",
          params: { title: windowTitle },
        },
        {
          action: "maximize",
          icon: maximized ? "❐" : "□",
          labelKey: maximized
            ? "demo.window.actions.restore"
            : "demo.window.actions.maximize",
          ariaKey: maximized
            ? "demo.window.actions.restoreAria"
            : "demo.window.actions.maximizeAria",
          params: { title: windowTitle },
        },
        {
          action: "dock",
          icon: "⇲",
          labelKey: "demo.window.actions.dock",
          ariaKey: "demo.window.actions.dockAria",
          params: { title: windowTitle },
        },
        {
          action: "close",
          icon: "×",
          labelKey: "demo.window.actions.close",
          ariaKey: "demo.window.actions.closeAria",
          params: { title: windowTitle },
        },
      ];
      for (const control of controls) {
        const button = slot.ownerDocument.createElement("button");
        button.type = "button";
        button.className = `pane-window-action pane-window-${control.action}`;
        button.dataset.windowAction = control.action;
        button.dataset.layerId = layerId;
        button.textContent = control.icon;
        button.title = tt.t(control.labelKey);
        button.setAttribute("aria-label", tt.t(control.ariaKey, control.params));
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          env.windowLayerAction?.(control.action, layerId);
        });
        slot.appendChild(button);
      }
    }
    const close = slot.ownerDocument.createElement("button");
    close.type = "button";
    close.className = "pane-close-btn";
    close.textContent = "×";
    close.title = tt.t("demo.pane.closeTitle", { title });
    close.setAttribute("aria-label", tt.t("demo.pane.closeAria", { title }));
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      env.closePane(pane.id);
    });
    slot.appendChild(close);
  };

  const builtin = new Set<string>(BUILTIN_PANE_KINDS);
  const definitions: PaneTypeDefinition[] = ALL_PANE_KINDS.map((kind) => ({
    id: kind,
    label: () => env.paneTypeLabel?.(kind) ?? kind,
    builtin: builtin.has(kind),
    renderPane,
    renderPaneTitle: kind === "iframe" ? renderPaneTitle : () => false,
    renderPaneActions,
    ...(kind === "iframe" ? { exclusive: true } : {}),
  }));
  const registry = createPaneTypeRegistry(definitions, {
    // Legacy docs without paneType (or unknown host types) map through the
    // demo's deterministic paneKindOf fallback; no title-prefix inference.
    resolve: (pane, reg) => reg.get(paneKindOf(pane)),
  });
  return { registry, hooks: registry.hooks() };
}
