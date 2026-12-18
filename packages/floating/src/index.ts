/**
 * @niri-layout/floating — optional pure floating-window model.
 *
 * This entry is headless (zero DOM, zero runtime deps beyond the internal
 * zero-dependency i18n package used only by the DOM entry) and safe for
 * Node/Bun/Worker/TUI hosts. Use `@niri-layout/floating/dom` to mount the
 * native DOM controller.
 */
export {
  DEFAULT_FLOATING_MIN_HEIGHT,
  DEFAULT_FLOATING_MIN_WIDTH,
  DEFAULT_WORK_AREA,
  FLOATING_VERSION,
  cloneFloatingDoc,
  cloneFloatingWindow,
  createFloatingDoc,
  deserializeFloatingDoc,
  emptyFloatingDoc,
  getFloatingWindow,
  isFloatingRect,
  isFloatingSize,
  isFloatingWindowState,
  nextFloatingWindowId,
  repairFloatingDoc,
  serializeFloatingDoc,
  topmostFocusableWindow,
  validateFloatingDoc,
  type FloatingDoc,
  type FloatingPaneRef,
  type FloatingRect,
  type FloatingSize,
  type FloatingValidationResult,
  type FloatingWindow,
  type FloatingWindowId,
  type FloatingWindowState,
  type FloatingWorkArea,
} from "./model.ts";
export {
  applyFloatingCommand,
  applyFloatingCommands,
  describeFloatingCommand,
  isFloatingFocusCommand,
  validateFloatingCommand,
  type ApplyFloatingCommandsResult,
  type FloatingCommand,
  type FloatingWindowPatch,
} from "./commands.ts";
export {
  clampFloatingRect,
  floatingWindowMinSize,
  moveFloatingRect,
  resizeFloatingRect,
  resolveFloatingBox,
  resolveFloatingGeometry,
  resolveFloatingSnapTarget,
  resolveFloatingWorkArea,
  type FloatingBox,
  type FloatingGeometry,
  type FloatingGeometryOptions,
  type FloatingResizeDirection,
  type FloatingSnapTarget,
} from "./geometry.ts";
