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
  collectSubtreeIds,
  collectSubtreePaneIds,
  findNodePosition,
  firstPaneInNodes,
  getLayer,
  getNode,
  getPipe,
  isAncestor,
  isDefaultLengthValue,
  isMaxLengthValue,
  isRootPipe,
  layerNodeIds,
  layerOfNode,
  nextPipeLabel,
  nextRootPipeLabel,
  parentPipeOf,
  resolvePipeTraits,
  resolveResizeMode,
  resolveSingleTabsBar,
  DEFAULT_DOUBLE_CLICK_INTERVAL,
  DEFAULT_LONG_PRESS_DURATION,
  DEFAULT_NEW_PANE_TYPE,
  DEFAULT_DEFAULT_LENGTH,
  type DefaultLength,
  type MinLength,
  type TitleDoubleClickAction,
  type Layer,
  type LayerId,
  type LayerStyle,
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
  type StripPosition,
} from "./doc.ts";
import { sanitizePaneRecord, sanitizePipeRecord } from "./schema.ts";

export type LayoutCommand =
  | { type: "insert-pane"; pane: Pane; parentId: NodeId; index?: number }
  | { type: "remove-pane"; paneId: PaneId }
  | { type: "move-pane"; paneId: PaneId; parentId: NodeId; index?: number }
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
  | { type: "set-pipe-flow"; pipeId: PipeId; flow: "scroll" | "tabs" | null; inherit?: boolean }
  | { type: "set-resize-mode"; mode: ResizeMode }
  | { type: "set-title-double-click"; mode: TitleDoubleClickAction }
  | { type: "set-single-tabs-bar"; enabled: boolean }
  | { type: "set-double-click-interval"; interval: number }
  | { type: "set-long-press-duration"; duration: number }
  | {
      type: "set-pipe-new-pane-type";
      pipeId: PipeId;
      newPaneType: string | null;
      inherit?: boolean;
    }
  | {
      type: "set-pipe-strip-position";
      pipeId: PipeId;
      position: StripPosition | null;
      inherit?: boolean;
    }
  | {
      type: "set-pipe-max-length";
      pipeId: PipeId;
      maxLength: MaxLength | null;
      inherit?: boolean;
    }
  | {
      type: "set-pipe-default-length";
      pipeId: PipeId;
      defaultLength: DefaultLength | null;
      inherit?: boolean;
    }
  | {
      type: "set-pipe-min-length";
      pipeId: PipeId;
      minLength: MinLength | null;
      inherit?: boolean;
    }
  | {
      type: "set-pipe-meta";
      pipeId: PipeId;
      label?: string | null;
      color?: string | null;
      gap?: number | null;
      /** Delete the explicit gap so the pipe inherits its parent gap again. */
      inherit?: boolean;
    }
  | { type: "insert-pipe"; pipe: Pipe; parentId: NodeId; index?: number; panes?: Pane[] }
  | {
      type: "insert-nodes";
      nodes: Record<NodeId, LayoutNode>;
      rootId: NodeId;
      parentId: NodeId;
      index?: number;
    }
  | { type: "remove-pipe"; pipeId: PipeId }
  | { type: "dissolve-pipe"; pipeId: PipeId }
  | { type: "move-pipe"; pipeId: PipeId; parentId: NodeId; index?: number }
  | { type: "insert-layer"; layer: Layer; nodes: Record<NodeId, LayoutNode> }
  | { type: "remove-layer"; layerId: LayerId }
  | { type: "move-layer"; layerId: LayerId; index: number }
  | { type: "focus-layer"; layerId: LayerId }
  | { type: "set-layer-style"; layerId: LayerId; style: LayerStyle }
  | { type: "set-layer-detached"; layerId: LayerId; detached: boolean }
  | { type: "scroll"; pipeId: PipeId; left: number; top: number };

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
  if (node.kind === "pipe") {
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

/** Runtime-only commands the adapter applies; the reducer leaves the doc alone. */
export function isRuntimeCommand(command: LayoutCommand): boolean {
  return command.type === "scroll";
}

/** Focus-only commands: they can be excluded from undo history. */
export function isFocusCommand(command: LayoutCommand): boolean {
  return command.type === "focus-pane" || command.type === "focus-layer";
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
    case "remove-pane":
      return isPlacedPane(doc, command.paneId)
        ? null
        : `remove-pane: unknown or detached pane ${command.paneId}`;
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
      return null;
    }
    case "wrap-pane": {
      if (!isPlacedPane(doc, command.paneId)) {
        return `wrap-pane: unknown or detached pane ${command.paneId}`;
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
    case "set-pipe-flow":
      if (!getPipe(doc, command.pipeId)) return `set-pipe-flow: unknown pipe ${command.pipeId}`;
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-flow: inherit must be boolean";
      }
      if (
        !command.inherit &&
        command.flow !== "scroll" &&
        command.flow !== "tabs" &&
        command.flow !== null
      ) {
        return 'set-pipe-flow: flow must be "scroll" | "tabs" | null';
      }
      return null;
    case "set-resize-mode":
      if (command.mode !== "extend" && command.mode !== "resize") {
        return 'set-resize-mode: mode must be "extend" | "resize"';
      }
      return null;
    case "set-title-double-click":
      if (command.mode !== "niri" && command.mode !== "web" && command.mode !== "screen") {
        return 'set-title-double-click: mode must be "niri" | "web" | "screen"';
      }
      return null;
    case "set-single-tabs-bar":
      return typeof command.enabled === "boolean"
        ? null
        : "set-single-tabs-bar: enabled must be boolean";
    case "set-double-click-interval":
      return typeof command.interval === "number" &&
        Number.isFinite(command.interval) &&
        command.interval > 0
        ? null
        : "set-double-click-interval: interval must be a positive finite number";
    case "set-long-press-duration":
      return typeof command.duration === "number" &&
        Number.isFinite(command.duration) &&
        command.duration > 0
        ? null
        : "set-long-press-duration: duration must be a positive finite number";
    case "set-pipe-new-pane-type": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-new-pane-type: unknown pipe ${command.pipeId}`;
      }
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-new-pane-type: inherit must be boolean";
      }
      if (
        !command.inherit &&
        command.newPaneType !== null &&
        (typeof command.newPaneType !== "string" || command.newPaneType.length === 0)
      ) {
        return "set-pipe-new-pane-type: newPaneType must be a non-empty string or null";
      }
      return null;
    }
    case "set-pipe-strip-position": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-strip-position: unknown pipe ${command.pipeId}`;
      }
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-strip-position: inherit must be boolean";
      }
      if (
        !command.inherit &&
        command.position !== "bottom" &&
        command.position !== "top" &&
        command.position !== "left" &&
        command.position !== "right" &&
        command.position !== null
      ) {
        return 'set-pipe-strip-position: position must be "bottom" | "top" | "left" | "right" | null';
      }
      return null;
    }
    case "set-pipe-max-length": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-max-length: unknown pipe ${command.pipeId}`;
      }
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-max-length: inherit must be boolean";
      }
      if (!command.inherit && command.maxLength !== null && !isMaxLengthValue(command.maxLength)) {
        return 'set-pipe-max-length: maxLength must be a CSS length (e.g. "100%" | "100cqmin") or null (unlimited)';
      }
      return null;
    }
    case "set-pipe-default-length": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-default-length: unknown pipe ${command.pipeId}`;
      }
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-default-length: inherit must be boolean";
      }
      if (
        !command.inherit &&
        command.defaultLength !== null &&
        !isDefaultLengthValue(command.defaultLength)
      ) {
        return 'set-pipe-default-length: defaultLength must be a CSS length | "fit" | "fill" | null';
      }
      return null;
    }
    case "set-pipe-min-length": {
      if (!getPipe(doc, command.pipeId)) {
        return `set-pipe-min-length: unknown pipe ${command.pipeId}`;
      }
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-min-length: inherit must be boolean";
      }
      if (!command.inherit && command.minLength !== null && !isMaxLengthValue(command.minLength)) {
        return 'set-pipe-min-length: minLength must be a CSS length or null (no minimum)';
      }
      return null;
    }
    case "set-pipe-meta": {
      const pipe = getPipe(doc, command.pipeId);
      if (!pipe) return `set-pipe-meta: unknown pipe ${command.pipeId}`;
      if (command.inherit !== undefined && typeof command.inherit !== "boolean") {
        return "set-pipe-meta: inherit must be boolean";
      }
      if (command.label !== undefined && command.label !== null && typeof command.label !== "string") {
        return "set-pipe-meta: label must be a string or null";
      }
      if (command.color !== undefined && command.color !== null && typeof command.color !== "string") {
        return "set-pipe-meta: color must be a string or null";
      }
      if (
        command.gap !== undefined &&
        command.gap !== null &&
        (typeof command.gap !== "number" || !Number.isFinite(command.gap) || command.gap < 0)
      ) {
        return "set-pipe-meta: gap must be a non-negative finite number or null";
      }
      return null;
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
        if (incoming.has(pane.id)) return `insert-pipe: duplicate pane ${pane.id}`;
        incoming.add(pane.id);
      }
      for (const childId of command.pipe.children) {
        if (!incoming.has(childId)) return `insert-pipe: child ${childId} is not provided in panes`;
      }
      return null;
    }
    case "insert-nodes": {
      const parent = getNode(doc, command.parentId);
      if (!parent) return `insert-nodes: unknown parent ${command.parentId}`;
      if (parent.kind !== "pipe") return "insert-nodes: parent must be a pipe";
      const incoming = command.nodes ?? {};
      if (!incoming[command.rootId]) return `insert-nodes: root ${command.rootId} is not in nodes`;
      for (const [id, node] of Object.entries(incoming)) {
        if (!node || node.id !== id) return `insert-nodes: node ${id} has a mismatched id`;
        if (doc.nodes[id]) return `insert-nodes: node ${id} already exists`;
        if (node.kind !== "pipe" && node.kind !== "pane") {
          return `insert-nodes: node ${id} has an unknown kind`;
        }
      }
      const placedPanes = new Set<NodeId>();
      const walk = (id: NodeId, visiting: Set<NodeId>): string | null => {
        const node = incoming[id];
        if (!node) return `insert-nodes: node ${id} is referenced but missing`;
        if (visiting.has(id)) return `insert-nodes: cycle at ${id}`;
        if (node.kind === "pane") {
          if (placedPanes.has(id)) return `insert-nodes: pane ${id} appears twice`;
          placedPanes.add(id);
          return null;
        }
        visiting.add(id);
        for (const childId of node.children) {
          const reason = walk(childId, visiting);
          if (reason) return reason;
        }
        visiting.delete(id);
        return null;
      };
      return walk(command.rootId, new Set());
    }
    case "remove-pipe": {
      if (!getPipe(doc, command.pipeId)) return `remove-pipe: unknown pipe ${command.pipeId}`;
      if (!parentPipeOf(doc, command.pipeId)) return "remove-pipe: the root pipe belongs to its layer";
      return null;
    }
    case "dissolve-pipe": {
      if (!getPipe(doc, command.pipeId)) return `dissolve-pipe: unknown pipe ${command.pipeId}`;
      if (!parentPipeOf(doc, command.pipeId)) return "dissolve-pipe: the root pipe belongs to its layer";
      return null;
    }
    case "move-pipe": {
      if (!getPipe(doc, command.pipeId)) return `move-pipe: unknown pipe ${command.pipeId}`;
      if (!parentPipeOf(doc, command.pipeId)) return "move-pipe: the root pipe belongs to its layer";
      const parent = getPipe(doc, command.parentId);
      if (!parent) return `move-pipe: parent ${command.parentId} is not a pipe`;
      if (isAncestor(doc, command.pipeId, command.parentId) || command.pipeId === command.parentId) {
        return "move-pipe: cannot move a pipe into itself";
      }
      return null;
    }
    case "insert-layer": {
      if (!command.layer?.id) return "insert-layer: layer.id is required";
      if (doc.layers.some((layer) => layer.id === command.layer.id)) {
        return `insert-layer: duplicate layer ${command.layer.id}`;
      }
      const root = command.nodes?.[command.layer.rootId];
      if (!root || root.kind !== "pipe") return "insert-layer: layer.rootId must reference a pipe";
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
    case "remove-layer":
      if (!getLayer(doc, command.layerId)) return `remove-layer: unknown layer ${command.layerId}`;
      if (doc.layers.length <= 1) return "remove-layer: at least one layer is required";
      return null;
    case "move-layer":
      if (!getLayer(doc, command.layerId)) return `move-layer: unknown layer ${command.layerId}`;
      if (!Number.isFinite(command.index)) return "move-layer: index must be finite";
      return null;
    case "focus-layer":
      return getLayer(doc, command.layerId) ? null : `focus-layer: unknown layer ${command.layerId}`;
    case "set-layer-style":
      if (!getLayer(doc, command.layerId)) return `set-layer-style: unknown layer ${command.layerId}`;
      if (typeof command.style !== "object" || command.style === null) {
        return "set-layer-style: style must be an object";
      }
      return null;
    case "set-layer-detached":
      if (!getLayer(doc, command.layerId)) return `set-layer-detached: unknown layer ${command.layerId}`;
      if (typeof command.detached !== "boolean") return "set-layer-detached: detached must be boolean";
      return null;
    case "scroll":
      return getPipe(doc, command.pipeId) ? null : `scroll: unknown pipe ${command.pipeId}`;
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
    case "set-pipe-flow":
      return `set-pipe-flow ${command.pipeId} ${command.inherit ? "inherit" : command.flow}`;
    case "set-resize-mode":
      return `set-resize-mode ${command.mode}`;
    case "set-title-double-click":
      return `set-title-double-click ${command.mode}`;
    case "set-single-tabs-bar":
      return `set-single-tabs-bar ${command.enabled ? "on" : "off"}`;
    case "set-double-click-interval":
      return `set-double-click-interval ${Math.round(command.interval)}ms`;
    case "set-long-press-duration":
      return `set-long-press-duration ${Math.round(command.duration)}ms`;
    case "set-pipe-new-pane-type":
      return `set-pipe-new-pane-type ${command.pipeId} ${command.inherit ? "inherit" : (command.newPaneType ?? "default")}`;
    case "set-pipe-strip-position":
      return `set-pipe-strip-position ${command.pipeId} ${command.inherit ? "inherit" : command.position}`;
    case "set-pipe-max-length":
      return `set-pipe-max-length ${command.pipeId} ${command.inherit ? "inherit" : (command.maxLength ?? "unlimited")}`;
    case "set-pipe-default-length":
      return `set-pipe-default-length ${command.pipeId} ${command.inherit ? "inherit" : (command.defaultLength ?? "default")}`;
    case "set-pipe-min-length":
      return `set-pipe-min-length ${command.pipeId} ${command.inherit ? "inherit" : (command.minLength ?? "none")}`;
    case "set-pipe-meta":
      return `set-pipe-meta ${command.pipeId}`;
    case "insert-pipe":
      return `insert-pipe ${command.pipe.id}@${command.index ?? "end"}`;
    case "insert-nodes":
      return `insert-nodes ${command.rootId} → ${command.parentId}`;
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
    case "set-layer-style":
      return `set-layer-style ${command.layerId}`;
    case "set-layer-detached":
      return `set-layer-detached ${command.layerId} ${command.detached}`;
    case "scroll":
      return `scroll ${command.pipeId}`;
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
  // Single detached-focus invariant: activeLayerId always points at a live
  // (non-detached) layer when one exists. This centralizes the fallback that
  // hosts previously patched around surface dispatch.
  const live = liveActiveLayerId(next.layers, next.activeLayerId);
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
      return movePane(doc, command.paneId, command.parentId, command.index, bounds);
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
    case "set-pipe-flow":
      return setPipeFlow(doc, command.pipeId, command.flow, command.inherit);
    case "set-resize-mode":
      return setResizeMode(doc, command.mode);
    case "set-title-double-click":
      return setTitleDoubleClick(doc, command.mode);
    case "set-single-tabs-bar":
      return setSingleTabsBar(doc, command.enabled);
    case "set-double-click-interval":
      return setDurationGlobal(
        doc,
        "doubleClickInterval",
        command.interval,
        DEFAULT_DOUBLE_CLICK_INTERVAL,
      );
    case "set-long-press-duration":
      return setDurationGlobal(
        doc,
        "longPressDuration",
        command.duration,
        DEFAULT_LONG_PRESS_DURATION,
      );
    case "set-pipe-new-pane-type":
      return setPipeNewPaneType(doc, command.pipeId, command.newPaneType, command.inherit);
    case "set-pipe-strip-position":
      return setPipeStripPosition(doc, command.pipeId, command.position, command.inherit);
    case "set-pipe-max-length":
      return setPipeMaxLength(doc, command.pipeId, command.maxLength, command.inherit);
    case "set-pipe-default-length":
      return setPipeDefaultLength(doc, command.pipeId, command.defaultLength, command.inherit);
    case "set-pipe-min-length":
      return setPipeMinLength(doc, command.pipeId, command.minLength, command.inherit);
    case "set-pipe-meta":
      return setPipeMeta(
        doc,
        command.pipeId,
        command.label,
        command.color,
        command.gap,
        command.inherit,
      );
    case "insert-pipe":
      return insertPipe(doc, command.pipe, command.parentId, command.index, command.panes ?? []);
    case "insert-nodes":
      return insertNodes(doc, command.nodes, command.rootId, command.parentId, command.index);
    case "remove-pipe":
      return removePipe(doc, command.pipeId, bounds);
    case "dissolve-pipe":
      return dissolvePipe(doc, command.pipeId, bounds);
    case "move-pipe":
      return movePipe(doc, command.pipeId, command.parentId, command.index, bounds);
    case "insert-layer":
      return insertLayer(doc, command.layer, command.nodes);
    case "remove-layer":
      return removeLayer(doc, command.layerId);
    case "move-layer":
      return moveLayer(doc, command.layerId, command.index);
    case "focus-layer":
      return focusLayer(doc, command.layerId);
    case "set-layer-style":
      return setLayerStyle(doc, command.layerId, command.style);
    case "set-layer-detached":
      return setLayerDetached(doc, command.layerId, command.detached);
    default:
      // scroll (runtime) and unknown commands do not mutate the document.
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
  delete nodes[paneId];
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
    normalizeTouchedPipes(nodes, [source.id], doc, bounds);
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
    if (grandChildren[parentPosition.index] === parentId) {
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
  // A detached layer lives in a pop-out window: its own focus updates, but the
  // document-level activeLayerId must stay on a live (non-detached) layer.
  const nextActiveLayerId = layer.detached
    ? liveActiveLayerId(doc.layers, doc.activeLayerId)
    : layer.id;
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

function setPipeFlow(
  doc: LayoutDoc,
  pipeId: PipeId,
  flow: "scroll" | "tabs" | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.flow === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.flow;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  if (flow === null) {
    if (pipe.flow === null) return doc;
  } else if (resolvePipeTraits(doc, pipeId).flow === flow) {
    return doc;
  }
  const next: Pipe = { ...pipe, flow };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setResizeMode(doc: LayoutDoc, mode: ResizeMode): LayoutDoc {
  if (resolveResizeMode(doc) === mode) return doc;
  if (mode === "resize") return { ...doc, resizeMode: "resize" };
  const next = { ...doc };
  delete next.resizeMode;
  return next;
}

function setTitleDoubleClick(doc: LayoutDoc, mode: TitleDoubleClickAction): LayoutDoc {
  const current = doc.titleDoubleClick ?? "niri";
  if (current === mode) return doc;
  if (mode === "niri") {
    if (doc.titleDoubleClick === undefined) return doc;
    const next = { ...doc };
    delete next.titleDoubleClick;
    return next;
  }
  return { ...doc, titleDoubleClick: mode };
}

function setSingleTabsBar(doc: LayoutDoc, enabled: boolean): LayoutDoc {
  if (resolveSingleTabsBar(doc) === enabled) return doc;
  if (enabled) return { ...doc, singleTabsBar: true };
  const next = { ...doc };
  delete next.singleTabsBar;
  return next;
}

function setDurationGlobal(
  doc: LayoutDoc,
  key: "doubleClickInterval" | "longPressDuration",
  value: number,
  fallback: number,
): LayoutDoc {
  if (value === fallback) {
    if (doc[key] === undefined) return doc;
    const next = { ...doc };
    delete next[key];
    return next;
  }
  if (doc[key] === value) return doc;
  return { ...doc, [key]: value };
}

function setPipeNewPaneType(
  doc: LayoutDoc,
  pipeId: PipeId,
  newPaneType: string | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.newPaneType === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.newPaneType;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  if (newPaneType === null) {
    if (pipe.newPaneType === null) return doc;
  } else {
    const target = newPaneType ?? DEFAULT_NEW_PANE_TYPE;
    if (resolvePipeTraits(doc, pipeId).newPaneType === target) return doc;
  }
  const next: Pipe = { ...pipe, newPaneType };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setPipeStripPosition(
  doc: LayoutDoc,
  pipeId: PipeId,
  position: StripPosition | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.stripPosition === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.stripPosition;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  if (position === null) {
    if (pipe.stripPosition === null) return doc;
  } else if (resolvePipeTraits(doc, pipeId).stripPosition === position) {
    return doc;
  }
  const next: Pipe = { ...pipe, stripPosition: position };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setPipeMaxLength(
  doc: LayoutDoc,
  pipeId: PipeId,
  maxLength: MaxLength | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.maxLength === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.maxLength;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  if (resolvePipeTraits(doc, pipeId).maxLength === maxLength) return doc;
  const next: Pipe = { ...pipe, maxLength };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setPipeDefaultLength(
  doc: LayoutDoc,
  pipeId: PipeId,
  defaultLength: DefaultLength | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.defaultLength === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.defaultLength;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  const target = defaultLength ?? DEFAULT_DEFAULT_LENGTH;
  if (resolvePipeTraits(doc, pipeId).defaultLength === target && pipe.defaultLength !== null) {
    return doc;
  }
  if (pipe.defaultLength === defaultLength) return doc;
  const next: Pipe = { ...pipe, defaultLength };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setPipeMinLength(
  doc: LayoutDoc,
  pipeId: PipeId,
  minLength: MinLength | null,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  if (inherit) {
    if (pipe.minLength === undefined) return doc;
    const next: Pipe = { ...pipe };
    delete next.minLength;
    return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
  }
  if (pipe.minLength === minLength) return doc;
  const next: Pipe = { ...pipe, minLength };
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
}

function setPipeMeta(
  doc: LayoutDoc,
  pipeId: PipeId,
  label: string | null | undefined,
  color: string | null | undefined,
  gap: number | null | undefined,
  inherit = false,
): LayoutDoc {
  const pipe = getPipe(doc, pipeId);
  if (!pipe) return doc;
  const next: Pipe = { ...pipe };
  if (label !== undefined) {
    if (label === null || label.length === 0) {
      // Reset to a fresh default name; a pipe always has a pipeName. Layer
      // roots reset to "niri", nested groups to "Group N".
      const others: Record<NodeId, LayoutNode> = { ...doc.nodes };
      delete others[pipeId];
      const isRoot = doc.layers.some((layer) => layer.rootId === pipeId);
      next.label = isRoot ? nextRootPipeLabel(others) : nextPipeLabel(others);
    } else next.label = label;
  }
  if (color !== undefined) {
    if (color === null) delete next.color;
    else next.color = color;
  }
  if (inherit) delete next.gap;
  else if (gap !== undefined) next.gap = gap;
  const same =
    (pipe.label ?? null) === (next.label ?? null) &&
    (pipe.color ?? null) === (next.color ?? null) &&
    pipe.gap === next.gap;
  if (same) return doc;
  return { ...doc, nodes: { ...doc.nodes, [pipeId]: next } };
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

function insertNodes(
  doc: LayoutDoc,
  incoming: Record<NodeId, LayoutNode>,
  rootId: NodeId,
  parentId: NodeId,
  index: number | undefined,
): LayoutDoc {
  const parent = getPipe(doc, parentId);
  if (!parent) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const [, node] of Object.entries(incoming)) {
    nodes[node.id] = sanitizeNode(node, node.kind === "pipe" ? nextPipeLabel(nodes) : undefined);
  }
  const at = clampIndex(index, parent.children.length);
  replacePipeChildren(nodes, parent.id, withInserted(parent.children, at, rootId));
  const layer = layerOfNode(doc, parentId);
  const layers = layer
    ? doc.layers.map((item) =>
        item.id === layer.id && !item.activePaneId
          ? { ...item, activePaneId: firstPaneInNodes(nodes, rootId) }
          : item,
      )
    : doc.layers;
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
    normalizeTouchedPipes(nodes, [source.id], doc, bounds);
  }
  const layers = repairLayerFocus(doc.layers, nodes);
  return { ...doc, nodes, layers };
}

function insertLayer(
  doc: LayoutDoc,
  layer: Layer,
  incoming: Record<NodeId, LayoutNode>,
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
  const nextLayer: Layer = { ...layer, activePaneId: activePane };
  const layers = [...doc.layers, nextLayer];
  return { ...doc, nodes, layers, activeLayerId: layer.id };
}

function removeLayer(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer || doc.layers.length <= 1) return doc;
  const removed = new Set(layerNodeIds(doc, layerId));
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of removed) delete nodes[id];
  const layers = doc.layers.filter((item) => item.id !== layerId);
  const activeLayerId =
    doc.activeLayerId === layerId ? (layers.at(-1)?.id ?? doc.activeLayerId) : doc.activeLayerId;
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
  if (!layer || layer.detached) return doc;
  return { ...doc, activeLayerId: layerId };
}

function setLayerStyle(doc: LayoutDoc, layerId: LayerId, style: LayerStyle): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  const next: LayerStyle = { ...(layer.style ?? {}), ...style };
  const current = layer.style ?? {};
  const same =
    Object.keys(next).length === Object.keys(current).length &&
    Object.entries(next).every(([key, value]) => current[key] === value);
  if (same) return doc;
  return {
    ...doc,
    layers: doc.layers.map((item) => (item.id === layerId ? { ...item, style: next } : item)),
  };
}

function setLayerDetached(doc: LayoutDoc, layerId: LayerId, detached: boolean): LayoutDoc {
  const layer = getLayer(doc, layerId);
  if (!layer) return doc;
  if ((layer.detached ?? false) === detached) return doc;
  return {
    ...doc,
    layers: doc.layers.map((item) => {
      if (item.id !== layerId) return item;
      const next: Layer = { ...item };
      if (detached) next.detached = true;
      else delete next.detached;
      return next;
    }),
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

/** Pick a live (non-detached) active layer id, keeping the current one when valid. */
function liveActiveLayerId(layers: readonly Layer[], preferred: LayerId): LayerId {
  const current = layers.find((layer) => layer.id === preferred);
  if (current && !current.detached) return preferred;
  const fallback = layers.find((layer) => !layer.detached);
  return fallback?.id ?? preferred;
}

function isPlacedPane(doc: LayoutDoc, paneId: PaneId | null | undefined): boolean {
  if (!paneId) return false;
  if (doc.nodes[paneId]?.kind !== "pane") return false;
  return findNodePosition(doc, paneId) !== null;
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
    if (root && root.kind === "pipe") {
      for (const id of collectSubtreePaneIds(nodes, layer.rootId)) set.add(id);
    }
    placedByLayer.set(layer.id, set);
  }
  return layers.map((layer) => {
    const placed = placedByLayer.get(layer.id) ?? new Set<NodeId>();
    if (layer.activePaneId && placed.has(layer.activePaneId)) return layer;
    const next = placed.values().next();
    const fallback = next.done ? null : next.value;
    if (next.done && layer.activePaneId === null) return layer;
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
  return node.kind === "pane" ? sanitizePane(node) : sanitizePipe(node, labelFallback);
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
