/**
 * term-surface — runtime-agnostic terminal surface primitives.
 *
 * Zero runtime dependencies, zero layout-framework imports, zero Node/browser
 * globals or timers in the core entry.
 */
export type {
  TermCapabilities,
  TermEvent,
  TermFocusEvent,
  TermFrame,
  TermKeyEvent,
  TermMouseButton,
  TermPointerEvent,
  TermRect,
  TermResizeEvent,
  TermRgb,
  TermStyle,
  TermStyledRun,
  TermSurfaceApp,
  TermTextEvent,
  TuiCapabilities,
  TuiEvent,
  TuiFocusEvent,
  TuiFrame,
  TuiKeyEvent,
  TuiMouseButton,
  TuiPointerEvent,
  TuiRect,
  TuiResizeEvent,
  TuiRgb,
  TuiStyle,
  TuiStyledRun,
  TuiTextEvent,
} from "./types.ts";
export {
  charDisplayWidth,
  graphemeDisplayWidth,
  padDisplay,
  resetWidthCaches,
  sliceDisplay,
  stringDisplayWidth,
  truncateDisplay,
  wrapDisplay,
} from "./width.ts";
export {
  mixRgb,
  oklchToRgb,
  parseOklchColor,
  rgbToAnsi256,
} from "./color.ts";
export {
  CellGrid,
  blitGrid,
  mergeStyles,
  normalizeStyle,
  styleEqual,
} from "./frame.ts";
