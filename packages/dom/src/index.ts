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
export { mountLayout } from "./mount.ts";
export type {
  AfterRenderContext,
  BackgroundRenderContext,
  CameraCenterMode,
  MountAppearanceOptions,
  MountCallbacks,
  MountCameraOptions,
  MountGeometryOptions,
  MountHooks,
  MountOptions,
  PaneParts,
  PaneRenderContext,
  PipeParts,
  PipeSettingsHostContext,
  PipeSettingsTab,
  StripChipContext,
} from "./mount-options.ts";
export type {
  CameraAnimationOptions,
  FillMode,
  FillState,
  LayoutControlsHandle,
  LayoutCoreHandle,
  LayoutDomHandle,
  LayoutHandle,
  LayoutOverlaysHandle,
} from "./layout-handle.ts";
export {
  createPaneTypeRegistry,
  type PaneTypeDefinition,
  type PaneTypeOption,
  type PaneTypeRegistry,
  type PaneTypeRegistryOptions,
} from "./pane-types.ts";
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
export type { InteractionConfig } from "./pointer.ts";
