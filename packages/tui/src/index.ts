/**
 * @niri-layout/tui — host-agnostic terminal renderer for `@niri-layout/core`.
 *
 * Zero Node/browser globals, zero timers, zero third-party runtime deps: only
 * `@niri-layout/core`, `@niri-layout/i18n` types/helper and pure math modules.
 * Runs in Bun, Node, Browser, Workers and QuickJS.
 */
export {
  charDisplayWidth,
  padDisplay,
  sliceDisplay,
  stringDisplayWidth,
  truncateDisplay,
  wrapDisplay,
} from "./width.ts";
export {
  mixRgb,
  oklchToRgb,
  parseOklchColor,
  resolvePipeAccentRgb,
  resolveTuiTheme,
  rgbToAnsi256,
  type TuiDensityName,
  type TuiRgb,
  type TuiStyle,
  type TuiTheme,
  type TuiThemeName,
} from "./theme.ts";
export {
  CellGrid,
  mergeStyles,
  normalizeStyle,
  styleEqual,
  type TuiFrame,
  type TuiRect,
  type TuiStyledRun,
} from "./frame.ts";
export {
  TuiHitMap,
  type TuiCapabilities,
  type TuiDropIndicator,
  type TuiEvent,
  type TuiFocusEvent,
  type TuiHitKind,
  type TuiHitTarget,
  type TuiHooks,
  type TuiKeyEvent,
  type TuiMouseButton,
  type TuiPaneRenderContext,
  type TuiPointerEvent,
  type TuiRenderOptions,
  type TuiResizeEvent,
  type TuiTextEvent,
} from "./types.ts";
export {
  blitGrid,
  renderLayoutFrame,
  renderLayoutIntoRect,
  renderLayoutToGrid,
  type TuiRenderResult,
} from "./render.ts";

export {
  mountTuiLayout,
  type TuiFillMode,
  type TuiHostCallbacks,
  type TuiLayoutControls,
  type TuiLayoutHandle,
  type TuiLayoutOverlays,
  type TuiMountOptions,
} from "./controller.ts";
export {
  renderEmptyHint,
  renderToast,
  renderWindowDock,
} from "./overlays/chrome.ts";
export {
  buildHelpLines,
  helpOverlayMetrics,
  renderHelpOverlay,
  type HelpContentLine,
  type HelpOverlayState,
  type HelpRenderMetrics,
  type HelpShortcutEntry,
} from "./overlays/help.ts";
export {
  DENSITY_OPTIONS,
  DRAG_BACKEND_OPTIONS,
  DRAG_OUT_POPOUT_OPTIONS,
  FLOW_AXIS_OPTIONS,
  FLOW_OPTIONS,
  LOCALE_OPTIONS,
  MODIFIER_OPTIONS,
  RESIZE_MODE_OPTIONS,
  SETTINGS_TABS,
  SETTINGS_TRAITS,
  STRIP_POSITION_OPTIONS,
  THEME_OPTIONS,
  TITLE_DOUBLE_CLICK_OPTIONS,
  buildSettingsRows,
  createSettingsOverlayState,
  isSelectableSettingsRow,
  renderSettingsOverlay,
  settingsOverlayMetrics,
  traitInitialEditBuffer,
  type SettingsHistoryEntryView,
  type SettingsHistoryProvider,
  type SettingsInlineAction,
  type SettingsOverlayProviders,
  type SettingsOverlayState,
  type SettingsPreferenceProvider,
  type SettingsRow,
  type SettingsRowKind,
  type SettingsSerializationProvider,
  type SettingsShortcutProvider,
  type SettingsShortcutView,
  type SettingsTabId,
  type SettingsTraitName,
} from "./overlays/settings.ts";
export {
  buildLayerRows,
  collectStackIdsForExpansion,
  createLayersOverlayState,
  groupCandidateLayers,
  layerRowLineText,
  layersOverlayMetrics,
  moveLayerVisualStep,
  planDeleteLayerCommand,
  planDuplicateLayerCommand,
  planGroupCommand,
  planNewLayerCommand,
  planUngroupCommand,
  renderLayersOverlay,
  resolveSelectedLayerRow,
  type LayerRowKind,
  type LayerRowView,
  type LayersOverlayMetrics,
  type LayersOverlayProviders,
  type LayersOverlayState,
} from "./overlays/layers.ts";
export {
  resolveTuiDensityOption,
  resolveTuiRenderTheme,
  resolveTuiStage,
  resolveTuiThemeOption,
  rootStripPositionOf,
  type TuiStageMetrics,
} from "./metrics.ts";
