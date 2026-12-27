import type {
  CommandBounds,
  Layer,
  LayerId,
  LayoutCommand,
  LayoutDoc,
  LayoutNode,
  LayoutOptions,
  NodeId,
  Pane,
  PaneId,
  Pipe,
} from "@niri-layout/core";
import type { ActivationEvent } from "./activation.ts";
import type { LayoutI18n } from "./i18n.ts";
import type { InteractionConfig } from "./pointer.ts";
import type { PaneTypeRegistry, PaneTypeOption } from "./pane-types.ts";
import type { DensityMode, ThemeMode } from "./styles.ts";
import type { PresentationMode } from "./layout-handle.ts";
import type { LayoutGeometry } from "@niri-layout/core";

/** Stable DOM parts of a rendered pane for progressive host customization. */
export interface PaneParts {
  root: HTMLElement;
  body: HTMLElement;
  content: HTMLElement;
  header: HTMLElement;
  /** Full title row (container query scope). */
  title: HTMLElement;
  /** Default `pane.title ?? pane.id` text node (hidden while custom title/slot is active). */
  titleText: HTMLElement;
  /** Dedicated host custom-title slot; also a drag handle (`data-drag-handle`). */
  titleSlot: HTMLElement;
  actions: HTMLElement;
  tail: HTMLElement;
}

/** Narrow context passed to pane progressive hooks (renderPane/title/actions). */
export interface PaneRenderContext {
  paneId: PaneId;
  pane: Pane;
  /** Owning layer id (looked up from the current document). */
  layerId: LayerId;
  /** Owning layer snapshot (window state/name/opacity/world, …). */
  layer: Layer;
  root: HTMLElement;
  titleText: HTMLElement;
  titleSlot: HTMLElement;
}

export interface StripChipContext {
  pipeId: NodeId;
  childId: NodeId;
  title: string;
  active: boolean;
  kind: LayoutNode["kind"];
  node: LayoutNode;
  /** Library-owned outer chip button. */
  chip: HTMLElement;
  /** Host-owned inner content slot appended inside the outer chip. */
  content: HTMLElement;
}

export interface AfterRenderContext {
  root: HTMLElement;
  doc: LayoutDoc;
  geometry: LayoutGeometry;
}

/** Host-owned background surface behind every niri layer (e.g. wallpaper). */
export interface BackgroundRenderContext {
  /** The layout root containing the background slot. */
  root: HTMLElement;
}

/** Host action slot inside the built-in `.nl-pipe-settings` panel. */
export interface PipeSettingsHostContext {
  pipeId: NodeId;
  root: boolean;
}

/** Extra tab rendered inside the pipe settings's embedded vertical tabs pipe. */
export interface PipeSettingsTab {
  id: string;
  label: string;
  render: (slot: HTMLElement, context: PipeSettingsHostContext) => void | (() => void);
}

/** Stable DOM parts of a rendered pipe for progressive host customization. */
export interface PipeParts {
  root: HTMLElement;
  body: HTMLElement;
  track: HTMLElement;
  strip: HTMLElement | null;
}

/** Geometry/measurement options: pure layout configuration. */
export interface MountGeometryOptions {
  options?: Partial<LayoutOptions>;
  bounds?: Partial<CommandBounds>;
  autoResize?: boolean;
  /** Observe pane content to drive `size: "fit"`. Default true. */
  measure?: boolean;
  /**
   * Pipes with more children than this don't render splitter handles (one DOM
   * node per gap). Default 12.
   */
  maxSplitterChildren?: number;
}

/** Camera/scroll motion options. */
export interface MountCameraOptions {
  /** Default true; false makes focus/scroll changes instant and disables transform transitions. */
  animation?: boolean;
  /** Camera scroll tween duration in ms (default reads --layout-camera-duration, 180ms). */
  duration?: number;
  /** CSS easing for camera scroll (default reads --layout-camera-easing). */
  easing?: string;
  /** Continuous active-pane camera centering. Default "off"; one-shot via API/settings. */
  center?: CameraCenterMode;
}

/** Theme, density, i18n and host chrome options. */
export interface MountAppearanceOptions {
  /** Optional translator (defaults to bundled en_US); see @niri-layout/i18n. */
  i18n?: LayoutI18n;
  className?: string;
  /** Theme mode: auto (day/night by prefers-color-scheme), night, day, warm. Default auto. */
  theme?: ThemeMode;
  /** Density preset: auto (touch on coarse pointers, default otherwise), compact, default, touch. */
  density?: DensityMode;
  injectStyles?: boolean;
  styleNonce?: string;
  /**
   * Show the visible splitter bar inside the edge hit-boxes. Default false:
   * edges are invisible hit-boxes and interaction is indicated by the pane
   * overlay highlights. Callers can also set `data-splitters="visible"` on the
   * root or override `--layout-splitter-opacity` in CSS.
   */
  showSplitters?: boolean;
}

/** Extra embedded settings-panel host configuration (nested mount only). */
export interface EmbeddedSettingsOptions {
  /** The host pipe whose settings are being rendered. */
  targetPipeId: NodeId;
  /** DOM id for a settings tab chip. */
  tabDomId(tabId: string): string;
  /** DOM id for a settings tab pane/panel. */
  panelDomId(tabId: string): string;
  /** Host trailing chrome appended to the settings root strip. */
  stripActions?: (strip: HTMLElement, context: { pipe: Pipe; targetPipeId: NodeId }) => void | (() => void);
}

/** Progressive rendering/customization hooks injected by the host. */
export interface MountHooks {
  /**
   * Host-owned wallpaper/background content rendered in a dedicated slot
   * behind every niri layer. Called once on mount; return an optional cleanup.
   * It never enters LayoutDoc, never receives layout focus or undo history.
   */
  renderBackground?: (
    slot: HTMLElement,
    context: BackgroundRenderContext,
  ) => void | (() => void);
  /** Fill a pane body. Called once per pane element; may return a cleanup. */
  renderPane?: (pane: Pane, slot: HTMLElement, context: PaneRenderContext) => void | (() => void);
  /**
   * Custom pane title content. Default renders `pane.title ?? pane.id` as text.
   * Return `false` to decline for this pane and keep the default title, or a
   * cleanup function removed when the title is rebuilt / pane disposed.
   */
  renderPaneTitle?: (
    pane: Pane,
    slot: HTMLElement,
    context: PaneRenderContext,
  ) => void | (() => void) | false;
  /** Add controls/buttons to the pane header. Buttons are excluded from drags. */
  renderPaneActions?: (
    pane: Pane,
    slot: HTMLElement,
    context: PaneRenderContext,
  ) => void | (() => void);
  /**
   * Customize a strip chip's inner content (the library still owns the button,
   * data attributes, active state and drag/click delegation).
   * Return `false` to keep the default title; `void` or a cleanup takes over.
   */
  renderStripChip?: (
    node: LayoutNode,
    content: HTMLElement,
    context: StripChipContext,
  ) => void | (() => void) | false;
  /**
   * Host hook: return true when this pane owns raw input (game iframe, editor,
   * canvas…). Exclusive panes keep layout drag/background-wheel and layout
   * keyboard shortcuts out of the way; Escape/fill/expand still work.
   */
  paneExclusive?: (pane: Pane) => boolean;
  /**
   * Host pane types offered by the root fields `newPaneType` select. Pass a
   * function to refresh labels when i18n/locale changes (the settings panel
   * re-renders on i18n revision changes).
   */
  paneTypes?: ReadonlyArray<PaneTypeOption> | (() => ReadonlyArray<PaneTypeOption>);
  /**
   * Formal pane-type factory registry. Its id/label/builtin choices are used
   * when `paneTypes` is omitted, and its render/exclusive hooks fill any hook
   * not supplied directly on `MountHooks`.
   */
  paneTypeRegistry?: PaneTypeRegistry;
  /**
   * Add host buttons to the built-in pipe settings actions row. The cleanup is
   * invoked when the panel closes or re-renders.
   */
  renderPipeSettingsActions?: (
    pipe: Pipe,
    slot: HTMLElement,
    context: PipeSettingsHostContext,
  ) => void | (() => void);
  /**
   * Extra settings tabs appended after the built-in `tabs` section inside the
   * pipe settings's embedded vertical tabs pipe. Labels are re-read whenever
   * the settings re-renders (including locale invalidation).
   */
  pipeSettingsTabs?: (
    pipe: Pipe,
    context: PipeSettingsHostContext,
  ) => readonly PipeSettingsTab[];
  /**
   * Host preferences rendered inside the merged built-in Preferences (`fields`)
   * settings pane, below the flat pipe settings form. Cleanup runs on panel close
   * or rebuild.
   */
  renderPipePreferences?: (
    pipe: Pipe,
    slot: HTMLElement,
    context: PipeSettingsHostContext,
  ) => void | (() => void);
}

/** Host lifecycle/notification callbacks emitted by the renderer. */
export interface MountCallbacks {
  onCommand?: (command: LayoutCommand) => void;
  /**
   * Optional atomic batch callback used when a single gesture commits multiple
   * commands (e.g. linked move-elements). Falls back to `onCommand` per item.
   */
  onCommands?: (commands: readonly LayoutCommand[]) => void;
  onFocus?: (paneId: PaneId | null, layerId: LayerId) => void;
  /** Called for every activation (pointer, strip, wheel, keyboard, settings, API, …). */
  onActivate?: (event: ActivationEvent) => void;
  /** Called when the resolved theme changes (initial mount included). */
  onThemeChange?: (theme: ThemeName, mode: ThemeMode) => void;
  /** Called when the resolved density changes (initial mount included). */
  onDensityChange?: (density: DensityName, mode: DensityMode) => void;
  /**
   * Called whenever the host-controlled presentation projection actually
   * changes (controls.setPresentation or automatic beforeprint/afterprint
   * document switching). Hosts sync their own chrome/state here.
   */
  onPresentationChange?: (mode: PresentationMode) => void;
  /** Group strip "+" button: host adds a pane to that pipe. */
  onAddPane?: (context: { pipeId: NodeId }) => void;
  /** Group strip name tab (pipeName) click: host notification (settings tab opens automatically). */
  onPipeLabelClick?: (pipeId: NodeId) => void;
  /** Rename action inside the built-in pipe settings tab. */
  onPipeRenameRequest?: (pipeId: NodeId) => void;
  /**
   * Root settings strip button "Reset all": restore the host's default
   * layout/document. Only rendered when provided.
   */
  onResetAll?: () => void;
  /** Post-render pipeline hook: inspect/adjust the rendered DOM after each render. */
  onAfterRender?: (context: AfterRenderContext) => void;
}

/**
 * `mountLayout` options, grouped by namespace.
 *
 * `geometry` holds pure layout configuration, `camera` motion, `appearance`
 * theme/density/i18n/chrome, `interaction` pointer/keyboard behavior, `hooks`
 * host DOM injection and `callbacks` host notifications.
 */
export interface MountOptions {
  doc: LayoutDoc;
  geometry?: MountGeometryOptions;
  camera?: MountCameraOptions;
  appearance?: MountAppearanceOptions;
  interaction?: InteractionConfig | false;
  hooks?: MountHooks;
  callbacks?: MountCallbacks;
  /**
   * Embedded/nested mount (e.g. inside a pipe settings panel): disables the
   * nested settings panel, document-projection overrides and global print
   * listeners so the outer layout owns them.
   */
  embedded?: boolean;
  /** Set false to disable the built-in pipe settings panel (default true). */
  settingsPanel?: boolean;
  /** Embedded settings-panel DOM/action integration. */
  embeddedSettings?: EmbeddedSettingsOptions;
}

import type { DensityName, ThemeName } from "./styles.ts";
export type CameraCenterMode = "off" | "continuous";
