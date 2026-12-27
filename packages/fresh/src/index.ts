/**
 * `@niri-layout/fresh` — Fresh editor virtual-buffer adapter for
 * `@niri-layout/tui`. Zero runtime dependencies, zero Node/browser globals,
 * QuickJS/IIFE-friendly; `@niri-layout/tui` stays Fresh-agnostic.
 */
export type {
  FreshBufferClosedEvent,
  FreshClickTracker,
  FreshCreateVirtualBufferOptions,
  FreshEditorLike,
  FreshInlineOverlay,
  FreshModeBinding,
  FreshMountOptions,
  FreshMouseClickEvent,
  FreshMouseScrollEvent,
  FreshOverlayColor,
  FreshOverlayOptions,
  FreshRegisterHandler,
  FreshResizeEvent,
  FreshRgb,
  FreshScreenSize,
  FreshSessionHandle,
  FreshStyledSegment,
  FreshTextPropertyEntry,
  FreshViewportInfo,
  FreshViewportSize,
  FreshVirtualBufferResult,
  TuiAppLike,
} from "./types.ts";
export {
  tuiFrameToFreshEntries,
  utf8ByteOffsetToDisplayCol,
  type FreshFrameConversion,
} from "./frame.ts";
export {
  DEFAULT_FRESH_MODE_BINDINGS,
  freshKeySpec,
  freshKeyToTuiEvent,
  freshMouseClickToTuiEvent,
  freshMouseScrollToTuiEvent,
  parseFreshModifiers,
} from "./input.ts";
export { mountTuiInFresh } from "./mount.ts";
