/**
 * Demo-only drag backend helpers: environment detection and the pure
 * preference cycle. The selected preference lives in the document-global
 * `LayoutDoc.dragBackend` field (`"auto"` when omitted), so it is undoable,
 * persisted/exported with the layout and synced to pop-outs via their doc
 * snapshot. This module never touches localStorage or LayoutDoc.
 */
import type { DocDragBackend } from "@niri-layout/core";

export {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  isChromiumMobileEnvironment,
  selectDragBackendForEnvironment,
} from "@niri-layout/dom";

export const DRAG_BACKEND_PREFERENCES: readonly DocDragBackend[] = [
  "auto",
  "pointer",
  "native",
];

/** Cycle the document-global preference: auto → pointer → native → auto. */
export function nextDragBackendPreference(mode: DocDragBackend): DocDragBackend {
  if (mode === "auto") return "pointer";
  if (mode === "pointer") return "native";
  return "auto";
}
