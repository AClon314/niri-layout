/**
 * Commands: the only way the layout changes.
 *
 * `applyCommand` is a pure reducer. Invalid commands and no-op changes return
 * the *same* document reference, so hosts can use `next === prev` as a cheap
 * "nothing happened" test.
 *
 * Transient interaction state (pointer offset, drop indicator, scroll offsets,
 * auto-scroll direction) never enters the document.
 */
import type { Axis } from "./doc.ts";
import { DEFAULT_LAYOUT_OPTIONS } from "./geometry.ts";
import {
  LAYOUT_VERSION,
  activeRootPipeId,
  collectSubtreeIds,
  collectSubtreePaneIds,
  findNodePosition,
  firstPaneInNodes,
  getLayer,
  getNode,
  getPane,
  getPipe,
  getStack,
  isAncestor,
  isDefaultLengthValue,
  isGapValue,
  isHiddenId,
  isInputPriority,
  interactiveActiveLayerId,
  isLayerFollow,
  isLayerInteractive,
  isLayerLive,
  isLayerName,
  isLayerOpacity,
  isLayerPointerEvents,
  isLayerWindow,
  isLayerWorld,
  isMaxLengthValue,
  isRootPipe,
  isStackItemInteractive,
  isStackItemVisible,
  layerNodeIds,
  layerOfNode,
  nextPipeLabel,
  nextRootPipeLabel,
  parentOf,
  parentPipeOf,
  pathOf,
  resolvePaneCloseable,
  resolvePipeTraits,
  resolvePipeUngroupable,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerWorld,
  resolveStackItemOpacity,
  resolveStackItemWorld,
  resolveUiPreferences,
  isUiPreferenceKey,
  isUiPreferenceValue,
  uiPreferenceValidationError,
  DEFAULT_DRAG_BACKEND,
  sameInputPriority,
  isDocDragBackend,
  isDragOutPopoutAction,
  DEFAULT_SINGLE_TABS_BAR,
  DEFAULT_TITLE_DOUBLE_CLICK,
  DEFAULT_RESIZE_MODE,
  DEFAULT_DRAG_OUT_POPOUT,
  DEFAULT_DOUBLE_CLICK_INTERVAL,
  DEFAULT_INPUT_PRIORITY,
  DEFAULT_LONG_PRESS_DURATION,
  DEFAULT_NEW_PANE_TYPE,
  DEFAULT_DEFAULT_LENGTH,
  DEFAULT_UI_PREFERENCES,
  UI_PREFERENCE_KEYS,
  type DefaultLength,
  type DocDragBackend,
  type GapValue,
  type MinLength,
  type TitleDoubleClickAction,
  type DragOutPopoutAction,
  type InputPriority,
  type Layer,
  type LayerId,
  type LayerPointerEvents,
  type LayerWindow,
  type LayerWorld,
  type MaxLength,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type NodePosition,
  type Pane,
  type PaneId,
  type Pipe,
  type PipeId,
  type ResizeMode,
  type Size,
  type StackItem,
  type StackNode,
  type StripPosition,
  type UiPreferences,
} from "./doc.ts";
import {
  DANGEROUS_OBJECT_KEYS,
  isPlainObject,
  sanitizeLayerAttributes,
  sanitizePaneRecord,
  sanitizePipeRecord,
  sanitizeStackItemRecord,
  sanitizeStackRecord,
  validateStackItemRecord,
  validateStackNodeRecord,
} from "./schema.ts";
import { validate } from "./validate.ts";
import { validateBranchNodes } from "./branch.ts";

/** Tagged trait patch for the single `set-pipe-trait` command. */
export type PipeTraitPatch =
  | { trait: "label"; value: string | null }
  | { trait: "color"; value: string | null }
  | { trait: "ungroupable"; value: boolean | null }
  | { trait: "floatable"; value: boolean | null }
  | { trait: "popoutable"; value: boolean | null }
  | { trait: "flow"; value: "scroll" | "tabs" | null }
  | { trait: "gap"; value: GapValue | null }
  | { trait: "stripPosition"; value: StripPosition | null }
  | { trait: "maxLength"; value: MaxLength | null }
  | { trait: "defaultLength"; value: DefaultLength | null }
  | { trait: "minLength"; value: MinLength | null }
  | { trait: "newPaneType"; value: string | null }
  | { trait: "autoCloseEmpty"; value: boolean | null }
  | { trait: "resizeMode"; value: ResizeMode | null }
  | { trait: "titleDoubleClick"; value: TitleDoubleClickAction | null }
  | { trait: "singleTabsBar"; value: boolean | null }
  | { trait: "doubleClickInterval"; value: number | null }
  | { trait: "longPressDuration"; value: number | null }
  | { trait: "dragOutPopout"; value: DragOutPopoutAction | null }
  | { trait: "dragBackend"; value: DocDragBackend | null }
  | { trait: "inputPriority"; value: InputPriority | null }
  | {
      trait:
        | "flow"
        | "gap"
        | "stripPosition"
        | "maxLength"
        | "defaultLength"
        | "minLength"
        | "newPaneType"
        | "autoCloseEmpty"
        | "resizeMode"
        | "titleDoubleClick"
        | "singleTabsBar"
        | "doubleClickInterval"
        | "longPressDuration"
        | "dragOutPopout"
        | "dragBackend"
        | "inputPriority";
      inherit: true;
    };

/** Patch fields accepted by `set-stack-item`. */
export interface StackItemPatch {
  name?: string | null;
  visible?: boolean;
  opacity?: number | null;
  pointerEvents?: LayerPointerEvents;
  follow?: boolean;
  world?: LayerWorld | null;
  window?: LayerWindow | null;
}

export type LayoutCommand =
  | { type: "insert-pane"; pane: Pane; parentId: NodeId; index?: number }
  | { type: "remove-pane"; paneId: PaneId }
  | {
      type: "move-pane";
      paneId: PaneId;
      parentId: NodeId;
      index?: number;
      /** Keep a source pipe alive even if it becomes a singleton (no auto-ungroup). */
      keepSourcePipe?: boolean;
    }
  | {
      type: "wrap-pane";
      paneId: PaneId;
      pipe: Pipe;
      parentId: NodeId;
      index?: number;
      /** Optional resolved size for the wrapped pane along the new pipe's flowAxis. */
      paneSize?: Size;
    }
  | {
      type: "group-panes";
      paneIds: PaneId[];
      pipe: Pipe;
      parentId: NodeId;
      index?: number;
      /** Pane whose slot size (along `parentId`'s flow axis) the new pipe inherits. */
      anchorPaneId?: PaneId;
      /**
       * Optional resolved flow-axis sizes for grouped panes (used by drag when
       * panes had implicit/default widths/heights to preserve their old length).
       */
      paneSizes?: Record<PaneId, Size>;
    }
  | { type: "focus-pane"; paneId: PaneId }
  | { type: "resize-node"; nodeId: NodeId; size: number }
  | {
      type: "resize-nodes";
      sizes: Array<{ nodeId: NodeId; size?: number; crossSize?: number }>;
    }
  | {
      type: "resize-pair";
      firstId: NodeId;
      firstSize: number;
      secondId: NodeId;
      secondSize: number;
    }
  | { type: "set-node-size"; nodeId: NodeId; size: Size | null }
  | { type: "set-pane-closeable"; paneId: PaneId; closeable: boolean }
  | { type: "set-pipe-traits"; pipeId: PipeId; patches: readonly PipeTraitPatch[] }
  | { type: "set-pipe-flow-axis"; pipeId: PipeId; flowAxis: Axis }
  | { type: "set-resize-mode"; mode: ResizeMode; pipeId?: PipeId }
  | { type: "set-title-double-click"; mode: TitleDoubleClickAction; pipeId?: PipeId }
  | { type: "set-drag-out-popout"; popout: DragOutPopoutAction; pipeId?: PipeId }
  | { type: "set-drag-backend"; mode: DocDragBackend; pipeId?: PipeId }
  | { type: "set-single-tabs-bar"; enabled: boolean; pipeId?: PipeId }
  | { type: "set-double-click-interval"; interval: number; pipeId?: PipeId }
  | { type: "set-long-press-duration"; duration: number; pipeId?: PipeId }
  | { type: "set-input-priority"; inputPriority: InputPriority; pipeId?: PipeId }
  | { type: "set-ui-preferences"; patch: Partial<UiPreferences> }
  | { type: "reset-layout"; doc: LayoutDoc }
  | { type: "insert-pipe"; pipe: Pipe; parentId: NodeId; index?: number; panes?: Pane[] }
  | {
      type: "insert-branch";
      parentId: NodeId;
      /** Required insertion slot: finite integer in `0..parent.children.length`. */
      index: number;
      rootId: NodeId;
      nodes: Record<NodeId, LayoutNode>;
    }
  | { type: "remove-pipe"; pipeId: PipeId }
  | { type: "dissolve-pipe"; pipeId: PipeId }
  | {
      type: "move-pipe";
      pipeId: PipeId;
      parentId: NodeId;
      index?: number;
      /** Keep a source pipe alive even if it becomes a singleton (no auto-ungroup). */
      keepSourcePipe?: boolean;
    }
  | { type: "insert-layer"; layer: Layer; nodes: Record<NodeId, LayoutNode>; index?: number }
  | { type: "remove-layer"; layerId: LayerId }
  | { type: "move-layer"; layerId: LayerId; index: number }
  | { type: "focus-layer"; layerId: LayerId }
  | { type: "set-layer-visible"; layerId: LayerId; visible: boolean }
  | { type: "set-layer-detached"; layerId: LayerId; detached: boolean }
  | { type: "set-layer-name"; layerId: LayerId; name: string | null }
  | { type: "set-layer-opacity"; layerId: LayerId; opacity: number | null }
  | {
      type: "set-layer-pointer-events";
      layerId: LayerId;
      pointerEvents: LayerPointerEvents;
    }
  | { type: "set-layer-world"; layerId: LayerId; world: LayerWorld | null }
  | { type: "set-layer-window"; layerId: LayerId; window: LayerWindow | null }
  | {
      type: "set-layer-window-state";
      layerId: LayerId;
      state: "normal" | "minimized" | "maximized";
    }
  | { type: "set-layer-follow"; layerId: LayerId; follow: boolean }
  | {
      type: "group-layers";
      layerIds: LayerId[];
      groupLayerId: LayerId;
      stackId: NodeId;
      name?: string;
    }
  | { type: "ungroup-layers"; layerId: LayerId }
  | {
      type: "insert-stack";
      parentId: NodeId;
      stack: StackNode;
      nodes?: Record<NodeId, LayoutNode>;
      index?: number;
    }
  | { type: "remove-stack"; stackId: NodeId }
  | {
      type: "insert-stack-item";
      stackId: NodeId;
      item: StackItem;
      nodes?: Record<NodeId, LayoutNode>;
      index?: number;
    }
  | { type: "remove-stack-item"; stackId: NodeId; itemId: LayerId }
  | { type: "move-stack-item"; stackId: NodeId; itemId: LayerId; index: number }
  | {
      type: "set-stack-item";
      stackId: NodeId;
      itemId: LayerId;
      patch: StackItemPatch;
    };

/** Runtime-only scroll command, separate from the undoable document union. */
export interface LayoutRuntimeCommand {
  type: "scroll";
  pipeId: PipeId;
  left: number;
  top: number;
}

/** Command-visible constraints. */
export interface CommandBounds {
  minPipeSize: number;
  maxPipeSize: number;
  defaultPipeSize: number;
  /** Minimum extent for panes along x (used when a pane has no minWidth). */
  minPaneWidth: number;
  /** Minimum extent for panes along y (used when a pane has no minHeight). */
  minPaneHeight: number;
  /** Keep pipes that became empty instead of pruning them. */
  keepEmptyPipes: boolean;
}

export const DEFAULT_BOUNDS: CommandBounds = {
  minPipeSize: DEFAULT_LAYOUT_OPTIONS.minPipeSize,
  maxPipeSize: DEFAULT_LAYOUT_OPTIONS.maxPipeSize,
  defaultPipeSize: DEFAULT_LAYOUT_OPTIONS.defaultPipeSize,
  minPaneWidth: DEFAULT_LAYOUT_OPTIONS.minPaneWidth,
  minPaneHeight: DEFAULT_LAYOUT_OPTIONS.minPaneHeight,
  keepEmptyPipes: false,
};

export function resolveBounds(partial: Partial<CommandBounds> = {}): CommandBounds {
  const out = { ...DEFAULT_BOUNDS };
  for (const [key, value] of Object.entries(partial)) {
    if (value !== undefined) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

/**
 * Command bounds derived from layout options, so geometry and the reducer clamp
 * to the same numbers. Non-pixel hosts (terminal) must pass the result of this
 * to both `applyCommand` and `createHistory`.
 */
export function boundsFromOptions(
  options: {
    minPipeSize: number;
    maxPipeSize: number;
    defaultPipeSize: number;
    minPaneWidth?: number;
    minPaneHeight?: number;
    keepEmptyPipes?: boolean;
  },
  overrides: Partial<CommandBounds> = {},
): CommandBounds {
  return resolveBounds({
    ...overrides,
    minPipeSize: options.minPipeSize,
    maxPipeSize: options.maxPipeSize,
    defaultPipeSize: options.defaultPipeSize,
    ...(options.minPaneWidth !== undefined ? { minPaneWidth: options.minPaneWidth } : {}),
    ...(options.minPaneHeight !== undefined ? { minPaneHeight: options.minPaneHeight } : {}),
    ...(options.keepEmptyPipes !== undefined ? { keepEmptyPipes: options.keepEmptyPipes } : {}),
  });
}

/** Min/max extent a node may take along its parent pipe's flow axis. */
export function nodeSizeLimits(
  node: LayoutNode,
  axis: Axis,
  bounds: CommandBounds,
): { min: number; max: number } {
  if (node.kind === "pipe" || node.kind === "stack") {
    return { min: node.minSize ?? bounds.minPipeSize, max: bounds.maxPipeSize };
  }
  const min =
    axis === "x"
      ? (node.minWidth ?? bounds.minPaneWidth)
      : (node.minHeight ?? bounds.minPaneHeight);
  return { min, max: bounds.maxPipeSize };
}

/** Clamp a resize size using the node's own minimum (pane minWidth/minHeight). */
export function clampNodeSize(
  node: LayoutNode,
  axis: Axis,
  value: number,
  bounds: CommandBounds,
): number {
  if (!Number.isFinite(value)) return bounds.defaultPipeSize;
  const { min, max } = nodeSizeLimits(node, axis, bounds);
  return Math.min(max, Math.max(min, value));
}

export function clampPipeSize(value: number, bounds: CommandBounds): number {
  if (!Number.isFinite(value)) return bounds.defaultPipeSize;
  return Math.min(bounds.maxPipeSize, Math.max(bounds.minPipeSize, value));
}

/** Type guard for runtime-only commands kept outside undo history. */
export function isRuntimeCommand(command: unknown): command is LayoutRuntimeCommand {
  return (
    typeof command === "object" &&
    command !== null &&
    (command as { type?: unknown }).type === "scroll"
  );
}

/** Focus-only commands: they can be excluded from undo history. */
export function isFocusCommand(command: LayoutCommand): boolean {
  return command.type === "focus-pane" || command.type === "focus-layer";
}

/**
 * History-neutral commands: applied to the document without creating an undo
 * step, clearing redo, or being replayed by undo/redo (UI preferences).
 */
export function isHistoryNeutralCommand(command: LayoutCommand): boolean {
  return command.type === "set-ui-preferences";
}

function isNodeInHiddenScope(doc: LayoutDoc, nodeId: NodeId | null | undefined): boolean {
  if (!nodeId) return false;
  if (isHiddenId(nodeId)) return true;
  const layer = layerOfNode(doc, nodeId);
  if (layer && isHiddenId(layer.id)) return true;
  const path = pathOf(doc, nodeId);
  for (let i = 0; i < path.length; i += 1) {
    const id = path[i]!;
    if (isHiddenId(id)) return true;
    const node = doc.nodes[id];
    if (node?.kind === "stack" && i + 1 < path.length) {
      const childId = path[i + 1]!;
      const item = node.items.find((entry) => entry.nodeId === childId);
      if (item && isHiddenId(item.id)) return true;
    }
  }
  return false;
}

function isHiddenStackItem(doc: LayoutDoc, stackId: NodeId, itemId: LayerId): boolean {
  if (isHiddenId(itemId) || isNodeInHiddenScope(doc, stackId)) return true;
  const stack = getStack(doc, stackId);
  const item = stack?.items.find((entry) => entry.id === itemId);
  return item ? isHiddenId(item.nodeId) : false;
}

/**
 * True when `command` exclusively targets `_`-prefixed layer(s), stack item(s),
 * or node(s) (including nodes residing inside a `_`-prefixed layer/pipe/stack).
 * Always returns `false` for `reset-layout`, global document settings, or any
 * command affecting non-hidden entities.
 */
export function isHiddenCommand(doc: LayoutDoc, command: LayoutCommand): boolean {
  switch (command.type) {
    case "reset-layout":
    case "set-ui-preferences":
      return false;
    case "set-resize-mode":
    case "set-title-double-click":
    case "set-drag-out-popout":
    case "set-drag-backend":
    case "set-single-tabs-bar":
    case "set-double-click-interval":
    case "set-long-press-duration":
    case "set-input-priority": {
      const targetId = command.pipeId ?? activeRootPipeId(doc);
      return targetId ? isNodeInHiddenScope(doc, targetId) : false;
    }

    case "insert-layer":
      return isHiddenId(command.layer?.id);
    case "remove-layer":
    case "move-layer":
    case "focus-layer":
    case "set-layer-visible":
    case "set-layer-detached":
    case "set-layer-name":
    case "set-layer-opacity":
    case "set-layer-pointer-events":
    case "set-layer-world":
    case "set-layer-window":
    case "set-layer-window-state":
    case "set-layer-follow":
      return isHiddenId(command.layerId);
    case "group-layers":
      return (
        isHiddenId(command.groupLayerId) &&
        command.layerIds.length > 0 &&
        command.layerIds.every((id) => isHiddenId(id))
      );
    case "ungroup-layers": {
      if (!isHiddenId(command.layerId)) return false;
      const layer = getLayer(doc, command.layerId);
      const root = layer ? getStack(doc, layer.rootId) : null;
      if (!root) return false;
      return root.items.every((item) => isHiddenId(item.id));
    }

    case "insert-stack":
      return isHiddenId(command.stack?.id) || isNodeInHiddenScope(doc, command.parentId);
    case "remove-stack":
      return isNodeInHiddenScope(doc, command.stackId);
    case "insert-stack-item":
      return (
        isHiddenId(command.item?.id) ||
        isHiddenId(command.item?.nodeId) ||
        isNodeInHiddenScope(doc, command.stackId)
      );
    case "remove-stack-item":
    case "move-stack-item":
    case "set-stack-item":
      return isHiddenStackItem(doc, command.stackId, command.itemId);

    case "insert-pane":
      return isHiddenId(command.pane?.id) || isNodeInHiddenScope(doc, command.parentId);
    case "remove-pane":
    case "focus-pane":
    case "set-pane-closeable":
      return isNodeInHiddenScope(doc, command.paneId);
    case "move-pane":
      return (
        isNodeInHiddenScope(doc, command.paneId) &&
        (isNodeInHiddenScope(doc, command.parentId) ||
          (isHiddenId(command.paneId) && parentPipeOf(doc, command.paneId)?.id === command.parentId))
      );
    case "wrap-pane":
      return isNodeInHiddenScope(doc, command.paneId) && isNodeInHiddenScope(doc, command.parentId);
    case "group-panes":
      return (
        command.paneIds.length > 0 &&
        command.paneIds.every((id) => isNodeInHiddenScope(doc, id)) &&
        isNodeInHiddenScope(doc, command.parentId)
      );
    case "resize-node":
    case "set-node-size":
      return isNodeInHiddenScope(doc, command.nodeId);
    case "resize-nodes":
      return (
        command.sizes.length > 0 &&
        command.sizes.every((entry) => isNodeInHiddenScope(doc, entry.nodeId))
      );
    case "resize-pair":
      return isNodeInHiddenScope(doc, command.firstId) && isNodeInHiddenScope(doc, command.secondId);
    case "set-pipe-traits":
    case "set-pipe-flow-axis":
    case "remove-pipe":
      return isNodeInHiddenScope(doc, command.pipeId);
    case "dissolve-pipe": {
      if (!isNodeInHiddenScope(doc, command.pipeId)) return false;
      const parent = parentPipeOf(doc, command.pipeId);
      if (isNodeInHiddenScope(doc, parent?.id)) return true;
      const pipe = getPipe(doc, command.pipeId);
      return pipe ? pipe.children.every((childId) => isHiddenId(childId)) : false;
    }
    case "insert-pipe":
      return isHiddenId(command.pipe?.id) || isNodeInHiddenScope(doc, command.parentId);
    case "insert-branch":
      return isHiddenId(command.rootId) || isNodeInHiddenScope(doc, command.parentId);
    case "move-pipe":
      return (
        isNodeInHiddenScope(doc, command.pipeId) &&
        (isNodeInHiddenScope(doc, command.parentId) ||
          (isHiddenId(command.pipeId) && parentPipeOf(doc, command.pipeId)?.id === command.parentId))
      );
    default: {
      const never: never = command;
      void never;
      return false;
    }
  }
}

function isValidCommandSize(value: unknown): value is Size {
  return (
    value === "fit" ||
    value === "fill" ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

function clampIndex(index: number | undefined, length: number): number {
  if (index === undefined || !Number.isFinite(index)) return length;
  return Math.min(length, Math.max(0, Math.trunc(index)));
}

/**
 * Check a command without applying it.
 * `null` = valid, otherwise a human readable reason.
 */
export function validateCommand(doc: LayoutDoc, command: LayoutCommand): string | null {
  switch (command.type) {
    case "insert-pane": {
      if (!command.pane?.id) return "insert-pane: pane.id is required";
      if (doc.nodes[command.pane.id]) return `insert-pane: node ${command.pane.id} already exists`;
      const parent = getNode(doc, command.parentId);
      if (!parent) return `insert-pane: unknown parent ${command.parentId}`;
      if (parent.kind !== "pipe") return "insert-pane: parent must be a pipe";
      return null;
    }
    case "remove-pane": {
      if (!isPlacedPane(doc, command.paneId)) {
        return `remove-pane: unknown or detached pane ${command.paneId}`;
      }
      for (const id of collectSubtreePaneIds(doc.nodes, command.paneId)) {
        const desc = getPane(doc, id);
        if (desc && !resolvePaneCloseable(desc)) {
          return "remove-pane: pane is not closeable";
        }
      }
      return null;
    }
    case "move-pane": {
      if (!isPlacedPane(doc, command.paneId)) {
        return `move-pane: unknown or detached pane ${command.paneId}`;
      }
      const parent = getNode(doc, command.parentId);
      if (!parent) return `move-pane: unknown parent ${command.parentId}`;
      if (parent.kind !== "pipe") return "move-pane: parent must be a pipe";
      if (command.parentId === command.paneId || isAncestor(doc, command.paneId, command.parentId)) {
        return "move-pane: cannot move a node into itself";
      }
      const sourceParent = parentPipeOf(doc, command.paneId);
      if (
        hasProtectedAncestorPipe(doc, command.paneId) &&
        command.parentId !== sourceParent?.id
      ) {
        return "move-pane: source pipe does not allow moving children out";
      }
      if (command.keepSourcePipe !== undefined && typeof command.keepSourcePipe !== "boolean") {
        return "move-pane: keepSourcePipe must be boolean";
      }
      return null;
    }
    case "wrap-pane": {
      if (!isPlacedPane(doc, command.paneId)) {
        return `wrap-pane: unknown or detached pane ${command.paneId}`;
      }
      if (hasProtectedAncestorPipe(doc, command.paneId)) {
        return "wrap-pane: source pipe does not allow moving children out";
      }
      const parent = getNode(doc, command.parentId);
      if (!parent) return `wrap-pane: unknown parent ${command.parentId}`;
      if (parent.kind !== "pipe") return "wrap-pane: parent must be a pipe";
      const template = command.pipe;
      if (!template || template.kind !== "pipe" || typeof template.id !== "string" || template.id.length === 0) {
        return "wrap-pane: pipe.id is required";
      }
      if (template.id === command.paneId || doc.nodes[template.id]) {
        return `wrap-pane: node ${template.id} already exists`;
      }
      if (template.flowAxis !== "x" && template.flowAxis !== "y") {
        return 'wrap-pane: pipe.flowAxis must be "x" | "y"';
      }
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "wrap-pane: index must be finite";
      }
      if (template.label !== undefined && typeof template.label !== "string") {
        return "wrap-pane: label must be a string";
      }
      if (template.color !== undefined && typeof template.color !== "string") {
        return "wrap-pane: color must be a string";
      }
      if (command.paneSize !== undefined && !isValidCommandSize(command.paneSize)) {
        return 'wrap-pane: paneSize must be a number | "fit" | "fill"';
      }
      return null;
    }
    case "group-panes": {
      if (!Array.isArray(command.paneIds) || command.paneIds.length < 2) {
        return "group-panes: paneIds must contain at least two panes";
      }
      const seen = new Set<PaneId>();
      for (const paneId of command.paneIds) {
        if (typeof paneId !== "string" || paneId.length === 0) {
          return "group-panes: paneIds must be non-empty strings";
        }
        if (seen.has(paneId)) return `group-panes: duplicate pane ${paneId}`;
        seen.add(paneId);
        if (!isPlacedPane(doc, paneId)) {
          return `group-panes: unknown or detached pane ${paneId}`;
        }
        if (hasProtectedAncestorPipe(doc, paneId)) {
          return "group-panes: source pipe does not allow moving children out";
        }
      }
      const parent = getNode(doc, command.parentId);
      if (!parent) return `group-panes: unknown parent ${command.parentId}`;
      if (parent.kind !== "pipe") return "group-panes: parent must be a pipe";
      if (seen.has(command.parentId)) return "group-panes: parent cannot be a grouped pane";
      if (
        command.anchorPaneId !== undefined &&
        (typeof command.anchorPaneId !== "string" || !seen.has(command.anchorPaneId))
      ) {
        return "group-panes: anchorPaneId must be one of paneIds";
      }
      if (command.paneSizes !== undefined) {
        if (
          typeof command.paneSizes !== "object" ||
          command.paneSizes === null ||
          Array.isArray(command.paneSizes)
        ) {
          return "group-panes: paneSizes must be an object";
        }
        for (const [paneId, size] of Object.entries(command.paneSizes)) {
          if (!seen.has(paneId)) {
            return `group-panes: paneSizes key ${paneId} is not in paneIds`;
          }
          if (!isValidCommandSize(size)) {
            return `group-panes: paneSizes.${paneId} must be a number | "fit" | "fill"`;
          }
        }
      }
      const template = command.pipe;
      if (
        !template ||
        template.kind !== "pipe" ||
        typeof template.id !== "string" ||
        template.id.length === 0
      ) {
        return "group-panes: pipe.id is required";
      }
      if (seen.has(template.id) || doc.nodes[template.id]) {
        return `group-panes: node ${template.id} already exists`;
      }
      if (template.flowAxis !== "x" && template.flowAxis !== "y") {
        return 'group-panes: pipe.flowAxis must be "x" | "y"';
      }
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "group-panes: index must be finite";
      }
      if (template.label !== undefined && typeof template.label !== "string") {
        return "group-panes: label must be a string";
      }
      if (template.color !== undefined && typeof template.color !== "string") {
        return "group-panes: color must be a string";
      }
      return null;
    }
    case "focus-pane":
      return doc.nodes[command.paneId]?.kind === "pane"
        ? null
        : `focus-pane: unknown pane ${command.paneId}`;
    case "resize-node": {
      if (!doc.nodes[command.nodeId]) return `resize-node: unknown node ${command.nodeId}`;
      if (!parentPipeOf(doc, command.nodeId)) {
        return `resize-node: ${command.nodeId} is not sized by a parent pipe`;
      }
      if (!Number.isFinite(command.size)) return "resize-node: size must be finite";
      return null;
    }
    case "resize-nodes": {
      if (!Array.isArray(command.sizes)) return "resize-nodes: sizes must be an array";
      const seen = new Set<NodeId>();
      for (const entry of command.sizes) {
        if (
          !entry ||
          typeof entry !== "object" ||
          typeof entry.nodeId !== "string" ||
          !doc.nodes[entry.nodeId]
        ) {
          return `resize-nodes: unknown node ${typeof entry?.nodeId === "string" ? entry.nodeId : ""}`;
        }
        if (seen.has(entry.nodeId)) return `resize-nodes: duplicate node ${entry.nodeId}`;
        seen.add(entry.nodeId);
        if (!parentPipeOf(doc, entry.nodeId)) {
          return `resize-nodes: ${entry.nodeId} is not sized by a parent pipe`;
        }
        if (entry.size === undefined && entry.crossSize === undefined) {
          return "resize-nodes: size must be finite";
        }
        if (entry.size !== undefined && !Number.isFinite(entry.size)) {
          return "resize-nodes: size must be finite";
        }
        if (entry.crossSize !== undefined && !Number.isFinite(entry.crossSize)) {
          return "resize-nodes: crossSize must be finite";
        }
      }
      return null;
    }
    case "resize-pair": {
      if (!doc.nodes[command.firstId]) return `resize-pair: unknown node ${command.firstId}`;
      if (!doc.nodes[command.secondId]) return `resize-pair: unknown node ${command.secondId}`;
      if (command.firstId === command.secondId) return "resize-pair: nodes must be distinct";
      const firstParent = parentPipeOf(doc, command.firstId);
      const secondParent = parentPipeOf(doc, command.secondId);
      if (!firstParent) return `resize-pair: ${command.firstId} is not sized by a parent pipe`;
      if (!secondParent) return `resize-pair: ${command.secondId} is not sized by a parent pipe`;
      if (firstParent !== secondParent) return "resize-pair: nodes must share a parent pipe";
      if (!Number.isFinite(command.firstSize)) return "resize-pair: firstSize must be finite";
      if (!Number.isFinite(command.secondSize)) return "resize-pair: secondSize must be finite";
      return null;
    }
    case "set-node-size": {
      if (!doc.nodes[command.nodeId]) return `set-node-size: unknown node ${command.nodeId}`;
      if (!parentPipeOf(doc, command.nodeId)) {
        return "set-node-size: the root pipe is sized by the layer viewport";
      }
      if (
        command.size !== null &&
        command.size !== "fit" &&
        command.size !== "fill" &&
        (typeof command.size !== "number" || !Number.isFinite(command.size))
      ) {
        return 'set-node-size: size must be a finite number | "fit" | "fill" | null';
      }
      return null;
    }
    case "set-pane-closeable": {
      if (!getPane(doc, command.paneId)) {
        return `set-pane-closeable: unknown pane ${command.paneId}`;
      }
      if (typeof command.closeable !== "boolean") {
        return "set-pane-closeable: closeable must be boolean";
      }
      return null;
    }
    case "set-pipe-traits": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-traits: unknown pipe ${command.pipeId}`;
      }
      if (!Array.isArray(command.patches)) {
        return "set-pipe-traits: patches must be an array";
      }
      const allowed = new Set([
        "label",
        "color",
        "ungroupable",
        "floatable",
        "popoutable",
        "flow",
        "gap",
        "stripPosition",
        "maxLength",
        "defaultLength",
        "minLength",
        "newPaneType",
        "autoCloseEmpty",
        "resizeMode",
        "titleDoubleClick",
        "singleTabsBar",
        "doubleClickInterval",
        "longPressDuration",
        "dragOutPopout",
        "dragBackend",
        "inputPriority",
      ]);
      const inheritable = new Set([
        "flow",
        "gap",
        "stripPosition",
        "maxLength",
        "defaultLength",
        "minLength",
        "newPaneType",
        "autoCloseEmpty",
        "resizeMode",
        "titleDoubleClick",
        "singleTabsBar",
        "doubleClickInterval",
        "longPressDuration",
        "dragOutPopout",
        "dragBackend",
        "inputPriority",
      ]);
      const seen = new Set<string>();
      for (const rawPatch of command.patches) {
        const patch = rawPatch as Record<string, unknown> | null | undefined;
        if (!patch || typeof patch !== "object" || typeof patch.trait !== "string") {
          return "set-pipe-traits: patch must contain a trait";
        }
        const trait = patch.trait as string;
        if (!allowed.has(trait)) return `set-pipe-traits: unknown trait ${trait}`;
        if (seen.has(trait)) return `set-pipe-traits: duplicate trait ${trait}`;
        seen.add(trait);
        if ("inherit" in patch) {
          if (patch.inherit !== true) return "set-pipe-traits: inherit must be true";
          if (!inheritable.has(trait)) return `set-pipe-traits: ${trait} cannot inherit`;
          if ("value" in patch) {
            return "set-pipe-traits: inherit cannot be combined with value";
          }
          continue;
        }
        if (!("value" in patch)) {
          return "set-pipe-traits: patch must contain value or inherit";
        }
        const value = patch.value;
        let error: string | null = null;
        switch (trait) {
          case "label":
            error =
              value === null || typeof value === "string"
                ? null
                : "set-pipe-traits: label must be a string or null";
            break;
          case "color":
            error =
              value === null || typeof value === "string"
                ? null
                : "set-pipe-traits: color must be a string or null";
            break;
          case "ungroupable":
            error =
              value === null || typeof value === "boolean"
                ? null
                : "set-pipe-traits: ungroupable must be boolean or null";
            break;
          case "floatable":
            error =
              value === null || typeof value === "boolean"
                ? null
                : "set-pipe-traits: floatable must be boolean or null";
            break;
          case "popoutable":
            error =
              value === null || typeof value === "boolean"
                ? null
                : "set-pipe-traits: popoutable must be boolean or null";
            break;
          case "flow":
            error =
              value === null || value === "scroll" || value === "tabs"
                ? null
                : 'set-pipe-traits: flow must be "scroll" | "tabs" | null';
            break;
          case "gap":
            error =
              value === null || isGapValue(value)
                ? null
                : "set-pipe-traits: gap must be a non-negative finite number, CSS length, or null";
            break;
          case "stripPosition":
            error =
              value === null ||
              value === "bottom" ||
              value === "top" ||
              value === "left" ||
              value === "right"
                ? null
                : 'set-pipe-traits: stripPosition must be "bottom" | "top" | "left" | "right" | null';
            break;
          case "maxLength":
            error =
              value === null || isMaxLengthValue(value)
                ? null
                : 'set-pipe-traits: maxLength must be a CSS length (e.g. "100%" | "100cqmin") or null (unlimited)';
            break;
          case "defaultLength":
            error =
              value === null || isDefaultLengthValue(value)
                ? null
                : 'set-pipe-traits: defaultLength must be a CSS length | "fit" | "fill" | null';
            break;
          case "minLength":
            error =
              value === null || isMaxLengthValue(value)
                ? null
                : "set-pipe-traits: minLength must be a CSS length or null (no minimum)";
            break;
          case "newPaneType":
            error =
              value === null || (typeof value === "string" && value.length > 0)
                ? null
                : "set-pipe-traits: newPaneType must be a non-empty string or null";
            break;
          case "autoCloseEmpty":
            error =
              value === null || typeof value === "boolean"
                ? null
                : "set-pipe-traits: autoCloseEmpty must be boolean or null";
            break;
          case "resizeMode":
            error =
              value === null || value === "push" || value === "split"
                ? null
                : 'set-pipe-traits: resizeMode must be "push" | "split" | null';
            break;
          case "titleDoubleClick":
            error =
              value === null || value === "niri" || value === "web" || value === "screen"
                ? null
                : 'set-pipe-traits: titleDoubleClick must be "niri" | "web" | "screen" | null';
            break;
          case "singleTabsBar":
            error =
              value === null || typeof value === "boolean"
                ? null
                : "set-pipe-traits: singleTabsBar must be boolean or null";
            break;
          case "doubleClickInterval":
            error =
              value === null ||
              (typeof value === "number" && Number.isFinite(value) && value > 0)
                ? null
                : "set-pipe-traits: doubleClickInterval must be a positive finite number or null";
            break;
          case "longPressDuration":
            error =
              value === null ||
              (typeof value === "number" && Number.isFinite(value) && value > 0)
                ? null
                : "set-pipe-traits: longPressDuration must be a positive finite number or null";
            break;
          case "dragOutPopout":
            error =
              value === null || isDragOutPopoutAction(value)
                ? null
                : 'set-pipe-traits: dragOutPopout must be "none" | "auto" | "pip" | "window" | "tab" | null';
            break;
          case "dragBackend":
            error =
              value === null || isDocDragBackend(value)
                ? null
                : 'set-pipe-traits: dragBackend must be "auto" | "pointer" | "native" | null';
            break;
          case "inputPriority":
            error =
              value === null || isInputPriority(value)
                ? null
                : 'set-pipe-traits: inputPriority must contain shortcut and gesture orders of "layout" | "host" | "pane" or null';
            break;
        }
        if (error) return error;
      }
      return null;
    }
    case "set-pipe-flow-axis": {
      const pipe = getPipe(doc, command.pipeId);
      if (!pipe) return `set-pipe-flow-axis: unknown pipe ${command.pipeId}`;
      if (command.flowAxis !== "x" && command.flowAxis !== "y") {
        return 'set-pipe-flow-axis: flowAxis must be "x" | "y"';
      }
      return null;
    }
    case "set-resize-mode":
      if (command.mode !== "push" && command.mode !== "split") {
        return 'set-resize-mode: mode must be "push" | "split"';
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-resize-mode: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-title-double-click":
      if (command.mode !== "niri" && command.mode !== "web" && command.mode !== "screen") {
        return 'set-title-double-click: mode must be "niri" | "web" | "screen"';
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-title-double-click: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-drag-out-popout":
      if (
        command.popout !== "none" &&
        command.popout !== "auto" &&
        command.popout !== "pip" &&
        command.popout !== "window" &&
        command.popout !== "tab"
      ) {
        return 'set-drag-out-popout: popout must be "none" | "auto" | "pip" | "window" | "tab"';
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-drag-out-popout: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-drag-backend":
      if (command.mode !== "auto" && command.mode !== "pointer" && command.mode !== "native") {
        return 'set-drag-backend: mode must be "auto" | "pointer" | "native"';
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-drag-backend: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-single-tabs-bar":
      if (typeof command.enabled !== "boolean") {
        return "set-single-tabs-bar: enabled must be boolean";
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-single-tabs-bar: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-double-click-interval":
      if (
        !(
          typeof command.interval === "number" &&
          Number.isFinite(command.interval) &&
          command.interval > 0
        )
      ) {
        return "set-double-click-interval: interval must be a positive finite number";
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-double-click-interval: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-long-press-duration":
      if (
        !(
          typeof command.duration === "number" &&
          Number.isFinite(command.duration) &&
          command.duration > 0
        )
      ) {
        return "set-long-press-duration: duration must be a positive finite number";
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-long-press-duration: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-input-priority":
      if (!isInputPriority(command.inputPriority)) {
        return 'set-input-priority: inputPriority must contain shortcut and gesture orders of "layout" | "host" | "pane"';
      }
      if (command.pipeId !== undefined && !getPipe(doc, command.pipeId)) {
        return `set-input-priority: unknown pipe ${command.pipeId}`;
      }
      return null;
    case "set-ui-preferences": {
      const patch = command.patch as unknown;
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
        return "set-ui-preferences: patch must be an object";
      }
      for (const key of Object.keys(patch as Record<string, unknown>)) {
        if (!isUiPreferenceKey(key)) return `set-ui-preferences: unknown key ${key}`;
        const value = (patch as Record<string, unknown>)[key];
        if (value === undefined) {
          return `set-ui-preferences: ${key} must not be undefined`;
        }
        if (!isUiPreferenceValue(key, value)) {
          return `set-ui-preferences: ${key} ${uiPreferenceValidationError(key, value)}`;
        }
      }
      return null;
    }
    case "reset-layout": {
      if (!command.doc || typeof command.doc !== "object") {
        return "reset-layout: doc must be a valid LayoutDoc";
      }
      const result = validate(command.doc);
      return result.ok ? null : `reset-layout: invalid doc (${result.errors[0] ?? "unknown error"})`;
    }
    case "insert-pipe": {
      if (!command.pipe?.id) return "insert-pipe: pipe.id is required";
      if (doc.nodes[command.pipe.id]) return `insert-pipe: node ${command.pipe.id} already exists`;
      const parent = getPipe(doc, command.parentId);
      if (!parent) return `insert-pipe: parent ${command.parentId} is not a pipe`;
      const incoming = new Set<NodeId>();
      for (const pane of command.panes ?? []) {
        if (!pane?.id) return "insert-pipe: pane.id is required";
        if (doc.nodes[pane.id]) return `insert-pipe: pane ${pane.id} already exists`;
        if (pane.id === command.pipe.id) return `insert-pipe: pane ${pane.id} conflicts with pipe id`;
        if (incoming.has(pane.id)) return `insert-pipe: duplicate pane ${pane.id}`;
        incoming.add(pane.id);
      }
      for (const childId of command.pipe.children) {
        if (!incoming.delete(childId)) {
          if (command.panes?.some((pane) => pane.id === childId)) return `insert-pipe: duplicate child ${childId}`;
          return `insert-pipe: child ${childId} is not provided in panes`;
        }
      }
      if (incoming.size) return `insert-pipe: pane ${incoming.values().next().value} is not listed in children`;
      return null;
    }
    case "insert-branch": {
      if (typeof command.parentId !== "string" || command.parentId.length === 0) {
        return "insert-branch: parentId is required";
      }
      const parent = getPipe(doc, command.parentId);
      if (!parent) return `insert-branch: parent ${command.parentId} is not a pipe`;
      if (
        typeof command.index !== "number" ||
        !Number.isFinite(command.index) ||
        !Number.isInteger(command.index)
      ) {
        return "insert-branch: index must be a finite integer";
      }
      if (command.index < 0 || command.index > parent.children.length) {
        return `insert-branch: index ${command.index} is out of range (0..${parent.children.length})`;
      }
      if (typeof command.rootId !== "string" || command.rootId.length === 0) {
        return "insert-branch: rootId is required";
      }
      if (typeof command.nodes !== "object" || command.nodes === null || Array.isArray(command.nodes)) {
        return "insert-branch: nodes must be an object";
      }
      const branch = validateBranchNodes(command.nodes, command.rootId);
      if (!branch.ok) return `insert-branch: ${branch.error}`;
      for (const id of Object.keys(branch.nodes)) {
        if (Object.prototype.hasOwnProperty.call(doc.nodes, id)) {
          return `insert-branch: node ${id} already exists`;
        }
      }
      return null;
    }
    case "remove-pipe": {
      const pipe = getPipe(doc, command.pipeId);
      if (!pipe) return `remove-pipe: unknown pipe ${command.pipeId}`;
      if (!parentPipeOf(doc, command.pipeId)) return "remove-pipe: the root pipe belongs to its layer";
      if (!resolvePipeUngroupable(pipe)) return "remove-pipe: pipe is not ungroupable";
      for (const paneId of collectSubtreePaneIds(doc.nodes, command.pipeId)) {
        const desc = getPane(doc, paneId);
        if (desc && !resolvePaneCloseable(desc)) {
          return "remove-pipe: pipe contains a non-closeable pane";
        }
      }
      return null;
    }
    case "dissolve-pipe": {
      const pipe = getPipe(doc, command.pipeId);
      if (!pipe) return `dissolve-pipe: unknown pipe ${command.pipeId}`;
      if (!parentPipeOf(doc, command.pipeId)) return "dissolve-pipe: the root pipe belongs to its layer";
      if (!resolvePipeUngroupable(pipe)) return "dissolve-pipe: pipe is not ungroupable";
      return null;
    }
    case "move-pipe": {
      if (!getPipe(doc, command.pipeId)) return `move-pipe: unknown pipe ${command.pipeId}`;
      const sourceParent = parentPipeOf(doc, command.pipeId);
      if (!sourceParent) return "move-pipe: the root pipe belongs to its layer";
      const parent = getPipe(doc, command.parentId);
      if (!parent) return `move-pipe: parent ${command.parentId} is not a pipe`;
      if (isAncestor(doc, command.pipeId, command.parentId) || command.pipeId === command.parentId) {
        return "move-pipe: cannot move a pipe into itself";
      }
      if (
        hasProtectedAncestorPipe(doc, command.pipeId) &&
        command.parentId !== sourceParent.id
      ) {
        return "move-pipe: source pipe does not allow moving children out";
      }
      if (command.keepSourcePipe !== undefined && typeof command.keepSourcePipe !== "boolean") {
        return "move-pipe: keepSourcePipe must be boolean";
      }
      return null;
    }
    case "insert-layer": {
      if (!command.layer?.id) return "insert-layer: layer.id is required";
      if (doc.layers.some((layer) => layer.id === command.layer.id)) {
        return `insert-layer: duplicate layer ${command.layer.id}`;
      }
      if (command.layer.visible !== undefined && typeof command.layer.visible !== "boolean") {
        return "insert-layer: visible must be boolean";
      }
      if (command.layer.detached !== undefined && typeof command.layer.detached !== "boolean") {
        return "insert-layer: detached must be boolean";
      }
      if (command.layer.name !== undefined && !isLayerName(command.layer.name)) {
        return "insert-layer: name must be a non-empty trimmed string";
      }
      if (command.layer.opacity !== undefined && !isLayerOpacity(command.layer.opacity)) {
        return "insert-layer: opacity must be a finite number between 0 and 1";
      }
      if (
        command.layer.pointerEvents !== undefined &&
        !isLayerPointerEvents(command.layer.pointerEvents)
      ) {
        return 'insert-layer: pointerEvents must be "auto" | "none"';
      }
      if (command.layer.world !== undefined && !isLayerWorld(command.layer.world)) {
        return "insert-layer: world must be a plain object { x, y } with finite numbers";
      }
      if (command.layer.window !== undefined && !isLayerWindow(command.layer.window)) {
        return 'insert-layer: window must be a plain object { width, height, state?: "minimized" | "maximized" }';
      }
      if (command.layer.follow !== undefined && !isLayerFollow(command.layer.follow)) {
        return "insert-layer: follow must be boolean";
      }
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "insert-layer: index must be finite";
      }
      const root = command.nodes?.[command.layer.rootId];
      if (!root || (root.kind !== "pipe" && root.kind !== "stack")) {
        return "insert-layer: layer.rootId must reference a pipe or stack";
      }
      for (const id of Object.keys(command.nodes)) {
        if (doc.nodes[id]) return `insert-layer: node ${id} already exists`;
      }
      // The layer's active pane must live inside its own subtree.
      const active = command.layer.activePaneId;
      if (active !== null && active !== undefined) {
        if (!collectSubtreePaneIds(command.nodes, command.layer.rootId).includes(active)) {
          return "insert-layer: activePaneId must belong to the new layer";
        }
      }
      return null;
    }
    case "remove-layer": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `remove-layer: unknown layer ${command.layerId}`;
      if (doc.layers.length <= 1) return "remove-layer: at least one layer is required";
      const remaining = doc.layers.filter((item) => item.id !== command.layerId);
      if (!remaining.some(isLayerInteractive)) {
        return "remove-layer: would leave no interactive live layer";
      }
      return null;
    }
    case "move-layer":
      if (!getLayer(doc, command.layerId)) return `move-layer: unknown layer ${command.layerId}`;
      if (!Number.isFinite(command.index)) return "move-layer: index must be finite";
      return null;
    case "focus-layer": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `focus-layer: unknown layer ${command.layerId}`;
      if (!isLayerLive(layer)) {
        return `focus-layer: layer ${command.layerId} is hidden or detached or minimized`;
      }
      if (!isLayerInteractive(layer)) {
        return `focus-layer: layer ${command.layerId} is not interactive (pointerEvents: "none")`;
      }
      return null;
    }
    case "set-layer-visible": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-visible: unknown layer ${command.layerId}`;
      if (typeof command.visible !== "boolean") return "set-layer-visible: visible must be boolean";
      if (
        !command.visible &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "set-layer-visible: would leave no interactive live layer";
      }
      return null;
    }
    case "set-layer-detached": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-detached: unknown layer ${command.layerId}`;
      if (typeof command.detached !== "boolean") return "set-layer-detached: detached must be boolean";
      if (
        command.detached &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "set-layer-detached: would leave no interactive live layer";
      }
      return null;
    }
    case "set-layer-name": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-name: unknown layer ${command.layerId}`;
      if (command.name !== null && typeof command.name !== "string") {
        return "set-layer-name: name must be a string or null";
      }
      return null;
    }
    case "set-layer-opacity": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-opacity: unknown layer ${command.layerId}`;
      if (command.opacity !== null && !isLayerOpacity(command.opacity)) {
        return "set-layer-opacity: opacity must be a finite number between 0 and 1 or null";
      }
      return null;
    }
    case "set-layer-pointer-events": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-pointer-events: unknown layer ${command.layerId}`;
      if (!isLayerPointerEvents(command.pointerEvents)) {
        return 'set-layer-pointer-events: pointerEvents must be "auto" | "none"';
      }
      if (
        command.pointerEvents === "none" &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "set-layer-pointer-events: would leave no interactive live layer";
      }
      return null;
    }
    case "set-layer-world": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-world: unknown layer ${command.layerId}`;
      if (command.world !== null && !isLayerWorld(command.world)) {
        return "set-layer-world: world must be a plain object { x, y } with finite numbers or null";
      }
      return null;
    }
    case "set-layer-window": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-window: unknown layer ${command.layerId}`;
      if (command.window !== null && !isLayerWindow(command.window)) {
        return 'set-layer-window: window must be a plain object { width, height, state?: "minimized" | "maximized" } or null';
      }
      const nextWindow =
        command.window === null
          ? undefined
          : command.window.state === undefined
            ? { width: command.window.width, height: command.window.height }
            : {
                width: command.window.width,
                height: command.window.height,
                state: command.window.state,
              };
      const candidate: Layer = { ...layer };
      if (nextWindow === undefined) delete candidate.window;
      else candidate.window = nextWindow;
      const resultingLayers = doc.layers.map((item) =>
        item.id === layer.id ? candidate : item,
      );
      if (!resultingLayers.some(isLayerInteractive)) {
        return "set-layer-window: would leave no interactive live layer";
      }
      return null;
    }
    case "set-layer-window-state": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-window-state: unknown layer ${command.layerId}`;
      if (
        command.state !== "normal" &&
        command.state !== "minimized" &&
        command.state !== "maximized"
      ) {
        return 'set-layer-window-state: state must be "normal" | "minimized" | "maximized"';
      }
      if (!isLayerWindow(layer.window)) {
        return `set-layer-window-state: layer ${command.layerId} has no window`;
      }
      const base = layer.window;
      const nextWindow: LayerWindow =
        command.state === "normal"
          ? { width: base.width, height: base.height }
          : { width: base.width, height: base.height, state: command.state };
      const candidate: Layer = { ...layer, window: nextWindow };
      const resultingLayers = doc.layers.map((item) =>
        item.id === layer.id ? candidate : item,
      );
      if (!resultingLayers.some(isLayerInteractive)) {
        return "set-layer-window-state: would leave no interactive live layer";
      }
      return null;
    }
    case "set-layer-follow": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `set-layer-follow: unknown layer ${command.layerId}`;
      if (!isLayerFollow(command.follow)) {
        return "set-layer-follow: follow must be boolean";
      }
      return null;
    }
    case "group-layers": {
      if (!Array.isArray(command.layerIds) || command.layerIds.length < 1) {
        return "group-layers: layerIds must contain at least one layer";
      }
      if (typeof command.groupLayerId !== "string" || command.groupLayerId.length === 0) {
        return "group-layers: groupLayerId is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(command.groupLayerId)) {
        return "group-layers: forbidden groupLayerId";
      }
      if (doc.layers.some((layer) => layer.id === command.groupLayerId)) {
        return `group-layers: layer ${command.groupLayerId} already exists`;
      }
      if (typeof command.stackId !== "string" || command.stackId.length === 0) {
        return "group-layers: stackId is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(command.stackId)) {
        return "group-layers: forbidden stackId";
      }
      if (doc.nodes[command.stackId]) {
        return `group-layers: node ${command.stackId} already exists`;
      }
      if (command.name !== undefined && !isLayerName(command.name)) {
        return "group-layers: name must be a non-empty trimmed string";
      }
      const seen = new Set<LayerId>();
      for (const layerId of command.layerIds) {
        if (typeof layerId !== "string" || layerId.length === 0) {
          return "group-layers: layerIds must be non-empty strings";
        }
        if (seen.has(layerId)) return `group-layers: duplicate layer ${layerId}`;
        seen.add(layerId);
        const layer = getLayer(doc, layerId);
        if (!layer) return `group-layers: unknown layer ${layerId}`;
        if (layer.detached === true) {
          return `group-layers: cannot group detached layer ${layerId}`;
        }
      }
      return null;
    }
    case "ungroup-layers": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `ungroup-layers: unknown layer ${command.layerId}`;
      const root = getStack(doc, layer.rootId);
      if (!root) return `ungroup-layers: layer ${command.layerId} is not a layer group`;
      const otherIds = new Set(
        doc.layers.filter((item) => item.id !== layer.id).map((item) => item.id),
      );
      const promoted: Layer[] = [];
      for (const item of root.items) {
        if (otherIds.has(item.id)) {
          return `ungroup-layers: item id ${item.id} collides with an existing layer`;
        }
        const itemNode = doc.nodes[item.nodeId];
        if (!itemNode || (itemNode.kind !== "pipe" && itemNode.kind !== "stack")) {
          return `ungroup-layers: item ${item.id} root ${item.nodeId} must be a pipe or stack`;
        }
        promoted.push(
          sanitizeLayerAttributes(
            { id: item.id, rootId: item.nodeId, activePaneId: null },
            item as unknown as Record<string, unknown>,
          ),
        );
      }
      const remaining = doc.layers.flatMap((entry) =>
        entry.id === layer.id ? promoted : [entry],
      );
      if (remaining.length === 0 || !remaining.some(isLayerInteractive)) {
        return "ungroup-layers: would leave no interactive live layer";
      }
      return null;
    }
    case "insert-stack": {
      const parent = getNode(doc, command.parentId);
      if (!parent) return `insert-stack: unknown parent ${command.parentId}`;
      if (parent.kind === "pipe") {
        if (command.index !== undefined && !Number.isFinite(command.index)) {
          return "insert-stack: index must be finite";
        }
      } else if (parent.kind === "pane") {
        if (parent.stackId !== undefined) {
          return `insert-stack: pane ${parent.id} already has stack ${parent.stackId}`;
        }
      } else {
        return "insert-stack: parent must be a pipe or pane";
      }
      if (!isPlainObject(command.stack) || command.stack.kind !== "stack") {
        return "insert-stack: stack must be a StackNode";
      }
      const stackId = command.stack.id;
      if (typeof stackId !== "string" || stackId.length === 0) {
        return "insert-stack: stack.id is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(stackId)) return "insert-stack: forbidden stack.id";
      if (doc.nodes[stackId]) return `insert-stack: node ${stackId} already exists`;
      const combined: Record<NodeId, unknown> = {};
      if (command.nodes !== undefined) {
        if (!isPlainObject(command.nodes)) return "insert-stack: nodes must be an object";
        for (const [id, node] of Object.entries(command.nodes)) {
          if (DANGEROUS_OBJECT_KEYS.has(id) || id.length === 0) {
            return `insert-stack: invalid node id ${id}`;
          }
          if (id === stackId || doc.nodes[id]) {
            return `insert-stack: node ${id} already exists`;
          }
          combined[id] = node;
        }
      }
      combined[stackId] = command.stack;
      return validateIncomingSubtree(combined, stackId, "insert-stack");
    }
    case "remove-stack": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `remove-stack: unknown stack ${command.stackId}`;
      if (doc.layers.some((layer) => layer.rootId === command.stackId)) {
        return "remove-stack: a layer root stack belongs to its layer";
      }
      const pos = findNodePosition(doc, command.stackId);
      const parent = pos ? getNode(doc, pos.parentId) : null;
      if (
        !parent ||
        (parent.kind !== "pipe" && !(parent.kind === "pane" && parent.stackId === command.stackId))
      ) {
        return `remove-stack: stack ${command.stackId} is not owned by a pipe or pane`;
      }
      for (const paneId of collectSubtreePaneIds(doc.nodes, command.stackId)) {
        const pane = getPane(doc, paneId);
        if (pane && !resolvePaneCloseable(pane)) {
          return "remove-stack: stack contains a non-closeable pane";
        }
      }
      for (const id of collectSubtreeIds(doc.nodes, command.stackId)) {
        if (id === command.stackId) continue;
        const node = doc.nodes[id];
        if (node?.kind === "pipe" && !resolvePipeUngroupable(node)) {
          return "remove-stack: stack contains a protected pipe";
        }
      }
      return null;
    }
    case "insert-stack-item": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `insert-stack-item: unknown stack ${command.stackId}`;
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "insert-stack-item: index must be finite";
      }
      if (!isPlainObject(command.item)) return "insert-stack-item: item must be an object";
      const incoming: Record<NodeId, unknown> = {};
      if (command.nodes !== undefined) {
        if (!isPlainObject(command.nodes)) return "insert-stack-item: nodes must be an object";
        for (const [id, node] of Object.entries(command.nodes)) {
          if (DANGEROUS_OBJECT_KEYS.has(id) || id.length === 0) {
            return `insert-stack-item: invalid node id ${id}`;
          }
          if (doc.nodes[id]) return `insert-stack-item: node ${id} already exists`;
          incoming[id] = node;
        }
      }
      const itemErrors: string[] = [];
      const { id: itemId, nodeId } = validateStackItemRecord(
        command.item,
        "item",
        itemErrors,
        { nodes: incoming },
      );
      if (itemErrors.length > 0) return `insert-stack-item: ${itemErrors[0]}`;
      if (!itemId || !nodeId) return "insert-stack-item: item.id and item.nodeId are required";
      if (stack.items.some((entry) => entry.id === itemId)) {
        return `insert-stack-item: duplicate item ${itemId}`;
      }
      return validateIncomingSubtree(incoming, nodeId, "insert-stack-item");
    }
    case "remove-stack-item": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `remove-stack-item: unknown stack ${command.stackId}`;
      const item = stack.items.find((entry) => entry.id === command.itemId);
      if (!item) {
        return `remove-stack-item: unknown item ${command.itemId}`;
      }
      for (const paneId of collectSubtreePaneIds(doc.nodes, item.nodeId)) {
        const pane = getPane(doc, paneId);
        if (pane && !resolvePaneCloseable(pane)) {
          return "remove-stack-item: item contains a non-closeable pane";
        }
      }
      for (const id of collectSubtreeIds(doc.nodes, item.nodeId)) {
        const node = doc.nodes[id];
        if (node?.kind === "pipe" && !resolvePipeUngroupable(node)) {
          return "remove-stack-item: item contains a protected pipe";
        }
      }
      return null;
    }
    case "move-stack-item": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `move-stack-item: unknown stack ${command.stackId}`;
      if (!stack.items.some((entry) => entry.id === command.itemId)) {
        return `move-stack-item: unknown item ${command.itemId}`;
      }
      if (!Number.isFinite(command.index)) return "move-stack-item: index must be finite";
      return null;
    }
    case "set-stack-item": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `set-stack-item: unknown stack ${command.stackId}`;
      if (!stack.items.some((entry) => entry.id === command.itemId)) {
        return `set-stack-item: unknown item ${command.itemId}`;
      }
      if (!isPlainObject(command.patch)) return "set-stack-item: patch must be an object";
      const allowed = new Set([
        "name",
        "visible",
        "opacity",
        "pointerEvents",
        "follow",
        "world",
        "window",
      ]);
      for (const [key, value] of Object.entries(command.patch)) {
        if (DANGEROUS_OBJECT_KEYS.has(key) || !allowed.has(key)) {
          return `set-stack-item: unknown patch field ${key}`;
        }
        if (value === undefined) continue;
        switch (key) {
          case "name":
            if (value !== null && typeof value !== "string") {
              return "set-stack-item: name must be a string or null";
            }
            break;
          case "visible":
            if (typeof value !== "boolean") {
              return "set-stack-item: visible must be boolean";
            }
            break;
          case "opacity":
            if (value !== null && !isLayerOpacity(value)) {
              return "set-stack-item: opacity must be a finite number between 0 and 1 or null";
            }
            break;
          case "pointerEvents":
            if (!isLayerPointerEvents(value)) {
              return 'set-stack-item: pointerEvents must be "auto" | "none"';
            }
            break;
          case "follow":
            if (!isLayerFollow(value)) {
              return "set-stack-item: follow must be boolean";
            }
            break;
          case "world":
            if (value !== null && !isLayerWorld(value)) {
              return "set-stack-item: world must be a plain object { x, y } with finite numbers or null";
            }
            break;
          case "window":
            if (value !== null && !isLayerWindow(value)) {
              return 'set-stack-item: window must be a plain object { width, height, state?: "minimized" | "maximized" } or null';
            }
            break;
        }
      }
      return null;
    }
    default: {
      const never: never = command;
      return `unknown command ${JSON.stringify(never)}`;
    }
  }
}

/** Human-readable one-line description used by host status/history labels. */
export function describeCommand(command: LayoutCommand): string {
  switch (command.type) {
    case "insert-pane":
      return `insert-pane ${command.pane.id} → ${command.parentId}`;
    case "remove-pane":
      return `remove-pane ${command.paneId}`;
    case "move-pane":
      return `move-pane ${command.paneId} → ${command.parentId}`;
    case "wrap-pane":
      return `wrap-pane ${command.paneId} → ${command.pipe.id}`;
    case "group-panes":
      return `group-panes ${command.paneIds.join("+")} → ${command.pipe.id}`;
    case "focus-pane":
      return `focus-pane ${command.paneId}`;
    case "resize-node":
      return `resize-node ${command.nodeId} ${Math.round(command.size)}px`;
    case "resize-nodes":
      return `resize-nodes ${command.sizes
        .map((entry) => {
          const parts: string[] = [];
          if (entry.size !== undefined) parts.push(`${Math.round(entry.size)}px`);
          if (entry.crossSize !== undefined) parts.push(`cross ${Math.round(entry.crossSize)}px`);
          return `${entry.nodeId}:${parts.join("/")}`;
        })
        .join(" ")}`;
    case "resize-pair":
      return `resize-pair ${command.firstId}+${Math.round(command.firstSize)} / ${command.secondId}+${Math.round(command.secondSize)}`;
    case "set-node-size":
      return `set-node-size ${command.nodeId} ${command.size === null ? "default" : String(command.size)}`;
    case "set-pane-closeable":
      return `set-pane-closeable ${command.paneId} ${command.closeable}`;
    case "set-pipe-traits": {
      const parts = command.patches.map((patch) =>
        "inherit" in patch ? `${patch.trait}=inherit` : `${patch.trait}=${String(patch.value)}`,
      );
      return `set-pipe-traits ${command.pipeId} ${parts.join(" ")}`;
    }
    case "set-pipe-flow-axis":
      return `set-pipe-flow-axis ${command.pipeId} ${command.flowAxis}`;
    case "set-resize-mode":
      return `set-resize-mode ${command.mode}`;
    case "set-title-double-click":
      return `set-title-double-click ${command.mode}`;
    case "set-drag-out-popout":
      return `set-drag-out-popout ${command.popout}`;
    case "set-drag-backend":
      return `set-drag-backend ${command.mode}`;
    case "set-single-tabs-bar":
      return `set-single-tabs-bar ${command.enabled ? "on" : "off"}`;
    case "set-double-click-interval":
      return `set-double-click-interval ${Math.round(command.interval)}ms`;
    case "set-long-press-duration":
      return `set-long-press-duration ${Math.round(command.duration)}ms`;
    case "set-input-priority":
      return `set-input-priority shortcuts=${command.inputPriority.shortcuts.join(">")} gestures=${command.inputPriority.gestures.join(">")}`;
    case "set-ui-preferences": {
      const patch = command.patch ?? {};
      const parts = UI_PREFERENCE_KEYS.flatMap((key) =>
        patch[key] === undefined ? [] : [`${key}=${String(patch[key])}`],
      );
      return parts.length > 0 ? `set-ui-preferences ${parts.join(" ")}` : "set-ui-preferences";
    }
    case "reset-layout":
      return "reset-layout";
    case "insert-pipe":
      return `insert-pipe ${command.pipe.id}@${command.index ?? "end"}`;
    case "insert-branch":
      return `insert-branch ${command.rootId} → ${command.parentId}@${command.index}`;
    case "remove-pipe":
      return `remove-pipe ${command.pipeId}`;
    case "dissolve-pipe":
      return `dissolve-pipe ${command.pipeId}`;
    case "move-pipe":
      return `move-pipe ${command.pipeId} → ${command.parentId}`;
    case "insert-layer":
      return `insert-layer ${command.layer.id}`;
    case "remove-layer":
      return `remove-layer ${command.layerId}`;
    case "move-layer":
      return `move-layer ${command.layerId}@${command.index}`;
    case "focus-layer":
      return `focus-layer ${command.layerId}`;
    case "set-layer-visible":
      return `set-layer-visible ${command.layerId} ${command.visible}`;
    case "set-layer-detached":
      return `set-layer-detached ${command.layerId} ${command.detached}`;
    case "set-layer-name":
      return `set-layer-name ${command.layerId} ${command.name === null ? "default" : command.name}`;
    case "set-layer-opacity":
      return `set-layer-opacity ${command.layerId} ${command.opacity === null ? "default" : String(command.opacity)}`;
    case "set-layer-pointer-events":
      return `set-layer-pointer-events ${command.layerId} ${command.pointerEvents}`;
    case "set-layer-world":
      return `set-layer-world ${command.layerId} ${
        command.world === null ? "default" : `${command.world.x},${command.world.y}`
      }`;
    case "set-layer-window":
      return `set-layer-window ${command.layerId} ${
        command.window === null
          ? "default"
          : `${command.window.width}x${command.window.height}${
              command.window.state === undefined ? "" : ` ${command.window.state}`
            }`
      }`;
    case "set-layer-window-state":
      return `set-layer-window-state ${command.layerId} ${command.state}`;
    case "set-layer-follow":
      return `set-layer-follow ${command.layerId} ${command.follow}`;
    case "group-layers":
      return `group-layers ${command.layerIds.join("+")} → ${command.groupLayerId}`;
    case "ungroup-layers":
      return `ungroup-layers ${command.layerId}`;
    case "insert-stack":
      return `insert-stack ${command.stack.id} → ${command.parentId}`;
    case "remove-stack":
      return `remove-stack ${command.stackId}`;
    case "insert-stack-item":
      return `insert-stack-item ${command.item.id} → ${command.stackId}@${command.index ?? "end"}`;
    case "remove-stack-item":
      return `remove-stack-item ${command.stackId}/${command.itemId}`;
    case "move-stack-item":
      return `move-stack-item ${command.stackId}/${command.itemId}@${command.index}`;
    case "set-stack-item":
      return `set-stack-item ${command.stackId}/${command.itemId}`;
  }
}

/** Apply a command; invalid or no-op commands return the same document. */
export function applyCommand(
  doc: LayoutDoc,
  command: LayoutCommand,
  boundsInput: Partial<CommandBounds> = {},
): LayoutDoc {
  if (validateCommand(doc, command) !== null) return doc;
  const bounds = resolveBounds(boundsInput);
  const next = applyCommandInternal(doc, command, bounds);
  if (next === doc) return doc;
  // Single active-layer invariant: activeLayerId always points at an
  // interactive live layer (visible, non-detached, pointerEvents != "none").
  const live = interactiveActiveLayerId(next.layers, next.activeLayerId);
  if (live !== next.activeLayerId) return { ...next, activeLayerId: live };
  return next;
}

function applyCommandInternal(
  doc: LayoutDoc,
  command: LayoutCommand,
  bounds: CommandBounds,
): LayoutDoc {
  switch (command.type) {
    case "insert-pane":
      return insertPane(doc, command.pane, command.parentId, command.index);
    case "remove-pane":
      return removePane(doc, command.paneId, bounds);
    case "move-pane":
      return movePane(
        doc,
        command.paneId,
        command.parentId,
        command.index,
        bounds,
        command.keepSourcePipe === true,
      );
    case "wrap-pane":
      return wrapPane(
        doc,
        command.paneId,
        command.pipe,
        command.parentId,
        command.index,
        bounds,
        command.paneSize,
      );
    case "group-panes":
      return groupPanes(
        doc,
        command.paneIds,
        command.pipe,
        command.parentId,
        command.index,
        bounds,
        command.anchorPaneId,
        command.paneSizes,
      );
    case "focus-pane":
      return focusPane(doc, command.paneId);
    case "resize-node": {
      const node = doc.nodes[command.nodeId];
      const parent = parentPipeOf(doc, command.nodeId);
      if (!node || !parent) return doc;
      return setNodeSize(doc, command.nodeId, clampNodeSize(node, parent.flowAxis, command.size, bounds));
    }
    case "resize-nodes": {
      let next = doc;
      for (const entry of command.sizes) {
        const node = next.nodes[entry.nodeId];
        const parent = parentPipeOf(next, entry.nodeId);
        if (!node || !parent) continue;
        if (entry.size !== undefined) {
          next = setNodeSize(
            next,
            entry.nodeId,
            clampNodeSize(node, parent.flowAxis, entry.size, bounds),
          );
        }
        if (entry.crossSize !== undefined) {
          const current = next.nodes[entry.nodeId]!;
          const crossAxis: Axis = parent.flowAxis === "x" ? "y" : "x";
          next = setNodeCrossSize(
            next,
            entry.nodeId,
            clampNodeSize(current, crossAxis, entry.crossSize, bounds),
          );
        }
      }
      return next;
    }
    case "resize-pair": {
      const firstNode = doc.nodes[command.firstId];
      const secondNode = doc.nodes[command.secondId];
      const parent = parentPipeOf(doc, command.firstId);
      if (!firstNode || !secondNode || !parent) return doc;
      const axis = parent.flowAxis;
      const first = setNodeSize(
        doc,
        command.firstId,
        clampNodeSize(firstNode, axis, command.firstSize, bounds),
      );
      return setNodeSize(
        first,
        command.secondId,
        clampNodeSize(secondNode, axis, command.secondSize, bounds),
      );
    }
    case "set-node-size":
      return setNodeSize(doc, command.nodeId, command.size);
    case "set-pane-closeable":
      return setPaneCloseable(doc, command.paneId, command.closeable);
    case "set-pipe-traits": {
      let next = doc;
      for (const patch of command.patches) next = setPipeTrait(next, command.pipeId, patch);
      return next;
    }
    case "set-pipe-flow-axis":
      return setPipeFlowAxis(doc, command.pipeId, command.flowAxis);
    case "set-resize-mode":
      return setResizeMode(doc, command.mode, command.pipeId);
    case "set-title-double-click":
      return setTitleDoubleClick(doc, command.mode, command.pipeId);
    case "set-drag-out-popout":
      return setDragOutPopout(doc, command.popout, command.pipeId);
    case "set-drag-backend":
      return setDragBackend(doc, command.mode, command.pipeId);
    case "set-single-tabs-bar":
      return setSingleTabsBar(doc, command.enabled, command.pipeId);
    case "set-double-click-interval":
      return setDurationGlobal(
        doc,
        "doubleClickInterval",
        command.interval,
        DEFAULT_DOUBLE_CLICK_INTERVAL,
        command.pipeId,
      );
    case "set-long-press-duration":
      return setDurationGlobal(
        doc,
        "longPressDuration",
        command.duration,
        DEFAULT_LONG_PRESS_DURATION,
        command.pipeId,
      );
    case "set-input-priority":
      return setInputPriority(doc, command.inputPriority, command.pipeId);
    case "set-ui-preferences":
      return setUiPreferences(doc, command.patch);
    case "reset-layout":
      return command.doc === doc ? doc : command.doc;
    case "insert-pipe":
      return insertPipe(doc, command.pipe, command.parentId, command.index, command.panes ?? []);
    case "insert-branch":
      return insertBranch(doc, command);
    case "remove-pipe":
      return removePipe(doc, command.pipeId, bounds);
    case "dissolve-pipe":
      return dissolvePipe(doc, command.pipeId, bounds);
    case "move-pipe":
      return movePipe(
        doc,
        command.pipeId,
        command.parentId,
        command.index,
        bounds,
        command.keepSourcePipe === true,
      );
    case "insert-layer":
      return insertLayer(doc, command.layer, command.nodes, command.index);
    case "remove-layer":
      return removeLayer(doc, command.layerId);
    case "move-layer":
      return moveLayer(doc, command.layerId, command.index);
    case "focus-layer":
      return focusLayer(doc, command.layerId);
    case "set-layer-visible":
      return setLayerVisible(doc, command.layerId, command.visible);
    case "set-layer-detached":
      return setLayerDetached(doc, command.layerId, command.detached);
    case "set-layer-name":
      return setLayerName(doc, command.layerId, command.name);
    case "set-layer-opacity":
      return setLayerOpacity(doc, command.layerId, command.opacity);
    case "set-layer-pointer-events":
      return setLayerPointerEvents(doc, command.layerId, command.pointerEvents);
    case "set-layer-world":
      return setLayerWorld(doc, command.layerId, command.world);
    case "set-layer-window":
      return setLayerWindow(doc, command.layerId, command.window);
    case "set-layer-window-state":
      return setLayerWindowState(doc, command.layerId, command.state);
    case "set-layer-follow":
      return setLayerFollow(doc, command.layerId, command.follow);
    case "group-layers":
      return groupLayers(doc, command);
    case "ungroup-layers":
      return ungroupLayers(doc, command.layerId);
    case "insert-stack":
      return insertStack(doc, command);
    case "remove-stack":
      return removeStack(doc, command.stackId, bounds);
    case "insert-stack-item":
      return insertStackItem(doc, command);
    case "remove-stack-item":
      return removeStackItem(doc, command.stackId, command.itemId);
    case "move-stack-item":
      return moveStackItem(doc, command.stackId, command.itemId, command.index);
    case "set-stack-item":
      return setStackItem(doc, command.stackId, command.itemId, command.patch);
    default:
      return doc;
  }
}

export interface ApplyCommandsResult {
  doc: LayoutDoc;
  applied: LayoutCommand[];
  rejected: Array<{ command: LayoutCommand; reason: string }>;
}

/** Apply many commands, collecting what actually changed. */
export function applyCommands(
  doc: LayoutDoc,
  commands: Iterable<LayoutCommand>,
  bounds: Partial<CommandBounds> = {},
): ApplyCommandsResult {
  let current = doc;
  const applied: LayoutCommand[] = [];
  const rejected: ApplyCommandsResult["rejected"] = [];
  for (const command of commands) {
    const reason = validateCommand(current, command);
    if (reason) {
      rejected.push({ command, reason });
      continue;
    }
    const next = applyCommand(current, command, bounds);
    if (next !== current) applied.push(command);
    current = next;
  }
  return { doc: current, applied, rejected };
}

/** Convenience wrapper: same reference means "nothing changed". */
export function sameDoc(a: LayoutDoc, b: LayoutDoc): boolean {
  return a === b;
}

// --- node reducers --------------------------------------------------------

function insertPane(
  doc: LayoutDoc,
  pane: Pane,
  parentId: NodeId,
  index: number | undefined,
): LayoutDoc {
  const parent = getPipe(doc, parentId);
  if (!parent) return doc;
  const at = clampIndex(index, parent.children.length);
  const nodes: Record<NodeId, LayoutNode> = {
    ...doc.nodes,
    [pane.id]: sanitizePane(pane),
  };
  replacePipeChildren(nodes, parent.id, withInserted(parent.children, at, pane.id));
  const layer = layerOfNode(doc, parentId);
  const layers = layer
    ? doc.layers.map((item) =>
        item.id === layer.id && !item.activePaneId ? { ...item, activePaneId: pane.id } : item,
      )
    : doc.layers;
  return { ...doc, nodes, layers };
}

function removePane(doc: LayoutDoc, paneId: PaneId, bounds: CommandBounds): LayoutDoc {
  const position = findNodePosition(doc, paneId);
  if (!position) return doc;
  const pipe = getPipe(doc, position.parentId);
  if (!pipe) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of collectSubtreeIds(doc.nodes, paneId)) delete nodes[id];
  const children = pipe.children.filter((id) => id !== paneId);
  nodes[pipe.id] = { ...pipe, children };
  normalizeTouchedPipes(nodes, [pipe.id], doc, bounds);

  const layers = repairLayerFocus(doc.layers, nodes);
  const activeLayerId = layers.some((layer) => layer.id === doc.activeLayerId)
    ? doc.activeLayerId
    : (layers.at(-1)?.id ?? doc.activeLayerId);
  return { ...doc, nodes, layers, activeLayerId };
}

/** `size` is always interpreted along the node's current parent flowAxis. */
function clearSizeIfCrossAxis(node: LayoutNode, oldAxis: Axis, newAxis: Axis): LayoutNode {
  if (oldAxis === newAxis) return node;
  const next = { ...node } as LayoutNode;
  delete next.size;
  delete next.crossSize;
  return next;
}

/**
 * Give a freshly inserted wrapper pipe the slot `size` token of the node/slot
 * it replaces, so a new vertical pipe remembers the target pane's width.
 */
function applySlotSize(
  fresh: Pipe,
  reference: { found: boolean; size?: Size | undefined },
  template: Pipe,
): void {
  if (reference.found) {
    if (reference.size !== undefined) fresh.size = reference.size;
    else delete fresh.size;
  } else if (template.size === undefined) {
    delete fresh.size;
  }
}

function promotePipeIntoParent(
  nodes: Record<NodeId, LayoutNode>,
  pipeId: PipeId,
  children: readonly NodeId[],
): NodeId | null {
  const position = workingPosition(nodes, pipeId);
  const pipe = nodes[pipeId];
  if (!position) return null;
  const parent = nodes[position.parentId];
  if (!parent || parent.kind !== "pipe" || !pipe || pipe.kind !== "pipe") return null;
  // Cross-axis ungroup propagates the wrapper's parent-axis size token to each
  // promoted child (e.g. column width becomes each row's width in a root).
  if (pipe.flowAxis !== parent.flowAxis) {
    for (const childId of children) {
      const child = nodes[childId];
      if (!child) continue;
      const next = { ...child } as LayoutNode;
      if (pipe.size !== undefined) next.size = pipe.size;
      else delete next.size;
      if (pipe.crossSize !== undefined) next.crossSize = pipe.crossSize;
      else delete next.crossSize;
      nodes[childId] = next;
    }
  }
  const nextChildren = [
    ...parent.children.slice(0, position.index),
    ...children,
    ...parent.children.slice(position.index + 1),
  ];
  replacePipeChildren(nodes, parent.id, nextChildren);
  delete nodes[pipeId];
  forgetWorkingNode(nodes, pipeId);
  return parent.id;
}

/**
 * Unified post-mutation cleanup (empty prune + singleton ungroup):
 * - non-root pipes with 0 children are pruned (unless keepEmptyPipes);
 * - non-root pipes left with exactly 1 child are ungrouped into their parent
 *   using the same primitive/size rule as `dissolve-pipe`.
 * Root pipes are never collapsed. Processing touched ids in a queue also
 * cascades when an emptied child reduces its parent to a singleton.
 */
function normalizeTouchedPipes(
  nodes: Record<NodeId, LayoutNode>,
  touched: Iterable<NodeId>,
  doc: LayoutDoc,
  bounds: CommandBounds,
): void {
  const queue = [...touched];
  let guard = 0;
  while (queue.length > 0 && guard < 10_000) {
    guard += 1;
    const pipeId = queue.shift()!;
    const pipe = nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") continue;
    if (isRootPipe(doc, pipeId)) continue;
    if (!resolvePipeUngroupable(pipe)) continue;
    const position = workingPosition(nodes, pipeId);
    if (!position) continue;
    if (pipe.children.length === 0) {
      if (bounds.keepEmptyPipes) continue;
      const parentId = promotePipeIntoParent(nodes, pipeId, []);
      if (parentId) queue.push(parentId);
      continue;
    }
    if (pipe.children.length === 1) {
      // Flatten the surviving child into the parent slot (1-for-1, so the
      // parent's own child count does not change; do not cascade into
      // pre-existing intentional singleton wrappers).
      promotePipeIntoParent(nodes, pipeId, pipe.children);
    }
  }
}

function movePane(
  doc: LayoutDoc,
  paneId: PaneId,
  parentId: NodeId,
  index: number | undefined,
  bounds: CommandBounds,
  keepSourcePipe = false,
): LayoutDoc {
  const position = findNodePosition(doc, paneId);
  const target = getPipe(doc, parentId);
  if (!position || !target) return doc;
  const source = getPipe(doc, position.parentId);
  if (!source) return doc;

  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  const stripped = source.children.filter((id) => id !== paneId);
  replacePipeChildren(nodes, source.id, stripped);

  if (source.id === parentId) {
    const at = clampIndex(index, stripped.length);
    if (at === position.index) return doc;
    replacePipeChildren(nodes, source.id, withInserted(stripped, at, paneId));
  } else {
    const targetAfter = nodes[parentId];
    if (!targetAfter || targetAfter.kind !== "pipe") return doc;
    const moved = nodes[paneId];
    if (moved && source.flowAxis !== targetAfter.flowAxis) {
      nodes[paneId] = clearSizeIfCrossAxis(moved, source.flowAxis, targetAfter.flowAxis);
    }
    const at = clampIndex(index, targetAfter.children.length);
    replacePipeChildren(nodes, parentId, withInserted(targetAfter.children, at, paneId));
    if (!keepSourcePipe) normalizeTouchedPipes(nodes, [source.id], doc, bounds);
  }
  const layer = layerOfNode(doc, parentId);
  const focused = doc.layers.map((item) =>
    layer && item.id === layer.id ? { ...item, activePaneId: paneId } : item,
  );
  return {
    ...doc,
    nodes,
    layers: repairLayerFocus(focused, nodes),
    activeLayerId: layer?.id ?? doc.activeLayerId,
  };
}

function wrapPane(
  doc: LayoutDoc,
  paneId: PaneId,
  template: Pipe,
  parentId: NodeId,
  index: number | undefined,
  bounds: CommandBounds,
  paneSize?: Size,
): LayoutDoc {
  const position = findNodePosition(doc, paneId);
  const source = position ? getPipe(doc, position.parentId) : null;
  const target = getPipe(doc, parentId);
  const paneNode = doc.nodes[paneId];
  if (!position || !source || !target || !paneNode) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  const sourcePos = findNodePosition(doc, source.id);
  const stripped = source.children.filter((id) => id !== paneId);
  const fresh: Pipe = sanitizePipe(
    { ...template, id: template.id, children: [paneId] },
    template.label ?? nextPipeLabel(nodes),
  );
  fresh.children = [paneId];

  // The pane keeps a size token only if the wrapper flows on the same axis;
  // otherwise the token is reinterpreted, so clear it. An explicit resolved
  // paneSize (drag) materializes implicit/default geometry lengths so a same-
  // axis wrapper does not shrink the pane to ~50% of the narrower new pipe.
  let normalizedPane = clearSizeIfCrossAxis(paneNode, source.flowAxis, fresh.flowAxis);
  if (paneSize !== undefined) {
    normalizedPane = { ...normalizedPane, size: paneSize } as LayoutNode;
  }
  if (normalizedPane !== paneNode) nodes[paneId] = normalizedPane;

  // Slot width preservation:
  // - wrapping in the same axis: keep the pane's old size;
  // - wrapping a pane out of a nested column/sibling pipe into its parent:
  //   keep the source pipe's slot size (e.g. column width);
  // - otherwise fall back to the caller-supplied template size.
  let reference: { found: boolean; size?: Size | undefined } = { found: false };
  if (source.flowAxis === target.flowAxis) {
    reference = { found: true, size: paneNode.size };
  } else if (sourcePos && sourcePos.parentId === target.id) {
    reference = { found: true, size: source.size };
  }
  applySlotSize(fresh, reference, template);

  replacePipeChildren(nodes, source.id, stripped);
  const targetAfter = nodes[target.id] as Pipe;
  const at = clampIndex(index, targetAfter.children.length);
  nodes[fresh.id] = fresh;
  replacePipeChildren(nodes, target.id, withInserted(targetAfter.children, at, fresh.id));
  if (source.id !== target.id) normalizeTouchedPipes(nodes, [source.id], doc, bounds);
  const layer = layerOfNode(doc, parentId);
  const layers = repairLayerFocus(
    doc.layers.map((item) =>
      layer && item.id === layer.id ? { ...item, activePaneId: paneId } : item,
    ),
    nodes,
  );
  const activeLayerId = layer && !layer.detached ? layer.id : doc.activeLayerId;
  return { ...doc, nodes, layers, activeLayerId };
}

/**
 * Combine existing panes (possibly from different parent pipes) into one fresh
 * pipe inserted at `parentId` / `index`. Emptied non-root source pipes are
 * pruned; the grouped panes keep their own metadata and the layer focus stays
 * untouched (the host activates the desired pane as usual).
 */
function groupPanes(
  doc: LayoutDoc,
  paneIds: readonly PaneId[],
  template: Pipe,
  parentId: NodeId,
  index: number | undefined,
  bounds: CommandBounds,
  anchorPaneId?: PaneId,
  paneSizes?: Record<PaneId, Size>,
): LayoutDoc {
  const parent = getPipe(doc, parentId);
  if (!parent) return doc;
  const grouped = new Set<NodeId>(paneIds);
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  const remainingByParent = new Map<NodeId, NodeId[]>();
  const paneInfo = new Map<
    PaneId,
    { position: NodePosition; oldAxis: Axis; node: LayoutNode }
  >();
  for (const paneId of paneIds) {
    const position = findNodePosition(doc, paneId);
    const paneNode = doc.nodes[paneId];
    if (!position || !paneNode) return doc;
    const source = getPipe(doc, position.parentId);
    if (!source) return doc;
    paneInfo.set(paneId, { position, oldAxis: source.flowAxis, node: paneNode });
    const existing = remainingByParent.get(source.id) ?? source.children;
    remainingByParent.set(
      source.id,
      existing.filter((childId) => !grouped.has(childId)),
    );
  }
  const parentPosition = findNodePosition(doc, parentId);
  const parentRemaining = remainingByParent.get(parentId) ?? parent.children;
  const collapseParent = parentRemaining.length === 0 && parentPosition !== null;
  for (const [sourceId, children] of remainingByParent) {
    const source = getPipe(doc, sourceId);
    if (source) replacePipeChildren(nodes, sourceId, children);
  }
  const fresh: Pipe = sanitizePipe(
    { ...template, id: template.id, children: [...paneIds] },
    template.label ?? nextPipeLabel(nodes),
  );
  fresh.children = [...paneIds];

  // Grouped panes keep their own size token only when the new pipe flows on
  // the same axis as their previous parent; cross-axis tokens would otherwise
  // silently become heights/widths. Explicit paneSizes materialize resolved
  // implicit lengths from drag so same-axis grouping preserves old widths.
  for (const [paneId, info] of paneInfo) {
    const override = paneSizes?.[paneId];
    if (override !== undefined) {
      nodes[paneId] = { ...info.node, size: override } as LayoutNode;
      continue;
    }
    const normalized = clearSizeIfCrossAxis(info.node, info.oldAxis, fresh.flowAxis);
    if (normalized !== info.node) nodes[paneId] = normalized;
  }

  // New wrapper slot size along its parent's flow axis:
  // - collapse case: inherit the replaced parent pipe's size;
  // - normal case: inherit the anchor (target) pane's old size, or a grouped
  //   pane that was already a direct child of the target parent.
  let reference: { found: boolean; size?: Size | undefined } = { found: false };
  if (collapseParent) {
    reference = { found: true, size: parent.size };
  } else {
    let anchor = anchorPaneId ? paneInfo.get(anchorPaneId) : undefined;
    if (!anchor || anchor.position.parentId !== parentId) {
      anchor = paneIds
        .map((id) => paneInfo.get(id))
        .find((info) => info !== undefined && info.position.parentId === parentId);
    }
    if (anchor && anchor.position.parentId === parentId) {
      reference = { found: true, size: anchor.node.size };
    }
  }
  applySlotSize(fresh, reference, template);
  nodes[fresh.id] = fresh;
  const parentAfter = nodes[parentId];
  if (!parentAfter || parentAfter.kind !== "pipe") return doc;
  if (collapseParent && parentPosition) {
    // All children of a non-root target parent were grouped: replace that
    // empty wrapper slot with the fresh pipe (ungroup primitives).
    const grand = nodes[parentPosition.parentId];
    if (!grand || grand.kind !== "pipe") return doc;
    nodes[fresh.id] = fresh;
    const grandChildren = [...grand.children];
    const grandIndex = grandChildren.indexOf(parentId);
    if (grandIndex >= 0) {
      grandChildren[grandIndex] = fresh.id;
    } else if (grandChildren[parentPosition.index] === parentId) {
      grandChildren[parentPosition.index] = fresh.id;
    } else {
      const at = clampIndex(parentPosition.index, grandChildren.length);
      grandChildren.splice(at, 0, fresh.id);
    }
    replacePipeChildren(nodes, parentPosition.parentId, grandChildren);
    delete nodes[parentId];
    forgetWorkingNode(nodes, parentId);
  } else {
    const at = clampIndex(index, parentAfter.children.length);
    replacePipeChildren(nodes, parentId, withInserted(parentAfter.children, at, fresh.id));
  }
  const touched = [...remainingByParent.keys()].filter((sourceId) => sourceId !== parentId);
  normalizeTouchedPipes(nodes, touched, doc, bounds);
  // Grouped panes may come from other layers; keep valid focus untouched but
  // repair any layer whose activePaneId was moved out of its subtree.
  return { ...doc, nodes, layers: repairLayerFocus(doc.layers, nodes) };
}

function focusPane(doc: LayoutDoc, paneId: PaneId): LayoutDoc {
  const layer = layerOfNode(doc, paneId);
  if (!layer) return doc;
  // A hidden, detached or pointer-through layer keeps its own activePaneId,
  // but the document-level activeLayerId must stay on an interactive live
  // layer and never implicitly reveal/focus that layer.
  const nextActiveLayerId = isLayerInteractive(layer)
    ? layer.id
    : interactiveActiveLayerId(doc.layers, doc.activeLayerId);
  if (layer.activePaneId === paneId && doc.activeLayerId === nextActiveLayerId) return doc;
  const layers = doc.layers.map((item) =>
    item.id === layer.id && item.activePaneId !== paneId ? { ...item, activePaneId: paneId } : item,
  );
  return { ...doc, layers, activeLayerId: nextActiveLayerId };
}

function setNodeSize(doc: LayoutDoc, nodeId: NodeId, size: Size | null): LayoutDoc {
  const node = doc.nodes[nodeId];
  if (!node || node.size === size) return doc;
  if (size === null) {
    if (node.size === undefined) return doc;
    const next = { ...node } as LayoutNode;
    delete next.size;
    return { ...doc, nodes: { ...doc.nodes, [nodeId]: next } };
  }
  const next = { ...node, size } as LayoutNode;
  return { ...doc, nodes: { ...doc.nodes, [nodeId]: next } };
}

function setNodeCrossSize(doc: LayoutDoc, nodeId: NodeId, crossSize: number): LayoutDoc {
  const node = doc.nodes[nodeId];
  if (!node || node.crossSize === crossSize) return doc;
  const next = { ...node, crossSize } as LayoutNode;
  return { ...doc, nodes: { ...doc.nodes, [nodeId]: next } };
}

function setPaneCloseable(doc: LayoutDoc, paneId: PaneId, closeable: boolean): LayoutDoc {
  const pane = getPane(doc, paneId);
  if (!pane) return doc;
  if (closeable) {
    if (pane.closeable === undefined) return doc;
    const next: Pane = { ...pane };
    delete next.closeable;
    return { ...doc, nodes: { ...doc.nodes, [paneId]: next } };
  }
  if (pane.closeable === false) return doc;
  const next: Pane = { ...pane, closeable: false };
  return { ...doc, nodes: { ...doc.nodes, [paneId]: next } };
}

function setPipeTrait(doc: LayoutDoc, pipeId: PipeId, patch: PipeTraitPatch): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if ("inherit" in patch) {
    const trait = patch.trait;
    if (pipe[trait] === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next[trait];
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  const trait = patch.trait;
  const value = patch.value;
  const next: Pipe = { ...pipe };
  switch (trait) {
    case "label": {
      if (value === null || value === "") {
        const others: Record<NodeId, LayoutNode> = { ...doc.nodes };
        delete others[pipeId];
        const isRoot = doc.layers.some((layer) => layer.rootId === pipeId);
        next.label = isRoot ? nextRootPipeLabel(others) : nextPipeLabel(others);
      } else if (typeof value === "string") {
        next.label = value;
      }
      break;
    }
    case "color":
      if (value === null) delete next.color;
      else if (typeof value === "string") next.color = value;
      break;
    case "ungroupable":
      if (value === null || value === true) delete next.ungroupable;
      else if (value === false) next.ungroupable = false;
      break;
    case "floatable":
      if (value === null || value === true) delete next.floatable;
      else if (value === false) next.floatable = false;
      break;
    case "popoutable":
      if (value === null || value === true) delete next.popoutable;
      else if (value === false) next.popoutable = false;
      break;
    case "flow": {
      const flow = value as "scroll" | "tabs" | null;
      if (flow === null) {
        if (pipe.flow === null) return doc;
      } else if (resolvePipeTraits(doc, pipeId).flow === flow) {
        return doc;
      }
      next.flow = flow;
      break;
    }
    case "gap": {
      const gap = value as GapValue | null;
      if (gap !== null && !isGapValue(gap)) return doc;
      if (gap === null) {
        if (pipe.gap === null) return doc;
      } else if (resolvePipeTraits(doc, pipeId).gap === gap) {
        return doc;
      }
      next.gap = gap;
      break;
    }
    case "stripPosition": {
      const position = value as StripPosition | null;
      if (position === null) {
        if (pipe.stripPosition === null) return doc;
      } else if (resolvePipeTraits(doc, pipeId).stripPosition === position) {
        return doc;
      }
      next.stripPosition = position;
      break;
    }
    case "maxLength": {
      const maxLength = value as MaxLength | null;
      if (resolvePipeTraits(doc, pipeId).maxLength === maxLength) return doc;
      next.maxLength = maxLength;
      break;
    }
    case "defaultLength": {
      const defaultLength = value as DefaultLength | null;
      const target = defaultLength ?? DEFAULT_DEFAULT_LENGTH;
      if (resolvePipeTraits(doc, pipeId).defaultLength === target && pipe.defaultLength !== null) {
        return doc;
      }
      if (pipe.defaultLength === defaultLength) return doc;
      next.defaultLength = defaultLength;
      break;
    }
    case "minLength": {
      const minLength = value as MinLength | null;
      if (pipe.minLength === minLength) return doc;
      next.minLength = minLength;
      break;
    }
    case "newPaneType": {
      const newPaneType = value as string | null;
      if (newPaneType === null) {
        if (pipe.newPaneType === null) return doc;
      } else {
        const target = newPaneType ?? DEFAULT_NEW_PANE_TYPE;
        if (resolvePipeTraits(doc, pipeId).newPaneType === target) return doc;
      }
      next.newPaneType = newPaneType;
      break;
    }
    case "autoCloseEmpty": {
      const autoCloseEmpty = value as boolean | null;
      if (autoCloseEmpty === null) {
        if (pipe.autoCloseEmpty === null) return doc;
      } else {
        if (typeof autoCloseEmpty !== "boolean") return doc;
        if (resolvePipeTraits(doc, pipeId).autoCloseEmpty === autoCloseEmpty) return doc;
      }
      next.autoCloseEmpty = autoCloseEmpty;
      break;
    }
    case "resizeMode": {
      const resizeMode = value as ResizeMode | null;
      if (resizeMode === null) {
        if (pipe.resizeMode === null) return doc;
      } else {
        if (resizeMode !== "push" && resizeMode !== "split") return doc;
        if (resolvePipeTraits(doc, pipeId).resizeMode === resizeMode) return doc;
      }
      next.resizeMode = resizeMode;
      break;
    }
    case "titleDoubleClick": {
      const titleDoubleClick = value as TitleDoubleClickAction | null;
      if (titleDoubleClick === null) {
        if (pipe.titleDoubleClick === null) return doc;
      } else {
        if (
          titleDoubleClick !== "niri" &&
          titleDoubleClick !== "web" &&
          titleDoubleClick !== "screen"
        ) {
          return doc;
        }
        if (resolvePipeTraits(doc, pipeId).titleDoubleClick === titleDoubleClick) return doc;
      }
      next.titleDoubleClick = titleDoubleClick;
      break;
    }
    case "singleTabsBar": {
      const singleTabsBar = value as boolean | null;
      if (singleTabsBar === null) {
        if (pipe.singleTabsBar === null) return doc;
      } else {
        if (typeof singleTabsBar !== "boolean") return doc;
        if (resolvePipeTraits(doc, pipeId).singleTabsBar === singleTabsBar) return doc;
      }
      next.singleTabsBar = singleTabsBar;
      break;
    }
    case "doubleClickInterval": {
      const interval = value as number | null;
      if (interval === null) {
        if (pipe.doubleClickInterval === null) return doc;
      } else {
        if (typeof interval !== "number" || !Number.isFinite(interval) || interval <= 0) {
          return doc;
        }
        if (resolvePipeTraits(doc, pipeId).doubleClickInterval === interval) return doc;
      }
      next.doubleClickInterval = interval;
      break;
    }
    case "longPressDuration": {
      const duration = value as number | null;
      if (duration === null) {
        if (pipe.longPressDuration === null) return doc;
      } else {
        if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
          return doc;
        }
        if (resolvePipeTraits(doc, pipeId).longPressDuration === duration) return doc;
      }
      next.longPressDuration = duration;
      break;
    }
    case "dragOutPopout": {
      const popout = value as DragOutPopoutAction | null;
      if (popout === null) {
        if (pipe.dragOutPopout === null) return doc;
      } else {
        if (!isDragOutPopoutAction(popout)) return doc;
        if (resolvePipeTraits(doc, pipeId).dragOutPopout === popout) return doc;
      }
      next.dragOutPopout = popout;
      break;
    }
    case "dragBackend": {
      const mode = value as DocDragBackend | null;
      if (mode === null) {
        if (pipe.dragBackend === null) return doc;
      } else {
        if (!isDocDragBackend(mode)) return doc;
        if (resolvePipeTraits(doc, pipeId).dragBackend === mode) return doc;
      }
      next.dragBackend = mode;
      break;
    }
    case "inputPriority": {
      const priority = value as InputPriority | null;
      if (priority === null) {
        if (pipe.inputPriority === null) return doc;
      } else {
        if (!isInputPriority(priority)) return doc;
        if (sameInputPriority(resolvePipeTraits(doc, pipeId).inputPriority, priority)) return doc;
      }
      next.inputPriority =
        priority === null
          ? null
          : {
              shortcuts: [...priority.shortcuts],
              gestures: [...priority.gestures],
            };
      break;
    }
  }
  if (
    (pipe.label ?? null) === (next.label ?? null) &&
    (pipe.color ?? null) === (next.color ?? null) &&
    pipe.ungroupable === next.ungroupable &&
    pipe.floatable === next.floatable &&
    pipe.popoutable === next.popoutable &&
    pipe.flow === next.flow &&
    pipe.gap === next.gap &&
    pipe.stripPosition === next.stripPosition &&
    pipe.maxLength === next.maxLength &&
    pipe.defaultLength === next.defaultLength &&
    pipe.minLength === next.minLength &&
    pipe.newPaneType === next.newPaneType &&
    pipe.autoCloseEmpty === next.autoCloseEmpty &&
    pipe.resizeMode === next.resizeMode &&
    pipe.titleDoubleClick === next.titleDoubleClick &&
    pipe.singleTabsBar === next.singleTabsBar &&
    pipe.doubleClickInterval === next.doubleClickInterval &&
    pipe.longPressDuration === next.longPressDuration &&
    pipe.dragOutPopout === next.dragOutPopout &&
    pipe.dragBackend === next.dragBackend &&
    sameOptionalInputPriority(pipe.inputPriority, next.inputPriority)
  ) {
    return doc;
  }
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function sameOptionalInputPriority(
  a: InputPriority | null | undefined,
  b: InputPriority | null | undefined,
): boolean {
  if (a === undefined || a === null || b === undefined || b === null) {
    return (a ?? null) === (b ?? null);
  }
  return sameInputPriority(a, b);
}

function setPipeFlowAxis(doc: LayoutDoc, pipeId: PipeId, flowAxis: Axis): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (pipe.flowAxis === flowAxis) return doc;
  const oldAxis = pipe.flowAxis;
  const nodes: Record<NodeId, LayoutNode> = {
    ...doc.nodes,
    [pipeId]: { ...pipe, flowAxis },
  };
  for (const childId of pipe.children) {
    const child = doc.nodes[childId];
    if (!child) continue;
    if (child.size === undefined && child.crossSize === undefined) continue;
    nodes[childId] = clearSizeIfCrossAxis(child, oldAxis, flowAxis);
  }
  return { ...doc, nodes };
}

function setInheritedTraitValue(
  doc: LayoutDoc,
  pipeId: PipeId | undefined,
  patch: Extract<PipeTraitPatch, { value: unknown }>,
  isDefault: boolean,
): LayoutDoc {
  const targetId = pipeId ?? activeRootPipeId(doc);
  if (!targetId) return doc;
  const pipe = getPipe(doc, targetId);
  if (!pipe) return doc;
  if (isDefault) {
    const trait = patch.trait as keyof Pipe;
    if (pipe[trait] === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next[trait];
    return { ...doc, nodes: { ...doc.nodes, [targetId]: next } };
  }
  return setPipeTrait(doc, targetId, patch);
}

function setResizeMode(doc: LayoutDoc, mode: ResizeMode, pipeId?: PipeId): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "resizeMode", value: mode },
    mode === DEFAULT_RESIZE_MODE,
  );
}

function setTitleDoubleClick(
  doc: LayoutDoc,
  mode: TitleDoubleClickAction,
  pipeId?: PipeId,
): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "titleDoubleClick", value: mode },
    mode === DEFAULT_TITLE_DOUBLE_CLICK,
  );
}

function setDragOutPopout(
  doc: LayoutDoc,
  popout: DragOutPopoutAction,
  pipeId?: PipeId,
): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "dragOutPopout", value: popout },
    popout === DEFAULT_DRAG_OUT_POPOUT,
  );
}

function setDragBackend(doc: LayoutDoc, mode: DocDragBackend, pipeId?: PipeId): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "dragBackend", value: mode },
    mode === DEFAULT_DRAG_BACKEND,
  );
}

function setInputPriority(
  doc: LayoutDoc,
  inputPriority: InputPriority,
  pipeId?: PipeId,
): LayoutDoc {
  if (!isInputPriority(inputPriority)) return doc;
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "inputPriority", value: inputPriority },
    sameInputPriority(inputPriority, DEFAULT_INPUT_PRIORITY),
  );
}

function setUiPreferences(doc: LayoutDoc, patch: Partial<UiPreferences>): LayoutDoc {
  const current = resolveUiPreferences(doc);
  const existing = doc.ui;
  const nextUi: UiPreferences = {};
  let changed = false;
  for (const key of UI_PREFERENCE_KEYS) {
    const hasPatch = Object.prototype.hasOwnProperty.call(patch, key);
    const stored = existing?.[key];
    let finalValue: unknown = stored;
    if (hasPatch) {
      const patchValue = patch[key];
      if (patchValue !== current[key]) {
        finalValue =
          patchValue === DEFAULT_UI_PREFERENCES[key as keyof typeof DEFAULT_UI_PREFERENCES]
            ? undefined
            : patchValue;
      }
    }
    if (finalValue !== stored) changed = true;
    if (finalValue !== undefined) {
      (nextUi as Record<string, unknown>)[key] = finalValue;
    }
  }
  if (!changed) return doc;
  if (Object.keys(nextUi).length === 0) {
    if (doc.ui === undefined) return doc;
    const next = { ...doc };
    delete next.ui;
    return next;
  }
  return { ...doc, ui: nextUi };
}

function setSingleTabsBar(doc: LayoutDoc, enabled: boolean, pipeId?: PipeId): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: "singleTabsBar", value: enabled },
    enabled === DEFAULT_SINGLE_TABS_BAR,
  );
}

function setDurationGlobal(
  doc: LayoutDoc,
  key: "doubleClickInterval" | "longPressDuration",
  value: number,
  fallback: number,
  pipeId?: PipeId,
): LayoutDoc {
  return setInheritedTraitValue(
    doc,
    pipeId,
    { trait: key, value },
    value === fallback,
  );
}

function insertPipe(
  doc: LayoutDoc,
  pipe: Pipe,
  parentId: NodeId,
  index: number | undefined,
  panes: Pane[],
): LayoutDoc {
  const parent = getPipe(doc, parentId);
  if (!parent) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const pane of panes) nodes[pane.id] = sanitizePane(pane);
  const children = pipe.children.filter((id) => Boolean(nodes[id]));
  const next: Pipe = sanitizePipe({ ...pipe, children }, pipe.label ?? nextPipeLabel(nodes));
  nodes[next.id] = next;
  const at = clampIndex(index, parent.children.length);
  replacePipeChildren(nodes, parentId, withInserted(parent.children, at, next.id));
  const layer = layerOfNode(doc, parentId);
  const layers = layer
    ? doc.layers.map((item) =>
        item.id === layer.id && !item.activePaneId
          ? { ...item, activePaneId: firstPaneInNodes(nodes, next.id) }
          : item,
      )
    : doc.layers;
  return { ...doc, nodes, layers };
}

function insertBranch(
  doc: LayoutDoc,
  command: Extract<LayoutCommand, { type: "insert-branch" }>,
): LayoutDoc {
  const parent = getPipe(doc, command.parentId);
  if (!parent) return doc;
  if (
    !Number.isInteger(command.index) ||
    command.index < 0 ||
    command.index > parent.children.length
  ) {
    return doc;
  }
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const [id, node] of Object.entries(command.nodes)) {
    nodes[id] =
      node.kind === "pipe"
        ? sanitizePipeRecord(node as unknown as Record<string, unknown>, id)
        : node.kind === "stack"
          ? sanitizeStackRecord(node as unknown as Record<string, unknown>, id)
          : sanitizePaneRecord(node as unknown as Record<string, unknown>, id);
  }
  replacePipeChildren(
    nodes,
    parent.id,
    withInserted(parent.children, command.index, command.rootId),
  );
  const layer = layerOfNode(doc, parent.id);
  if (!layer) return { ...doc, nodes };
  const layers = doc.layers.map((item) =>
    item.id === layer.id && !item.activePaneId
      ? { ...item, activePaneId: firstPaneInNodes(nodes, command.rootId) }
      : item,
  );
  return { ...doc, nodes, layers };
}

function removePipe(doc: LayoutDoc, pipeId: PipeId, bounds: CommandBounds): LayoutDoc {
  const position = findNodePosition(doc, pipeId);
  const parent = position ? getPipe(doc, position.parentId) : null;
  if (!parent) return doc;
  const removedIds = new Set(collectSubtreeIds(doc.nodes, pipeId));
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of removedIds) delete nodes[id];
  const children = parent.children.filter((id) => id !== pipeId);
  replacePipeChildren(nodes, parent.id, children);
  normalizeTouchedPipes(nodes, [parent.id], doc, bounds);
  const layers = repairLayerFocus(doc.layers, nodes);
  return { ...doc, nodes, layers };
}

/**
 * Dissolve a non-root pipe: its children take its slot in the parent pipe (same
 * order, keeping their own metadata). The dissolved pipe node is removed.
 */
function dissolvePipe(doc: LayoutDoc, pipeId: PipeId, bounds: CommandBounds): LayoutDoc {
  const position = findNodePosition(doc, pipeId);
  const parent = position ? getPipe(doc, position.parentId) : null;
  const pipe = getPipe(doc, pipeId);
  if (!position || !parent || !pipe) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  const children = pipe.children.filter((childId) => Boolean(nodes[childId]));
  promotePipeIntoParent(nodes, pipeId, children);
  if (children.length === 0) normalizeTouchedPipes(nodes, [parent.id], doc, bounds);
  return { ...doc, nodes };
}

function movePipe(
  doc: LayoutDoc,
  pipeId: PipeId,
  parentId: NodeId,
  index: number | undefined,
  bounds: CommandBounds,
  keepSourcePipe = false,
): LayoutDoc {
  const position = findNodePosition(doc, pipeId);
  const target = getPipe(doc, parentId);
  const source = position ? getPipe(doc, position.parentId) : null;
  if (!position || !target || !source) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  const stripped = source.children.filter((id) => id !== pipeId);
  replacePipeChildren(nodes, source.id, stripped);
  if (source.id === parentId) {
    const at = clampIndex(index, stripped.length);
    if (at === position.index) return doc;
    replacePipeChildren(nodes, source.id, withInserted(stripped, at, pipeId));
  } else {
    const parentAfter = nodes[parentId];
    if (!parentAfter || parentAfter.kind !== "pipe") return doc;
    const moved = nodes[pipeId];
    if (moved && source.flowAxis !== parentAfter.flowAxis) {
      nodes[pipeId] = clearSizeIfCrossAxis(moved, source.flowAxis, parentAfter.flowAxis);
    }
    const at = clampIndex(index, parentAfter.children.length);
    replacePipeChildren(nodes, parentId, withInserted(parentAfter.children, at, pipeId));
    if (!keepSourcePipe) normalizeTouchedPipes(nodes, [source.id], doc, bounds);
  }
  const layers = repairLayerFocus(doc.layers, nodes);
  return { ...doc, nodes, layers };
}

function insertLayer(
  doc: LayoutDoc,
  layer: Layer,
  incoming: Record<NodeId, LayoutNode>,
  index?: number,
): LayoutDoc {
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const [, node] of Object.entries(incoming)) {
    const fallback =
      node.kind === "pipe"
        ? node.id === layer.rootId
          ? nextRootPipeLabel(nodes)
          : nextPipeLabel(nodes)
        : undefined;
    nodes[node.id] = sanitizeNode(node, fallback);
  }
  const activePane =
    layer.activePaneId !== null && collectSubtreeIds(nodes, layer.rootId).includes(layer.activePaneId)
      ? layer.activePaneId
      : firstPaneInNodes(nodes, layer.rootId);
  const nextLayer = sanitizeLayerAttributes(
    { id: layer.id, rootId: layer.rootId, activePaneId: activePane },
    layer as unknown as Record<string, unknown>,
  );
  const at = index === undefined ? doc.layers.length : Math.max(0, Math.min(Math.trunc(index), doc.layers.length));
  const layers = [...doc.layers.slice(0, at), nextLayer, ...doc.layers.slice(at)];
  const activeLayerId = isLayerInteractive(nextLayer)
    ? nextLayer.id
    : interactiveActiveLayerId(layers, doc.activeLayerId);
  return { ...doc, nodes, layers, activeLayerId };
}

function removeLayer(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer || doc.layers.length <= 1) return doc;
  const removed = new Set(layerNodeIds(doc, layerId));
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of removed) delete nodes[id];
  const layers = doc.layers.filter((item) => item.id !== layerId);
  if (!layers.some(isLayerInteractive)) return doc;
  const preferred = doc.activeLayerId === layerId ? "" : doc.activeLayerId;
  const activeLayerId = interactiveActiveLayerId(layers, preferred);
  return { ...doc, nodes, layers, activeLayerId };
}

function moveLayer(doc: LayoutDoc, layerId: LayerId, index: number): LayoutDoc {
  const from = doc.layers.findIndex((layer) => layer.id === layerId);
  if (from === -1) return doc;
  const stripped = doc.layers.filter((layer) => layer.id !== layerId);
  const at = clampIndex(index, stripped.length);
  if (at === from) return doc;
  const layers = withInserted(stripped, at, doc.layers[from]!);
  return { ...doc, layers };
}

function focusLayer(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  if (doc.activeLayerId === layerId) return doc;
  const layer = getLayer(doc, layerId);
  if (!layer || !isLayerInteractive(layer)) return doc;
  return { ...doc, activeLayerId: layerId };
}

function setLayerVisible(doc: LayoutDoc, layerId: LayerId, visible: boolean): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  const currentlyVisible = layer.visible !== false;
  if (currentlyVisible === visible) return doc;
  const layers = doc.layers.map((item) => {
    if (item.id !== layerId) return item;
    const next: Layer = { ...item };
    if (visible) delete next.visible;
    else next.visible = false;
    return next;
  });
  if (!layers.some(isLayerInteractive)) return doc;
  const activeLayerId = interactiveActiveLayerId(layers, doc.activeLayerId);
  return { ...doc, layers, activeLayerId };
}

function setLayerDetached(doc: LayoutDoc, layerId: LayerId, detached: boolean): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  if ((layer.detached ?? false) === detached) return doc;
  const layers = doc.layers.map((item) => {
    if (item.id !== layerId) return item;
    const next: Layer = { ...item };
    if (detached) next.detached = true;
    else delete next.detached;
    return next;
  });
  if (!layers.some(isLayerInteractive)) return doc;
  const activeLayerId = interactiveActiveLayerId(layers, doc.activeLayerId);
  return { ...doc, layers, activeLayerId };
}

function setLayerName(doc: LayoutDoc, layerId: LayerId, name: string | null): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  const target = name === null ? undefined : name.trim() || undefined;
  if (layer.name === target) return doc;
  const next: Layer = { ...layer };
  if (target === undefined) delete next.name;
  else next.name = target;
  return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
}

function setLayerOpacity(doc: LayoutDoc, layerId: LayerId, opacity: number | null): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  const target = opacity === null || opacity === 1 ? undefined : opacity;
  if (target === undefined) {
    if (layer.opacity === undefined) return doc;
    const next: Layer = { ...layer };
    delete next.opacity;
    return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
  }
  if (layer.opacity === target) return doc;
  const next: Layer = { ...layer, opacity: target };
  return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
}

function setLayerPointerEvents(
  doc: LayoutDoc,
  layerId: LayerId,
  pointerEvents: LayerPointerEvents,
): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  if (pointerEvents === "auto") {
    if (layer.pointerEvents === undefined) return doc;
    const next: Layer = { ...layer };
    delete next.pointerEvents;
    return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
  }
  if (layer.pointerEvents === "none") return doc;
  const next: Layer = { ...layer, pointerEvents: "none" };
  return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
}

function sameLayerWindow(
  a: LayerWindow | undefined,
  b: LayerWindow | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.width === b.width && a.height === b.height && a.state === b.state;
}

function replaceLayer(doc: LayoutDoc, layerId: LayerId, next: Layer): LayoutDoc {
  const layers = doc.layers.map((item) => (item.id === layerId ? next : item));
  const activeLayerId = interactiveActiveLayerId(layers, doc.activeLayerId);
  return { ...doc, layers, activeLayerId };
}

function setLayerWindow(
  doc: LayoutDoc,
  layerId: LayerId,
  window: LayerWindow | null,
): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  if (window === null) {
    if (layer.window === undefined) return doc;
    const next: Layer = { ...layer };
    delete next.window;
    return replaceLayer(doc, layerId, next);
  }
  const normalized: LayerWindow =
    window.state === undefined
      ? { width: window.width, height: window.height }
      : { width: window.width, height: window.height, state: window.state };
  if (sameLayerWindow(layer.window, normalized)) return doc;
  return replaceLayer(doc, layerId, { ...layer, window: normalized });
}

function setLayerWindowState(
  doc: LayoutDoc,
  layerId: LayerId,
  state: "normal" | "minimized" | "maximized",
): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer || !isLayerWindow(layer.window)) return doc;
  const normalized: LayerWindow =
    state === "normal"
      ? { width: layer.window.width, height: layer.window.height }
      : { width: layer.window.width, height: layer.window.height, state };
  if (sameLayerWindow(layer.window, normalized)) return doc;
  return replaceLayer(doc, layerId, { ...layer, window: normalized });
}

function setLayerWorld(
  doc: LayoutDoc,
  layerId: LayerId,
  world: LayerWorld | null,
): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  const target =
    world === null || (world.x === 0 && world.y === 0) ? undefined : { x: world.x, y: world.y };
  if (target === undefined) {
    if (layer.world === undefined) return doc;
    const next: Layer = { ...layer };
    delete next.world;
    return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
  }
  if (layer.world && layer.world.x === target.x && layer.world.y === target.y) return doc;
  const next: Layer = { ...layer, world: target };
  return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
}

function setLayerFollow(doc: LayoutDoc, layerId: LayerId, follow: boolean): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  if (resolveLayerFollow(layer) === follow) return doc;
  const next: Layer = { ...layer };
  if (follow) delete next.follow;
  else next.follow = false;
  return { ...doc, layers: doc.layers.map((item) => (item.id === layerId ? next : item)) };
}

// --- stack & layer-group reducers -----------------------------------------

function validateIncomingSubtree(
  rawNodes: Record<NodeId, unknown>,
  rootId: NodeId,
  prefix: string,
): string | null {
  if (!Object.prototype.hasOwnProperty.call(rawNodes, rootId)) {
    return `${prefix}: unknown root node ${rootId}`;
  }
  const parents = new Map<NodeId, NodeId>();
  const claim = (parentId: NodeId, childId: NodeId): string | null => {
    if (!Object.prototype.hasOwnProperty.call(rawNodes, childId)) {
      return `${prefix}: unknown node ${childId}`;
    }
    const existing = parents.get(childId);
    if (existing !== undefined) {
      return `${prefix}: duplicate or cyclic reference to ${childId}`;
    }
    parents.set(childId, parentId);
    return null;
  };
  for (const [key, raw] of Object.entries(rawNodes)) {
    if (!isPlainObject(raw)) return `${prefix}: nodes.${key} must be an object`;
    if (raw.id !== key) return `${prefix}: nodes.${key} id mismatch`;
    if (raw.kind === "pane") {
      if (raw.stackId !== undefined) {
        if (typeof raw.stackId !== "string" || raw.stackId.length === 0) {
          return `${prefix}: nodes.${key}.stackId must be a non-empty string`;
        }
        const target = rawNodes[raw.stackId];
        if (!isPlainObject(target) || target.kind !== "stack") {
          return `${prefix}: nodes.${key}.stackId must reference an incoming stack`;
        }
        const err = claim(key, raw.stackId);
        if (err) return err;
      }
    } else if (raw.kind === "pipe") {
      if (raw.flowAxis !== "x" && raw.flowAxis !== "y") {
        return `${prefix}: nodes.${key}.flowAxis must be "x" | "y"`;
      }
      if (!Array.isArray(raw.children)) {
        return `${prefix}: nodes.${key}.children must be an array`;
      }
      const seen = new Set<string>();
      for (const childId of raw.children) {
        if (typeof childId !== "string" || childId.length === 0) {
          return `${prefix}: nodes.${key}.children must contain non-empty strings`;
        }
        if (seen.has(childId)) return `${prefix}: duplicate child ${childId}`;
        seen.add(childId);
        const err = claim(key, childId);
        if (err) return err;
      }
    } else if (raw.kind === "stack") {
      const errors: string[] = [];
      validateStackNodeRecord(raw, `nodes.${key}`, errors, { nodes: rawNodes });
      if (errors.length > 0) return `${prefix}: ${errors[0]}`;
      for (const item of raw.items as StackItem[]) {
        const err = claim(key, item.nodeId);
        if (err) return err;
      }
    } else {
      return `${prefix}: nodes.${key}.kind must be pane | pipe | stack`;
    }
  }
  if (parents.has(rootId)) return `${prefix}: cycle at root ${rootId}`;
  const visited = new Set<NodeId>();
  const stack: NodeId[] = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) return `${prefix}: cycle at ${id}`;
    visited.add(id);
    const raw = rawNodes[id] as Record<string, unknown>;
    if (raw.kind === "pipe") {
      for (const childId of raw.children as string[]) stack.push(childId);
    } else if (raw.kind === "stack") {
      for (const item of raw.items as StackItem[]) stack.push(item.nodeId);
    } else if (raw.kind === "pane" && typeof raw.stackId === "string") {
      stack.push(raw.stackId);
    }
  }
  if (visited.size !== Object.keys(rawNodes).length) {
    for (const key of Object.keys(rawNodes)) {
      if (!visited.has(key)) return `${prefix}: node ${key} is not reachable from ${rootId}`;
    }
  }
  return null;
}

function groupLayers(
  doc: LayoutDoc,
  command: Extract<LayoutCommand, { type: "group-layers" }>,
): LayoutDoc {
  const groupedSet = new Set<LayerId>(command.layerIds);
  const groupedLayers: Layer[] = [];
  let topmostOriginalIndex = -1;
  for (let index = 0; index < doc.layers.length; index += 1) {
    const layer = doc.layers[index]!;
    if (groupedSet.has(layer.id)) {
      groupedLayers.push(layer);
      topmostOriginalIndex = index;
    }
  }
  if (groupedLayers.length === 0) return doc;

  const insertAt = doc.layers
    .slice(0, topmostOriginalIndex)
    .filter((layer) => !groupedSet.has(layer.id)).length;

  const items: StackItem[] = [];
  for (const layer of groupedLayers) {
    const item = sanitizeStackItemRecord({
      id: layer.id,
      nodeId: layer.rootId,
      ...(layer.name !== undefined ? { name: layer.name } : {}),
      ...(layer.visible !== undefined ? { visible: layer.visible } : {}),
      ...(layer.opacity !== undefined ? { opacity: layer.opacity } : {}),
      ...(layer.pointerEvents !== undefined ? { pointerEvents: layer.pointerEvents } : {}),
      ...(layer.follow !== undefined ? { follow: layer.follow } : {}),
      ...(layer.world !== undefined ? { world: layer.world } : {}),
      ...(layer.window !== undefined ? { window: layer.window } : {}),
    });
    if (item) items.push(item);
  }

  let activeItemId: LayerId | undefined;
  if (groupedSet.has(doc.activeLayerId)) {
    activeItemId = doc.activeLayerId;
  } else {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      if (isStackItemInteractive(items[index]!)) {
        activeItemId = items[index]!.id;
        break;
      }
    }
    if (!activeItemId) {
      for (let index = items.length - 1; index >= 0; index -= 1) {
        if (isStackItemVisible(items[index]!)) {
          activeItemId = items[index]!.id;
          break;
        }
      }
    }
    if (!activeItemId) activeItemId = items.at(-1)?.id;
  }

  const stackNode: StackNode = sanitizeStackRecord(
    {
      kind: "stack",
      id: command.stackId,
      ...(command.name !== undefined ? { label: command.name.trim() } : {}),
      items,
      ...(activeItemId !== undefined ? { activeItemId } : {}),
    },
    command.stackId,
  );

  const nodes: Record<NodeId, LayoutNode> = {
    ...doc.nodes,
    [stackNode.id]: stackNode,
  };

  let activePaneId: PaneId | null = null;
  if (groupedSet.has(doc.activeLayerId)) {
    const activeGrouped = groupedLayers.find((layer) => layer.id === doc.activeLayerId);
    if (activeGrouped?.activePaneId && doc.nodes[activeGrouped.activePaneId]?.kind === "pane") {
      activePaneId = activeGrouped.activePaneId;
    }
  }
  if (activePaneId === null) {
    for (let index = groupedLayers.length - 1; index >= 0; index -= 1) {
      const candidate = groupedLayers[index]!;
      if (candidate.activePaneId && doc.nodes[candidate.activePaneId]?.kind === "pane") {
        activePaneId = candidate.activePaneId;
        break;
      }
      const first = firstPaneInNodes(nodes, candidate.rootId);
      if (first !== null) {
        activePaneId = first;
        break;
      }
    }
  }

  const groupLayer = sanitizeLayerAttributes(
    { id: command.groupLayerId, rootId: stackNode.id, activePaneId },
    command.name !== undefined ? { name: command.name } : {},
  );

  const remaining = doc.layers.filter((layer) => !groupedSet.has(layer.id));
  const layers = withInserted(remaining, insertAt, groupLayer);
  const preferredActive = groupedSet.has(doc.activeLayerId)
    ? groupLayer.id
    : doc.activeLayerId;
  const activeLayerId = interactiveActiveLayerId(layers, preferredActive);

  return { ...doc, nodes, layers, activeLayerId };
}

function ungroupLayers(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  const groupIndex = doc.layers.findIndex((layer) => layer.id === layerId);
  if (groupIndex === -1) return doc;
  const groupLayer = doc.layers[groupIndex]!;
  const stack = getStack(doc, groupLayer.rootId);
  if (!stack) return doc;

  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  delete nodes[stack.id];

  const groupWorld = resolveLayerWorld(groupLayer);
  const groupOpacity = resolveLayerOpacity(groupLayer);

  const promoted: Layer[] = stack.items.map((item) => {
    const itemWorld = resolveStackItemWorld(item);
    const composedWorld: LayerWorld = {
      x: groupWorld.x + itemWorld.x,
      y: groupWorld.y + itemWorld.y,
    };
    const composedOpacity = Math.max(
      0,
      Math.min(1, groupOpacity * resolveStackItemOpacity(item)),
    );
    const subtreePanes = collectSubtreePaneIds(nodes, item.nodeId);
    const activePane =
      groupLayer.activePaneId !== null && subtreePanes.includes(groupLayer.activePaneId)
        ? groupLayer.activePaneId
        : firstPaneInNodes(nodes, item.nodeId);
    return sanitizeLayerAttributes(
      { id: item.id, rootId: item.nodeId, activePaneId: activePane },
      {
        ...(item.name !== undefined ? { name: item.name } : {}),
        ...(item.visible !== undefined ? { visible: item.visible } : {}),
        opacity: composedOpacity,
        ...(item.pointerEvents !== undefined ? { pointerEvents: item.pointerEvents } : {}),
        ...(item.follow !== undefined ? { follow: item.follow } : {}),
        world: composedWorld,
        ...(item.window !== undefined ? { window: item.window } : {}),
      },
    );
  });

  const layers = [
    ...doc.layers.slice(0, groupIndex),
    ...promoted,
    ...doc.layers.slice(groupIndex + 1),
  ];
  if (layers.length === 0 || !layers.some(isLayerInteractive)) return doc;

  let preferredActive = doc.activeLayerId;
  if (doc.activeLayerId === groupLayer.id) {
    preferredActive =
      typeof stack.activeItemId === "string" &&
      promoted.some((entry) => entry.id === stack.activeItemId && isLayerInteractive(entry))
        ? stack.activeItemId
        : (promoted.filter(isLayerInteractive).at(-1)?.id ?? "");
  }
  const activeLayerId = interactiveActiveLayerId(layers, preferredActive);
  return { ...doc, nodes, layers, activeLayerId };
}

function insertStack(
  doc: LayoutDoc,
  command: Extract<LayoutCommand, { type: "insert-stack" }>,
): LayoutDoc {
  const parent = getNode(doc, command.parentId);
  if (!parent || (parent.kind !== "pipe" && parent.kind !== "pane")) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  if (command.nodes) {
    for (const [id, node] of Object.entries(command.nodes)) {
      const fallback = node.kind === "pipe" ? nextPipeLabel(nodes) : undefined;
      nodes[id] = sanitizeNode(node, fallback);
    }
  }
  const stack = sanitizeStackRecord(
    command.stack as unknown as Record<string, unknown>,
    command.stack.id,
  );
  nodes[stack.id] = stack;
  if (parent.kind === "pipe") {
    const at = clampIndex(command.index, parent.children.length);
    replacePipeChildren(nodes, parent.id, withInserted(parent.children, at, stack.id));
  } else {
    nodes[parent.id] = { ...parent, stackId: stack.id };
  }
  const layer = layerOfNode(doc, parent.id);
  const layers = layer
    ? doc.layers.map((item) =>
        item.id === layer.id && !item.activePaneId
          ? { ...item, activePaneId: firstPaneInNodes(nodes, stack.id) }
          : item,
      )
    : doc.layers;
  return { ...doc, nodes, layers };
}

function removeStack(doc: LayoutDoc, stackId: NodeId, bounds: CommandBounds): LayoutDoc {
  const pos = findNodePosition(doc, stackId);
  const parent = pos ? getNode(doc, pos.parentId) : null;
  if (!parent) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of collectSubtreeIds(doc.nodes, stackId)) delete nodes[id];
  if (parent.kind === "pipe") {
    const children = parent.children.filter((id) => id !== stackId);
    replacePipeChildren(nodes, parent.id, children);
    normalizeTouchedPipes(nodes, [parent.id], doc, bounds);
  } else if (parent.kind === "pane" && parent.stackId === stackId) {
    const nextPane: Pane = { ...parent };
    delete nextPane.stackId;
    nodes[parent.id] = nextPane;
  } else {
    return doc;
  }
  const layers = repairLayerFocus(doc.layers, nodes);
  return { ...doc, nodes, layers };
}

function insertStackItem(
  doc: LayoutDoc,
  command: Extract<LayoutCommand, { type: "insert-stack-item" }>,
): LayoutDoc {
  const stack = getStack(doc, command.stackId);
  if (!stack) return doc;
  const item = sanitizeStackItemRecord(command.item as unknown as Record<string, unknown>);
  if (!item) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  if (command.nodes) {
    for (const [id, node] of Object.entries(command.nodes)) {
      const fallback = node.kind === "pipe" ? nextPipeLabel(nodes) : undefined;
      nodes[id] = sanitizeNode(node, fallback);
    }
  }
  const at = clampIndex(command.index, stack.items.length);
  const nextStack: StackNode = {
    ...stack,
    items: withInserted(stack.items, at, item),
  };
  nodes[stack.id] = nextStack;
  const layer = layerOfNode(doc, stack.id);
  const layers = layer
    ? doc.layers.map((entry) =>
        entry.id === layer.id && !entry.activePaneId
          ? { ...entry, activePaneId: firstPaneInNodes(nodes, item.nodeId) }
          : entry,
      )
    : doc.layers;
  return { ...doc, nodes, layers };
}

function removeStackItem(doc: LayoutDoc, stackId: NodeId, itemId: LayerId): LayoutDoc {
  const stack = getStack(doc, stackId);
  if (!stack) return doc;
  const item = stack.items.find((entry) => entry.id === itemId);
  if (!item) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of collectSubtreeIds(doc.nodes, item.nodeId)) delete nodes[id];
  const remaining = stack.items.filter((entry) => entry.id !== itemId);
  const nextStack: StackNode = { ...stack, items: remaining };
  if (nextStack.activeItemId === itemId) {
    let fallback: LayerId | undefined;
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      if (isStackItemInteractive(remaining[index]!)) {
        fallback = remaining[index]!.id;
        break;
      }
    }
    if (!fallback) {
      for (let index = remaining.length - 1; index >= 0; index -= 1) {
        if (isStackItemVisible(remaining[index]!)) {
          fallback = remaining[index]!.id;
          break;
        }
      }
    }
    if (!fallback) fallback = remaining.at(-1)?.id;
    if (fallback !== undefined) nextStack.activeItemId = fallback;
    else delete nextStack.activeItemId;
  }
  nodes[stack.id] = nextStack;
  const layers = repairLayerFocus(doc.layers, nodes);
  return { ...doc, nodes, layers };
}

function moveStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: LayerId,
  index: number,
): LayoutDoc {
  const stack = getStack(doc, stackId);
  if (!stack) return doc;
  const from = stack.items.findIndex((entry) => entry.id === itemId);
  if (from === -1) return doc;
  const stripped = stack.items.filter((entry) => entry.id !== itemId);
  const at = clampIndex(index, stripped.length);
  if (at === from) return doc;
  const nextStack: StackNode = {
    ...stack,
    items: withInserted(stripped, at, stack.items[from]!),
  };
  return { ...doc, nodes: { ...doc.nodes, [stack.id]: nextStack } };
}

function sameStackItem(a: StackItem, b: StackItem): boolean {
  return (
    a.id === b.id &&
    a.nodeId === b.nodeId &&
    a.name === b.name &&
    a.visible === b.visible &&
    a.opacity === b.opacity &&
    a.pointerEvents === b.pointerEvents &&
    a.follow === b.follow &&
    a.world?.x === b.world?.x &&
    a.world?.y === b.world?.y &&
    sameLayerWindow(a.window, b.window)
  );
}

function setStackItem(
  doc: LayoutDoc,
  stackId: NodeId,
  itemId: LayerId,
  patch: StackItemPatch,
): LayoutDoc {
  const stack = getStack(doc, stackId);
  if (!stack) return doc;
  const index = stack.items.findIndex((entry) => entry.id === itemId);
  if (index === -1) return doc;
  const current = stack.items[index]!;
  const raw: Record<string, unknown> = { ...current };
  if (patch.name !== undefined) {
    if (patch.name === null) delete raw.name;
    else raw.name = patch.name;
  }
  if (patch.visible !== undefined) {
    if (patch.visible) delete raw.visible;
    else raw.visible = false;
  }
  if (patch.opacity !== undefined) {
    if (patch.opacity === null || patch.opacity === 1) delete raw.opacity;
    else raw.opacity = patch.opacity;
  }
  if (patch.pointerEvents !== undefined) {
    if (patch.pointerEvents === "auto") delete raw.pointerEvents;
    else raw.pointerEvents = "none";
  }
  if (patch.follow !== undefined) {
    if (patch.follow) delete raw.follow;
    else raw.follow = false;
  }
  if (patch.world !== undefined) {
    if (patch.world === null || (patch.world.x === 0 && patch.world.y === 0)) {
      delete raw.world;
    } else {
      raw.world = { x: patch.world.x, y: patch.world.y };
    }
  }
  if (patch.window !== undefined) {
    if (patch.window === null) {
      delete raw.window;
    } else {
      raw.window =
        patch.window.state === undefined
          ? { width: patch.window.width, height: patch.window.height }
          : {
              width: patch.window.width,
              height: patch.window.height,
              state: patch.window.state,
            };
    }
  }
  const updated = sanitizeStackItemRecord(raw);
  if (!updated || sameStackItem(current, updated)) return doc;
  const nextItems = stack.items.slice();
  nextItems[index] = updated;
  return {
    ...doc,
    nodes: {
      ...doc.nodes,
      [stack.id]: { ...stack, items: nextItems },
    },
  };
}

// --- helpers --------------------------------------------------------------

interface WorkingIndex {
  parents: Map<NodeId, NodeId>;
  positions: Map<NodeId, NodePosition>;
}

/**
 * Per-working-nodes index for mutable reducers. Working node maps are created
 * once per reducer invocation (fresh object), mutated locally and then frozen
 * into the returned immutable doc, so identity-keyed WeakMap caching is safe
 * and avoids rebuilding a full tree index for every mutation helper.
 */
const workingIndexes = new WeakMap<Record<NodeId, LayoutNode>, WorkingIndex>();

function workingIndexFor(nodes: Record<NodeId, LayoutNode>): WorkingIndex {
  let index = workingIndexes.get(nodes);
  if (index) return index;
  const parents = new Map<NodeId, NodeId>();
  const positions = new Map<NodeId, NodePosition>();
  for (const node of Object.values(nodes)) {
    if (node.kind !== "pipe") continue;
    for (let i = 0; i < node.children.length; i += 1) {
      const childId = node.children[i]!;
      if (!parents.has(childId)) {
        parents.set(childId, node.id);
        positions.set(childId, { parentId: node.id, index: i });
      }
    }
  }
  index = { parents, positions };
  workingIndexes.set(nodes, index);
  return index;
}

function workingPosition(
  nodes: Record<NodeId, LayoutNode>,
  nodeId: NodeId,
): NodePosition | null {
  return workingIndexFor(nodes).positions.get(nodeId) ?? null;
}

/** Replace a pipe's children while keeping the working index coherent. */
function replacePipeChildren(
  nodes: Record<NodeId, LayoutNode>,
  pipeId: NodeId,
  children: NodeId[],
): void {
  const pipe = nodes[pipeId];
  if (!pipe || pipe.kind !== "pipe") return;
  const index = workingIndexes.get(nodes);
  if (index) {
    for (const oldChild of pipe.children) {
      if (index.parents.get(oldChild) === pipeId) {
        index.parents.delete(oldChild);
        index.positions.delete(oldChild);
      }
    }
    for (let i = 0; i < children.length; i += 1) {
      const childId = children[i]!;
      index.parents.set(childId, pipeId);
      index.positions.set(childId, { parentId: pipeId, index: i });
    }
  }
  nodes[pipeId] = { ...pipe, children };
}

function forgetWorkingNode(nodes: Record<NodeId, LayoutNode>, nodeId: NodeId): void {
  const index = workingIndexes.get(nodes);
  if (!index) return;
  index.parents.delete(nodeId);
  index.positions.delete(nodeId);
}

function hasProtectedAncestorPipe(doc: LayoutDoc, nodeId: NodeId): boolean {
  const seen = new Set<NodeId>([nodeId]);
  let cursor = parentOf(doc, nodeId);
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    const node = doc.nodes[cursor];
    if (node?.kind === "pipe" && !resolvePipeUngroupable(node)) return true;
    cursor = parentOf(doc, cursor);
  }
  return false;
}

function isPlacedPane(doc: LayoutDoc, paneId: PaneId | null | undefined): boolean {
  if (!paneId) return false;
  if (doc.nodes[paneId]?.kind !== "pane") return false;
  return parentPipeOf(doc, paneId) !== null;
}

/**
 * Keep every layer's `activePaneId` valid: when the active pane disappeared or
 * moved to another layer, fall back to the first pane of the layer's tree.
 */
function repairLayerFocus(
  layers: readonly Layer[],
  nodes: Record<NodeId, LayoutNode>,
): Layer[] {
  const placedByLayer = new Map<LayerId, Set<NodeId>>();
  for (const layer of layers) {
    const root = nodes[layer.rootId];
    const set = new Set<NodeId>();
    if (root && (root.kind === "pipe" || root.kind === "stack")) {
      for (const id of collectSubtreePaneIds(nodes, layer.rootId)) set.add(id);
    }
    placedByLayer.set(layer.id, set);
  }
  return layers.map((layer) => {
    const placed = placedByLayer.get(layer.id) ?? new Set<NodeId>();
    if (layer.activePaneId && placed.has(layer.activePaneId)) return layer;
    const fallback = firstPaneInNodes(nodes, layer.rootId);
    if (fallback === null && layer.activePaneId === null) return layer;
    return { ...layer, activePaneId: fallback };
  });
}

function withInserted<T>(items: readonly T[], index: number, value: T): T[] {
  const out = items.slice();
  out.splice(index, 0, value);
  return out;
}

function sanitizePane(pane: Pane): Pane {
  return sanitizePaneRecord(pane as unknown as Record<string, unknown>, pane.id);
}

function sanitizeNode(node: LayoutNode, labelFallback?: string): LayoutNode {
  if (node.kind === "pane") return sanitizePane(node);
  if (node.kind === "stack") {
    return sanitizeStackRecord(node as unknown as Record<string, unknown>, node.id);
  }
  return sanitizePipe(node, labelFallback);
}

function sanitizePipe(pipe: Pipe, labelFallback?: string): Pipe {
  return sanitizePipeRecord(pipe as unknown as Record<string, unknown>, pipe.id, {
    ensureLabel: true,
    ...(labelFallback !== undefined ? { fallbackLabel: labelFallback } : {}),
  });
}

/** Root pipe of a layer, if present. */
export function layerRootPipe(doc: LayoutDoc, layerId: LayerId): Pipe | null {
  const layer = getLayer(doc, layerId);
  if (!layer) return null;
  return getPipe(doc, layer.rootId);
}

/** Active pane of the active layer, using the reducer's own fallbacks. */
export function currentPane(doc: LayoutDoc): PaneId | null {
  return getLayer(doc, doc.activeLayerId)?.activePaneId ?? doc.layers.at(-1)?.activePaneId ?? null;
}

export { LAYOUT_VERSION };
