/**
 * Demo app (v0.1.0 model): window shell, toolbar, layers panel, status bar,
 * persistence, fps meter, pop-out surfaces and the mock code-graph workbench.
 *
 * The renderer owns layout; this file owns *decisions*. Every mutation is a
 * `LayoutCommand` applied to an immutable doc by `createHistory`, then pushed
 * into the DOM adapter with `handle.layout.update()`.
 */
import {
  LAYOUT_VERSION,
  PIPE_HUE_COLOR_KEYS,
  applyCommand,
  applyCommands,
  activeLayer,
  activePipeOf as coreActivePipeOf,
  activeRootPipe,
  autoPipeIdentity,
  closePipeChildrenCommands,
  createPipe,
  describeCommand,
  deserialize,
  findNodePosition,
  firstPaneInSubtree,
  getLayer,
  getNode,
  getPane,
  getPipe,
  insertionCommands,
  isDocDragBackend,
  isLayerInteractive,
  isLayerLive,
  isLayerVisible,
  isLayerWindowMaximized,
  isLayerWindowMinimized,
  layerOfNode,
  nextId,
  nodeExtent,
  paneCount,
  parentPipeOf,
  planLayoutAction,
  planPaneInsertion,
  preserveUiPreferences,
  removablePipeOf as coreRemovablePipeOf,
  repair,
  resolveDragBackend,
  resolveDragOutPopout,
  resolveInputPriority,
  resolveLayerPointerEvents,
  resolveLayerWindow,
  resolveNodeFloatable,
  resolveNodePopoutable,
  resolvePipeTraits,
  resolveUiPreferences,
  rootBranchInsertIndex,
  serialize,
  siblingPipeLabels,
  stripHiddenFromDoc,
  validate,
  validateCommand,
  type BranchPayload,
  type DocDragBackend,
  type Layer,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type LayoutModifier,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
  type Size,
  type UiDensity,
  type UiDragPreview,
  type UiPreferences,
  type UiShellEditor,
  type UiTheme,
} from "@niri-layout/core";
import {
  mountLayout,
  openSurface,
  resolveEffectiveDragBackend,
  resolveEffectiveDragOutPopout,
  selectPopoutForEnvironment,
  type DensityName,
  type DragBackendKind,
  type InteractionConfig,
  type LayoutHandle,
  type NativeDragOrigin,
  type PresentationMode,
  type Surface,
  type ThemeName,
  type SurfaceKind,
} from "@niri-layout/dom";
import {
  ALL_PANE_KINDS,
  DEMO_BOUNDS,
  LAYER_OVERLAY,
  LAYER_WORKBENCH,
  STORAGE_KEY,
  makePane,
  resolveNewPaneKind,
  escapeHtml,
  type PaneKind,
} from "./layoutDoc.ts";
import {
  SCENARIOS,
  isScenarioId,
  scenarioSeed,
  type ScenarioId,
} from "./scenarios.ts";
import { createMemoryShellStateStore, type ShellHost } from "@niri-layout/shell";
import type { ShellEditorLoader } from "@niri-layout/dom/shell";
import { createDemoPaneHooks } from "./demoHooks.ts";
import { DEMO_HISTORY_EVENT, renderHistoryPane } from "./extraPanes.ts";
import {
  createDemoHistory,
  type DemoHistory,
  type DemoHistoryEntry,
} from "./demoHistory.ts";
import {
  planActiveRootBranchDetach,
  planBranchDetach,
  planBranchRestore,
  shouldAutoCloseCarrier,
  type BranchOrigin,
} from "./branchTransfer.ts";
import {
  comboFromEvent,
  createShortcutManager,
  formatCombo,
  parseShortcutSettings,
  type ShortcutDefinition,
} from "./shortcuts.ts";
import { isTypingTarget, routeShortcutAction } from "./actionTarget.ts";
import { DEFAULT_ACTION_KEYS, EDITOR_KEYBINDINGS } from "./keymap.ts";
import {
  LOCALE_PREFERENCES,
  createAppI18n,
  isLocalePreference,
  loadLocalePreference,
  resolveLocalePreference,
  saveLocale,
  syncDocumentLocale,
  type AppLocale,
  type LocalePreference,
} from "./i18n.ts";
import type { I18n, MessageParams } from "@niri-layout/i18n";
import {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  isChromiumMobileEnvironment,
  nextDragBackendPreference,
  selectDragBackendForEnvironment,
} from "./dragBackend.ts";
import {
  DEFAULT_MODIFIER,
  MODIFIER_OPTIONS,
  isModifierOption,
  loadModifierPreference,
  normalizeModifier,
  saveModifierPreference,
} from "./modifier.ts";
import {
  createLayersPanel,
  layerDisplayName,
  type LayersPanelController,
} from "./layersPanel.ts";
import { withWindowLayerPlacement } from "./windowLayer.ts";
import {
  META_LAYERS_LAYER_ID,
  META_SETTINGS_LAYER_ID,
  ensureDemoMetaLayers,
  type MetaLayerLabels,
} from "./metaLayers.ts";
import { syncDemoChromeFromDoc } from "./metaChrome.ts";

// Language preference is `"auto"` until the user picks an explicit locale;
// auto resolves through `navigator.languages` (Chinese variants → zh_CN,
// English variants → en_US, unsupported → en_US).
let localePreference: LocalePreference = loadLocalePreference();
let appLocale: AppLocale = resolveLocalePreference(localePreference);
// Host-only Mod+ gesture modifier preference (localStorage, never in LayoutDoc).
let modifierPreference: LayoutModifier = loadModifierPreference();
const i18n: I18n = createAppI18n(appLocale);
const t = (key: string, params?: MessageParams): string => i18n.t(key, params);
const hasKey = (key: string): boolean => i18n.has(key);
const tx = (key: string, fallback: string, params?: MessageParams): string =>
  hasKey(key) ? i18n.t(key, params) : fallback;
syncDocumentLocale(i18n);

const SAVE_DEBOUNCE_MS = 200;
const THEME_ORDER: readonly UiTheme[] = ["auto", "day", "night", "warm"];
const DENSITY_ORDER: readonly UiDensity[] = ["auto", "compact", "default", "touch"];
const SCENARIO_STORAGE_KEY = "niri-layout-demo/scenario";

function loadScenario(): ScenarioId {
  try {
    const raw = window.localStorage.getItem(SCENARIO_STORAGE_KEY);
    if (isScenarioId(raw)) return raw;
  } catch {
    // ignore storage errors
  }
  return "code-graph";
}

let scenarioId: ScenarioId = loadScenario();
let scenarioSelect: HTMLSelectElement | null = null;
let localeSelect: HTMLSelectElement | null = null;
let localeCaptionEl: HTMLElement | null = null;
let scenarioCaptionEl: HTMLElement | null = null;
let popOutLabelEl: HTMLElement | null = null;
let themeButton: HTMLButtonElement | null = null;
let densityButton: HTMLButtonElement | null = null;
let dragPreviewButton: HTMLButtonElement | null = null;
let dragBackendButton: HTMLButtonElement | null = null;
let shellEditorButton: HTMLButtonElement | null = null;
/** Runtime presentation projection (not stored in LayoutDoc / undo). */
let presentationMode: PresentationMode = "layout";
let savedPageScroll: { x: number; y: number } | null = null;

/** Localized names/tabs for demo self-hosted meta & chrome layers. */
function metaLayerLabels(): MetaLayerLabels {
  return {
    toolbarName: t("demo.layers.meta.toolbarName"),
    statusName: t("demo.layers.meta.statusName"),
    layersName: t("demo.layers.meta.layersName"),
    settingsName: t("demo.layers.meta.settingsName"),
    settingsTabs: [
      { id: "tabs", label: t("dom.settings.tabs.list") },
      { id: "layers", label: t("dom.settings.tabs.layers") },
      { id: "fields", label: t("dom.settings.tabs.fields") },
      { id: "keys", label: t("demo.settingsTabs.keys.label") },
      { id: "json", label: t("demo.settingsTabs.import.label") },
      { id: "history", label: t("demo.settingsTabs.history.label") },
    ],
  };
}

/** Resolved UI preferences come exclusively from the current LayoutDoc. */
function uiPreferences(): ReturnType<typeof resolveUiPreferences> {
  return resolveUiPreferences(history.doc);
}

function resolveDocumentTheme(mode: UiTheme): ThemeName {
  if (mode !== "auto") return mode;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
}

function resolveDocumentDensity(mode: UiDensity): DensityName {
  if (mode !== "auto") return mode;
  return window.matchMedia("(pointer: coarse)").matches ? "touch" : "default";
}

function themeLabel(theme: ThemeName, mode: UiTheme): string {
  if (mode === "day") return t("demo.themes.day");
  if (mode === "night") return t("demo.themes.night");
  if (mode === "warm") return t("demo.themes.warm");
  return theme === "night" ? t("demo.themes.autoNight") : t("demo.themes.autoDay");
}

function themeOptionLabel(preference: UiTheme): string {
  if (preference === "auto") return themeLabel(resolveDocumentTheme("auto"), "auto");
  return t(`demo.themes.${preference}`);
}

function applyDocumentTheme(theme: ThemeName, mode: UiTheme): void {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.style.colorScheme = theme === "night" ? "dark" : "light";
  if (themeButton) {
    themeButton.textContent = t("demo.themes.button", { label: themeLabel(theme, mode) });
    themeButton.title = t("demo.themes.buttonTitle");
  }
}

function densityLabel(density: DensityName, mode: UiDensity): string {
  if (mode === "compact") return t("demo.density.compact");
  if (mode === "touch") return t("demo.density.touch");
  if (mode === "default") return t("demo.density.default");
  return density === "touch" ? t("demo.density.autoTouch") : t("demo.density.autoDefault");
}

function densityOptionLabel(preference: UiDensity): string {
  if (preference === "auto") return densityLabel(resolveDocumentDensity("auto"), "auto");
  return t(`demo.density.${preference}`);
}

function applyDocumentDensity(density: DensityName, mode: UiDensity): void {
  document.documentElement.dataset.density = density;
  document.documentElement.dataset.densityMode = mode;
  if (densityButton) {
    densityButton.textContent = t("demo.density.button", { label: densityLabel(density, mode) });
    densityButton.title = t("demo.density.buttonTitle");
  }
}

function dragPreviewLabel(mode: UiDragPreview): string {
  return t(mode === "element" ? "demo.dragPreview.element" : "demo.dragPreview.title");
}

function applyDragPreviewButton(): void {
  if (!dragPreviewButton) return;
  const mode = uiPreferences().dragPreview;
  dragPreviewButton.textContent = t("demo.dragPreview.button", { label: dragPreviewLabel(mode) });
  dragPreviewButton.classList.toggle("is-on", mode === "element");
  dragPreviewButton.title = t("demo.dragPreview.buttonTitle");
}

function applyShellEditorButton(): void {
  if (!shellEditorButton) return;
  const mode = uiPreferences().shellEditor;
  shellEditorButton.textContent = t("demo.shellEditor.button", {
    label: shellEditorOptionLabel(mode),
  });
  shellEditorButton.classList.toggle("is-on", mode === "auto");
  shellEditorButton.title = t("demo.shellEditor.buttonTitle");
}

function shellEditorOptionLabel(preference: UiShellEditor): string {
  if (preference === "auto") {
    return t("dom.settings.fields.autoWith", {
      value: t("demo.shellEditor.codeMirror"),
    });
  }
  return t("demo.shellEditor.plain");
}

function localeOptionLabel(preference: LocalePreference): string {
  if (preference === "auto") {
    return t("dom.settings.fields.autoWith", {
      value: t(`demo.locales.${resolveLocalePreference("auto")}`),
    });
  }
  return t(`demo.locales.${preference}`);
}

function dragBackendKindLabel(kind: DragBackendKind): string {
  return t(kind === "native" ? "demo.dragBackend.native" : "demo.dragBackend.pointer");
}

function dragBackendPreferenceLabel(preference: DocDragBackend): string {
  if (preference === "auto") {
    return t("demo.dragBackend.autoWith", {
      mode: dragBackendKindLabel(resolveEffectiveDragBackend(history.doc)),
    });
  }
  return dragBackendKindLabel(preference);
}

function effectiveDragBackend(): DragBackendKind {
  return handle?.controls.dragBackend ?? resolveEffectiveDragBackend(history.doc);
}

function applyDragBackendButton(): void {
  const button = dragBackendButton ?? actionButtons.get("drag-backend") ?? null;
  if (!button) return;
  const preference = resolveDragBackend(history.doc);
  const effective = effectiveDragBackend();
  const mode = dragBackendPreferenceLabel(preference);
  const baseTitle = t("demo.dragBackend.buttonTitle");
  const baseAria = t("demo.dragBackend.buttonAria", { mode });
  const chromiumMobileIssue = isChromiumMobileEnvironment()
    ? t("demo.dragBackend.chromiumMobileIssue", {
        issueUrl: CHROMIUM_MOBILE_DND_BUG_URL,
        reportUrl: CHROMIUM_MOBILE_DND_BUG_FORM_URL,
      })
    : "";
  button.textContent = t("demo.dragBackend.button", { mode });
  button.title = chromiumMobileIssue ? `${baseTitle} ${chromiumMobileIssue}` : baseTitle;
  button.setAttribute(
    "aria-label",
    chromiumMobileIssue ? `${baseAria} ${chromiumMobileIssue}` : baseAria,
  );
  button.setAttribute("aria-pressed", effective === "native" ? "true" : "false");
  button.dataset.dragBackend = effective;
  button.classList.toggle("is-on", effective === "native");
}

/**
 * Apply the active root pipe dragBackend trait through normal history
 * (one undoable command; persisted/exported on Pipe and synced to pop-out
 * surfaces and window layers via the layout doc).
 */
function setDragBackendPreference(
  mode: DocDragBackend,
  options: { notify?: boolean } = {},
): boolean {
  if (!isDocDragBackend(mode)) return false;
  if (resolveDragBackend(history.doc) === mode) return false;
  const label = `drag-backend · ${mode}`;
  if (!commit(label, [{ type: "set-drag-backend", mode }])) return false;
  if (options.notify !== false) {
    notify(
      t("demo.dragBackend.notification", { mode: dragBackendPreferenceLabel(mode) }),
      "info",
    );
  }
  return true;
}

function cycleDragBackend(): void {
  setDragBackendPreference(nextDragBackendPreference(resolveDragBackend(history.doc)));
}

function syncAppearanceFromDoc(): void {
  const ui = uiPreferences();
  applyDocumentTheme(resolveDocumentTheme(ui.theme), ui.theme);
  applyDocumentDensity(resolveDocumentDensity(ui.density), ui.density);
  applyDragPreviewButton();
  applyDragBackendButton();
  applyShellEditorButton();
}

const INTERACTION: InteractionConfig = {
  dragThreshold: 4,
  dragSource: "header",
  resizeStep: 40,
  modifierKey: modifierPreference,
  onDragOut(info) {
    const docNow = history.doc;
    const paneId = info.isPipe ? firstPaneInSubtree(docNow, info.nodeId) : info.nodeId;
    if (!paneId) return false;
    const previousPaneId = activePaneIdOf(docNow);
    commit(`focus-pane ${paneId}`, [{ type: "focus-pane", paneId }]);
    return openPopout(info.popout, previousPaneId);
  },
};

const GROUP_PRESETS: readonly { label: string; color: string }[] = [
  { label: "Editors", color: "#4aa8ff" },
  { label: "Docs", color: "#5eead4" },
  { label: "Review", color: "#c39dff" },
  { label: "Scratch", color: "#f0b072" },
  { label: "Notes", color: "#8fd47a" },
];

// --- element handles ------------------------------------------------------

function need<T extends HTMLElement = HTMLElement>(selector: string): T {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`demo: missing element ${selector}`);
  return node as T;
}

const layoutEl = need("#layout");
const stageEl = need("#stage");

/** Apply doc.ui surface preferences: flush edges; fullPage is applied by the DOM mount. */
function applyLayoutSurfacePrefs(): void {
  const ui = uiPreferences();
  layoutEl.classList.toggle("nl-demo-flush", ui.flush);
  layoutEl.dataset.flush = ui.flush ? "true" : "false";
}

/** Apply CSS-driven layout surface prefs before updating/re-measuring the DOM. */
function updateLayoutFromHistory(): void {
  applyLayoutSurfacePrefs();
  handle?.layout.update(history.doc);
}
/** Runtime print/document preview (never enters LayoutDoc or undo history). */
function syncPresentationChrome(mode: PresentationMode): void {
  if (mode !== "layout" && mode !== "document") return;
  const previous = presentationMode;
  if (previous !== mode) {
    if (mode === "document") {
      savedPageScroll = { x: window.scrollX, y: window.scrollY };
      window.scrollTo(0, 0);
    } else {
      if (savedPageScroll) {
        const saved = savedPageScroll;
        savedPageScroll = null;
        window.scrollTo(saved.x, saved.y);
      }
      handle?.layout.invalidate();
    }
  }
  presentationMode = mode;
  if (mode === "document") {
    document.documentElement.dataset.nlPresentation = "document";
    document.body.dataset.nlPresentation = "document";
  } else {
    delete document.documentElement.dataset.nlPresentation;
    delete document.body.dataset.nlPresentation;
  }
  lastCommand = `presentation · ${mode}`;
  applyPresentationButton();
  renderStatus();
}

/**
 * Explicit preview toggle/API. The DOM handle stays the single source of truth:
 * `controls.setPresentation` invokes `onPresentationChange`, which syncs demo
 * chrome for both explicit toggles and automatic beforeprint/afterprint.
 */
function setPresentationMode(mode: PresentationMode, options: { notify?: boolean } = {}): void {
  if (!handle || (mode !== "layout" && mode !== "document")) return;
  const notifyChange = options.notify !== false;
  const previous = presentationMode;
  if (previous === mode && handle.controls.presentation === mode) return;
  if (handle.controls.presentation !== mode) {
    handle.controls.setPresentation(mode);
  }
  if (presentationMode !== mode) syncPresentationChrome(mode);
  if (previous !== presentationMode && notifyChange) {
    notify(
      t(
        presentationMode === "document"
          ? "demo.notifications.printPreviewOn"
          : "demo.notifications.printPreviewOff",
      ),
      "info",
    );
  }
}

function togglePrintPreview(): void {
  setPresentationMode(presentationMode === "document" ? "layout" : "document");
}

function applyPresentationButton(): void {
  const action = actionById.get("print-preview");
  const button = actionButtons.get("print-preview");
  if (!action || !button) return;
  const active = presentationMode === "document";
  const label = actionLabel(action);
  button.textContent = label;
  button.title = actionHint(action);
  button.setAttribute("aria-label", tx("demo.toolbar.actions.print-preview.ariaLabel", label));
  button.setAttribute("aria-pressed", String(active));
  button.classList.toggle("is-on", active);
}

const actionsEl = need("#actions");
const chipEl = need("#chip");
const chipTextEl = need("#chip-text");
const chipDismissEl = need<HTMLButtonElement>("#chip-dismiss");

const statusPanesEl = need("#status-panes");
const statusPipesEl = need("#status-pipes");
const statusLayersEl = need("#status-layers");
const statusActiveEl = need("#status-active");
const statusCommandEl = need("#status-command");
const statusGeometryEl = need("#status-geometry");
const statusFpsEl = need("#status-fps");
const emptyHintEl = need("#empty-hint");
const windowDockEl = need("#window-dock");

const toolbarEl = need<HTMLElement>("#app > .toolbar");
const statusEl = need<HTMLElement>("#app > .status");
const layersEl = need("#layers");
const layerListEl = need("#layer-list");
let layersPanel: LayersPanelController | null = null;

const helpEl = need("#help");
let helpButton: HTMLButtonElement | null = null;
let githubLink: HTMLAnchorElement | null = null;
const helpCloseEl = need<HTMLButtonElement>("#help-close");

let importDraft = "";
let shortcutsListEl: HTMLElement | null = null;
let shortcutsSearchEl: HTMLInputElement | null = null;
let modifierSelectEl: HTMLSelectElement | null = null;

// --- i18n chrome refresh ---------------------------------------------------

function refreshHelpLocalized(): void {
  const body = helpEl.querySelector<HTMLElement>(".sheet-body");
  if (!body) return;
  const sections: ReadonlyArray<{ id: string; fields: readonly string[] }> = [
    { id: "keyboard", fields: ["focus", "move", "movePipe", "resize", "escape", "toggles", "addClose", "panes", "undo", "editor"] },
    { id: "pointer", fields: ["dragPane", "clickChip", "settingsTab", "wheel", "empty", "add", "edges", "clickEdge", "longPress", "doubleClick", "touch"] },
    { id: "model", fields: ["body"] },
    { id: "theme", fields: ["body"] },
    { id: "popouts", fields: ["body"] },
    { id: "demo", fields: ["body"] },
  ];
  const parts = sections.map(({ id, fields }) => {
    const title = escapeHtml(t(`demo.help.sections.${id}.title`));
    const items = fields
      .map((field) => {
        const text = escapeHtml(t(`demo.help.sections.${id}.${field}`));
        return `<p class="muted">${text}</p>`;
      })
      .join("");
    return `<section><h3>${title}</h3>${items}</section>`;
  });
  body.innerHTML = parts.join("");
}

function currentShortcutText(actionId: string): string {
  const keys = shortcuts.get(actionId)?.keys ?? [];
  return keys.map((combo) => formatCombo(combo).join("+")).join(" / ");
}

function refreshEmptyHint(): void {
  const emptyTitle = emptyHintEl.querySelector("h1");
  const emptyBody = emptyHintEl.querySelector("p");
  if (emptyTitle) emptyTitle.textContent = t("demo.app.emptyHint.title");
  if (!emptyBody) return;
  const shortcut = currentShortcutText("add-pane");
  emptyBody.textContent = shortcut
    ? t("demo.app.emptyHint.body", { shortcut })
    : t("demo.app.emptyHint.bodyNoShortcut");
}

function refreshI18nChrome(): void {
  document.title = t("demo.app.title");
  actionsEl.setAttribute("aria-label", t("demo.app.toolbarAria"));
  layoutEl.setAttribute("aria-label", t("demo.app.layoutAria"));
  chipDismissEl.setAttribute("aria-label", t("demo.app.chip.dismissAria"));
  if (helpButton) {
    helpButton.textContent = t("demo.app.helpButton.label");
    helpButton.title = t("demo.app.helpButton.title");
    helpButton.setAttribute("aria-label", t("demo.app.helpButton.ariaLabel"));
  }
  if (githubLink) {
    const label = t("demo.app.githubLink.ariaLabel");
    githubLink.title = t("demo.app.githubLink.title");
    githubLink.setAttribute("aria-label", label);
  }

  refreshEmptyHint();

  layersPanel?.refreshLabels();

  const statusLabelMap: Array<[string, string]> = [
    ["#status-panes", "demo.status.labels.panes"],
    ["#status-pipes", "demo.status.labels.pipes"],
    ["#status-layers", "demo.status.labels.layers"],
    ["#status-command", "demo.status.labels.cmd"],
  ];
  for (const [id, key] of statusLabelMap) {
    const value = document.querySelector(id);
    const label = value?.parentElement?.querySelector("i");
    if (label) label.textContent = t(key);
  }

  const setText = (selector: string, key: string): void => {
    const node = document.querySelector<HTMLElement>(selector);
    if (node) node.textContent = t(key);
  };
  const setAttr = (selector: string, attr: string, key: string): void => {
    const node = document.querySelector<HTMLElement>(selector);
    if (node) node.setAttribute(attr, t(key));
  };
  setText("#help-title", "demo.help.title");
  setAttr("#help-close", "aria-label", "demo.help.closeAria");
  refreshHelpLocalized();

  for (const [id, button] of actionButtons) {
    const action = actionById.get(id);
    if (!action) continue;
    button.title = actionHint(action);
    if (id !== "undo" && id !== "redo") button.textContent = actionLabel(action);
  }
  if (scenarioSelect) {
    for (const option of Array.from(scenarioSelect.options)) {
      option.textContent = tx(`demo.scenarios.${option.value}.label`, option.value);
    }
    scenarioSelect.value = scenarioId;
    scenarioSelect.setAttribute("aria-label", t("demo.toolbar.scenario.ariaLabel"));
  }
  const scenarioField = scenarioSelect?.closest<HTMLElement>(".scenario-field");
  if (scenarioField) {
    scenarioField.title = t("demo.toolbar.scenario.title");
    const caption = scenarioField.querySelector("span");
    if (caption) caption.textContent = t("demo.toolbar.scenario.caption");
  }
  if (localeSelect) {
    for (const option of Array.from(localeSelect.options)) {
      if (isLocalePreference(option.value)) option.textContent = localeOptionLabel(option.value);
    }
    localeSelect.value = localePreference;
    localeSelect.setAttribute("aria-label", t("demo.toolbar.language.ariaLabel"));
  }
  const localeField = localeSelect?.closest<HTMLElement>(".locale-field");
  if (localeField) {
    localeField.title = t("demo.toolbar.language.title");
    const caption = localeField.querySelector("span");
    if (caption) caption.textContent = t("demo.toolbar.language.caption");
  }
  if (scenarioCaptionEl) scenarioCaptionEl.textContent = t("demo.toolbar.scenario.caption");
  if (localeCaptionEl) localeCaptionEl.textContent = t("demo.toolbar.language.caption");
  if (popOutLabelEl) popOutLabelEl.textContent = t("demo.toolbar.popOutLabel");
  if (addKindSelect) {
    for (const option of Array.from(addKindSelect.options)) {
      option.textContent = tx(`demo.panes.kinds.${option.value}.label`, option.value);
    }
    addKindSelect.setAttribute("aria-label", t("demo.toolbar.addPanes.kindAria"));
    const field = addKindSelect.closest<HTMLElement>(".add-panes-field");
    if (field) field.title = t("demo.toolbar.addPanes.title");
  }
  if (addCountInput) addCountInput.setAttribute("aria-label", t("demo.toolbar.addPanes.countAria"));
  const addButton = document.querySelector<HTMLElement>("#add-count-button");
  if (addButton) {
    addButton.title = t("demo.toolbar.addPanes.buttonTitle");
    addButton.setAttribute("aria-label", t("demo.toolbar.addPanes.buttonAria"));
  }
  syncAppearanceFromDoc();
  refreshPreferencesControls();
  applyLayoutSurfacePrefs();
  applyPresentationButton();
}

function applyResolvedLocale(next: AppLocale): boolean {
  if (next === appLocale) return false;
  appLocale = next;
  i18n.setLocale(next);
  syncDocumentLocale(i18n);
  refreshI18nChrome();
  handle?.layout.invalidate();
  renderStatus();
  renderLayers();
  window.dispatchEvent(new Event(DEMO_HISTORY_EVENT));
  return true;
}

function setLocalePreference(next: LocalePreference): void {
  localePreference = next;
  saveLocale(next);
  const resolved = resolveLocalePreference(next);
  if (!applyResolvedLocale(resolved)) {
    // Resolved language stayed the same (e.g. auto ↔ en_US while detected
    // English): refresh selector value/labels without rebuilding the layout.
    refreshI18nChrome();
  }
}

window.addEventListener("languagechange", () => {
  if (localePreference !== "auto") return;
  applyResolvedLocale(resolveLocalePreference("auto"));
});

// --- boot: restore from localStorage or seed ------------------------------

interface Boot {
  doc: LayoutDoc;
  errors: string[];
  restored: boolean;
}

function boot(): Boot {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return { doc: scenarioSeed(scenarioId), errors: [], restored: false };
  const { doc, errors } = deserialize(raw);
  // A hopeless payload (unparseable JSON) falls back to the demo layout.
  if (errors.some((error) => error.startsWith("parse:"))) {
    return { doc: scenarioSeed(scenarioId), errors, restored: false };
  }
  return { doc, errors, restored: true };
}

/** Old external pop-out residue: restore non-window detached layers on load. */
function reattachDetachedLayers(doc: LayoutDoc): {
  doc: LayoutDoc;
  reattachedLayers: number;
} {
  let next = doc;
  let reattachedLayers = 0;
  for (const layer of doc.layers) {
    if (layer.detached !== true || resolveLayerWindow(layer) !== null) continue;
    const applied = applyCommand(
      next,
      { type: "set-layer-detached", layerId: layer.id, detached: false },
      DEMO_BOUNDS,
    );
    if (applied !== next) {
      next = applied;
      reattachedLayers += 1;
    }
  }
  return { doc: next, reattachedLayers };
}

const bootState = boot();
const bootReattached = reattachDetachedLayers(bootState.doc);
const bootWorkspace = {
  doc: ensureDemoMetaLayers(bootReattached.doc, {
    includeDemoChrome: true,
    labels: metaLayerLabels(),
  }),
  reattachedLayers: bootReattached.reattachedLayers,
};
const { reattachedLayers } = bootWorkspace;
const history: DemoHistory = createDemoHistory(bootWorkspace.doc, {
  bounds: DEMO_BOUNDS,
  recordFocus: false,
});

let handle: LayoutHandle;
let explicitInputExclusive = false;
let lastCommand = bootState.restored
  ? reattachedLayers > 0
    ? t("demo.status.boot.reattached", { count: reattachedLayers })
    : t("demo.status.boot.restore")
  : scenarioId === "code-graph"
    ? t("demo.status.boot.seed")
    : `boot · ${scenarioId} seed`;

interface SurfaceRecord {
  kind: SurfaceKind;
  surface: Surface | null;
  detached: boolean;
  /** True once the surface actually detached its layer (distinguishes refusal). */
  opened: boolean;
  /** Set for the runtime pop-out layer holding the active pane/pipe branch. */
  popout?: BranchOrigin;
  /** Latest undo entry created by opening this surface, for clean rollback. */
  rollbackEntry?: DemoHistoryEntry;
  /** Active pane before drag-out focus, restored if a pending PiP rejects. */
  previousActivePaneId?: PaneId | null;
}

const surfaces = new Map<LayerId, SurfaceRecord>();

// --- doc helpers ----------------------------------------------------------

function activeLayerOf(doc: LayoutDoc) {
  return activeLayer(doc);
}

function activePaneIdOf(doc: LayoutDoc): PaneId | null {
  return activeLayer(doc)?.activePaneId ?? null;
}

function activePaneOf(doc: LayoutDoc): Pane | null {
  return getPane(doc, activePaneIdOf(doc));
}

function rootPipeOf(doc: LayoutDoc): Pipe | null {
  return activeRootPipe(doc);
}

/** The pipe that directly owns the active pane (a pipe, always). */
function ownerPipeOfPane(doc: LayoutDoc, paneId: PaneId | null): Pipe | null {
  return paneId ? parentPipeOf(doc, paneId) : null;
}

/** The pipe the toolbar flow control / shortcuts act on. */
function activePipeOf(doc: LayoutDoc): Pipe | null {
  return coreActivePipeOf(doc);
}

/** Node that `set-node-size` addresses: panes are always children of a pipe. */
function sizeTargetOf(doc: LayoutDoc): NodeId | null {
  return activePaneIdOf(doc);
}

function countPipes(doc: LayoutDoc): number {
  return Object.values(doc.nodes).filter((node) => node.kind === "pipe").length;
}

function isOverlayOpen(doc: LayoutDoc): boolean {
  const layer = getLayer(doc, LAYER_OVERLAY);
  return layer !== null && layer.visible !== false;
}

function overlayExists(doc: LayoutDoc): boolean {
  return getLayer(doc, LAYER_OVERLAY) !== null;
}

/** Nearest pipe that can be removed (everything but a layer root). */
function removablePipeOf(doc: LayoutDoc): Pipe | null {
  return coreRemovablePipeOf(doc);
}

function surfaceKindSummary(): string {
  if (surfaces.size === 0) return t("demo.status.surfaceNone");
  return [...surfaces.entries()].map(([layerId, record]) => `${layerId}:${record.kind}`).join(",");
}

function popoutKindLabel(kind: string): string {
  const key = `dom.settings.fields.dragOutPopoutOptions.${kind}`;
  return hasKey(key) ? t(key) : kind;
}

// --- generated ids --------------------------------------------------------

function newPaneOfKind(kind: PaneKind): Pane {
  return makePane(kind, (id) => id in history.doc.nodes);
}

interface PaneLaunchOptions {
  id?: string;
  title?: string;
  size?: Size;
  pipeId?: NodeId;
}

function launchedPane(kind: string, options: PaneLaunchOptions = {}): Pane {
  if (!ALL_PANE_KINDS.includes(kind as PaneKind)) {
    throw new Error(`unknown pane kind "${kind}"; expected ${ALL_PANE_KINDS.join(" | ")}`);
  }
  let pane = newPaneOfKind(kind as PaneKind);
  if (options.id !== undefined) {
    if (!options.id || options.id in history.doc.nodes) {
      throw new Error(`invalid or duplicate pane id "${options.id}"`);
    }
    pane = { ...pane, id: options.id };
  }
  if (options.title !== undefined) pane = { ...pane, title: options.title };
  if (options.size !== undefined) pane = { ...pane, size: options.size };
  return pane;
}

function uniqueNodeId(prefix: string): string {
  for (;;) {
    const id = nextId(prefix);
    if (!(id in history.doc.nodes)) return id;
  }
}

// --- command plumbing -----------------------------------------------------

const describe = describeCommand;

/** Push the committed doc through history → renderer → chrome → storage. */
function afterChange(label: string): void {
  refreshFromHistory(label);
}

function refreshFromHistory(label: string): void {
  updateLayoutFromHistory();
  syncAppearanceFromDoc();
  lastCommand = label;
  renderStatus();
  renderLayers();
  scheduleSave();
  if (!layersPanel?.containsFocus()) {
    focusActivePane();
  }
}

function commit(label: string, commands: readonly LayoutCommand[]): boolean {
  const changed =
    commands.length === 1
      ? history.apply(commands[0]!, label)
      : history.applyBatch(commands, label);
  if (!changed) return false;
  afterChange(label);
  return true;
}

function emitHistoryEvent(): void {
  window.dispatchEvent(new Event(DEMO_HISTORY_EVENT));
}

/**
 * Chromium blurs a focused element that gets re-parented, and a committed move
 * re-parents the pane element. Recover the keyboard so chained shortcuts keep
 * working without another click.
 */
function restoreFocusIfLost(): void {
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.controls.focusPane(paneId);
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !focused.closest("#layout")) layoutEl.focus();
}

/** Commands coming from the renderer (pointer, keyboard, strip chip / "+"). */
function onLayoutCommand(command: LayoutCommand): void {
  if (!history.apply(command, describe(command))) return;
  lastCommand = describe(command);
  updateLayoutFromHistory();
  renderStatus();
  renderLayers();
  scheduleSave();
  emitHistoryEvent();
  restoreFocusIfLost();
}

/** Multi-command batches coming from the renderer (e.g. linked move-elements). */
function onLayoutCommands(commands: readonly LayoutCommand[]): void {
  if (commands.length === 0) return;
  if (commands.length === 1) {
    onLayoutCommand(commands[0]!);
    return;
  }
  const label = `${describe(commands[0]!)} (+${commands.length - 1})`;
  if (!history.applyBatch(commands, label)) return;
  lastCommand = label;
  updateLayoutFromHistory();
  renderStatus();
  renderLayers();
  scheduleSave();
  emitHistoryEvent();
  restoreFocusIfLost();
}

/** Give the keyboard back to the layout after a toolbar interaction. */
function focusActivePane(): void {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active.closest("#layout") &&
    !active.closest(".layers-panel")
  ) {
    return;
  }
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.controls.focusPane(paneId);
  const focused = document.activeElement;
  if (
    !(focused instanceof HTMLElement) ||
    !focused.closest("#layout") ||
    focused.closest(".layers-panel")
  ) {
    layoutEl.focus();
  }
}

// --- window layers / floating ---------------------------------------------

// Session-monotonic carrier ids + carrier-keyed origins keep undo/redo of an
// earlier floating window distinct from a later window that reused its number.
let floatingCarrierSeq = 0;
let popoutCarrierSeq = 0;
const floatingLayoutOrigins = new Map<LayerId, BranchOrigin>();

/** Push the host-only Mod+ modifier preference to the layout mount handle. */
function applyModifierPreference(): void {
  INTERACTION.modifierKey = modifierPreference;
  handle?.controls.setModifierKey(modifierPreference);
  if (modifierSelectEl) {
    modifierSelectEl.value = modifierPreference;
    modifierSelectEl.dataset.modifierPreference = modifierPreference;
  }
}

function setModifierPreference(next: LayoutModifier): boolean {
  const normalized = normalizeModifier(next);
  const changed = normalized !== modifierPreference;
  modifierPreference = normalized;
  saveModifierPreference(normalized);
  applyModifierPreference();
  return changed;
}

function layoutPriorityActive(): boolean {
  return resolveInputPriority(history.doc).shortcuts[0] === "layout";
}

function explicitExclusiveActive(): boolean {
  return Boolean(handle?.controls.inputExclusive);
}

function applyInputExclusive(): void {
  handle?.controls.setInputExclusive(explicitInputExclusive);
}

function initialFloatingBounds(nodeId: NodeId): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const viewportWidth = Math.max(1, handle.element.clientWidth || 1200);
  const viewportHeight = Math.max(1, handle.element.clientHeight || 800);
  const box = handle.layout.geometry.byId.get(nodeId);
  const width = Math.max(
    120,
    Math.min(Math.round(box?.width ?? Math.min(380, viewportWidth * 0.5)), 640, Math.max(120, viewportWidth - 48)),
  );
  const height = Math.max(
    120,
    Math.min(Math.round(box?.height ?? Math.min(260, viewportHeight * 0.5)), 480, Math.max(120, viewportHeight - 48)),
  );
  const maxX = Math.max(24, viewportWidth - width - 24);
  const maxY = Math.max(24, viewportHeight - height - 24);
  const rawX = box ? box.x + 24 : (viewportWidth - width) / 2;
  const rawY = box ? box.y + 24 : (viewportHeight - height) / 2;
  return {
    x: Math.round(Math.max(24, Math.min(maxX, rawX))),
    y: Math.round(Math.max(24, Math.min(maxY, rawY))),
    width,
    height,
  };
}

function nextFloatingCarrierIds(doc: LayoutDoc): { layerId: LayerId; rootId: NodeId } {
  for (;;) {
    floatingCarrierSeq += 1;
    const layerId = `float-layer-${floatingCarrierSeq}`;
    const rootId = `float-root-${floatingCarrierSeq}`;
    if (!getLayer(doc, layerId) && !doc.nodes[rootId]) return { layerId, rootId };
  }
}

/** Float a pane/pipe into a first-class window layer positioned in the viewport. */
function floatNodeFromLayout(nodeId: NodeId): boolean {
  if (!handle) return false;
  const doc = history.doc;
  const node = getNode(doc, nodeId);
  if (!node) return false;
  if (!resolveNodeFloatable(doc, nodeId)) return false;
  const carrier = nextFloatingCarrierIds(doc);
  const plan = planBranchDetach(
    doc,
    nodeId,
    {
      layerId: carrier.layerId,
      rootId: carrier.rootId,
      label: "floating",
    },
    { mode: "float" },
  );
  if (!plan || !plan.origin.activePaneId) return false;
  const bounds = initialFloatingBounds(nodeId);
  const camera = handle.controls.getCamera();
  const commands = withWindowLayerPlacement(plan.commands, bounds, camera);
  const label = `float ${nodeId}`;
  if (!history.applyBatch(commands, label)) return false;
  floatingLayoutOrigins.set(plan.origin.carrierLayerId, plan.origin);
  afterChange(label);
  const paneId = plan.origin.activePaneId;
  if (paneId) handle.controls.focusPane(paneId);
  return true;
}

/** Dock a window layer back to its origin slot (or active live layer root). */
function dockFloatingLayer(layerId: LayerId): boolean {
  const doc = history.doc;
  const layer = getLayer(doc, layerId);
  if (!layer || resolveLayerWindow(layer) === null) return false;
  const commands = planBranchRestore(doc, floatingLayoutOrigins.get(layerId), {
    carrierLayerId: layerId,
    fallbackToLiveLayer: true,
  });
  if (commands.length === 0) {
    notify(t("demo.notifications.windowDockFailed"), "warn");
    return false;
  }
  const label = `unfloat ${layerId}`;
  if (!commit(label, commands)) {
    notify(t("demo.notifications.windowDockFailed"), "warn");
    return false;
  }
  floatingLayoutOrigins.delete(layerId);
  return true;
}

/** Close a window layer (same core rule as removing any layer: keep one live). */
function closeWindowLayer(layerId: LayerId): boolean {
  const doc = history.doc;
  const layer = getLayer(doc, layerId);
  if (!layer || resolveLayerWindow(layer) === null) return false;
  const label = `close-window ${layerId}`;
  if (!commit(label, [{ type: "remove-layer", layerId }])) {
    notify(t("demo.notifications.windowActionFailed"), "warn");
    return false;
  }
  floatingLayoutOrigins.delete(layerId);
  return true;
}

function toggleFloatingNode(nodeId?: NodeId): boolean {
  if (!handle) return false;
  if (nodeId !== undefined) {
    const doc = history.doc;
    if (!getNode(doc, nodeId)) return false;
    const layer = layerOfNode(doc, nodeId);
    if (layer && resolveLayerWindow(layer) !== null) return dockFloatingLayer(layer.id);
    if (!resolveNodeFloatable(doc, nodeId)) return false;
    return floatNodeFromLayout(nodeId);
  }
  const doc = history.doc;
  const active = activeLayerOf(doc);
  if (active && resolveLayerWindow(active) !== null) return dockFloatingLayer(active.id);
  const paneId = activePaneIdOf(doc);
  if (paneId) {
    if (!resolveNodeFloatable(doc, paneId)) return false;
    return floatNodeFromLayout(paneId);
  }
  notify(t("demo.notifications.selectPane"), "warn");
  return false;
}

function handleWindowLayerAction(
  action: "minimize" | "maximize" | "dock" | "close",
  layerId: LayerId,
): void {
  const layer = getLayer(history.doc, layerId);
  if (!layer || resolveLayerWindow(layer) === null) return;
  if (action === "minimize") {
    if (
      !commit(`minimize-window ${layerId}`, [
        { type: "set-layer-window-state", layerId, state: "minimized" },
      ])
    ) {
      notify(t("demo.notifications.windowActionFailed"), "warn");
    }
    return;
  }
  if (action === "maximize") {
    const state = isLayerWindowMaximized(layer) ? "normal" : "maximized";
    if (
      !commit(`${state === "normal" ? "restore" : "maximize"}-window ${layerId}`, [
        { type: "set-layer-window-state", layerId, state },
      ])
    ) {
      notify(t("demo.notifications.windowActionFailed"), "warn");
    }
    return;
  }
  if (action === "dock") {
    dockFloatingLayer(layerId);
    return;
  }
  closeWindowLayer(layerId);
}

// --- toolbar actions ------------------------------------------------------

interface InsertPaneRequest {
  /** Explicit pane kind; omitted resolves the target pipe's newPaneType trait. */
  kind?: string;
  targetPipeId?: NodeId;
  options?: PaneLaunchOptions;
}

/**
 * Single creation primitive for every "new tab/pane" entry point in the demo:
 * empty-space click, Alt+T/toolbar add, strip/settings "+", JS shell
 * niri.pane.add()/pipe.add() and pop-out windows. Explicit kinds win; otherwise
 * the target pipe's inherited `newPaneType` trait is used (default JS shell).
 */
function insertNewPane(request: InsertPaneRequest = {}): string | null {
  const doc = history.doc;
  const plan = planPaneInsertion(
    doc,
    request.targetPipeId !== undefined ? { targetPipeId: request.targetPipeId } : {},
  );
  if (!plan) {
    if (request.targetPipeId !== undefined) {
      throw new Error(`unknown pipe "${request.targetPipeId}"`);
    }
    return null;
  }
  const kind = request.kind ?? resolveNewPaneKind(doc, plan.traitPipeId);
  const pane = launchedPane(kind, request.options ?? {});
  const commands = insertionCommands(plan, pane);
  const label = `insert-pane ${pane.id}`;
  const changed = commit(label, commands);
  return changed ? pane.id : null;
}

function addPane(): void {
  insertNewPane();
}

/** Used by the renderer's group strip "+" / settings "+ Pane" (and pop-out mounts). */
function addPaneToPipe(pipeId: NodeId): void {
  insertNewPane({ targetPipeId: pipeId });
}

/** Group strip name button: rename this pipe (pipeName is host-owned). */
function renamePipe(pipeId: NodeId): void {
  const pipe = getPipe(history.doc, pipeId);
  if (!pipe) return;
  const next = window.prompt(t("demo.dialogs.pipeName"), pipe.label ?? "");
  if (next === null) return;
  const label = next.trim();
  if (!label || label === pipe.label) return;
  commit(`set-pipe-meta ${pipeId} ${label}`, [{ type: "set-pipe-traits", pipeId: pipeId, patches: [{ trait: "label", value: label }] }]);
}

function addPipeOfKind(kind: string | undefined = undefined, options: Omit<PaneLaunchOptions, "pipeId"> = {}): string | null {
  const doc = history.doc;
  const root = rootPipeOf(doc);
  if (!root) return null;
  const resolvedKind = kind ?? resolveNewPaneKind(doc, root.id);
  const pane = launchedPane(resolvedKind, options);
  const pipeId = uniqueNodeId("pipe");
  const identity = autoPipeIdentity({
    id: pipeId,
    takenLabels: siblingPipeLabels(doc, root.id),
    colorNames: PIPE_HUE_COLOR_KEYS.map((key) => t(`dom.pipeHueColors.${key}`)),
  });
  const pipe = createPipe({
    id: pipeId,
    flowAxis: "y",
    label: identity.label,
    color: identity.color,
    children: [pane.id],
  });
  const commands = insertionCommands(
    {
      traitPipeId: root.id,
      parentId: root.id,
      index: rootBranchInsertIndex(doc, root.id),
    },
    pane,
    pipe,
  );
  const changed = commit(`insert-pipe ${pipe.id}`, commands);
  return changed ? pipe.id : null;
}

function addPipe(): void {
  addPipeOfKind();
}

function addShellPane(): void {
  insertNewPane({ kind: "shell" });
}

function jumpHistoryTo(target: number): void {
  let guard = 0;
  while (history.entries.length > target && history.canUndo && guard < 1000) {
    if (!history.undo()) break;
    guard += 1;
  }
  if (guard === 0) return;
  afterChange(`history → ${target} edit(s)`);
  emitHistoryEvent();
}

function closePane(): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, { type: "close-pane" });
  if (plan.commands.length === 0) return;
  commit(plan.label ?? describe(plan.commands[0]!), plan.commands);
}

function closePipe(): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, { type: "close-pipe" });
  if (plan.commands.length === 0) {
    notify(t("demo.notifications.closePipeRoot"), "warn");
    return;
  }
  commit(plan.label ?? describe(plan.commands[0]!), plan.commands);
}

function togglePipeFlow(): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, { type: "toggle-pipe-flow" });
  if (plan.commands.length === 0) {
    notify(t("demo.notifications.selectPaneInPipe"), "warn");
    return;
  }
  commit(plan.label ?? describe(plan.commands[0]!), plan.commands);
}

/** Persist a UI preference patch through the neutral history command. */
function applyUiPatch(patch: Partial<UiPreferences>, label: string): boolean {
  if (!history.apply({ type: "set-ui-preferences", patch }, label)) return false;
  lastCommand = label;
  updateLayoutFromHistory();
  syncAppearanceFromDoc();
  refreshPreferencesControls();
  renderStatus();
  scheduleSave();
  return true;
}

function setShellEditorMode(next: UiShellEditor): void {
  if (uiPreferences().shellEditor === next) return;
  if (!applyUiPatch({ shellEditor: next }, `shell-editor · ${next}`)) return;
  notify(t("demo.notifications.shellEditor", { mode: next }), "info");
}

function cycleShellEditor(): void {
  setShellEditorMode(uiPreferences().shellEditor === "auto" ? "plain" : "auto");
}

function setThemeMode(next: UiTheme): void {
  if (uiPreferences().theme === next) return;
  applyUiPatch({ theme: next }, `theme · ${next}`);
}

function cycleTheme(): void {
  const current = uiPreferences().theme;
  const index = THEME_ORDER.indexOf(current);
  setThemeMode(THEME_ORDER[(index + 1) % THEME_ORDER.length]!);
}

function setDensityMode(next: UiDensity): void {
  if (uiPreferences().density === next) return;
  applyUiPatch({ density: next }, `density · ${next}`);
}

function cycleDensity(): void {
  const current = uiPreferences().density;
  const index = DENSITY_ORDER.indexOf(current);
  setDensityMode(DENSITY_ORDER[(index + 1) % DENSITY_ORDER.length]!);
}

function setDragPreviewMode(next: UiDragPreview): void {
  if (uiPreferences().dragPreview === next) return;
  applyUiPatch({ dragPreview: next }, `drag-preview · ${next}`);
}

function cycleDragPreview(): void {
  setDragPreviewMode(uiPreferences().dragPreview === "label" ? "element" : "label");
}

function setFlushLayout(next: boolean): void {
  if (uiPreferences().flush === next) return;
  applyUiPatch({ flush: next }, `layout-flush · ${next ? "on" : "off"}`);
}

function setFullPage(next: boolean): void {
  if (uiPreferences().fullPage === next) return;
  applyUiPatch({ fullPage: next }, `layout-full-page · ${next ? "on" : "off"}`);
}

function cycleGroupMeta(): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, {
    type: "cycle-pipe-meta",
    presets: GROUP_PRESETS,
  });
  if (plan.commands.length === 0) {
    notify(t("demo.notifications.selectPaneInPipe"), "warn");
    return;
  }
  commit(plan.label ?? describe(plan.commands[0]!), plan.commands);
}

function cycleStripPosition(): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, { type: "cycle-strip-position" });
  if (plan.commands.length === 0) return;
  commit(plan.label ?? describe(plan.commands[0]!), plan.commands);
}

function focusRelativeLayer(step: -1 | 1): void {
  const plan = planLayoutAction(history.doc, handle.layout.geometry, {
    type: "focus-relative-layer",
    step,
  });
  if (!plan.targetLayerId) {
    notify(t("demo.notifications.noOtherLayer"), "warn");
    return;
  }
  focusLayer(plan.targetLayerId);
}

function setNodeSize(value: string): void {
  const doc = history.doc;
  const target = sizeTargetOf(doc);
  if (!target) {
    notify(t("demo.notifications.selectPane"), "warn");
    return;
  }
  const size: Size = value === "fit" ? "fit" : value === "fill" ? "fill" : Number(value);
  if (typeof size === "number" && !Number.isFinite(size)) return;
  commit(`set-node-size ${target} ${String(size)}`, [{ type: "set-node-size", nodeId: target, size }]);
}

function undo(): void {
  if (!history.undo()) return;
  afterChange("undo");
}

function redo(): void {
  if (!history.redo()) return;
  afterChange("redo");
}

function resetDemo(): void {
  closeAllSurfaces();
  const label = scenarioId === "code-graph" ? `reset · ${t("demo.status.boot.seed")}` : `reset · ${scenarioId} seed`;
  // Factory reset is a regular undoable command (redo replays the seed doc);
  // UI preferences are host state on the doc and survive the reset.
  const seed = reattachDetachedLayers(
    preserveUiPreferences(scenarioSeed(scenarioId), history.doc),
  );
  const seedDoc = ensureDemoMetaLayers(seed.doc, {
    includeDemoChrome: true,
    layersOpen: layersPanel?.isOpen() ?? false,
    settingsOpen: handle.overlays.pipeSettings !== null,
    labels: metaLayerLabels(),
  });
  history.apply({ type: "reset-layout", doc: seedDoc }, label);
  floatingLayoutOrigins.clear();
  updateLayoutFromHistory();
  syncAppearanceFromDoc();
  lastCommand = label;
  renderStatus();
  renderLayers();
  scheduleSave();
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.controls.scrollToPane(paneId, "center");
  focusActivePane();
  notify(t("demo.notifications.scenarioRestored", { scenario: scenarioId }), "info");
}

/** Close all children of the active layer's root (root settings Close all / JS shell close_all). */
function closeAllRoot(): void {
  const commands = closePipeChildrenCommands(history.doc);
  if (commands.length > 0) commit("close-all", commands);
}

function addManyPanesOfKind(kind: PaneKind, count: number): void {
  const doc = history.doc;
  const pipe = ownerPipeOfPane(doc, activePaneIdOf(doc)) ?? rootPipeOf(doc);
  if (!pipe) return;
  const amount = Math.max(1, Math.min(500, Math.floor(Number.isFinite(count) ? count : 1)));
  const start = pipe.children.length;
  const commands: LayoutCommand[] = [];
  let last: Pane | null = null;
  for (let index = 0; index < amount; index += 1) {
    const pane = newPaneOfKind(kind);
    last = pane;
    commands.push({ type: "insert-pane", pane, parentId: pipe.id, index: start + index });
  }
  if (last) commands.push({ type: "focus-pane", paneId: last.id });
  commit(`insert-${kind} ×${amount}`, commands);
}

function switchScenario(next: ScenarioId): void {
  if (next === scenarioId) return;
  scenarioId = next;
  if (scenarioSelect && scenarioSelect.value !== scenarioId) scenarioSelect.value = scenarioId;
  try {
    window.localStorage.setItem(SCENARIO_STORAGE_KEY, scenarioId);
  } catch {
    // ignore storage errors
  }
  closeAllSurfaces();
  const seed = reattachDetachedLayers(
    preserveUiPreferences(scenarioSeed(scenarioId), history.doc),
  );
  const seedDoc = ensureDemoMetaLayers(seed.doc, {
    includeDemoChrome: true,
    layersOpen: layersPanel?.isOpen() ?? false,
    settingsOpen: handle.overlays.pipeSettings !== null,
    labels: metaLayerLabels(),
  });
  history.reset(seedDoc);
  floatingLayoutOrigins.clear();
  updateLayoutFromHistory();
  syncAppearanceFromDoc();
  lastCommand = `scenario · ${scenarioId}`;
  renderStatus();
  renderLayers();
  scheduleSave();
  const paneId = activePaneIdOf(history.doc);
  if (paneId) handle.controls.scrollToPane(paneId, "center");
  focusActivePane();
  notify(t("demo.notifications.scenarioLoaded", { scenario: scenarioId }), "info");
}

/** Copy/Export JSON: pure LayoutDoc (including doc.ui and window layers) plus shortcuts and modifierKey. */
function exportJson(): string {
  const layout = JSON.parse(serialize(docForStorage())) as Record<string, unknown>;
  layout.modifierKey = modifierPreference;
  layout.shortcuts = shortcuts.exportKeys();
  return JSON.stringify(layout);
}

async function copyJson(): Promise<void> {
  const json = exportJson();
  lastCommand = "copy-json";
  renderStatus();
  try {
    await navigator.clipboard.writeText(json);
    notify(t("demo.notifications.jsonCopied"), "info");
  } catch {
    openImportTab(json);
    notify(t("demo.notifications.clipboardBlocked"), "warn");
  }
}

function applyImport(rawInput: string): void {
  const raw = rawInput.trim();
  if (raw.length === 0) {
    notify(t("demo.notifications.nothingToImport"), "warn");
    return;
  }
  // 先解析再替换工作区。不能把解析失败时的空布局当成用户要加载的内容。
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  // 至少有一层能找到根管道；其余字段仍交给 core 校验和修复。
  if (!Array.isArray(parsed?.layers) ||
      !parsed.layers.some((layer: Layer) => parsed.nodes?.[layer?.rootId]?.kind === "pipe")) {
    notify(t("demo.notifications.invalidLayout"), "warn");
    return;
  }
  const {
    shortcuts: importedShortcuts,
    modifierKey: importedModifierKey,
    ...layout
  } = parsed;
  const { errors } = validate(layout);
  if (Object.prototype.hasOwnProperty.call(layout, "floating")) {
    errors.push("floating: floating windows are now window layers inside LayoutDoc");
  }
  let importedShortcutSettings: Record<string, unknown> | null = null;
  if (importedShortcuts !== undefined) {
    importedShortcutSettings = parseShortcutSettings(importedShortcuts);
    if (!importedShortcutSettings) errors.push("shortcuts must be an object");
  }
  let importedModifier: LayoutModifier | null = null;
  if (importedModifierKey !== undefined) {
    if (isModifierOption(importedModifierKey)) importedModifier = importedModifierKey;
    else errors.push("modifierKey must be Alt, Control or Meta");
  }
  const repaired = reattachDetachedLayers(repair(layout));
  const next = {
    doc: ensureDemoMetaLayers(repaired.doc, {
      includeDemoChrome: false,
      layersOpen: layersPanel?.isOpen() ?? false,
      settingsOpen: false,
      labels: metaLayerLabels(),
    }),
    reattachedLayers: repaired.reattachedLayers,
  };

  closeAllSurfaces();
  // 导入的同名窗口可以指向完全不同的内容，不复用旧的挂载和停靠位置。
  floatingLayoutOrigins.clear();
  history.reset(next.doc);
  updateLayoutFromHistory();
  if (importedShortcutSettings) shortcuts.replaceAll(importedShortcutSettings);
  if (importedModifier) setModifierPreference(importedModifier);
  if (shortcutsListEl) renderShortcuts();
  const importedUi = resolveUiPreferences(history.doc);
  handle.controls.setTheme(importedUi.theme);
  handle.controls.setDensity(importedUi.density);
  handle.controls.setDragPreview(importedUi.dragPreview);
  syncAppearanceFromDoc();
  lastCommand = errors.length > 0 ? `import · repaired ${errors.length} issue(s)` : "import";
  renderStatus();
  renderLayers();
  scheduleSave();
  importDraft = "";
  handle.overlays.openPipeSettings(null);
  focusActivePane();
  if (errors.length > 0) {
    notify(t("demo.notifications.importedWithIssues", { count: errors.length, first: errors[0] ?? "" }), "warn");
  } else {
    notify(t("demo.notifications.imported"), "info");
  }
}

// --- overlay layer --------------------------------------------------------

function toggleOverlay(): void {
  const doc = history.doc;
  if (!overlayExists(doc)) {
    notify(t("demo.notifications.noOverlay"), "warn");
    return;
  }
  const open = isOverlayOpen(doc);
  if (open) closeSurface(LAYER_OVERLAY);
  const visibilityChanged = history.apply({
    type: "set-layer-visible",
    layerId: LAYER_OVERLAY,
    visible: !open,
  });
  const focusTarget = open ? LAYER_WORKBENCH : LAYER_OVERLAY;
  const focusChanged = getLayer(history.doc, focusTarget)
    ? history.apply({ type: "focus-layer", layerId: focusTarget })
    : false;
  if (visibilityChanged || focusChanged) {
    afterChange(open ? "overlay · hide" : "overlay · show");
    const targetLayer = getLayer(history.doc, focusTarget);
    if (targetLayer && isLayerLive(targetLayer)) handle.controls.revealLayer(focusTarget);
  } else {
    lastCommand = open ? "overlay · hide" : "overlay · show";
    refreshChrome();
  }
}

function focusLayer(
  layerId: LayerId,
  options: { keepPanelFocus?: boolean; notifyDetached?: boolean } = {},
): boolean {
  const layer = getLayer(history.doc, layerId);
  if (!layer) return false;
  if (
    !isLayerInteractive(layer) &&
    isLayerWindowMinimized(layer) &&
    isLayerVisible(layer) &&
    layer.detached !== true &&
    resolveLayerPointerEvents(layer) !== "none"
  ) {
    const pane = layer.activePaneId;
    const restored = history.applyBatch(
      [
        { type: "set-layer-window-state", layerId, state: "normal" },
        { type: "focus-layer", layerId },
      ],
      `focus-layer ${layerId}`,
    );
    if (!restored) return false;
    lastCommand = `focus-layer ${layerId}`;
    updateLayoutFromHistory();
    handle.controls.revealLayer(layerId);
    renderStatus();
    renderLayers();
    scheduleSave();
    if (!options.keepPanelFocus && pane) handle.controls.focusPane(pane);
    return true;
  }
  if (!isLayerInteractive(layer)) {
    if (layer.detached && options.notifyDetached) {
      const kind = surfaces.get(layerId)?.kind ?? "pop-out";
      notify(
        t("demo.notifications.layerDetached", { layer: layerId, kind: popoutKindLabel(kind) }),
        "warn",
      );
    }
    return false;
  }
  const focused = history.apply({ type: "focus-layer", layerId });
  if (focused) {
    lastCommand = `focus-layer ${layerId}`;
    scheduleSave();
  }
  updateLayoutFromHistory();
  handle.controls.revealLayer(layerId);
  renderStatus();
  renderLayers();
  if (!options.keepPanelFocus) {
    const pane = getLayer(history.doc, layerId)?.activePaneId;
    if (pane) handle.controls.focusPane(pane);
  }
  return true;
}

function toggleLayersPanel(): void {
  layersPanel?.toggle();
}

// --- pop-out surfaces -----------------------------------------------------

function refreshChrome(): void {
  renderStatus();
  renderLayers();
  scheduleSave();
}

const closingAutoSurfaces = new Set<LayerId>();

/**
 * Close a pop-out whose carrier was auto-removed by the same history batch.
 * Delete the record first so `surface.close()` -> `onClose` never restores the
 * branch; `set-layer-detached:false` dispatched during close is a no-op once
 * the carrier layer is gone.
 */
function closeAutoClosedSurface(layerId: LayerId): void {
  if (closingAutoSurfaces.has(layerId)) return;
  const record = surfaces.get(layerId);
  if (!record) return;
  surfaces.delete(layerId);
  const surface = record.surface;
  if (!surface || surface.closed) return;
  closingAutoSurfaces.add(layerId);
  try {
    surface.close();
  } finally {
    closingAutoSurfaces.delete(layerId);
  }
}

/** Apply commands coming from a pop-out surface; main stays the source of truth. */
function applySurfaceCommands(commands: readonly LayoutCommand[]): void {
  if (!handle || commands.length === 0) return;
  // Pre-simulate the whole batch so rejecting/no-op batches never acquire an
  // auto-close removal; then append remove-layer for emptied auto-close carriers.
  const base = applyCommands(history.doc, commands, DEMO_BOUNDS);
  if (base.doc === history.doc) return;
  const finalCommands: LayoutCommand[] = [...commands];
  let simulated = base.doc;
  const autoCloseLayerIds: LayerId[] = [];
  for (const [layerId, record] of surfaces) {
    if (!record.popout) continue;
    if (!shouldAutoCloseCarrier(simulated, layerId)) continue;
    const removeCommand: LayoutCommand = { type: "remove-layer", layerId };
    const removal = applyCommands(simulated, [removeCommand], DEMO_BOUNDS);
    if (removal.applied.length === 0) continue;
    simulated = removal.doc;
    finalCommands.push(removeCommand);
    autoCloseLayerIds.push(layerId);
  }
  const label =
    finalCommands.length === 1
      ? describe(finalCommands[0]!)
      : finalCommands.map((command) => describe(command)).join(" / ");
  const changed =
    finalCommands.length === 1
      ? history.apply(finalCommands[0]!, label)
      : history.applyBatch(finalCommands, label);
  if (!changed) return;
  for (const layerId of autoCloseLayerIds) {
    if (getLayer(history.doc, layerId) === null) closeAutoClosedSurface(layerId);
  }
  for (const command of commands) {
    if (command.type !== "set-layer-detached") continue;
    const record = surfaces.get(command.layerId);
    if (record) {
      record.detached = command.detached;
      if (command.detached) record.opened = true;
    }
  }
  updateLayoutFromHistory();
  lastCommand = label;
  refreshChrome();
}

function surfaceDispatch(command: LayoutCommand): void {
  applySurfaceCommands([command]);
}

function uniquePopoutLayerId(doc: LayoutDoc): { layerId: LayerId; rootId: NodeId } {
  for (;;) {
    const suffix = popoutCarrierSeq;
    popoutCarrierSeq += 1;
    const layerId = suffix === 0 ? "popout" : `popout-${suffix}`;
    if (!doc.layers.some((layer) => layer.id === layerId)) {
      const rootId = `${layerId}-root`;
      if (!doc.nodes[rootId]) return { layerId, rootId };
    }
  }
}

function restoredDoc(doc: LayoutDoc, record: SurfaceRecord): LayoutDoc {
  if (!record.popout) return doc;
  let next = doc;
  for (const command of planBranchRestore(doc, record.popout)) {
    if (validateCommand(next, command) !== null) continue;
    const applied = applyCommand(next, command, DEMO_BOUNDS);
    if (applied !== next) next = applied;
  }
  return next;
}

/**
 * Serialized/exported state never contains runtime pop-out carrier layers.
 * When `syncHidden` is off, `_`-prefixed hidden system layers/nodes are also
 * stripped before persistence/export; enabling it keeps them round-trippable.
 */
function docForStorage(): LayoutDoc {
  const doc = history.doc;
  for (const record of surfaces.values()) {
    if (!record.popout) continue;
    const restored = restoredDoc(doc, record);
    return history.syncHidden ? restored : stripHiddenFromDoc(restored);
  }
  return history.syncHidden ? doc : stripHiddenFromDoc(doc);
}

function rollbackPendingPopout(layerId: LayerId, record: SurfaceRecord): void {
  surfaces.delete(layerId);
  if (!history.discardLast()) {
    restorePopoutRecord(layerId, record);
    return;
  }
  const previousPaneId = record.previousActivePaneId;
  if (previousPaneId && history.doc.nodes[previousPaneId]?.kind === "pane") {
    history.apply({ type: "focus-pane", paneId: previousPaneId });
  }
  lastCommand = `pop-out ${record.kind} rejected`;
  updateLayoutFromHistory();
  refreshChrome();
  emitHistoryEvent();
  if (previousPaneId && history.doc.nodes[previousPaneId]?.kind === "pane") {
    handle.controls.focusPane(previousPaneId);
  }
  notify(t("demo.notifications.popoutDidNotOpen", { kind: popoutKindLabel(record.kind) }), "warn");
}

function restorePopoutRecord(layerId: LayerId, record: SurfaceRecord): void {
  surfaces.delete(layerId);
  const commands = record.popout ? planBranchRestore(history.doc, record.popout) : [];
  if (commands.length === 0) {
    refreshChrome();
    return;
  }
  const changed = history.applyBatch(commands, "pop-out · restore");
  if (!changed) {
    refreshChrome();
    return;
  }
  lastCommand = "pop-out · closed";
  updateLayoutFromHistory();
  refreshChrome();
  emitHistoryEvent();
  const restoredPane = activePaneIdOf(history.doc);
  if (restoredPane) handle.controls.focusPane(restoredPane);
}

function handleSurfaceClosed(layerId: LayerId): void {
  if (closingAutoSurfaces.has(layerId)) return;
  const record = surfaces.get(layerId);
  if (!record) return;
  if (record.popout) {
    if (
      record.rollbackEntry &&
      !record.detached &&
      !record.opened &&
      history.entries.at(-1) === record.rollbackEntry
    ) {
      rollbackPendingPopout(layerId, record);
      return;
    }
    restorePopoutRecord(layerId, record);
    return;
  }
  surfaces.delete(layerId);
  if (!record.opened) {
    notify(t("demo.notifications.popoutDidNotOpen", { kind: popoutKindLabel(record.kind) }), "warn");
  }
  refreshChrome();
}

function closeSurface(layerId: LayerId): void {
  if (closingAutoSurfaces.has(layerId)) return;
  const record = surfaces.get(layerId);
  if (!record) return;
  if (record.popout) {
    if (record.surface && !record.surface.closed) {
      // surface.close() dispatches set-layer-detached:false and calls onClose,
      // which runs restorePopoutRecord exactly once.
      record.surface.close();
    } else {
      restorePopoutRecord(layerId, record);
    }
    return;
  }
  surfaces.delete(layerId);
  if (record.surface && !record.surface.closed) record.surface.close();
  refreshChrome();
}

function closeAllSurfaces(): void {
  for (const layerId of [...surfaces.keys()]) closeSurface(layerId);
}

function popoutMountOptions() {
  const reservedNodeIds = () => Object.keys(history.doc.nodes);
  return {
    geometry: { bounds: DEMO_BOUNDS },
    appearance: { i18n },
    interaction: {
      ...INTERACTION,
      modifierKey: modifierPreference,
      nativeDrag: { reservedNodeIds },
    },
    callbacks: {
      onAddPane: ({ pipeId }: { pipeId: NodeId }) => addPaneToPipe(pipeId),
      onPipeRenameRequest: (pipeId: NodeId) => renamePipe(pipeId),
    },
    hooks: {
      paneTypeRegistry: demoHooks.registry,
    },
  };
}

interface PopoutMovePlan {
  commands: LayoutCommand[];
  label: string;
}

/**
 * Shared plan for moving an existing node out of a detached pop-out carrier
 * into the main document (native cross-window drop and pointer dock-back).
 * Restores the original branch size/crossSize only for the top branch on the
 * same flow axis; auto-closes an emptied carrier in the same history batch.
 */
function planPopoutNodeMove(
  doc: LayoutDoc,
  layerId: LayerId,
  nodeId: NodeId,
  targetParentId: NodeId,
  targetIndex: number,
  restoreOriginSize: boolean,
): PopoutMovePlan | null {
  const record = surfaces.get(layerId);
  const origin = record?.popout;
  const node = getNode(doc, nodeId);
  const targetParent = getPipe(doc, targetParentId);
  if (!node || !targetParent) return null;
  const moveCommand: LayoutCommand =
    node.kind === "pane"
      ? { type: "move-pane", paneId: node.id, parentId: targetParent.id, index: targetIndex }
      : { type: "move-pipe", pipeId: node.id, parentId: targetParent.id, index: targetIndex };
  const moveCheck = applyCommands(doc, [moveCommand], DEMO_BOUNDS);
  if (moveCheck.applied.length === 0) return null;
  const commands: LayoutCommand[] = [moveCommand];
  if (restoreOriginSize && origin) {
    const sameAxis = targetParent.flowAxis === origin.sourceParentFlowAxis;
    if (sameAxis) {
      commands.push({
        type: "set-node-size",
        nodeId: node.id,
        size: origin.branchSize ?? null,
      });
      const cross = origin.branchCrossSize;
      if (typeof cross === "number" && Number.isFinite(cross)) {
        commands.push({
          type: "resize-nodes",
          sizes: [{ nodeId: node.id, crossSize: cross }],
        });
      }
    }
  }
  const focusPaneId = node.kind === "pane" ? node.id : firstPaneInSubtree(doc, node.id);
  if (focusPaneId) commands.push({ type: "focus-pane", paneId: focusPaneId });
  const targetLayer = layerOfNode(doc, targetParent.id);
  if (targetLayer && isLayerLive(targetLayer)) {
    commands.push({ type: "focus-layer", layerId: targetLayer.id });
  }
  const afterMove = applyCommands(doc, commands, DEMO_BOUNDS).doc;
  if (shouldAutoCloseCarrier(afterMove, layerId)) {
    const removeCommand: LayoutCommand = { type: "remove-layer", layerId };
    const removal = applyCommands(afterMove, [removeCommand], DEMO_BOUNDS);
    if (removal.applied.length > 0) commands.push(removeCommand);
  }
  return { commands, label: describe(moveCommand) };
}

function commitPopoutMove(layerId: LayerId, plan: PopoutMovePlan): boolean {
  if (!history.applyBatch(plan.commands, plan.label)) return false;
  if (
    plan.commands.some(
      (command) => command.type === "remove-layer" && command.layerId === layerId,
    ) &&
    getLayer(history.doc, layerId) === null
  ) {
    closeAutoClosedSurface(layerId);
  }
  refreshFromHistory(plan.label);
  emitHistoryEvent();
  return true;
}

/**
 * Native DnD drop from a detached pop-out carrier back onto the main layout:
 * move the existing main-doc branch (preserving ids, no duplicate import) and
 * auto-close the carrier when its root becomes empty and autoCloseEmpty is on.
 * Returns false for external/cross-window drops so the DOM falls back to copy.
 */
function handleExternalBranchDrop(info: {
  payload: BranchPayload;
  target: { parentId: NodeId; index: number };
  origin: NativeDragOrigin | null;
}): boolean {
  const { payload, target, origin } = info;
  if (!origin) return false;
  const doc = history.doc;
  const record = surfaces.get(origin.layerId);
  if (!record?.popout) return false;
  const layer = getLayer(doc, origin.layerId);
  if (!layer || layer.detached !== true) return false;
  if (origin.nodeId !== payload.rootId) return false;
  if (origin.kind !== payload.rootKind) return false;
  const node = getNode(doc, origin.nodeId);
  if (!node || node.kind !== payload.rootKind) return false;
  if (layerOfNode(doc, origin.nodeId)?.id !== origin.layerId) return false;
  const targetParent = getPipe(doc, target.parentId);
  if (!targetParent) return false;
  const plan = planPopoutNodeMove(
    doc,
    origin.layerId,
    origin.nodeId,
    targetParent.id,
    target.index,
    origin.nodeId === record.popout.branchId,
  );
  if (!plan) return false;
  return commitPopoutMove(origin.layerId, plan);
}

/**
 * Fallback dock slot in the active live layer: directly before the active
 * pane (inside that pane's parent pipe), or the root pipe start when there is
 * no valid active pane.
 */
function fallbackDockTarget(
  doc: LayoutDoc,
  liveLayer: Layer,
  movingNodeId: NodeId,
): { parentId: NodeId; index: number } | null {
  const root = getPipe(doc, liveLayer.rootId);
  if (!root) return null;
  const activePaneId = liveLayer.activePaneId;
  if (
    activePaneId &&
    activePaneId !== movingNodeId &&
    doc.nodes[activePaneId]?.kind === "pane"
  ) {
    const position = findNodePosition(doc, activePaneId);
    if (position) {
      const parent = getPipe(doc, position.parentId);
      const parentLayer = parent ? layerOfNode(doc, parent.id) : null;
      if (
        parent &&
        parent.id !== movingNodeId &&
        parentLayer?.id === liveLayer.id &&
        isLayerLive(parentLayer)
      ) {
        return { parentId: parent.id, index: position.index };
      }
    }
  }
  return { parentId: root.id, index: 0 };
}

/**
 * Pointer drag out of a pop-out surface (window/tab/PiP): dock the existing
 * main-doc node back where it came from, or before the active pane in the
 * active live layer when its original parent/source layer is gone.
 */
function handlePopoutDockRequest(info: {
  layerId: LayerId;
  nodeId: NodeId;
  isPipe: boolean;
}): boolean {
  const { layerId, nodeId, isPipe } = info;
  if (typeof nodeId !== "string" || nodeId.trim().length === 0) return false;
  const doc = history.doc;
  const record = surfaces.get(layerId);
  const origin = record?.popout;
  if (!record || !origin) return false;
  const layer = getLayer(doc, layerId);
  if (!layer || layer.detached !== true) return false;
  const node = getNode(doc, nodeId);
  if (!node) return false;
  if (node.kind !== (isPipe ? "pipe" : "pane")) return false;
  if (layerOfNode(doc, nodeId)?.id !== layerId) return false;

  let targetParentId: NodeId | null = null;
  let targetIndex = 0;
  let restoreOriginSize = false;
  if (nodeId === origin.branchId) {
    const sourceLayer = getLayer(doc, origin.sourceLayerId);
    const sourceParent =
      sourceLayer && isLayerLive(sourceLayer)
        ? getPipe(doc, origin.sourceParentId)
        : null;
    if (
      sourceParent &&
      layerOfNode(doc, sourceParent.id)?.id === origin.sourceLayerId
    ) {
      targetParentId = sourceParent.id;
      targetIndex = Math.max(
        0,
        Math.min(Math.trunc(origin.sourceIndex), sourceParent.children.length),
      );
      restoreOriginSize = true;
    }
  }
  if (targetParentId === null) {
    const active = activeLayer(doc);
    const liveLayer =
      active && isLayerLive(active)
        ? active
        : [...doc.layers].reverse().find((item) => isLayerLive(item)) ?? null;
    if (!liveLayer) return false;
    const fallback = fallbackDockTarget(doc, liveLayer, nodeId);
    if (!fallback) return false;
    targetParentId = fallback.parentId;
    targetIndex = fallback.index;
  }
  const plan = planPopoutNodeMove(
    doc,
    layerId,
    nodeId,
    targetParentId,
    targetIndex,
    restoreOriginSize,
  );
  if (!plan) return false;
  return commitPopoutMove(layerId, plan);
}

function openCurrentPopout(): boolean {
  const mode = resolveEffectiveDragOutPopout(history.doc);
  if (mode === "none") return false;
  return openPopout(mode);
}

function openPopout(kind: SurfaceKind, previousActivePaneId?: PaneId | null): boolean {
  const existing = [...surfaces.entries()].find(([, record]) => record.popout);
  if (existing) closeSurface(existing[0]);

  const branchActivePane = activeLayer(history.doc)?.activePaneId ?? null;
  if (branchActivePane && !resolveNodePopoutable(history.doc, branchActivePane)) {
    notify(t("demo.notifications.selectPane"), "warn");
    return false;
  }
  const carrier = uniquePopoutLayerId(history.doc);
  const plan = planActiveRootBranchDetach(history.doc, {
    layerId: carrier.layerId,
    rootId: carrier.rootId,
    label: "popout",
  });
  const origin = plan?.origin;
  const activePaneId = origin?.activePaneId;
  if (!plan || !origin || !activePaneId) {
    notify(t("demo.notifications.selectPane"), "warn");
    return false;
  }
  const commands: LayoutCommand[] = [
    ...plan.commands,
    { type: "focus-layer", layerId: origin.sourceLayerId } as LayoutCommand,
  ];
  if (!history.applyBatch(commands, `pop-out ${kind}`)) {
    notify(
      t("demo.notifications.popoutFailed", {
        kind: popoutKindLabel(kind),
        message: "active branch not movable",
      }),
      "warn",
    );
    return false;
  }
  const rollbackEntry = history.entries.at(-1);
  const record: SurfaceRecord = {
    kind,
    surface: null,
    detached: false,
    opened: false,
    popout: origin,
    ...(rollbackEntry ? { rollbackEntry } : {}),
    ...(previousActivePaneId !== undefined ? { previousActivePaneId } : {}),
  };
  surfaces.set(origin.carrierLayerId, record);
  updateLayoutFromHistory();
  lastCommand = `open-surface ${kind}`;

  try {
    const surface = openSurface(handle, {
      layerId: origin.carrierLayerId,
      kind,
      dispatch: surfaceDispatch,
      dispatchBatch: applySurfaceCommands,
      ...(kind === "window" || kind === "tab"
        ? { url: new URL("popout.html", window.location.href).href }
        : {}),
      ...(kind === "window" ? { windowFeatures: "popup=yes,width=1040,height=720" } : {}),
      mount: popoutMountOptions(),
      onDockRequest: handlePopoutDockRequest,
      onClose: () => handleSurfaceClosed(origin.carrierLayerId),
    });
    record.surface = surface;
    record.detached = Boolean(getLayer(history.doc, origin.carrierLayerId)?.detached);
    record.opened = record.detached;
    // Document PiP requestWindow is async: an accepted pending request already
    // owns the branch, so pointer drag-out must not run its fallback detach.
    // Rejection restores the branch through onClose; unsupported APIs throw
    // synchronously above and still fall back.
    const pendingPip = kind === "pip" && !surface.closed && !record.detached;
    refreshChrome();
    return record.opened || pendingPip;
  } catch (error) {
    surfaces.delete(origin.carrierLayerId);
    restorePopoutRecord(origin.carrierLayerId, record);
    lastCommand = `open-surface ${kind} failed`;
    refreshChrome();
    notify(
      t("demo.notifications.popoutFailed", {
        kind: popoutKindLabel(kind),
        message: error instanceof Error ? error.message : String(error),
      }),
      "warn",
    );
    return false;
  }
}

// --- toolbar wiring -------------------------------------------------------

interface ToolbarAction {
  id: string;
  label: string;
  hint: string;
  category: string;
  defaultKeys: string[];
  run: () => void;
  enabled?: () => boolean;
  /** False: toolbar/shell action without a row in the Keys settings list. */
  inKeys?: boolean;
}

const actionKeys = (id: string): string[] => [...(DEFAULT_ACTION_KEYS[id] ?? [])];

/** Runtime exclusive-input toggle (rebindable through the Keys panel). */
function toggleInputExclusiveAction(): void {
  if (!handle) return;
  explicitInputExclusive = !explicitInputExclusive;
  applyInputExclusive();
  lastCommand = `input-exclusive · ${explicitInputExclusive ? "on" : "off"}`;
  renderStatus();
}

const ACTIONS: readonly ToolbarAction[] = [
  {
    id: "add-pane",
    label: "Pane +",
    hint: "Insert a pane next to the active one",
    category: "Layout",
    defaultKeys: actionKeys("add-pane"),
    run: addPane,
  },
  {
    id: "add-pipe",
    label: "Pipe +",
    hint: "Insert a new scrolling pipe with a pane",
    category: "Layout",
    defaultKeys: actionKeys("add-pipe"),
    inKeys: false,
    run: addPipe,
  },
  {
    id: "close-pane",
    label: "Pane −",
    hint: "Remove the active pane",
    category: "Layout",
    defaultKeys: actionKeys("close-pane"),
    run: closePane,
    enabled: () => activePaneIdOf(history.doc) !== null,
  },
  {
    id: "close-pipe",
    label: "Pipe −",
    hint: "Remove the pipe holding the active pane",
    category: "Layout",
    defaultKeys: actionKeys("close-pipe"),
    run: closePipe,
    enabled: () => removablePipeOf(history.doc) !== null,
  },
  {
    id: "undo",
    label: "↶",
    hint: "Undo the last structural edit (Ctrl/Cmd+Z)",
    category: "History",
    defaultKeys: actionKeys("undo"),
    run: undo,
    enabled: () => history.canUndo,
  },
  {
    id: "redo",
    label: "↷",
    hint: "Redo (Ctrl/Cmd+Shift+Z)",
    category: "History",
    defaultKeys: actionKeys("redo"),
    run: redo,
    enabled: () => history.canRedo,
  },
  {
    id: "history-pane",
    label: "Jump to history",
    hint: "Open the operation history in root settings",
    category: "Panes",
    defaultKeys: actionKeys("history-pane"),
    run: () => openRootSettingsTab("history"),
  },
  {
    id: "shell-pane",
    label: "New tab",
    hint: "Insert a new tab (JS shell pane)",
    category: "Panes",
    defaultKeys: actionKeys("shell-pane"),
    run: addShellPane,
  },
  { id: "reset", label: "Reset", hint: "Reset to the seed workbench", category: "Layout", defaultKeys: actionKeys("reset"),
    inKeys: false, run: resetDemo },
  {
    id: "pipe-flow",
    label: "Flow: scroll",
    hint: "Toggle the active pipe between scroll and tabs (set-pipe-flow)",
    category: "Layout",
    defaultKeys: actionKeys("pipe-flow"),
    run: togglePipeFlow,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "group-meta",
    label: "Group: —",
    hint: "Randomly switch the active pipe's label + color (set-pipe-meta + OKLCH hue)",
    category: "Layout",
    defaultKeys: actionKeys("group-meta"),
    run: cycleGroupMeta,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "input-exclusive",
    label: "Exclusive input",
    hint: "Toggle runtime exclusive input for the active pane",
    category: "Panes",
    defaultKeys: actionKeys("input-exclusive"),
    run: toggleInputExclusiveAction,
    enabled: () => Boolean(handle),
  },
  {
    id: "print-preview",
    label: "Print preview",
    hint: "Toggle read-only document projection for preview and printing (runtime only)",
    category: "View",
    defaultKeys: actionKeys("print-preview"),
    inKeys: false,
    run: togglePrintPreview,
    enabled: () => Boolean(handle),
  },
  {
    id: "copy",
    label: "Copy JSON",
    hint: "Copy layout JSON (including doc.ui and window layers) to the clipboard",
    category: "Layout",
    defaultKeys: actionKeys("copy"),
    run: () => void copyJson(),
  },
  {
    id: "import",
    label: "Import",
    hint: "Paste and load a layout JSON document",
    category: "Layout",
    defaultKeys: actionKeys("import"),
    run: () => openImportTab(),
  },
  {
    id: "strip-cycle",
    label: "Strip",
    hint: "Cycle the active pipe's strip edge: bottom → top → left → right",
    category: "Layout",
    defaultKeys: actionKeys("strip-cycle"),
    run: cycleStripPosition,
    enabled: () => activePipeOf(history.doc) !== null,
  },
  {
    id: "layer-prev",
    label: "Layer −",
    hint: "Focus the layer below (niri workspace up)",
    category: "View",
    defaultKeys: actionKeys("layer-prev"),
    run: () => focusRelativeLayer(-1),
  },
  {
    id: "layer-next",
    label: "Layer +",
    hint: "Focus the layer above (niri workspace down)",
    category: "View",
    defaultKeys: actionKeys("layer-next"),
    run: () => focusRelativeLayer(1),
  },
  {
    id: "overlay",
    label: "Overlay",
    hint: "Show/hide the overlay layer",
    category: "View",
    defaultKeys: actionKeys("overlay"),
    run: toggleOverlay,
  },
  {
    id: "layers",
    label: "Layers",
    hint: "Show/hide the layers panel (Alt+Shift+L)",
    category: "View",
    defaultKeys: actionKeys("layers"),
    run: toggleLayersPanel,
  },
  {
    id: "popout",
    label: "Pop out",
    hint: "Open the active root branch as a pop-out using the current mode",
    category: "Pop out",
    defaultKeys: actionKeys("popout"),
    run: openCurrentPopout,
    enabled: () => resolveDragOutPopout(history.doc) !== "none",
  },
  {
    id: "toggle-floating",
    label: "Float / dock",
    hint: "Float the active pane or pipe into a window layer, or dock the active window layer back into the layout (Alt+V)",
    category: "Layout",
    defaultKeys: actionKeys("toggle-floating"),
    run: () => {
      toggleFloatingNode();
    },
  },
  {
    id: "theme",
    label: "Theme: Auto",
    hint: "Cycle theme: Auto (day/night by prefers-color-scheme) → Day ink → Night OLED → Warm eye-care",
    category: "View",
    defaultKeys: actionKeys("theme"),
    run: cycleTheme,
  },
  {
    id: "density",
    label: "Density: Auto",
    hint: "Cycle density (typography + spacing + controls): Auto → Compact → Default → Touch",
    category: "View",
    defaultKeys: actionKeys("density"),
    run: cycleDensity,
  },
  {
    id: "drag-preview",
    label: "Drag: title",
    hint: "Cycle drag preview: compact title chip ↔ whole pane/pipe DOM clone",
    category: "View",
    defaultKeys: actionKeys("drag-preview"),
    inKeys: false,
    run: cycleDragPreview,
  },
  {
    id: "drag-backend",
    label: "Drag: Auto",
    hint: "Cycle drag backend preference: Auto → Pointer Events → native HTML5 Drag & Drop (inheritable Pipe trait, stored on pipe in layout JSON and undoable). Auto resolves by environment: Chromium mobile → Pointer Events (Chromium issue 363930156), other environments → native DnD.",
    category: "View",
    defaultKeys: actionKeys("drag-backend"),
    inKeys: false,
    run: cycleDragBackend,
  },
  {
    id: "shell-editor",
    label: "Editor: CodeMirror",
    hint: "Toggle shell editor for new JS shells: CodeMirror 6 when available ↔ plain native textarea fallback",
    category: "View",
    defaultKeys: actionKeys("shell-editor"),
    inKeys: false,
    run: cycleShellEditor,
  },
  {
    id: "shortcuts",
    label: "Keys",
    hint: "Open the keyboard shortcut settings (Mod+/)",
    category: "Help",
    defaultKeys: actionKeys("shortcuts"),
    run: toggleShortcuts,
  },
  {
    id: "help",
    label: "Help",
    hint: "Show keyboard, pointer and model help (F1)",
    category: "Help",
    defaultKeys: actionKeys("help"),
    run: toggleHelp,
  },
];

const editorKey = (id: keyof typeof EDITOR_KEYBINDINGS): string[] => [...EDITOR_KEYBINDINGS[id]];

const EDITOR_SHORTCUTS: readonly ShortcutDefinition[] = [
  {
    id: "cm-run",
    title: "Run CodeMirror code",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-run"),
    hint: "Run the JS shell code from the CodeMirror editor",
  },
  {
    id: "cm-delete-line",
    title: "Delete current line",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-delete-line"),
    hint: "Delete the cursor's line including its newline in CodeMirror",
  },
  {
    id: "cm-complete",
    title: "Show completions",
    category: "CodeMirror",
    defaultKeys: editorKey("cm-complete"),
    hint: "Open the CodeMirror autocomplete list at the cursor",
  },
];

const shortcutDefinitions: ShortcutDefinition[] = [
  ...ACTIONS.filter((action) => action.inKeys !== false).map((action) => ({
    id: action.id,
    title: action.label === "↶" ? "Undo" : action.label === "↷" ? "Redo" : action.label,
    category: action.category,
    defaultKeys: action.defaultKeys,
    hint: action.hint,
  })),
  ...EDITOR_SHORTCUTS,
];

const shortcuts = createShortcutManager(shortcutDefinitions);
shortcuts.onChange(() => refreshEmptyHint());

function currentEditorKeybindings(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const id of Object.keys(EDITOR_KEYBINDINGS)) {
    out[id] = [...(shortcuts.get(id)?.keys ?? [])];
  }
  return out;
}

const actionById = new Map<string, ToolbarAction>(ACTIONS.map((action) => [action.id, action]));
const actionButtons = new Map<string, HTMLButtonElement>();
let flowButton: HTMLButtonElement | null = null;
let layersButton: HTMLButtonElement | null = null;
let sizeSelect: HTMLSelectElement | null = null;

let toolbarHost: HTMLElement = actionsEl;
function useToolbarGroup(name: string): HTMLElement {
  const group = document.createElement("div");
  group.className = "toolbar-group";
  group.dataset.toolbarGroup = name;
  actionsEl.append(group);
  toolbarHost = group;
  return group;
}

function addToolLabel(text: string): HTMLElement {
  const label = document.createElement("span");
  label.className = "tool-label";
  label.textContent = text;
  toolbarHost.append(label);
  return label;
}

function addButton(id: string): HTMLButtonElement {
  const action = actionById.get(id);
  if (!action) throw new Error(`demo: unknown toolbar action ${id}`);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.dataset.action = action.id;
  button.title = actionHint(action);
  button.textContent = actionLabel(action);
  button.addEventListener("click", () => action.run());
  toolbarHost.append(button);
  actionButtons.set(action.id, button);
  return button;
}

function actionLabel(action: ToolbarAction): string {
  if (action.id === "popout") {
    const mode = resolveDragOutPopout(history.doc);
    if (mode === "auto") {
      const target = resolveEffectiveDragOutPopout(history.doc);
      if (target !== "none") {
        return tx("demo.toolbar.actions.popout.modes.auto.label", action.label, {
          target: popoutKindLabel(target),
        });
      }
    }
    return tx(`demo.toolbar.actions.popout.modes.${mode}.label`, action.label);
  }
  if (action.id === "print-preview" && presentationMode === "document") {
    return tx("demo.toolbar.actions.print-preview.exitLabel", "Exit preview");
  }
  return tx(`demo.toolbar.actions.${action.id}.label`, action.label);
}

function actionHint(action: ToolbarAction): string {
  if (action.id === "popout") {
    const mode = resolveDragOutPopout(history.doc);
    if (mode === "auto") {
      const target = resolveEffectiveDragOutPopout(history.doc);
      if (target !== "none") {
        return tx("demo.toolbar.actions.popout.modes.auto.hint", action.hint, {
          target: popoutKindLabel(target),
        });
      }
    }
    const key = `demo.toolbar.actions.popout.modes.${mode}.hint`;
    if (hasKey(key)) return t(key);
    return tx("demo.toolbar.actions.popout.hint", action.hint, {
      mode: popoutKindLabel(mode),
    });
  }
  if (action.id === "print-preview" && presentationMode === "document") {
    return tx("demo.toolbar.actions.print-preview.exitHint", action.hint);
  }
  return tx(`demo.toolbar.actions.${action.id}.hint`, action.hint);
}

function refreshPopoutActionButton(): void {
  const action = actionById.get("popout");
  const button = actionButtons.get("popout");
  if (!action || !button) return;
  button.title = actionHint(action);
  button.textContent = actionLabel(action);
  button.disabled = action.enabled ? !action.enabled() : false;
}

function actionCategory(action: ToolbarAction): string {
  return tx(`demo.toolbar.actions.${action.id}.category`, action.category);
}

let addKindSelect: HTMLSelectElement | null = null;
let addCountInput: HTMLInputElement | null = null;

function addManyPanesControl(): void {
  const field = document.createElement("label");
  field.className = "size-field add-panes-field";
  field.title = t("demo.toolbar.addPanes.title");
  const kindSelect = document.createElement("select");
  kindSelect.id = "add-kind-select";
  kindSelect.setAttribute("aria-label", t("demo.toolbar.addPanes.kindAria"));
  for (const kind of ALL_PANE_KINDS) {
    const option = document.createElement("option");
    option.value = kind;
    option.textContent = tx(`demo.panes.kinds.${kind}.label`, kind);
    kindSelect.append(option);
  }
  kindSelect.value = "iframe";
  const countInput = document.createElement("input");
  countInput.id = "add-count-input";
  countInput.type = "number";
  countInput.min = "1";
  countInput.max = "500";
  countInput.step = "1";
  countInput.value = "1";
  countInput.inputMode = "numeric";
  countInput.setAttribute("aria-label", t("demo.toolbar.addPanes.countAria"));
  const add = document.createElement("button");
  add.type = "button";
  add.id = "add-count-button";
  add.className = "btn add-panes-button";
  add.textContent = "+";
  add.title = t("demo.toolbar.addPanes.buttonTitle");
  add.setAttribute("aria-label", t("demo.toolbar.addPanes.buttonAria"));
  add.addEventListener("click", () => {
    if (!addKindSelect || !addCountInput) return;
    const kind = addKindSelect.value as PaneKind;
    if (!ALL_PANE_KINDS.includes(kind)) return;
    const raw = Number(addCountInput.value);
    addManyPanesOfKind(kind, Number.isFinite(raw) ? raw : 1);
  });
  field.append(kindSelect, countInput, add);
  toolbarHost.append(field);
  addKindSelect = kindSelect;
  addCountInput = countInput;
}

function buildToolbar(): void {
  // Keep current-state indicators first (useful in screenshots/diagnostics),
  // group related controls without heavy separators, and keep the whole bar
  // on one horizontally scrollable row.
  useToolbarGroup("state");
  const github = document.createElement("a");
  github.id = "github-link";
  github.className = "btn btn-icon";
  github.href = "https://github.com/AClon314/niri-layout";
  github.target = "_blank";
  github.rel = "noopener noreferrer";
  github.dataset.action = "github";
  github.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.012 8.012 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>';
  toolbarHost.append(github);
  githubLink = github;
  const help = document.createElement("button");
  help.id = "help-button";
  help.type = "button";
  help.className = "btn btn-icon";
  help.textContent = t("demo.app.helpButton.label");
  help.title = t("demo.app.helpButton.title");
  help.setAttribute("aria-label", t("demo.app.helpButton.ariaLabel"));
  toolbarHost.append(help);
  helpButton = help;
  flowButton = addButton("pipe-flow");

  const sizeField = document.createElement("label");
  sizeField.className = "size-field";
  sizeField.title = t("demo.toolbar.size.title");
  const sizeCaption = document.createElement("span");
  sizeCaption.textContent = t("demo.toolbar.size.caption");
  const sizeSelectEl = document.createElement("select");
  sizeSelectEl.id = "size-select";
  sizeSelectEl.setAttribute("aria-label", t("demo.toolbar.size.ariaLabel"));
  for (const value of ["fit", "fill", "420", "240"]) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    sizeSelectEl.append(option);
  }
  const custom = document.createElement("option");
  custom.value = "";
  custom.textContent = t("demo.toolbar.size.auto");
  sizeSelectEl.append(custom);
  sizeSelectEl.addEventListener("change", () => {
    if (sizeSelectEl.value === "") return;
    setNodeSize(sizeSelectEl.value);
  });
  sizeField.append(sizeCaption, sizeSelectEl);
  toolbarHost.append(sizeField);
  sizeSelect = sizeSelectEl;

  themeButton = addButton("theme");
  densityButton = addButton("density");
  addButton("drag-preview");
  dragBackendButton = addButton("drag-backend");
  addButton("shell-editor");

  useToolbarGroup("layout");
  addButton("undo");
  addButton("redo");
  addButton("reset");
  addManyPanesControl();

  useToolbarGroup("context");
  const scenarioField = document.createElement("label");
  scenarioField.className = "size-field scenario-field";
  const scenarioCaption = document.createElement("span");
  scenarioCaption.textContent = t("demo.toolbar.scenario.caption");
  scenarioCaptionEl = scenarioCaption;
  scenarioField.title = t("demo.toolbar.scenario.title");
  const scenarioEl = document.createElement("select");
  scenarioEl.id = "scenario-select";
  scenarioEl.setAttribute("aria-label", t("demo.toolbar.scenario.ariaLabel"));
  for (const scenario of SCENARIOS) {
    const option = document.createElement("option");
    option.value = scenario.id;
    option.textContent = tx(`demo.scenarios.${scenario.id}.label`, scenario.id);
    scenarioEl.append(option);
  }
  scenarioEl.value = scenarioId;
  scenarioEl.addEventListener("change", () => {
    if (isScenarioId(scenarioEl.value)) switchScenario(scenarioEl.value);
  });
  scenarioField.append(scenarioCaption, scenarioEl);
  toolbarHost.append(scenarioField);
  scenarioSelect = scenarioEl;

  const localeField = document.createElement("label");
  localeField.className = "size-field locale-field";
  localeField.title = t("demo.toolbar.language.title");
  const localeCaption = document.createElement("span");
  localeCaption.textContent = t("demo.toolbar.language.caption");
  localeCaptionEl = localeCaption;
  const localeEl = document.createElement("select");
  localeEl.id = "locale-select";
  localeEl.setAttribute("aria-label", t("demo.toolbar.language.ariaLabel"));
  for (const code of LOCALE_PREFERENCES) {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = localeOptionLabel(code);
    localeEl.append(option);
  }
  localeEl.value = localePreference;
  localeEl.addEventListener("change", () => {
    if (isLocalePreference(localeEl.value)) setLocalePreference(localeEl.value);
  });
  localeField.append(localeCaption, localeEl);
  toolbarHost.append(localeField);
  localeSelect = localeEl;

  addButton("copy");

  useToolbarGroup("popout");
  popOutLabelEl = addToolLabel(t("demo.toolbar.popOutLabel"));
  addButton("popout");

  useToolbarGroup("presentation");
  addButton("print-preview");

  dragPreviewButton = actionButtons.get("drag-preview") ?? null;
  dragBackendButton = actionButtons.get("drag-backend") ?? null;
  shellEditorButton = actionButtons.get("shell-editor") ?? null;
  applyDragPreviewButton();
  applyDragBackendButton();
  applyShellEditorButton();
  applyPresentationButton();
}

// --- layers panel ---------------------------------------------------------

function activeRootStripPosition(doc: LayoutDoc): "bottom" | "top" | "left" | "right" {
  const layer = activeLayer(doc);
  if (!layer) return "bottom";
  const visited = new Set<string>();
  const visit = (nodeId: string): "bottom" | "top" | "left" | "right" | null => {
    if (visited.has(nodeId)) return null;
    visited.add(nodeId);
    const node = doc.nodes[nodeId];
    if (!node) return null;
    if (node.kind === "pipe") return resolvePipeTraits(doc, node.id).stripPosition;
    if (node.kind !== "stack") return null;
    const ordered = [...node.items].reverse();
    if (node.activeItemId) {
      const idx = ordered.findIndex((item) => item.id === node.activeItemId);
      if (idx > 0) {
        const [activeItem] = ordered.splice(idx, 1);
        if (activeItem) ordered.unshift(activeItem);
      }
    }
    for (const item of ordered) {
      const found = visit(item.nodeId);
      if (found) return found;
    }
    return null;
  };
  return visit(layer.rootId) ?? "bottom";
}

function syncRootStripPosition(doc: LayoutDoc = history.doc): void {
  const stripPosition = activeRootStripPosition(doc);
  stageEl.dataset.rootStripPosition = stripPosition;
  layersEl.dataset.stripPosition = stripPosition;
}

function renderLayers(): void {
  syncRootStripPosition();
  syncMetaChrome();
  layersPanel?.sync();
}

// --- self-hosted meta & chrome layers (Phase 4B-2) ------------------------

/** Apply `_`-prefixed system layer visibility when it actually differs. */
function setMetaLayerVisible(layerId: LayerId, visible: boolean, label: string): boolean {
  const doc = history.doc;
  const layer = getLayer(doc, layerId);
  if (!layer) return false;
  if (isLayerVisible(layer) === visible) return false;
  const command: LayoutCommand = { type: "set-layer-visible", layerId, visible };
  if (validateCommand(doc, command) !== null) return false;
  if (!history.apply(command, label)) return false;
  updateLayoutFromHistory();
  scheduleSave();
  return true;
}

/** Mirror toolbar/status/_layers layer metadata onto host chrome DOM. */
function syncMetaChrome(doc: LayoutDoc = history.doc): void {
  syncDemoChromeFromDoc(doc, {
    toolbarEl,
    statusEl,
    layersEl,
    isLayersOpen: () => layersPanel?.isOpen() ?? false,
    onMetaLayersHidden: () => {
      queueMicrotask(() => {
        const panel = layersPanel;
        if (!panel?.isOpen()) return;
        const layer = getLayer(history.doc, META_LAYERS_LAYER_ID);
        if (layer && !isLayerVisible(layer)) panel.close({ restoreFocus: false });
      });
    },
    onMetaLayersShown: () => {
      queueMicrotask(() => {
        const panel = layersPanel;
        if (!panel || panel.isOpen()) return;
        const layer = getLayer(history.doc, META_LAYERS_LAYER_ID);
        if (layer && isLayerVisible(layer)) panel.open();
      });
    },
  });
}

let lastMetaSettingsOpen = false;
let lastMetaSettingsVisible = false;
let metaSettingsSyncQueued = false;
let metaSettingsApplying = false;

function scheduleMetaSettingsReconcile(): void {
  if (metaSettingsSyncQueued) return;
  metaSettingsSyncQueued = true;
  queueMicrotask(() => {
    metaSettingsSyncQueued = false;
    reconcileMetaSettings();
  });
}

/**
 * Keep built-in pipe settings open/close in sync with `_settings.visible`.
 * Hidden commands stay history-neutral while `syncHidden` is off and become
 * ordinary undoable commands when the host enables `syncHidden`.
 */
function reconcileMetaSettings(): void {
  if (!handle || metaSettingsApplying) return;
  const layer = getLayer(history.doc, META_SETTINGS_LAYER_ID);
  const uiOpen = handle.overlays.pipeSettings !== null;
  if (!layer) {
    lastMetaSettingsOpen = uiOpen;
    lastMetaSettingsVisible = false;
    return;
  }
  const docVisible = isLayerVisible(layer);
  metaSettingsApplying = true;
  try {
    if (uiOpen !== lastMetaSettingsOpen) {
      if (docVisible !== uiOpen) {
        setMetaLayerVisible(
          META_SETTINGS_LAYER_ID,
          uiOpen,
          `meta-settings ${uiOpen ? "show" : "hide"}`,
        );
      }
      lastMetaSettingsOpen = uiOpen;
      const updated = getLayer(history.doc, META_SETTINGS_LAYER_ID);
      lastMetaSettingsVisible = updated ? isLayerVisible(updated) : false;
    } else if (docVisible !== lastMetaSettingsVisible) {
      if (docVisible !== uiOpen) {
        if (docVisible) {
          const root = rootPipeOf(history.doc);
          if (root) handle.overlays.openPipeSettings(root.id);
        } else {
          handle.overlays.openPipeSettings(null);
        }
      }
      lastMetaSettingsVisible = docVisible;
      lastMetaSettingsOpen = handle.overlays.pipeSettings !== null;
    } else {
      lastMetaSettingsOpen = uiOpen;
      lastMetaSettingsVisible = docVisible;
    }
  } finally {
    metaSettingsApplying = false;
  }
}

function workbenchLayerOf(doc: LayoutDoc): Layer | null {
  const preferred = getLayer(doc, LAYER_WORKBENCH);
  if (preferred && resolveLayerWindow(preferred) === null) return preferred;
  return (
    doc.layers.find(
      (layer) => resolveLayerWindow(layer) === null && layer.detached !== true,
    ) ?? null
  );
}

/** Empty-state hint lives inside the workbench layer DOM, below window layers. */
function syncEmptyHint(doc: LayoutDoc): void {
  const layer = workbenchLayerOf(doc);
  if (!layer || !isLayerLive(layer)) {
    emptyHintEl.hidden = true;
    return;
  }
  const root = getPipe(doc, layer.rootId);
  if (!root || root.children.length > 0) {
    emptyHintEl.hidden = true;
    return;
  }
  const layerEl = handle?.dom.getLayerElement(layer.id) ?? null;
  if (!layerEl) {
    emptyHintEl.hidden = true;
    return;
  }
  if (emptyHintEl.parentElement !== layerEl) layerEl.appendChild(emptyHintEl);
  emptyHintEl.hidden = false;
}

let windowDockSignature = "";

/** Minimized-window restore strip: a stage HUD outside the canvas camera. */
function renderWindowDock(doc: LayoutDoc): void {
  const regionLabel = t("demo.window.dock.region");
  const minimized = doc.layers.filter(
    (layer) => layer.detached !== true && isLayerWindowMinimized(layer),
  );
  const entries = minimized.map((layer) => {
    const name = layerDisplayName(layer);
    return {
      id: layer.id,
      name,
      title: t("demo.window.dock.restore", { title: name }),
      aria: t("demo.window.dock.restoreAria", { title: name }),
    };
  });
  const signature = JSON.stringify([regionLabel, entries]);
  if (signature === windowDockSignature) return;
  windowDockSignature = signature;
  windowDockEl.setAttribute("aria-label", regionLabel);
  windowDockEl.replaceChildren();
  windowDockEl.hidden = entries.length === 0;
  for (const entry of entries) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "window-dock-btn";
    button.dataset.windowRestore = entry.id;
    button.textContent = entry.name;
    button.title = entry.title;
    button.setAttribute("aria-label", entry.aria);
    button.addEventListener("click", () => {
      focusLayer(entry.id);
    });
    windowDockEl.appendChild(button);
  }
}

// --- status bar -----------------------------------------------------------

function pipeExtentSummary(doc: LayoutDoc): string {
  const layer = activeLayerOf(doc);
  if (!layer) return "—";
  const layerGeometry = handle.layout.geometry.layerById.get(layer.id);
  if (!layerGeometry) return "—";
  const widths = layerGeometry.root.childIds.map((childId) =>
    Math.round(nodeExtent(handle.layout.geometry, childId) ?? 0),
  );
  return widths.length > 0 ? widths.join("·") : t("demo.status.empty");
}

function renderStatus(): void {
  const doc = history.doc;
  syncMetaChrome(doc);
  statusPanesEl.textContent = String(paneCount(doc));
  statusPipesEl.textContent = String(countPipes(doc));
  statusLayersEl.textContent = String(doc.layers.length);
  syncEmptyHint(doc);
  renderWindowDock(doc);

  const layer = activeLayerOf(doc);
  const pane = activePaneOf(doc);
  statusActiveEl.textContent = layer
    ? `${layer.id} · ${pane ? (pane.title ?? pane.id) : t("demo.status.noPane")}`
    : t("demo.status.noLayer");
  statusCommandEl.textContent = lastCommand;
  statusCommandEl.title = lastCommand;

  for (const action of ACTIONS) {
    if (!action.enabled) continue;
    const button = actionButtons.get(action.id);
    if (button) button.disabled = !action.enabled();
  }

  const activePipe = activePipeOf(doc);
  if (flowButton) {
    const flow = activePipe ? resolvePipeTraits(doc, activePipe.id).flow : "scroll";
    flowButton.textContent = tx(`demo.toolbar.actions.pipe-flow.flow.${flow}`, `Flow: ${flow}`);
    flowButton.classList.toggle("is-on", flow === "tabs");
    flowButton.disabled = activePipe === null;
  }

  applyDragPreviewButton();
  applyDragBackendButton();
  applyShellEditorButton();
  refreshPopoutActionButton();
  applyPresentationButton();

  if (sizeSelect) {
    const target = sizeTargetOf(doc);
    const node = target ? getNode(doc, target) : null;
    const size = node?.size;
    const value = typeof size === "number" ? String(size) : (size ?? "");
    sizeSelect.value = ["fit", "fill", "420", "240"].includes(value) ? value : "";
    sizeSelect.disabled = target === null;
  }

  renderGeometry();
}

/** Viewport, root-child extents, native scroll offset and active surface kind. */
function renderGeometry(): void {
  if (!handle) return;
  const doc = history.doc;
  const layer = activeLayerOf(doc);
  if (!layer) {
    statusGeometryEl.textContent = "—";
    return;
  }
  const layerGeometry = handle.layout.geometry.layerById.get(layer.id);
  const root = getPipe(doc, layer.rootId);
  const options = handle.layout.options;
  const offsets = handle.controls.scrollOffsets();
  const rootOffset = root ? offsets[root.id] : undefined;
  const scroll = Math.round(rootOffset?.left ?? rootOffset?.top ?? 0);
  const maxScroll = layerGeometry
    ? Math.max(
        0,
        Math.round(
          (layerGeometry.root.flowAxis === "y"
            ? layerGeometry.root.contentHeight - layerGeometry.root.height
            : layerGeometry.root.contentWidth - layerGeometry.root.width),
        ),
      )
    : 0;
  const viewport = `${Math.round(options.viewportWidth)}×${Math.round(options.viewportHeight)}`;
  statusGeometryEl.textContent = t("demo.status.geometry", {
    viewport,
    pipes: pipeExtentSummary(doc),
    scroll,
    maxScroll,
    surface: surfaceKindSummary(),
  });
  statusGeometryEl.title = JSON.stringify(offsets, null, 0);
}

// --- fps meter ------------------------------------------------------------

const frameTimes: number[] = [];
let lastFrameTime = performance.now();
let framesSinceRender = 0;
let lastScrollAt = 0;

function isGesturing(): boolean {
  if (layoutEl.classList.contains("is-dragging") || layoutEl.classList.contains("is-resizing")) return true;
  return performance.now() - lastScrollAt < 400;
}

function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(fraction * (sorted.length - 1))));
  return sorted[index] ?? 0;
}

function renderFps(): void {
  if (frameTimes.length === 0) return;
  const p50 = percentile(frameTimes, 0.5);
  const p95 = percentile(frameTimes, 0.95);
  const fps = p50 > 0 ? Math.round(1000 / p50) : 0;
  statusFpsEl.textContent = t("demo.status.fps", {
    fps: Math.min(999, fps),
    p50: p50.toFixed(1),
    p95: p95.toFixed(1),
  });
  statusFpsEl.classList.toggle("is-hot", isGesturing());
}

function frameLoop(now: number): void {
  const delta = now - lastFrameTime;
  lastFrameTime = now;
  if (delta > 0 && delta < 2000) {
    frameTimes.push(delta);
    if (frameTimes.length > 60) frameTimes.shift();
  }
  framesSinceRender += 1;
  if (framesSinceRender >= 12) {
    framesSinceRender = 0;
    renderFps();
  }
  window.requestAnimationFrame(frameLoop);
}

// --- persistence ----------------------------------------------------------

let saveTimer: number | null = null;

function scheduleSave(): void {
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(flushSave, SAVE_DEBOUNCE_MS);
}

function flushSave(): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, serialize(docForStorage()));
  } catch {
    // Storage can be disabled or full; the demo keeps working in memory.
  }
}

// --- chip (warning / info) ------------------------------------------------

let chipTimer: number | null = null;

function notify(message: string, kind: "info" | "warn"): void {
  chipTextEl.textContent = message;
  chipEl.dataset.kind = kind;
  chipEl.hidden = false;
  if (chipTimer !== null) window.clearTimeout(chipTimer);
  chipTimer = window.setTimeout(hideChip, kind === "warn" ? 12000 : 4000);
}

function hideChip(): void {
  if (chipTimer !== null) {
    window.clearTimeout(chipTimer);
    chipTimer = null;
  }
  chipEl.hidden = true;
}

// --- overlays -------------------------------------------------------------

let helpReturnFocus: HTMLElement | null = null;

/** Show Help as its own manual top-layer popover so fullPage cannot cover it. */
function openHelpTopLayer(): void {
  try {
    if (typeof helpEl.showPopover === "function") {
      if (helpEl.getAttribute("popover") !== "manual") helpEl.setAttribute("popover", "manual");
      helpEl.showPopover();
      return;
    }
  } catch {
    // Fall through to the fixed overlay fallback without the popover attribute.
  }
  helpEl.removeAttribute("popover");
}

function closeHelpTopLayer(): void {
  try {
    if (
      typeof helpEl.hidePopover === "function" &&
      helpEl.hasAttribute("popover") &&
      helpEl.matches(":popover-open")
    ) {
      helpEl.hidePopover();
    }
  } catch {
    // ignore close failures; the attribute is removed below regardless
  }
  helpEl.removeAttribute("popover");
}

function toggleHelp(): void {
  const opening = helpEl.hidden;
  if (opening) {
    helpReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    helpEl.hidden = false;
    need("#app").inert = true;
    openHelpTopLayer();
    helpCloseEl.focus();
  } else {
    closeHelpTopLayer();
    helpEl.hidden = true;
    need("#app").inert = false;
    const returnFocus = helpReturnFocus;
    helpReturnFocus = null;
    // Restoring focus into a stale background pane would fire focusin and
    // change the active pane just by closing Help; fall back to the document's
    // active pane.
    const returnPaneEl = returnFocus?.closest<HTMLElement>(".nl-pane");
    const returnPane = returnPaneEl ? returnPaneEl.dataset.paneId : undefined;
    if (
      returnFocus?.isConnected &&
      returnFocus !== document.body &&
      (returnPane === undefined || returnPane === activePaneIdOf(history.doc))
    ) {
      returnFocus.focus();
    } else {
      focusActivePane();
    }
  }
}

function openRootSettingsTab(tabId: string): void {
  const root = rootPipeOf(history.doc);
  if (!root) return;
  handle.overlays.openPipeSettings(root.id, tabId);
}

function openImportTab(draft?: string): void {
  if (draft !== undefined) importDraft = draft;
  openRootSettingsTab("import");
}

/** Live controls for demo root Preferences tab (values live in LayoutDoc.ui). */
const preferenceControls: Array<() => void> = [];

function refreshPreferencesControls(): void {
  for (const refresh of preferenceControls) refresh();
}

function renderHostPreferences(slot: HTMLElement): () => void {
  const registered: Array<() => void> = [];
  const selectRow = (
    key: string,
    labelKey: string,
    options: Array<{ value: string; label: () => string }>,
    current: () => string,
    onChange: (value: string) => void,
    hintKey?: string,
  ): void => {
    const field = document.createElement("label");
    field.className = "nl-pipe-settings-field";
    const caption = document.createElement("span");
    caption.className = "nl-pipe-settings-field-label";
    const select = document.createElement("select");
    select.className = "nl-pipe-settings-field-control";
    select.dataset.preference = key;
    for (const option of options) {
      const node = document.createElement("option");
      node.value = option.value;
      select.appendChild(node);
    }
    const refresh = (): void => {
      caption.textContent = t(labelKey);
      select.setAttribute("aria-label", t(labelKey));
      for (const node of Array.from(select.options)) {
        const option = options.find((item) => item.value === node.value);
        if (option) node.textContent = option.label();
      }
      select.value = current();
      if (hintKey) field.title = t(hintKey);
    };
    select.addEventListener("change", () => onChange(select.value));
    field.append(caption, select);
    slot.appendChild(field);
    preferenceControls.push(refresh);
    registered.push(refresh);
    refresh();
  };

  selectRow(
    "theme",
    "demo.preferences.theme",
    THEME_ORDER.map((value) => ({
      value,
      label: () => themeOptionLabel(value),
    })),
    () => uiPreferences().theme,
    (value) => {
      if (THEME_ORDER.includes(value as UiTheme)) setThemeMode(value as UiTheme);
    },
  );
  selectRow(
    "density",
    "demo.preferences.density",
    DENSITY_ORDER.map((value) => ({
      value,
      label: () => densityOptionLabel(value),
    })),
    () => uiPreferences().density,
    (value) => {
      if (DENSITY_ORDER.includes(value as UiDensity)) setDensityMode(value as UiDensity);
    },
  );

  const radioRow = (
    key: string,
    labelKey: string,
    options: Array<{ value: string; label: () => string }>,
    current: () => string,
    onChange: (value: string) => void,
    hintKey?: string,
  ): void => {
    const field = document.createElement("div");
    field.className = "nl-pipe-settings-field";
    const caption = document.createElement("span");
    caption.className = "nl-pipe-settings-field-label";
    const group = document.createElement("div");
    group.className = "nl-pipe-settings-radio-group";
    group.setAttribute("role", "radiogroup");
    const name = `demo-preference-${key}`;
    const choices = options.map((option) => {
      const label = document.createElement("label");
      label.className = "nl-pipe-settings-radio";
      const input = document.createElement("input");
      input.type = "radio";
      input.name = name;
      input.value = option.value;
      input.className = "nl-pipe-settings-radio-input";
      input.dataset.preference = key;
      const text = document.createElement("span");
      text.className = "nl-pipe-settings-radio-text";
      label.append(input, text);
      group.appendChild(label);
      input.addEventListener("change", () => {
        if (input.checked) onChange(input.value);
      });
      return { option, input, label, text };
    });
    const refresh = (): void => {
      caption.textContent = t(labelKey);
      group.setAttribute("aria-label", t(labelKey));
      for (const choice of choices) {
        choice.text.textContent = choice.option.label();
        choice.input.checked = current() === choice.option.value;
      }
      if (hintKey) field.title = t(hintKey);
    };
    field.append(caption, group);
    slot.appendChild(field);
    preferenceControls.push(refresh);
    registered.push(refresh);
    refresh();
  };

  radioRow(
    "dragPreview",
    "demo.preferences.dragPreview",
    [
      { value: "label", label: () => t("demo.preferences.dragLabel") },
      { value: "element", label: () => t("demo.preferences.dragElement") },
    ],
    () => uiPreferences().dragPreview,
    (value) => setDragPreviewMode(value === "element" ? "element" : "label"),
  );
  radioRow(
    "shellEditor",
    "demo.preferences.shellEditor",
    [
      { value: "auto", label: () => shellEditorOptionLabel("auto") },
      { value: "plain", label: () => shellEditorOptionLabel("plain") },
    ],
    () => uiPreferences().shellEditor,
    (value) => setShellEditorMode(value === "plain" ? "plain" : "auto"),
  );
  selectRow(
    "language",
    "demo.preferences.language",
    LOCALE_PREFERENCES.map((value) => ({
      value,
      label: () => localeOptionLabel(value),
    })),
    () => localePreference,
    (value) => {
      if (isLocalePreference(value)) setLocalePreference(value);
    },
  );

  const toggleRow = (
    key: string,
    labelKey: string,
    hintKey: string,
    current: () => boolean,
    onChange: (value: boolean) => void,
  ): void => {
    const field = document.createElement("label");
    field.className = "nl-pipe-settings-field preference-toggle";
    const caption = document.createElement("span");
    caption.className = "nl-pipe-settings-field-label";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.className = "nl-pipe-settings-check";
    input.dataset.preference = key;
    input.setAttribute("role", "switch");
    const refresh = (): void => {
      caption.textContent = t(labelKey);
      input.checked = current();
      input.setAttribute("aria-label", t(labelKey));
      input.setAttribute("aria-checked", input.checked ? "true" : "false");
      field.title = t(hintKey);
    };
    input.addEventListener("change", () => {
      input.setAttribute("aria-checked", input.checked ? "true" : "false");
      onChange(input.checked);
    });
    field.append(caption, input);
    slot.appendChild(field);
    preferenceControls.push(refresh);
    registered.push(refresh);
    refresh();
  };

  toggleRow(
    "flush",
    "demo.preferences.flush",
    "demo.preferences.flushHint",
    () => uiPreferences().flush,
    (value) => setFlushLayout(value),
  );
  toggleRow(
    "fullPage",
    "demo.preferences.fullPage",
    "demo.preferences.fullPageHint",
    () => uiPreferences().fullPage,
    (value) => setFullPage(value),
  );

  return () => {
    for (const refresh of registered) {
      const index = preferenceControls.indexOf(refresh);
      if (index >= 0) preferenceControls.splice(index, 1);
    }
  };
}

function renderImportPanel(slot: HTMLElement): () => void {
  const wrap = div("settings-tab-panel import-panel");
  const note = document.createElement("p");
  note.className = "muted";
  note.textContent = t("demo.importSheet.note");
  const textarea = document.createElement("textarea");
  textarea.id = "import-text";
  textarea.className = "import-text";
  textarea.spellcheck = false;
  textarea.placeholder =
    `{"version":"${LAYOUT_VERSION}","layers":[{"id":"workbench","rootId":"root","activePaneId":null}],"nodes":{"root":{"kind":"pipe","id":"root","flowAxis":"x","children":[]}},"activeLayerId":"workbench"}`;
  textarea.value = importDraft;
  const actions = div("sheet-actions");
  const apply = document.createElement("button");
  apply.type = "button";
  apply.id = "import-apply";
  apply.className = "btn btn-primary";
  apply.textContent = t("demo.importSheet.apply");
  const fill = document.createElement("button");
  fill.type = "button";
  fill.id = "import-fill";
  fill.className = "btn";
  fill.textContent = t("demo.importSheet.fill");
  const status = document.createElement("span");
  status.className = "import-copy-status muted";
  actions.append(apply, fill, status);
  wrap.append(note, textarea, actions);
  slot.replaceChildren(wrap);
  const onInput = (): void => {
    importDraft = textarea.value;
  };
  textarea.addEventListener("input", onInput);
  const onApply = (): void => applyImport(textarea.value);
  const onFill = async (): Promise<void> => {
    const json = exportJson();
    textarea.value = json;
    importDraft = json;
    status.textContent = "";
    try {
      await navigator.clipboard.writeText(json);
      status.textContent = t("demo.importSheet.copied");
      notify(t("demo.notifications.jsonCopied"), "info");
    } catch {
      status.textContent = t("demo.importSheet.copyBlocked");
    }
  };
  apply.addEventListener("click", onApply);
  fill.addEventListener("click", onFill);
  requestAnimationFrame(() => {
    const activeImport = document.querySelector(
      '[data-settings-embed-tab="import"].is-active',
    );
    if (activeImport && document.body.contains(textarea)) {
      textarea.focus();
      textarea.select();
    }
  });
  return () => {
    textarea.removeEventListener("input", onInput);
    apply.removeEventListener("click", onApply);
    fill.removeEventListener("click", onFill);
  };
}

// --- JS shell state + optional lazy CodeMirror 6 editor -------------------

const shellStateStore = createMemoryShellStateStore();
const loadCodeMirrorEditor: ShellEditorLoader = async (options) => {
  const { createCodeMirrorEditor } = await import("@niri-layout/dom/codemirror");
  return createCodeMirrorEditor({
    ...options,
    keybindings: () => currentEditorKeybindings(),
  });
};

// --- pane rendering -------------------------------------------------------

const demoShellHost: ShellHost = {
  kinds: ALL_PANE_KINDS,
  actions: ACTIONS.map((action) => action.id),
  getDoc: () => history.doc,
  dispatch: (commands) => {
    const changed = commit(
      commands.length > 0 ? commands.map((command) => describe(command)).join(" + ") : "shell",
      commands,
    );
    if (changed) emitHistoryEvent();
  },
  addPane: (targetKind, options) =>
    insertNewPane({
      ...(targetKind !== undefined ? { kind: targetKind } : {}),
      ...(options?.pipeId !== undefined ? { targetPipeId: options.pipeId } : {}),
      options: options ?? {},
    }),
  addPipe: (targetKind, options) => addPipeOfKind(targetKind, options ?? {}),
  runAction: (actionId) => {
    const action = actionById.get(actionId);
    if (!action) throw new Error(`unknown action "${actionId}"`);
    if (action.enabled && !action.enabled()) return false;
    action.run();
    return true;
  },
  closeAll: closeAllRoot,
};

const demoHooks = createDemoPaneHooks({
  i18n,
  shellStore: shellStateStore,
  shellHost: demoShellHost,
  loadEditor: loadCodeMirrorEditor,
  shouldLoadEditor: () => uiPreferences().shellEditor === "auto",
  closePane: (paneId) => {
    commit(`remove-pane ${paneId}`, [{ type: "remove-pane", paneId }]);
  },
  windowLayerAction: (action, layerId) => handleWindowLayerAction(action, layerId),
  paneTypeLabel: (kind) => tx(`demo.panes.kinds.${kind}.label`, kind),
});

// --- mount ----------------------------------------------------------------

layersPanel = createLayersPanel({
  container: layersEl,
  list: layerListEl,
  host: {
    getDoc: () => history.doc,
    getGeometry: () => (handle ? handle.layout.geometry : null),
    getViewport: () =>
      handle
        ? {
            width: handle.layout.options.viewportWidth,
            height: handle.layout.options.viewportHeight,
          }
        : { width: 1280, height: 720 },
    getLayerElement: (layerId) => handle?.dom.getLayerElement(layerId) ?? null,
    t: (key, params) => t(key, params),
    commit: (label, commands) => commit(label, commands),
    activateLayer: (layerId) => focusLayer(layerId, { keepPanelFocus: true }),
    revealLayer: (layerId) => {
      handle?.controls.revealLayer(layerId);
    },
    fitCamera: () => {
      handle?.controls.fitCamera();
    },
    focusActivePane: () => focusActivePane(),
    openPipeSettings: (pipeId) => {
      handle?.overlays.openPipeSettings(pipeId);
    },
    notify: (message, kind) => notify(message, kind),
    surfaceInfo: (layerId) => {
      const record = surfaces.get(layerId);
      if (!record) return { open: false, kindLabel: null };
      const open = record.surface ? !record.surface.closed : true;
      return { open, kindLabel: popoutKindLabel(record.kind) };
    },
    getMoveLinkedLayers: () => handle?.controls.getMoveLinkedLayers() ?? [],
    setMoveLinkedLayers: (ids) => {
      handle?.controls.setMoveLinkedLayers(ids);
    },
    getSyncHidden: () => history.syncHidden,
    setSyncHidden: (enabled) => {
      history.setSyncHidden(enabled);
      scheduleSave();
    },
    onOpenChange: (open) => {
      layersButton?.classList.toggle("is-on", open);
      layersButton?.setAttribute("aria-pressed", String(open));
      layersButton?.setAttribute("aria-expanded", String(open));
      setMetaLayerVisible(
        META_LAYERS_LAYER_ID,
        open,
        `meta-layers ${open ? "show" : "hide"}`,
      );
    },
  },
});

buildToolbar();
refreshI18nChrome();
applyLayoutSurfacePrefs();
layersEl.hidden = true;

handle = mountLayout(layoutEl, {
  doc: history.doc,
  geometry: { bounds: DEMO_BOUNDS },
  appearance: {
    i18n,
  },
  // The demo shortcut registry owns the configurable exclusive-input toggle
  // (Keys panel); disable the adapter's built-in default on the main window.
  interaction: {
    ...INTERACTION,
    modifierKey: modifierPreference,
    exclusiveShortcut: null,
    nativeDrag: { onExternalDrop: handleExternalBranchDrop },
  },
  callbacks: {
    onThemeChange(theme, mode) {
      applyDocumentTheme(theme, mode);
      refreshPreferencesControls();
    },
    onDensityChange(density, mode) {
      applyDocumentDensity(density, mode);
      refreshPreferencesControls();
    },
    onPresentationChange(mode) {
      syncPresentationChrome(mode);
    },
    onCommand: onLayoutCommand,
    onCommands: onLayoutCommands,
    onFocus() {
      renderStatus();
      renderLayers();
      scheduleSave();
    },
    onAddPane({ pipeId }) {
      addPaneToPipe(pipeId);
    },
    onPipeRenameRequest(pipeId) {
      renamePipe(pipeId);
    },
    onResetAll: resetDemo,
    onAfterRender() {
      syncMetaChrome();
      scheduleMetaSettingsReconcile();
    },
  },
  hooks: {
    renderBackground(slot) {
      const backdrop = document.createElement("div");
      backdrop.className = "demo-wallpaper";
      backdrop.setAttribute("aria-hidden", "true");
      slot.appendChild(backdrop);
      return () => backdrop.remove();
    },
    pipeSettingsTabs(_pipe, context) {
      if (!context.root) return [];
      return [
        {
          id: "history",
          label: t("demo.settingsTabs.history.label"),
          render: (slot) =>
            renderHistoryPane("root-settings", slot, {
              history,
              describe,
              undo: () => undo(),
              redo: () => redo(),
              undoTo: jumpHistoryTo,
              t,
            }),
        },
        {
          id: "keys",
          label: t("demo.settingsTabs.keys.label"),
          render: (slot) => renderShortcutsPanel(slot),
        },
        {
          id: "import",
          label: t("demo.settingsTabs.import.label"),
          render: (slot) => renderImportPanel(slot),
        },
      ];
    },
    renderPipePreferences(_pipe, slot, context) {
      if (!context.root) return;
      return renderHostPreferences(slot);
    },
    renderPipeSettingsActions(pipe, slot, context) {
      if (!context.root) return;
      const addHostButton = (
        action: string,
        label: string,
        title: string,
        onClick: () => void,
      ): HTMLButtonElement => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nl-pipe-settings-btn nl-pipe-settings-host-btn";
        button.dataset.hostSettingsAction = action;
        button.textContent = label;
        button.title = title;
        button.addEventListener("click", (event) => {
          event.stopPropagation();
          onClick();
        });
        slot.appendChild(button);
        return button;
      };
      const layersBtn = addHostButton(
        "layers",
        t("demo.hostSettingsActions.layers.label"),
        t("demo.hostSettingsActions.layers.title"),
        toggleLayersPanel,
      );
      layersButton = layersBtn;
      const layersOpen = layersPanel?.isOpen() ?? false;
      layersBtn.classList.toggle("is-on", layersOpen);
      layersBtn.setAttribute("aria-pressed", String(layersOpen));
      layersBtn.setAttribute("aria-expanded", String(layersOpen));
      void pipe;
      return () => {
        if (layersButton === layersBtn) layersButton = null;
      };
    },
    paneTypeRegistry: demoHooks.registry,
  },
});

applyModifierPreference();
syncRootStripPosition();

handle.layout.onUpdate(() => {
  emitHistoryEvent();
  refreshPopoutActionButton();
  syncRootStripPosition();
  syncMetaChrome();
  scheduleMetaSettingsReconcile();
  layersPanel?.sync();
});
applyDragPreviewButton();
applyDragBackendButton();
applyShellEditorButton();

// NO PANES: clicking empty workbench space adds a pane immediately. The
// layers panel stays a #stage HUD sibling (never appended into #layout).
layoutEl.addEventListener("click", (event) => {
  if (presentationMode === "document") return;
  if (event.defaultPrevented || event.button !== 0) return;
  const target = event.target;
  if (
    target instanceof Element &&
    target.closest(
      ".nl-pipe-settings, [data-settings-tab], [data-settings-action], .nl-pipe-strip-add, .nl-pipe-strip-tab, button, a, input, select, textarea, [contenteditable], [data-no-drag], .nl-layer.is-window",
    )
  ) {
    return;
  }
  const doc = history.doc;
  const active = activeLayerOf(doc);
  // Prefer the active non-window layer's empty root (e.g. a freshly created
  // canvas layer); when a window layer is active, fall back to the workbench
  // empty state whose hint is mounted inside that layer.
  const layer =
    active && resolveLayerWindow(active) === null && active.detached !== true && isLayerLive(active)
      ? active
      : workbenchLayerOf(doc);
  if (!layer || !isLayerLive(layer)) return;
  const root = getPipe(doc, layer.rootId);
  if (!root || root.children.length > 0) return;
  event.preventDefault();
  handle.overlays.openPipeSettings(null);
  insertNewPane({ targetPipeId: root.id });
});

layoutEl.addEventListener(
  "scroll",
  () => {
    lastScrollAt = performance.now();
  },
  { passive: true, capture: true },
);

window.addEventListener("resize", () => {
  window.requestAnimationFrame(renderGeometry);
});

// --- wiring ---------------------------------------------------------------

need<HTMLButtonElement>("#help-button").addEventListener("click", toggleHelp);
helpCloseEl.addEventListener("click", toggleHelp);
chipDismissEl.addEventListener("click", hideChip);
helpEl.addEventListener("pointerdown", (event) => {
  if (event.target === helpEl) toggleHelp();
});

// --- shortcuts sheet ------------------------------------------------------

let recordingShortcut: string | null = null;

function renderShortcutsPanel(slot: HTMLElement): () => void {
  const wrap = div("settings-tab-panel shortcuts-panel");
  const toolbar = div("shortcuts-toolbar");
  const search = document.createElement("input");
  search.id = "shortcuts-search";
  search.className = "shortcuts-search";
  search.type = "search";
  search.spellcheck = false;
  search.placeholder = t("demo.shortcuts.search.placeholder");
  search.setAttribute("aria-label", t("demo.shortcuts.search.ariaLabel"));
  const reset = document.createElement("button");
  reset.type = "button";
  reset.id = "shortcuts-reset";
  reset.className = "btn";
  reset.textContent = t("demo.shortcuts.reset");
  toolbar.append(search, reset);
  const note = div("muted shortcuts-note", t("demo.shortcuts.note"));
  const list = document.createElement("div");
  list.id = "shortcuts-list";
  list.className = "shortcuts-list";
  list.setAttribute("role", "list");
  wrap.append(toolbar, note, list);
  slot.replaceChildren(wrap);
  shortcutsListEl = list;
  shortcutsSearchEl = search;
  modifierSelectEl = null;
  recordingShortcut = null;
  const onSearch = (): void => renderShortcuts();
  const onReset = (): void => {
    recordingShortcut = null;
    shortcuts.reset();
    setModifierPreference(DEFAULT_MODIFIER);
    renderShortcuts();
  };
  search.addEventListener("focus", () => {
    if (!recordingShortcut) return;
    recordingShortcut = null;
    renderShortcuts();
  });
  search.addEventListener("input", onSearch);
  reset.addEventListener("click", onReset);
  renderShortcuts();
  return () => {
    if (shortcutsListEl === list) shortcutsListEl = null;
    if (shortcutsSearchEl === search) shortcutsSearchEl = null;
    if (modifierSelectEl && list.contains(modifierSelectEl)) modifierSelectEl = null;
    recordingShortcut = null;
  };
}

function toggleShortcuts(): void {
  const root = rootPipeOf(history.doc);
  if (!root) return;
  if (handle.overlays.pipeSettings === root.id) {
    handle.overlays.openPipeSettings(null);
    focusActivePane();
    return;
  }
  handle.overlays.openPipeSettings(root.id, "keys");
}

function localizedShortcut(record: { id: string; title: string; category: string; hint?: string }): {
  title: string;
  category: string;
  hint: string;
} {
  const action = actionById.get(record.id);
  if (!action) {
    if (record.id.startsWith("cm-")) {
      return {
        title: tx(`demo.shortcuts.editor.${record.id}.title`, record.title),
        category: tx("demo.shortcuts.categories.codeMirror", record.category),
        hint: tx(`demo.shortcuts.editor.${record.id}.hint`, record.hint ?? ""),
      };
    }
    return { title: record.title, category: record.category, hint: record.hint ?? "" };
  }
  const title =
    record.id === "undo" || record.id === "redo"
      ? tx(`demo.shortcuts.titles.${record.id}`, record.title)
      : actionLabel(action);
  return { title, category: actionCategory(action), hint: actionHint(action) };
}

function modifierRowMatches(query: string): boolean {
  if (!query) return true;
  const optionText = MODIFIER_OPTIONS.map((optionValue) =>
    t(`demo.shortcuts.modifier.options.${optionValue.toLowerCase()}`),
  ).join(" ");
  return [
    t("demo.shortcuts.modifier.category"),
    t("demo.shortcuts.modifier.label"),
    t("demo.shortcuts.modifier.hint"),
    optionText,
  ]
    .join(" ")
    .toLowerCase()
    .includes(query);
}

function renderModifierRow(): HTMLDivElement {
  const row = document.createElement("div");
  row.className = "shortcut-row";
  row.dataset.shortcutId = "modifier";
  row.dataset.modifierRow = "true";
  const command = document.createElement("div");
  command.className = "shortcut-command";
  const category = document.createElement("span");
  category.className = "shortcut-category";
  category.textContent = t("demo.shortcuts.modifier.category");
  const title = document.createElement("span");
  title.className = "shortcut-title";
  title.textContent = t("demo.shortcuts.modifier.label");
  const hint = document.createElement("span");
  hint.className = "shortcut-hint";
  hint.textContent = t("demo.shortcuts.modifier.hint");
  hint.title = t("demo.shortcuts.modifier.hint");
  command.append(category, title, hint);

  const keysWrap = document.createElement("div");
  keysWrap.className = "shortcut-keys";
  const select = document.createElement("select");
  select.id = "modifier-preference-select";
  select.className = "shortcut-key-btn shortcut-modifier-select";
  select.dataset.modifierPreference = modifierPreference;
  select.setAttribute("aria-label", t("demo.shortcuts.modifier.ariaLabel"));
  for (const optionValue of MODIFIER_OPTIONS) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = t(`demo.shortcuts.modifier.options.${optionValue.toLowerCase()}`);
    select.appendChild(option);
  }
  select.value = modifierPreference;
  select.addEventListener("change", () => {
    if (!isModifierOption(select.value)) {
      select.value = modifierPreference;
      return;
    }
    setModifierPreference(select.value);
  });
  modifierSelectEl = select;
  keysWrap.appendChild(select);
  row.append(command, keysWrap);
  return row;
}

function renderShortcuts(): void {
  if (!shortcutsListEl || !shortcutsSearchEl) return;
  const query = shortcutsSearchEl.value.trim().toLowerCase();
  const conflictMap = new Map<string, string[]>();
  for (const conflict of shortcuts.conflicts()) conflictMap.set(conflict.combo, conflict.actionIds);
  const showModifier = modifierRowMatches(query);
  const records = shortcuts.all().filter((record) => {
    if (recordingShortcut && record.id === recordingShortcut) return true;
    if (!query) return true;
    const localized = localizedShortcut(record);
    return `${localized.category} ${localized.title} ${localized.hint} ${record.keys.join(" ")}`
      .toLowerCase()
      .includes(query);
  });
  shortcutsListEl.replaceChildren();
  modifierSelectEl = null;
  if (!showModifier && records.length === 0) {
    shortcutsListEl.appendChild(div("shortcut-empty", t("demo.shortcuts.empty")));
    return;
  }
  if (showModifier) shortcutsListEl.appendChild(renderModifierRow());
  for (const record of records) {
    const localized = localizedShortcut(record);
    const row = document.createElement("div");
    row.className = "shortcut-row";
    row.dataset.shortcutId = record.id;
    const command = document.createElement("div");
    command.className = "shortcut-command";
    const category = document.createElement("span");
    category.className = "shortcut-category";
    category.textContent = localized.category;
    const title = document.createElement("span");
    title.className = "shortcut-title";
    title.textContent = localized.title;
    const hint = document.createElement("span");
    hint.className = "shortcut-hint";
    hint.textContent = localized.hint;
    command.append(category, title, hint);

    const keysWrap = document.createElement("div");
    keysWrap.className = "shortcut-keys";
    const keyButton = document.createElement("button");
    keyButton.type = "button";
    keyButton.className = "shortcut-key-btn" + (recordingShortcut === record.id ? " is-recording" : "");
    keyButton.title = t("demo.shortcuts.key.title");
    keyButton.dataset.shortcutRecord = record.id;
    if (recordingShortcut === record.id) {
      keyButton.textContent = t("demo.shortcuts.key.recording");
    } else if (record.keys.length === 0) {
      keyButton.textContent = t("demo.shortcuts.key.unassigned");
    } else {
      keyButton.replaceChildren();
      for (const combo of record.keys) {
        const kbd = document.createElement("kbd");
        kbd.textContent = formatCombo(combo).join("+");
        keyButton.appendChild(kbd);
      }
    }
    keyButton.addEventListener("click", () => {
      recordingShortcut = recordingShortcut === record.id ? null : record.id;
      renderShortcuts();
    });
    keysWrap.appendChild(keyButton);
    const conflict = record.keys
      .map((combo) => conflictMap.get(combo))
      .find((ids): ids is string[] => Array.isArray(ids) && ids.length > 1);
    if (conflict) {
      const badge = document.createElement("span");
      badge.className = "shortcut-conflict";
      badge.textContent = t("demo.shortcuts.conflict", { names: conflict.join(", ") });
      keysWrap.appendChild(badge);
    }
    if (record.keys.length > 0) {
      const clear = document.createElement("button");
      clear.type = "button";
      clear.className = "shortcut-clear";
      clear.textContent = "×";
      clear.title = t("demo.shortcuts.clearTitle");
      clear.addEventListener("click", () => {
        recordingShortcut = null;
        shortcuts.setKeys(record.id, []);
        renderShortcuts();
      });
      keysWrap.appendChild(clear);
    }
    row.append(command, keysWrap);
    shortcutsListEl.appendChild(row);
  }
}

function div(className: string, text?: string): HTMLDivElement {
  const node = document.createElement("div");
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

window.addEventListener(
  "keydown",
  (event) => {
    if (!recordingShortcut) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      recordingShortcut = null;
      renderShortcuts();
      return;
    }
    if (event.key === "Backspace" && (event.ctrlKey || event.metaKey)) {
      shortcuts.setKeys(recordingShortcut, []);
      recordingShortcut = null;
      renderShortcuts();
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo || combo === "Mod" || combo === "Alt" || combo === "Shift") return;
    shortcuts.setKeys(recordingShortcut, [combo]);
    recordingShortcut = null;
    renderShortcuts();
  },
  true,
);

// Demo action shortcuts are captured before the layout's default keymap so
// explicitly assigned demo actions (e.g. Alt+H history, Alt+L overlay) win the
// shared combo; unbound combos continue to the layout adapter.
window.addEventListener(
  "keydown",
  (event) => {
    if (presentationMode === "document") return;
    if (isTypingTarget(event.target)) return;
    const fromLayersPanel =
      event.target instanceof Element && Boolean(event.target.closest("#layers"));
    const actionId = shortcuts.match(event);
    if (!actionId) return;
    if (fromLayersPanel && actionId !== "layers") return;
    const action = actionById.get(actionId);
    if (!action) return;
    const route = routeShortcutAction({
      actionId,
      surface: "layout",
      helpOpen: !helpEl.hidden,
      explicitExclusive: explicitExclusiveActive(),
      layoutPriority: layoutPriorityActive(),
    });
    if (route.kind === "skip") {
      if (route.claim) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (action.enabled && !action.enabled()) return;
    event.preventDefault();
    event.stopPropagation();
    action.run();
  },
  true,
);

window.addEventListener("keydown", (event) => {
  if (presentationMode === "document") return;
  if (event.key === "Escape") {
    if (!helpEl.hidden) {
      toggleHelp();
      event.preventDefault();
      return;
    }
    if (handle && handle.overlays.pipeSettings !== null) {
      // Escape still exits an open settings panel from the layout itself (the
      // layout keymap handles that above priority), but the global fallback
      // must not bypass host-first or explicit exclusive input.
      if (!layoutPriorityActive() || explicitExclusiveActive()) return;
      handle.overlays.openPipeSettings(null);
      focusActivePane();
      event.preventDefault();
    }
    return;
  }
  if (isTypingTarget(event.target)) return;
  if (!layoutPriorityActive() || explicitExclusiveActive()) return;
  // Keep browser Back/Forward off the demo while Alt is the layout Mod and
  // layout owns shortcut priority (host-first mode leaves browser navigation).
  if (event.altKey && !event.metaKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
    event.preventDefault();
  }
});

window.addEventListener("pagehide", flushSave);

// --- test hook ------------------------------------------------------------

declare global {
  interface Window {
    __niriDemo: {
      handle: LayoutHandle;
      history: DemoHistory;
      doc(): LayoutDoc;
      serialize(): string;
      layoutJson(): string;
      runAction(id: string): boolean;
      toggleFloating(nodeId?: string): boolean;
      surface(): string;
      scenario(): string;
      dragBackend(): DragBackendKind;
      dragBackendPreference(): DocDragBackend;
      dragBackendDefault(): DragBackendKind;
      setDragBackend(kind: DocDragBackend): void;
      popoutDefault(): SurfaceKind;
      popoutEffective(): "none" | SurfaceKind;
      presentation(): PresentationMode;
      setPresentation(mode: PresentationMode): void;
    };
  }
}

window.__niriDemo = {
  handle,
  history,
  doc: () => history.doc,
  serialize: () => exportJson(),
  layoutJson: () => serialize(docForStorage()),
  runAction: (id: string) => {
    const action = actionById.get(id);
    if (!action) return false;
    if (action.enabled && !action.enabled()) return false;
    action.run();
    return true;
  },
  toggleFloating: (nodeId?: string) => toggleFloatingNode(nodeId),
  surface: () => surfaceKindSummary(),
  scenario: () => scenarioId,
  dragBackend: () => effectiveDragBackend(),
  dragBackendPreference: () => resolveDragBackend(history.doc),
  dragBackendDefault: () => selectDragBackendForEnvironment(),
  setDragBackend: (kind: DocDragBackend) => {
    if (!isDocDragBackend(kind)) return;
    setDragBackendPreference(kind, { notify: true });
  },
  popoutDefault: () => selectPopoutForEnvironment(),
  popoutEffective: () => resolveEffectiveDragOutPopout(history.doc),
  presentation: () => presentationMode,
  setPresentation: (mode: PresentationMode) => {
    if (mode !== "layout" && mode !== "document") return;
    setPresentationMode(mode, { notify: false });
  },
} as unknown as Window["__niriDemo"];

// --- first paint ----------------------------------------------------------

renderStatus();
renderLayers();
if (bootState.errors.length > 0) {
  notify(t("demo.notifications.restoredWithIssues", { count: bootState.errors.length, first: bootState.errors[0] ?? "" }), "warn");
}
const bootPane = activePaneIdOf(history.doc);
if (bootState.restored && bootPane) {
  handle.controls.scrollToPane(bootPane, "nearest");
}
window.requestAnimationFrame(frameLoop);
scheduleSave();
