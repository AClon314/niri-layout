/**
 * Shared demo pane hooks used by the main window, pop-out window/tab and PiP.
 *
 * The host keeps ownership of pane content while the DOM adapter owns the pane
 * shell and places `renderPaneTitle` / `renderPaneActions` into the header.
 * All iframe/shell controls live in the title bar; the TUI keeps rendering the
 * plain `pane.title` from the core document.
 */
import type { Pane } from "@niri-layout/core";
import type { PaneRenderContext } from "@niri-layout/dom";
import {
  mountShellPane,
  type ShellEditorLoader,
  type ShellHost,
  type ShellI18n,
  type ShellStateStore,
} from "@niri-layout/shell-web";
import {
  paneClassOf,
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
}

export interface DemoPaneHooks {
  paneClass: (pane: Pane) => string;
  renderPane: (
    pane: Pane,
    slot: HTMLElement,
    context?: PaneRenderContext,
  ) => void | (() => void);
  renderPaneTitle: (
    pane: Pane,
    slot: HTMLElement,
    context?: PaneRenderContext,
  ) => void | (() => void) | false;
  renderPaneActions: (
    pane: Pane,
    slot: HTMLElement,
    context?: PaneRenderContext,
  ) => void;
}

export function createDemoPaneHooks(env: DemoPaneHookEnv): DemoPaneHooks {
  return {
    paneClass: paneClassOf,
    renderPane(pane, slot, context) {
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
    },
    renderPaneTitle(pane, slot, context) {
      if (paneKindOf(pane) === "iframe") return renderIframeTitle(pane, slot, context?.root);
      // Decline the hook for other kinds: keep the default title text.
      return false;
    },
    renderPaneActions(pane, slot) {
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
    },
  };
}
