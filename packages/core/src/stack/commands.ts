/**
 * Pure command reducer for the stack-only layout kernel.
 *
 * Strict subset of `LayoutCommand` covering every non-Pipe command. Like the
 * full core reducer, invalid or no-op commands return the exact same document
 * reference. Zero runtime dependency on `../commands.ts`.
 */
import type { LayoutCommand, StackItemPatch } from "../commands.ts";
import {
  DANGEROUS_OBJECT_KEYS,
  DEFAULT_UI_PREFERENCES,
  UI_PREFERENCE_KEYS,
  activePaneId as activePaneIdOfDoc,
  collectSubtreeIds,
  collectSubtreePaneIds,
  findNodePosition,
  firstPaneInNodes,
  getLayer,
  getNode,
  getPane,
  getStack,
  interactiveActiveLayerId,
  isHiddenId,
  isLayerFollow,
  isLayerInteractive,
  isLayerLive,
  isLayerName,
  isLayerOpacity,
  isLayerPointerEvents,
  isLayerWindow,
  isLayerWorld,
  isPlainObject,
  isStackItemInteractive,
  isStackItemVisible,
  isUiPreferenceKey,
  isUiPreferenceValue,
  layerNodeIds,
  layerOfNode,
  pathOf,
  resolveLayerFollow,
  resolveLayerOpacity,
  resolveLayerWorld,
  resolveStackItemOpacity,
  resolveStackItemWorld,
  resolveUiPreferences,
  sanitizeLayerAttributes,
  sanitizeNodeRecord,
  sanitizeStackItemRecord,
  sanitizeStackRecord,
  uiPreferenceValidationError,
  validateStackItemRecord,
  validateStackLayoutDoc,
  validateStackNodeRecord,
  type Layer,
  type LayerId,
  type LayerPointerEvents,
  type LayerWindow,
  type LayerWorld,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type Pane,
  type PaneId,
  type StackItem,
  type StackNode,
  type UiPreferences,
} from "./primitives.ts";

export type { StackItemPatch };

/** Every non-Pipe command supported by the stack kernel. */
export type StackCommand = Extract<
  LayoutCommand,
  {
    type:
      | "insertLayer"
      | "removeLayer"
      | "moveLayer"
      | "focusLayer"
      | "setLayerVisible"
      | "setLayerDetached"
      | "setLayerName"
      | "setLayerOpacity"
      | "setLayerPointerEvents"
      | "setLayerFollow"
      | "setLayerWorld"
      | "setLayerWindow"
      | "setLayerWindowState"
      | "groupLayers"
      | "ungroupLayers"
      | "insertStack"
      | "removeStack"
      | "insertStackItem"
      | "removeStackItem"
      | "moveStackItem"
      | "setStackItem"
      | "focusPane"
      | "setUiPreferences"
      | "resetLayout";
  }
>;

export function isStackFocusCommand(command: StackCommand): boolean {
  return command.type === "focusPane" || command.type === "focusLayer";
}

export function isStackHistoryNeutralCommand(command: StackCommand): boolean {
  return command.type === "setUiPreferences";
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

export function isStackHiddenCommand(doc: LayoutDoc, command: StackCommand): boolean {
  switch (command.type) {
    case "resetLayout":
    case "setUiPreferences":
      return false;
    case "insertLayer":
      return isHiddenId(command.layer?.id);
    case "removeLayer":
    case "moveLayer":
    case "focusLayer":
    case "setLayerVisible":
    case "setLayerDetached":
    case "setLayerName":
    case "setLayerOpacity":
    case "setLayerPointerEvents":
    case "setLayerWorld":
    case "setLayerWindow":
    case "setLayerWindowState":
    case "setLayerFollow":
      return isHiddenId(command.layerId);
    case "groupLayers":
      return (
        isHiddenId(command.groupLayerId) &&
        command.layerIds.length > 0 &&
        command.layerIds.every((id) => isHiddenId(id))
      );
    case "ungroupLayers": {
      if (!isHiddenId(command.layerId)) return false;
      const layer = getLayer(doc, command.layerId);
      const root = layer ? getStack(doc, layer.rootId) : null;
      if (!root) return false;
      return root.items.every((item) => isHiddenId(item.id));
    }
    case "insertStack":
      return isHiddenId(command.stack?.id) || isNodeInHiddenScope(doc, command.parentId);
    case "removeStack":
      return isNodeInHiddenScope(doc, command.stackId);
    case "insertStackItem":
      return (
        isHiddenId(command.item?.id) ||
        isHiddenId(command.item?.nodeId) ||
        isNodeInHiddenScope(doc, command.stackId)
      );
    case "removeStackItem":
    case "moveStackItem":
    case "setStackItem":
      return isHiddenStackItem(doc, command.stackId, command.itemId);
    case "focusPane":
      return isNodeInHiddenScope(doc, command.paneId);
  }
}

function clampIndex(index: number | undefined, length: number): number {
  if (index === undefined || !Number.isFinite(index)) return length;
  return Math.min(length, Math.max(0, Math.trunc(index)));
}

function withInserted<T>(items: readonly T[], index: number, value: T): T[] {
  const out = items.slice();
  out.splice(index, 0, value);
  return out;
}

function sameLayerWindow(a: LayerWindow | undefined, b: LayerWindow | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.width === b.width && a.height === b.height && a.state === b.state;
}

function sanitizeNode(node: LayoutNode): LayoutNode {
  return sanitizeNodeRecord(node as unknown as Record<string, unknown>, node.id);
}

function validateIncomingStackSubtree(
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
    if (parents.has(childId)) {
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
    } else if (raw.kind === "stack") {
      const errors: string[] = [];
      validateStackNodeRecord(raw, `nodes.${key}`, errors, { nodes: rawNodes });
      if (errors.length > 0) return `${prefix}: ${errors[0]}`;
      for (const item of raw.items as StackItem[]) {
        const err = claim(key, item.nodeId);
        if (err) return err;
      }
    } else {
      return `${prefix}: nodes.${key}.kind must be pane | stack`;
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
    if (raw.kind === "stack") {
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

/** Check a stack command without applying it. `null` = valid. */
export function validateStackCommand(doc: LayoutDoc, command: StackCommand): string | null {
  switch (command.type) {
    case "insertLayer": {
      if (!command.layer?.id) return "insertLayer: layer.id is required";
      if (doc.layers.some((layer) => layer.id === command.layer.id)) {
        return `insertLayer: duplicate layer ${command.layer.id}`;
      }
      if (command.layer.visible !== undefined && typeof command.layer.visible !== "boolean") {
        return "insertLayer: visible must be boolean";
      }
      if (command.layer.detached !== undefined && typeof command.layer.detached !== "boolean") {
        return "insertLayer: detached must be boolean";
      }
      if (command.layer.name !== undefined && !isLayerName(command.layer.name)) {
        return "insertLayer: name must be a non-empty trimmed string";
      }
      if (command.layer.opacity !== undefined && !isLayerOpacity(command.layer.opacity)) {
        return "insertLayer: opacity must be a finite number between 0 and 1";
      }
      if (
        command.layer.pointerEvents !== undefined &&
        !isLayerPointerEvents(command.layer.pointerEvents)
      ) {
        return 'insertLayer: pointerEvents must be "auto" | "none"';
      }
      if (command.layer.world !== undefined && !isLayerWorld(command.layer.world)) {
        return "insertLayer: world must be a plain object { x, y } with finite numbers";
      }
      if (command.layer.window !== undefined && !isLayerWindow(command.layer.window)) {
        return 'insertLayer: window must be a plain object { width, height, state?: "minimized" | "maximized" }';
      }
      if (command.layer.follow !== undefined && !isLayerFollow(command.layer.follow)) {
        return "insertLayer: follow must be boolean";
      }
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "insertLayer: index must be finite";
      }
      const nodes = command.nodes as unknown as Record<NodeId, unknown> | undefined;
      if (!isPlainObject(nodes)) return "insertLayer: nodes must be an object";
      const root = nodes[command.layer.rootId];
      if (!root || !isPlainObject(root) || (root.kind !== "pane" && root.kind !== "stack")) {
        return "insertLayer: layer.rootId must reference a pane or stack";
      }
      for (const id of Object.keys(nodes)) {
        if (DANGEROUS_OBJECT_KEYS.has(id) || id.length === 0) {
          return `insertLayer: invalid node id ${id}`;
        }
        if (doc.nodes[id]) return `insertLayer: node ${id} already exists`;
      }
      const subtreeError = validateIncomingStackSubtree(nodes, command.layer.rootId, "insertLayer");
      if (subtreeError) return subtreeError;
      const active = command.layer.activePaneId;
      if (active !== null && active !== undefined) {
        const panes = collectSubtreePaneIds(
          nodes as unknown as Record<NodeId, LayoutNode>,
          command.layer.rootId,
        );
        if (!panes.includes(active)) {
          return "insertLayer: activePaneId must belong to the new layer";
        }
      }
      return null;
    }
    case "removeLayer": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `removeLayer: unknown layer ${command.layerId}`;
      if (doc.layers.length <= 1) return "removeLayer: at least one layer is required";
      const remaining = doc.layers.filter((item) => item.id !== command.layerId);
      if (!remaining.some(isLayerInteractive)) {
        return "removeLayer: would leave no interactive live layer";
      }
      return null;
    }
    case "moveLayer":
      if (!getLayer(doc, command.layerId)) return `moveLayer: unknown layer ${command.layerId}`;
      if (!Number.isFinite(command.index)) return "moveLayer: index must be finite";
      return null;
    case "focusLayer": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `focusLayer: unknown layer ${command.layerId}`;
      if (!isLayerLive(layer)) {
        return `focusLayer: layer ${command.layerId} is hidden or detached or minimized`;
      }
      if (!isLayerInteractive(layer)) {
        return `focusLayer: layer ${command.layerId} is not interactive (pointerEvents: "none")`;
      }
      return null;
    }
    case "setLayerVisible": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerVisible: unknown layer ${command.layerId}`;
      if (typeof command.visible !== "boolean") return "setLayerVisible: visible must be boolean";
      if (
        !command.visible &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "setLayerVisible: would leave no interactive live layer";
      }
      return null;
    }
    case "setLayerDetached": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerDetached: unknown layer ${command.layerId}`;
      if (typeof command.detached !== "boolean") return "setLayerDetached: detached must be boolean";
      if (
        command.detached &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "setLayerDetached: would leave no interactive live layer";
      }
      return null;
    }
    case "setLayerName": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerName: unknown layer ${command.layerId}`;
      if (command.name !== null && typeof command.name !== "string") {
        return "setLayerName: name must be a string or null";
      }
      return null;
    }
    case "setLayerOpacity": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerOpacity: unknown layer ${command.layerId}`;
      if (command.opacity !== null && !isLayerOpacity(command.opacity)) {
        return "setLayerOpacity: opacity must be a finite number between 0 and 1 or null";
      }
      return null;
    }
    case "setLayerPointerEvents": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerPointerEvents: unknown layer ${command.layerId}`;
      if (!isLayerPointerEvents(command.pointerEvents)) {
        return 'setLayerPointerEvents: pointerEvents must be "auto" | "none"';
      }
      if (
        command.pointerEvents === "none" &&
        isLayerInteractive(layer) &&
        !doc.layers.some((item) => item.id !== layer.id && isLayerInteractive(item))
      ) {
        return "setLayerPointerEvents: would leave no interactive live layer";
      }
      return null;
    }
    case "setLayerWorld": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerWorld: unknown layer ${command.layerId}`;
      if (command.world !== null && !isLayerWorld(command.world)) {
        return "setLayerWorld: world must be a plain object { x, y } with finite numbers or null";
      }
      return null;
    }
    case "setLayerWindow": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerWindow: unknown layer ${command.layerId}`;
      if (command.window !== null && !isLayerWindow(command.window)) {
        return 'setLayerWindow: window must be a plain object { width, height, state?: "minimized" | "maximized" } or null';
      }
      const candidate: Layer = { ...layer };
      if (command.window === null) delete candidate.window;
      else if (command.window.state === undefined) {
        candidate.window = { width: command.window.width, height: command.window.height };
      } else {
        candidate.window = {
          width: command.window.width,
          height: command.window.height,
          state: command.window.state,
        };
      }
      const resultingLayers = doc.layers.map((item) => (item.id === layer.id ? candidate : item));
      if (!resultingLayers.some(isLayerInteractive)) {
        return "setLayerWindow: would leave no interactive live layer";
      }
      return null;
    }
    case "setLayerWindowState": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerWindowState: unknown layer ${command.layerId}`;
      if (
        command.state !== "normal" &&
        command.state !== "minimized" &&
        command.state !== "maximized"
      ) {
        return 'setLayerWindowState: state must be "normal" | "minimized" | "maximized"';
      }
      if (!isLayerWindow(layer.window)) {
        return `setLayerWindowState: layer ${command.layerId} has no window`;
      }
      const candidate: Layer = {
        ...layer,
        window:
          command.state === "normal"
            ? { width: layer.window.width, height: layer.window.height }
            : { width: layer.window.width, height: layer.window.height, state: command.state },
      };
      const resultingLayers = doc.layers.map((item) => (item.id === layer.id ? candidate : item));
      if (!resultingLayers.some(isLayerInteractive)) {
        return "setLayerWindowState: would leave no interactive live layer";
      }
      return null;
    }
    case "setLayerFollow": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `setLayerFollow: unknown layer ${command.layerId}`;
      if (!isLayerFollow(command.follow)) return "setLayerFollow: follow must be boolean";
      return null;
    }
    case "groupLayers": {
      if (!Array.isArray(command.layerIds) || command.layerIds.length < 1) {
        return "groupLayers: layerIds must contain at least one layer";
      }
      if (typeof command.groupLayerId !== "string" || command.groupLayerId.length === 0) {
        return "groupLayers: groupLayerId is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(command.groupLayerId)) {
        return "groupLayers: forbidden groupLayerId";
      }
      if (doc.layers.some((layer) => layer.id === command.groupLayerId)) {
        return `groupLayers: layer ${command.groupLayerId} already exists`;
      }
      if (typeof command.stackId !== "string" || command.stackId.length === 0) {
        return "groupLayers: stackId is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(command.stackId)) {
        return "groupLayers: forbidden stackId";
      }
      if (doc.nodes[command.stackId]) {
        return `groupLayers: node ${command.stackId} already exists`;
      }
      if (command.name !== undefined && !isLayerName(command.name)) {
        return "groupLayers: name must be a non-empty trimmed string";
      }
      const seen = new Set<LayerId>();
      for (const layerId of command.layerIds) {
        if (typeof layerId !== "string" || layerId.length === 0) {
          return "groupLayers: layerIds must be non-empty strings";
        }
        if (seen.has(layerId)) return `groupLayers: duplicate layer ${layerId}`;
        seen.add(layerId);
        const layer = getLayer(doc, layerId);
        if (!layer) return `groupLayers: unknown layer ${layerId}`;
        if (layer.detached === true) {
          return `groupLayers: cannot group detached layer ${layerId}`;
        }
      }
      return null;
    }
    case "ungroupLayers": {
      const layer = getLayer(doc, command.layerId);
      if (!layer) return `ungroupLayers: unknown layer ${command.layerId}`;
      const root = getStack(doc, layer.rootId);
      if (!root) return `ungroupLayers: layer ${command.layerId} is not a layer group`;
      const otherIds = new Set(
        doc.layers.filter((item) => item.id !== layer.id).map((item) => item.id),
      );
      for (const item of root.items) {
        if (otherIds.has(item.id)) {
          return `ungroupLayers: item id ${item.id} collides with an existing layer`;
        }
        const itemNode = doc.nodes[item.nodeId];
        if (!itemNode || (itemNode.kind !== "pane" && itemNode.kind !== "stack")) {
          return `ungroupLayers: item ${item.id} root ${item.nodeId} must be a pane or stack`;
        }
      }
      const promoted: Layer[] = root.items.map((item) =>
        sanitizeLayerAttributes(
          { id: item.id, rootId: item.nodeId, activePaneId: null },
          item as unknown as Record<string, unknown>,
        ),
      );
      const remaining = doc.layers.flatMap((entry) =>
        entry.id === layer.id ? promoted : [entry],
      );
      if (remaining.length === 0 || !remaining.some(isLayerInteractive)) {
        return "ungroupLayers: would leave no interactive live layer";
      }
      return null;
    }
    case "insertStack": {
      const parent = getNode(doc, command.parentId);
      if (!parent) return `insertStack: unknown parent ${command.parentId}`;
      if (parent.kind !== "pane") {
        return "insertStack: parent must be a pane";
      }
      if (parent.stackId !== undefined) {
        return `insertStack: pane ${parent.id} already has stack ${parent.stackId}`;
      }
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "insertStack: index must be finite";
      }
      if (!isPlainObject(command.stack) || command.stack.kind !== "stack") {
        return "insertStack: stack must be a StackNode";
      }
      const stackId = command.stack.id;
      if (typeof stackId !== "string" || stackId.length === 0) {
        return "insertStack: stack.id is required";
      }
      if (DANGEROUS_OBJECT_KEYS.has(stackId)) return "insertStack: forbidden stack.id";
      if (doc.nodes[stackId]) return `insertStack: node ${stackId} already exists`;
      const combined: Record<NodeId, unknown> = {};
      if (command.nodes !== undefined) {
        if (!isPlainObject(command.nodes)) return "insertStack: nodes must be an object";
        for (const [id, node] of Object.entries(command.nodes)) {
          if (DANGEROUS_OBJECT_KEYS.has(id) || id.length === 0) {
            return `insertStack: invalid node id ${id}`;
          }
          if (id === stackId || doc.nodes[id]) {
            return `insertStack: node ${id} already exists`;
          }
          combined[id] = node;
        }
      }
      combined[stackId] = command.stack;
      return validateIncomingStackSubtree(combined, stackId, "insertStack");
    }
    case "removeStack": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `removeStack: unknown stack ${command.stackId}`;
      if (doc.layers.some((layer) => layer.rootId === command.stackId)) {
        return "removeStack: a layer root stack belongs to its layer";
      }
      const pos = findNodePosition(doc, command.stackId);
      const parent = pos ? getNode(doc, pos.parentId) : null;
      if (
        !parent ||
        !(parent.kind === "pane" && parent.stackId === command.stackId)
      ) {
        return `removeStack: stack ${command.stackId} is not owned by a pane`;
      }
      for (const paneId of collectSubtreePaneIds(doc.nodes, command.stackId)) {
        const pane = getPane(doc, paneId);
        if (pane && pane.closeable === false) {
          return "removeStack: stack contains a non-closeable pane";
        }
      }
      return null;
    }
    case "insertStackItem": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `insertStackItem: unknown stack ${command.stackId}`;
      if (command.index !== undefined && !Number.isFinite(command.index)) {
        return "insertStackItem: index must be finite";
      }
      if (!isPlainObject(command.item)) return "insertStackItem: item must be an object";
      const incoming: Record<NodeId, unknown> = {};
      if (command.nodes !== undefined) {
        if (!isPlainObject(command.nodes)) return "insertStackItem: nodes must be an object";
        for (const [id, node] of Object.entries(command.nodes)) {
          if (DANGEROUS_OBJECT_KEYS.has(id) || id.length === 0) {
            return `insertStackItem: invalid node id ${id}`;
          }
          if (doc.nodes[id]) return `insertStackItem: node ${id} already exists`;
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
      if (itemErrors.length > 0) return `insertStackItem: ${itemErrors[0]}`;
      if (!itemId || !nodeId) return "insertStackItem: item.id and item.nodeId are required";
      if (stack.items.some((entry) => entry.id === itemId)) {
        return `insertStackItem: duplicate item ${itemId}`;
      }
      return validateIncomingStackSubtree(incoming, nodeId, "insertStackItem");
    }
    case "removeStackItem": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `removeStackItem: unknown stack ${command.stackId}`;
      const item = stack.items.find((entry) => entry.id === command.itemId);
      if (!item) return `removeStackItem: unknown item ${command.itemId}`;
      for (const paneId of collectSubtreePaneIds(doc.nodes, item.nodeId)) {
        const pane = getPane(doc, paneId);
        if (pane && pane.closeable === false) {
          return "removeStackItem: item contains a non-closeable pane";
        }
      }
      return null;
    }
    case "moveStackItem": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `moveStackItem: unknown stack ${command.stackId}`;
      if (!stack.items.some((entry) => entry.id === command.itemId)) {
        return `moveStackItem: unknown item ${command.itemId}`;
      }
      if (!Number.isFinite(command.index)) return "moveStackItem: index must be finite";
      return null;
    }
    case "setStackItem": {
      const stack = getStack(doc, command.stackId);
      if (!stack) return `setStackItem: unknown stack ${command.stackId}`;
      if (!stack.items.some((entry) => entry.id === command.itemId)) {
        return `setStackItem: unknown item ${command.itemId}`;
      }
      if (!isPlainObject(command.patch)) return "setStackItem: patch must be an object";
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
          return `setStackItem: unknown patch field ${key}`;
        }
        if (value === undefined) continue;
        switch (key) {
          case "name":
            if (value !== null && typeof value !== "string") {
              return "setStackItem: name must be a string or null";
            }
            break;
          case "visible":
            if (typeof value !== "boolean") return "setStackItem: visible must be boolean";
            break;
          case "opacity":
            if (value !== null && !isLayerOpacity(value)) {
              return "setStackItem: opacity must be a finite number between 0 and 1 or null";
            }
            break;
          case "pointerEvents":
            if (!isLayerPointerEvents(value)) {
              return 'setStackItem: pointerEvents must be "auto" | "none"';
            }
            break;
          case "follow":
            if (!isLayerFollow(value)) return "setStackItem: follow must be boolean";
            break;
          case "world":
            if (value !== null && !isLayerWorld(value)) {
              return "setStackItem: world must be a plain object { x, y } with finite numbers or null";
            }
            break;
          case "window":
            if (value !== null && !isLayerWindow(value)) {
              return 'setStackItem: window must be a plain object { width, height, state?: "minimized" | "maximized" } or null';
            }
            break;
        }
      }
      return null;
    }
    case "focusPane":
      return doc.nodes[command.paneId]?.kind === "pane"
        ? null
        : `focusPane: unknown pane ${command.paneId}`;
    case "setUiPreferences": {
      const patch = command.patch as unknown;
      if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
        return "setUiPreferences: patch must be an object";
      }
      for (const key of Object.keys(patch as Record<string, unknown>)) {
        if (!isUiPreferenceKey(key)) return `setUiPreferences: unknown key ${key}`;
        const value = (patch as Record<string, unknown>)[key];
        if (value === undefined) return `setUiPreferences: ${key} must not be undefined`;
        if (!isUiPreferenceValue(key, value)) {
          return `setUiPreferences: ${key} ${uiPreferenceValidationError(key, value)}`;
        }
      }
      return null;
    }
    case "resetLayout": {
      if (!command.doc || typeof command.doc !== "object") {
        return "resetLayout: doc must be a valid LayoutDoc";
      }
      const result = validateStackLayoutDoc(command.doc);
      return result.ok ? null : `resetLayout: invalid doc (${result.errors[0] ?? "unknown error"})`;
    }
    default: {
      const never: never = command;
      return `unknown command ${JSON.stringify(never)}`;
    }
  }
}

/** Apply a stack command; invalid or no-op commands return the same document. */
export function applyStackCommand(doc: LayoutDoc, command: StackCommand): LayoutDoc {
  if (validateStackCommand(doc, command) !== null) return doc;
  const next = applyStackCommandInternal(doc, command);
  if (next === doc) return doc;
  const live = interactiveActiveLayerId(next.layers, next.activeLayerId);
  if (live !== next.activeLayerId) return { ...next, activeLayerId: live };
  return next;
}

/** Apply many stack commands sequentially (returns the same ref if none changed). */
export function applyStackCommands(
  doc: LayoutDoc,
  commands: readonly StackCommand[],
): LayoutDoc {
  let current = doc;
  for (const command of commands) {
    const next = applyStackCommand(current, command);
    if (next !== current) current = next;
  }
  return current;
}

function applyStackCommandInternal(doc: LayoutDoc, command: StackCommand): LayoutDoc {
  switch (command.type) {
    case "insertLayer":
      return insertLayer(doc, command.layer, command.nodes, command.index);
    case "removeLayer":
      return removeLayer(doc, command.layerId);
    case "moveLayer":
      return moveLayer(doc, command.layerId, command.index);
    case "focusLayer":
      return focusLayer(doc, command.layerId);
    case "setLayerVisible":
      return setLayerVisible(doc, command.layerId, command.visible);
    case "setLayerDetached":
      return setLayerDetached(doc, command.layerId, command.detached);
    case "setLayerName":
      return setLayerName(doc, command.layerId, command.name);
    case "setLayerOpacity":
      return setLayerOpacity(doc, command.layerId, command.opacity);
    case "setLayerPointerEvents":
      return setLayerPointerEvents(doc, command.layerId, command.pointerEvents);
    case "setLayerWorld":
      return setLayerWorld(doc, command.layerId, command.world);
    case "setLayerWindow":
      return setLayerWindow(doc, command.layerId, command.window);
    case "setLayerWindowState":
      return setLayerWindowState(doc, command.layerId, command.state);
    case "setLayerFollow":
      return setLayerFollow(doc, command.layerId, command.follow);
    case "groupLayers":
      return groupLayers(doc, command);
    case "ungroupLayers":
      return ungroupLayers(doc, command.layerId);
    case "insertStack":
      return insertStack(doc, command);
    case "removeStack":
      return removeStack(doc, command.stackId);
    case "insertStackItem":
      return insertStackItem(doc, command);
    case "removeStackItem":
      return removeStackItem(doc, command.stackId, command.itemId);
    case "moveStackItem":
      return moveStackItem(doc, command.stackId, command.itemId, command.index);
    case "setStackItem":
      return setStackItem(doc, command.stackId, command.itemId, command.patch);
    case "focusPane":
      return focusPane(doc, command.paneId);
    case "setUiPreferences":
      return setUiPreferences(doc, command.patch);
    case "resetLayout":
      return command.doc === doc ? doc : command.doc;
  }
}

function repairLayerFocus(
  layers: readonly Layer[],
  nodes: Record<NodeId, LayoutNode>,
): Layer[] {
  const placedByLayer = new Map<LayerId, Set<NodeId>>();
  for (const layer of layers) {
    const root = nodes[layer.rootId];
    const set = new Set<NodeId>();
    if (root && (root.kind === "pane" || root.kind === "stack")) {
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

function insertLayer(
  doc: LayoutDoc,
  layer: Layer,
  incoming: Record<NodeId, LayoutNode>,
  index?: number,
): LayoutDoc {
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const [, node] of Object.entries(incoming)) {
    nodes[node.id] = sanitizeNode(node);
  }
  const paneIds = collectSubtreePaneIds(nodes, layer.rootId);
  const activePane =
    layer.activePaneId !== null && layer.activePaneId !== undefined && paneIds.includes(layer.activePaneId)
      ? layer.activePaneId
      : firstPaneInNodes(nodes, layer.rootId);
  const nextLayer = sanitizeLayerAttributes(
    { id: layer.id, rootId: layer.rootId, activePaneId: activePane },
    layer as unknown as Record<string, unknown>,
  );
  const at =
    index === undefined
      ? doc.layers.length
      : Math.max(0, Math.min(Math.trunc(index), doc.layers.length));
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
    world === null || (world.x === 0 && world.y === 0)
      ? undefined
      : { x: world.x, y: world.y };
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

function groupLayers(
  doc: LayoutDoc,
  command: Extract<StackCommand, { type: "groupLayers" }>,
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
  command: Extract<StackCommand, { type: "insertStack" }>,
): LayoutDoc {
  const parent = getNode(doc, command.parentId);
  if (!parent || parent.kind !== "pane") return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  if (command.nodes) {
    for (const [id, node] of Object.entries(command.nodes)) {
      nodes[id] = sanitizeNodeRecord(node as unknown as Record<string, unknown>, id);
    }
  }
  const stack = sanitizeStackRecord(
    command.stack as unknown as Record<string, unknown>,
    command.stack.id,
  );
  nodes[stack.id] = stack;
  if (parent.stackId === undefined) {
    nodes[parent.id] = { ...parent, stackId: stack.id };
    const layer = layerOfNode(doc, parent.id);
    if (layer && !layer.activePaneId) {
      const first = firstPaneInNodes(nodes, stack.id);
      if (first !== null) {
        return {
          ...doc,
          nodes,
          layers: doc.layers.map((item) =>
            item.id === layer.id ? { ...item, activePaneId: first } : item,
          ),
        };
      }
    }
  }
  return { ...doc, nodes };
}

function removeStack(doc: LayoutDoc, stackId: NodeId): LayoutDoc {
  const pos = findNodePosition(doc, stackId);
  const parent = pos ? getNode(doc, pos.parentId) : null;
  if (!parent || parent.kind !== "pane" || parent.stackId !== stackId) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  for (const id of collectSubtreeIds(doc.nodes, stackId)) delete nodes[id];
  const nextPane: Pane = { ...parent };
  delete nextPane.stackId;
  nodes[parent.id] = nextPane;
  return { ...doc, nodes, layers: repairLayerFocus(doc.layers, nodes) };
}

function insertStackItem(
  doc: LayoutDoc,
  command: Extract<StackCommand, { type: "insertStackItem" }>,
): LayoutDoc {
  const stack = getStack(doc, command.stackId);
  if (!stack) return doc;
  const item = sanitizeStackItemRecord(command.item as unknown as Record<string, unknown>);
  if (!item) return doc;
  const nodes: Record<NodeId, LayoutNode> = { ...doc.nodes };
  if (command.nodes) {
    for (const [id, node] of Object.entries(command.nodes)) {
      nodes[id] = sanitizeNodeRecord(node as unknown as Record<string, unknown>, id);
    }
  }
  const at = clampIndex(command.index, stack.items.length);
  const nextStack: StackNode = {
    ...stack,
    items: withInserted(stack.items, at, item),
  };
  nodes[stack.id] = nextStack;
  const layer = layerOfNode(doc, stack.id);
  if (layer && !layer.activePaneId) {
    const first = firstPaneInNodes(nodes, item.nodeId);
    if (first !== null) {
      return {
        ...doc,
        nodes,
        layers: doc.layers.map((entry) =>
          entry.id === layer.id ? { ...entry, activePaneId: first } : entry,
        ),
      };
    }
  }
  return { ...doc, nodes };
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
  return { ...doc, nodes, layers: repairLayerFocus(doc.layers, nodes) };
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
    if (patch.window === null) delete raw.window;
    else {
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

function focusPane(doc: LayoutDoc, paneId: PaneId): LayoutDoc {
  const layer = layerOfNode(doc, paneId);
  if (!layer) return doc;
  const nextActiveLayerId = isLayerInteractive(layer)
    ? layer.id
    : interactiveActiveLayerId(doc.layers, doc.activeLayerId);
  if (layer.activePaneId === paneId && doc.activeLayerId === nextActiveLayerId) return doc;
  const layers = doc.layers.map((item) =>
    item.id === layer.id && item.activePaneId !== paneId ? { ...item, activePaneId: paneId } : item,
  );
  return { ...doc, layers, activeLayerId: nextActiveLayerId };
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
          patchValue === DEFAULT_UI_PREFERENCES[key]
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

/** Active pane of the active layer, using the reducer fallbacks. */
export function currentPane(doc: LayoutDoc): PaneId | null {
  return (
    getLayer(doc, doc.activeLayerId)?.activePaneId ??
    doc.layers.at(-1)?.activePaneId ??
    activePaneIdOfDoc(doc)
  );
}
