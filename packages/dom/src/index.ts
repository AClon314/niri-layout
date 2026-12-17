/**
 * @niri-layout/dom — native DOM adapter for `@niri-layout/core`.
 *
 * No framework, no virtual DOM, no layout library: Pointer Events, native
 * scrolling, `ResizeObserver`, rAF, transforms, plus a small pop-out surface
 * layer (in-doc layer / Document PiP / window / tab).
 */
export type {
  ActivateOptions,
  ActivationBy,
  ActivationCamera,
  ActivationEvent,
} from "./activation.ts";
export {
  mountLayout,
  type AfterRenderContext,
  type FillState,
  type CameraAnimationOptions,
  type CameraCenterMode,
  type FillMode,
  type LayoutHandle,
  type MountOptions,
  type PaneHeaderContext,
  type PaneRenderContext,
  type PaneTypeOption,
  type PaneParts,
  type PipeSettingsHostContext,
  type PipeSettingsTab,
  type PipeParts,
  type StripChipContext,
} from "./mount.ts";
export {
  LAYOUT_STYLES,
  THEME_NAMES,
  DENSITY_NAMES,
  ensureStyles,
  resolveDensity,
  resolveTheme,
  type StyleOptions,
  type ThemeMode,
  type ThemeName,
  type DensityMode,
  type DensityName,
} from "./styles.ts";
export {
  filterDocForLayer,
  mountPopoutPage,
  openSurface,
  type PopoutMountOptions,
  type PopoutPageOptions,
  type Surface,
  type SurfaceKind,
  type SurfaceOptions,
} from "./surface.ts";
export { defaultLayoutI18n, type LayoutI18n } from "./i18n.ts";
export {
  createInteractions,
  type InteractionConfig,
  type InteractionHost,
  type Interactions,
} from "./pointer.ts";
export { createAutoScroller, type AutoScroller, type AutoScrollConfig } from "./scroll.ts";
export { createFrameScheduler, createSizeWatcher, type FrameScheduler, type SizeWatcher } from "./resize.ts";
