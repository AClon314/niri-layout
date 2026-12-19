/**
 * Host shortcut action routing.
 *
 * The shortcut registry resolves physical keys to a stable action id; this
 * module decides which visible surface that action targets. Focus is the
 * source of truth:
 * - editable targets keep their keys (no host action);
 * - the help sheet is modal and only `help` may close it;
 * - `input-exclusive` / `toggle-floating` remain available in exclusive and
 *   non-layout priority modes (the layout adapter's escape hatches);
 * - explicit runtime exclusive input and non-layout priority block ordinary
 *   actions;
 * - while a floating window owns focus, global host actions still run, close
 *   targets the focused floating window, and layout-bound actions are claimed
 *   without touching the background layout.
 */

export type ActionSurface = "layout" | "floating";

export type ShortcutScope =
  | "global"
  | "layout"
  | "close"
  | "toggle-floating"
  | "exclusive";

const ACTION_SCOPES: Readonly<Record<string, ShortcutScope>> = {
  // Host history + appearance/preferences + modal help.
  undo: "global",
  redo: "global",
  copy: "global",
  theme: "global",
  density: "global",
  "drag-preview": "global",
  "shell-editor": "global",
  layers: "global",
  "floating-windows": "global",
  help: "global",
  // Layout close-pane closes the active pane; floating closes the focused window.
  "close-pane": "close",
  // Escape hatches that stay available in exclusive / host-first modes.
  "input-exclusive": "exclusive",
  "toggle-floating": "toggle-floating",
  // Layout-document actions never leak to the background while floating.
  "add-pane": "layout",
  "add-pipe": "layout",
  "close-pipe": "layout",
  "history-pane": "layout",
  "shell-pane": "layout",
  reset: "layout",
  "pipe-flow": "layout",
  "group-meta": "layout",
  "strip-cycle": "layout",
  "layer-prev": "layout",
  "layer-next": "layout",
  overlay: "layout",
  "popout-layer": "layout",
  "popout-pip": "layout",
  "popout-window": "layout",
  "popout-tab": "layout",
  import: "layout",
  shortcuts: "layout",
};

export function actionScope(actionId: string): ShortcutScope {
  return ACTION_SCOPES[actionId] ?? "layout";
}

export interface ShortcutRouteContext {
  actionId: string;
  surface: ActionSurface;
  helpOpen: boolean;
  explicitExclusive: boolean;
  layoutPriority: boolean;
}

export type ShortcutRoute =
  | { kind: "run"; actionId: string }
  | { kind: "close-floating" }
  | { kind: "toggle-floating"; floatingOnly: boolean }
  | { kind: "skip"; claim: boolean };

export function routeShortcutAction(context: ShortcutRouteContext): ShortcutRoute {
  const { actionId, surface, helpOpen, explicitExclusive, layoutPriority } = context;
  if (helpOpen) {
    return actionId === "help"
      ? { kind: "run", actionId }
      : { kind: "skip", claim: false };
  }
  const scope = actionScope(actionId);
  if (scope === "exclusive") return { kind: "run", actionId };
  if (scope === "toggle-floating") {
    return { kind: "toggle-floating", floatingOnly: surface === "floating" };
  }
  if (explicitExclusive || !layoutPriority) return { kind: "skip", claim: false };
  if (surface === "floating") {
    if (scope === "global") return { kind: "run", actionId };
    if (scope === "close") return { kind: "close-floating" };
    return { kind: "skip", claim: true };
  }
  return { kind: "run", actionId };
}

/** Inputs, editors and other text-entry surfaces keep their keyboard. */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "input, textarea, select, [contenteditable]:not([contenteditable='false']), .cm-content",
    ) !== null
  );
}
