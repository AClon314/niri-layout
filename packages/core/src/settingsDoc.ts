/**
 * Canonical protected settings-panel document builder.
 *
 * Both DOM and TUI settings surfaces can render this genuine `LayoutDoc` so
 * protection flags, validation, internal reordering and rejection of external
 * moves/pop-outs all flow through the same core rules.
 */
import {
  LAYOUT_VERSION,
  createPane,
  createPipe,
  type Axis,
  type LayoutDoc,
  type NodeId,
  type Pipe,
  type PipeFlow,
  type Size,
  type StripPosition,
} from "./doc.ts";

export interface SettingsDocTabSpec {
  id: string;
  title: string;
  size?: Size;
}

export interface BuildSettingsLayoutDocOptions {
  targetPipe: Pipe;
  resolvedFlow: PipeFlow;
  resolvedStripPosition: StripPosition;
  flowAxis?: Axis;
  tabs: readonly SettingsDocTabSpec[];
  activeTabId?: string;
  label?: string;
}

const SETTINGS_ROOT_ID = "_settings";
const SETTINGS_LAYER_ID = "_settings-layer";
const SETTINGS_PANE_PREFIX = "_settings:";

/** Build the canonical protected LayoutDoc for a pipe's settings panel. */
export function buildSettingsLayoutDoc(options: BuildSettingsLayoutDocOptions): LayoutDoc {
  const tabs = [...options.tabs];
  const panes = tabs.map((tab) =>
    createPane({
      id: `${SETTINGS_PANE_PREFIX}${tab.id}`,
      title: tab.title,
      paneType: `settings:${tab.id}`,
      size: tab.size ?? "fit",
      closeable: false,
      floatable: false,
      popoutable: false,
    }),
  );
  const labelCandidate = typeof options.label === "string" ? options.label.trim() : "";
  const targetLabel =
    options.targetPipe.label && options.targetPipe.label.trim().length > 0
      ? options.targetPipe.label
      : "Settings";
  const label = labelCandidate.length > 0 ? labelCandidate : targetLabel;
  const children = panes.map((pane) => pane.id);
  const rootPipe = createPipe({
    id: SETTINGS_ROOT_ID,
    flowAxis: options.flowAxis ?? "y",
    flow: options.resolvedFlow,
    stripPosition: options.resolvedStripPosition,
    label,
    ...(typeof options.targetPipe.color === "string"
      ? { color: options.targetPipe.color }
      : {}),
    ungroupable: false,
    floatable: false,
    popoutable: false,
    // Force the settings root pipe strip to stay visible even in vertical flow.
    singleTabsBar: true,
    defaultLength: "fit",
    maxLength: null,
    children,
  });
  const requestedActive =
    options.activeTabId !== undefined && tabs.some((tab) => tab.id === options.activeTabId)
      ? `${SETTINGS_PANE_PREFIX}${options.activeTabId}`
      : panes[0]?.id ?? null;
  const nodes: Record<NodeId, ReturnType<typeof createPane> | Pipe> = {
    [rootPipe.id]: rootPipe,
  };
  for (const pane of panes) nodes[pane.id] = pane;
  return {
    version: LAYOUT_VERSION,
    layers: [
      {
        id: SETTINGS_LAYER_ID,
        rootId: rootPipe.id,
        activePaneId: requestedActive,
      },
    ],
    nodes,
    activeLayerId: SETTINGS_LAYER_ID,
  };
}

/** Fixed protected ids/tokens exported for hosts that need to recognize them. */
export const SETTINGS_DOC_LAYER_ID = SETTINGS_LAYER_ID;
export const SETTINGS_DOC_PIPE_ID = SETTINGS_ROOT_ID;
export const SETTINGS_DOC_PANE_PREFIX = SETTINGS_PANE_PREFIX;
