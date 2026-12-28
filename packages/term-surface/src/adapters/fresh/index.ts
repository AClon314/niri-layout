/**
 * `term-surface/fresh` — Fresh editor virtual-buffer adapter for the terminal
 * surface layer. Zero runtime dependencies, zero host/runtime globals,
 * QuickJS/IIFE-friendly.
 */
export type {
  FreshAppLike,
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
  buildDefaultFreshBindings,
  freshKeySpec,
  freshKeyToTuiEvent,
  freshMouseClickToTuiEvent,
  freshMouseScrollToTuiEvent,
  parseFreshModifiers,
  translateFreshMouseClick,
  translateFreshMouseScroll,
} from "./input.ts";
export { mountTuiInFresh } from "./mount.ts";
