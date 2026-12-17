/**
 * Activation primitives shared by the renderer, pointer/keyboard interaction
 * and hosts.
 *
 * One entry point — `activate(target, options)` — resolves a target (Pane or
 * Pipe) to the pane that should become active inside its layer, optionally
 * emits `focus-pane`, moves DOM focus and moves the scroll camera according to
 * an explicit policy. Keeping provenance (`by`) and camera policy separate
 * avoids scattering slightly-different emit/focus/scroll orders across input
 * handlers.
 */
import type { NodeId, PaneId } from "@niri-layout/core";

/** Built-in activation sources; custom host strings are also accepted. */
export type ActivationBy =
  | "api"
  | "pointer"
  | "strip"
  | "wheel"
  | "keyboard"
  | "settings"
  | "focus"
  | "drag";

/**
 * Camera policy for an activation:
 * - `"none"` / `null`: preserve the current scroll offsets.
 * - `"nearest"`: minimal reveal so the active pane is fully visible.
 * - `"start"` / `"center"`: align the active pane in each ancestor pipe.
 */
export type ActivationCamera = "none" | "nearest" | "start" | "center";

export interface ActivateOptions {
  /** Provenance forwarded to `onActivate` (handy for logs/tests). Default `"api"`. */
  by?: ActivationBy | (string & {});
  /** Scroll camera policy. Default `"none"`. */
  camera?: ActivationCamera | null;
  /** Move DOM focus to the resolved pane (with `preventScroll`). Default true. */
  focusDom?: boolean;
  /** Emit `focus-pane` so the document/layer follows. Default true. */
  emitCommand?: boolean;
  /** Close the built-in pipe settings panel before activating. Default false. */
  closeSettings?: boolean;
}

export interface ActivationEvent {
  /** The requested target (Pipe or Pane id). */
  targetId: NodeId;
  /** The pane actually activated (for a Pipe: active/first pane in it). */
  paneId: PaneId;
  /** Provenance string from `ActivateOptions.by`. */
  by: string;
  /** Resolved camera policy. */
  camera: ActivationCamera;
}
