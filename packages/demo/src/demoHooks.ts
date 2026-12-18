/**
 * Shared demo pane hooks used by the main window, pop-out window/tab and PiP.
 *
 * Formalized through `createPaneTypeRegistry` from `@niri-layout/dom`: every
 * demo pane kind is one factory definition (builtin vs host rows preserved for
 * settings/toolbar order), and the registry produces the `MountHooks` consumed
 * by the DOM adapter. Pane instances stay host-owned; hooks return cleanup.
 */
import type { Pane } from "@niri-layout/core";
import {
  createPaneTypeRegistry,
  type MountHooks,
  type PaneTypeDefinition,
  type PaneTypeRegistry,
} from "@niri-layout/dom";
import {
  mountShellPane,
  type ShellEditorLoader,
  type ShellHost,
  type ShellI18n,
  type ShellStateStore,
} from "@niri-layout/shell-web";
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
  /** Main window supplies the live history pane renderer. */
  renderHistory?: (pane: Pane, slot: HTMLElement) => void | (() => void);
  /** Close button in the pane header (main commits, popouts post a command). */
  closePane: (paneId: string) => void;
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
    if (kind === "history" && env.renderHistory) return env.renderHistory(pane, slot);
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
  const renderPaneActions: NonNullable<MountHooks["renderPaneActions"]> = (pane, slot) => {
    const close = slot.ownerDocument.createElement("button");
    close.type = "button";
    close.className = "pane-close-btn";
    close.textContent = "×";
    const title = pane.title ?? pane.id;
    const tt = env.i18n;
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
