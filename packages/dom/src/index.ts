/**
 * @niri-layout/dom — native DOM adapter for `@niri-layout/core`.
 *
 * No framework, no virtual DOM, no layout library: Pointer Events, native
 * scrolling, `ResizeObserver`, rAF, transforms, plus a small pop-out surface
 * layer (Document PiP / window / tab).
 */
export * from "./layer-manager.ts";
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
  EmbeddedSettingsOptions,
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
  CanvasCameraOptions,
  FillMode,
  FillState,
  LayoutControlsHandle,
  LayoutCoreHandle,
  LayoutDomHandle,
  LayoutHandle,
  LayoutOverlaysHandle,
  PresentationMode,
} from "./layout-handle.ts";
export type {
  CanvasBounds,
  CanvasCamera,
  LayerWorld,
  LayoutModifier,
  MoveActionKind,
  MoveDelta,
  MoveElementsOptions,
  MovePlan,
  MoveTarget,
} from "@niri-layout/core";
export {
  createMoveController,
  type MoveController,
  type MoveControllerHost,
} from "./move.ts";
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
export type {
  DragBackendKind,
  InteractionConfig,
  Interactions,
  NativeDragConfig,
  NativeDragOrigin,
} from "./pointer.ts";
export {
  DEFAULT_MODIFIER_KEY,
  normalizeDragBackend,
  resolveEffectiveDragBackend,
} from "./pointer.ts";
export {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  isChromiumMobileEnvironment,
  isMobileEnvironment,
  resolveEffectiveDragOutPopout,
  selectDragBackendForEnvironment,
  selectPopoutForEnvironment,
  type DragBackendEnvironmentSource,
  type PopoutEnvironmentSource,
} from "./dnd/environment.ts";
export {
  SETTINGS_PANE_PREFIX,
  SETTINGS_PIPE_ID,
  buildSettingsPipeModel,
  type SettingsPipeModel,
} from "./settings-ui.ts";
export {
  DEFAULT_TREE_PAGE_SIZE,
  collectLazyTreePage,
  createAsyncTreeSearcher,
  createLazyTreeState,
  growLazyTreePage,
  type AsyncTreeSearchResult,
  type AsyncTreeSearcher,
  type AsyncTreeSearcherOptions,
  type CollectLazyTreePageOptions,
  type LazyTreePageResult,
  type LazyTreeState,
} from "./tree-view.ts";
export {
  NATIVE_DRAG_KIND_MIME,
  NATIVE_DRAG_MIME,
  NATIVE_DRAG_ORIGIN_MIME,
  isNativeDragOrigin,
  parseNativeDragOrigin,
  resolveNativeDragConfig,
  serializeNativeDragOrigin,
} from "./dnd/native.ts";
