import type {
  CommandBounds,
  LayoutDoc,
  LayoutOptions,
  Pipe,
} from "@niri-layout/core";
import type {
  CameraCenterMode,
  MountCallbacks,
  MountHooks,
  MountOptions,
  PipeSettingsHostContext,
} from "./mount-options.ts";
import type { LayoutI18n } from "./i18n.ts";
import { DEFAULT_MODIFIER_KEY, type InteractionConfig } from "./pointer.ts";
import type { DensityMode, ThemeMode } from "./styles.ts";

/** Flattened internal view of the namespaced `MountOptions`. */
export interface ResolvedMountOptions {
  doc: LayoutDoc;
  options: Partial<LayoutOptions>;
  bounds: Partial<CommandBounds>;
  interactive: InteractionConfig | false;
  i18n: LayoutI18n | undefined;
  className: string | undefined;
  theme: ThemeMode;
  density: DensityMode;
  cameraAnimation: boolean | undefined;
  cameraDuration: number | undefined;
  cameraEasing: string | undefined;
  cameraCenter: CameraCenterMode;
  autoResize: boolean | undefined;
  injectStyles: boolean | undefined;
  styleNonce: string | undefined;
  measure: boolean | undefined;
  maxSplitterChildren: number | undefined;
  showSplitters: boolean | undefined;
  onCommand: MountCallbacks["onCommand"];
  onCommands: MountCallbacks["onCommands"];
  onFocus: MountCallbacks["onFocus"];
  onActivate: MountCallbacks["onActivate"];
  onThemeChange: MountCallbacks["onThemeChange"];
  onDensityChange: MountCallbacks["onDensityChange"];
  onPresentationChange: MountCallbacks["onPresentationChange"];
  onAddPane: MountCallbacks["onAddPane"];
  onPipeLabelClick: MountCallbacks["onPipeLabelClick"];
  onPipeRenameRequest: MountCallbacks["onPipeRenameRequest"];
  onResetAll: MountCallbacks["onResetAll"];
  onAfterRender: MountCallbacks["onAfterRender"];
  renderBackground: MountHooks["renderBackground"];
  renderPane: MountHooks["renderPane"];
  renderPaneTitle: MountHooks["renderPaneTitle"];
  renderPaneActions: MountHooks["renderPaneActions"];
  renderStripChip: MountHooks["renderStripChip"];
  paneExclusive: MountHooks["paneExclusive"];
  paneTypes: MountHooks["paneTypes"];
  renderPipeSettingsActions: (
    pipe: Pipe,
    slot: HTMLElement,
    context: PipeSettingsHostContext,
  ) => void | (() => void);
  pipeSettingsTabs: MountHooks["pipeSettingsTabs"];
  renderPipePreferences: (
    pipe: Pipe,
    slot: HTMLElement,
    context: PipeSettingsHostContext,
  ) => void | (() => void);
  embedded: boolean;
  enableSettingsPanel: boolean;
  embeddedSettings: MountOptions["embeddedSettings"];
}

export function resolveMountOptions(input: MountOptions): ResolvedMountOptions {
  const geometry = input.geometry ?? {};
  const camera = input.camera ?? {};
  const appearance = input.appearance ?? {};
  const hooks = input.hooks ?? {};
  const callbacks = input.callbacks ?? {};
  const registry = hooks.paneTypeRegistry;
  const registryHooks = registry?.hooks();
  const paneTypes: MountHooks["paneTypes"] =
    hooks.paneTypes ?? (registry ? () => registry.options() : undefined);
  const rawInteraction = input.interaction;
  const interactive: InteractionConfig | false =
    rawInteraction === false
      ? false
      : {
          ...(rawInteraction ?? {}),
          modifierKey:
            rawInteraction?.modifierKey === undefined
              ? DEFAULT_MODIFIER_KEY
              : rawInteraction.modifierKey,
        };
  return {
    doc: input.doc,
    options: { ...(geometry.options ?? {}) },
    bounds: { ...(geometry.bounds ?? {}) },
    autoResize: geometry.autoResize,
    measure: geometry.measure,
    maxSplitterChildren: geometry.maxSplitterChildren,
    cameraAnimation: camera.animation,
    cameraDuration: camera.duration,
    cameraEasing: camera.easing,
    cameraCenter: camera.center ?? "off",
    interactive,
    i18n: appearance.i18n,
    className: appearance.className,
    theme: appearance.theme ?? "auto",
    density: appearance.density ?? "auto",
    injectStyles: appearance.injectStyles,
    styleNonce: appearance.styleNonce,
    showSplitters: appearance.showSplitters,
    onCommand: callbacks.onCommand,
    onCommands: callbacks.onCommands,
    onFocus: callbacks.onFocus,
    onActivate: callbacks.onActivate,
    onThemeChange: callbacks.onThemeChange,
    onDensityChange: callbacks.onDensityChange,
    onPresentationChange: callbacks.onPresentationChange,
    onAddPane: callbacks.onAddPane,
    onPipeLabelClick: callbacks.onPipeLabelClick,
    onPipeRenameRequest: callbacks.onPipeRenameRequest,
    onResetAll: callbacks.onResetAll,
    onAfterRender: callbacks.onAfterRender,
    renderBackground: hooks.renderBackground,
    renderPane: hooks.renderPane ?? registryHooks?.renderPane,
    renderPaneTitle: hooks.renderPaneTitle ?? registryHooks?.renderPaneTitle,
    renderPaneActions: hooks.renderPaneActions ?? registryHooks?.renderPaneActions,
    renderStripChip: hooks.renderStripChip ?? registryHooks?.renderStripChip,
    paneExclusive: hooks.paneExclusive ?? registryHooks?.paneExclusive,
    paneTypes,
    renderPipeSettingsActions: hooks.renderPipeSettingsActions ?? (() => undefined),
    pipeSettingsTabs: hooks.pipeSettingsTabs,
    renderPipePreferences: hooks.renderPipePreferences ?? (() => undefined),
    embedded: input.embedded === true,
    enableSettingsPanel: input.settingsPanel !== false && input.embedded !== true,
    embeddedSettings: input.embeddedSettings,
  };
}
