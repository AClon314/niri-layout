/**
 * `@niri-layout/dom/stack` — lightweight zero-Pipe DOM stack/layer renderer.
 */
export {
  mountStage,
  type StageBackgroundContext,
  type StageControls,
  type StageHandle,
  type StageOptions,
  type StagePaneContext,
  type StagePaneRenderResult,
} from "../stage.ts";
export {
  mountStackLayerManager,
  type StackLayerManagerHandle,
  type StackLayerManagerOptions,
} from "./layer-manager.ts";
export {
  DENSITY_NAMES,
  STAGE_STYLES,
  THEME_NAMES,
  ensureStageStyles,
  resolveDensity,
  resolveTheme,
  type DensityMode,
  type DensityName,
  type StyleOptions,
  type ThemeMode,
  type ThemeName,
} from "../styles-stage.ts";
