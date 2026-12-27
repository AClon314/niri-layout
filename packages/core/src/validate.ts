/**
 * Validation, repair and serialization for the current schema.
 *
 * Persistence is hostile: documents arrive from localStorage, URLs and text
 * editors. `validate` reports, `repair` recovers a current-schema document
 * without throwing; hopeless input still yields a bootable empty layout.
 */
import {
  LAYOUT_VERSION,
  collectSubtreeIds,
  collectSubtreePaneIds,
  createPipe,
  emptyLayout,
  ensureInteractiveLiveLayer,
  firstPaneInNodes,
  interactiveActiveLayerId,
  isLayerWindowMinimized,
  nextId,
  nextPipeLabel,
  nextRootPipeLabel,
  type Layer,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type StackItem,
} from "./doc.ts";
import {
  GLOBAL_FIELDS_FORBIDDEN_ON_NODES,
  LAYER_FIELDS,
  PANE_FIELDS,
  PIPE_FIELDS,
  PIPE_STRUCTURAL_FIELDS,
  cloneLayerRecord,
  clonePaneRecord,
  clonePipeRecord,
  cloneStackRecord,
  fieldError,
  pickDocGlobalFields,
  sanitizeLayerAttributes,
  sanitizePaneRecord,
  sanitizePipeRecord,
  sanitizeStackRecord,
  sanitizeUiPreferences,
  serializeLayerRecord,
  serializePaneRecord,
  serializePipeRecord,
  serializeStackRecord,
  validateChildrenField,
  validateDocGlobalFields,
  validateStackNodeRecord,
} from "./schema.ts";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Structural validation. Does not throw. */
export function validate(doc: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isRecord(doc)) return { ok: false, errors: ["doc: expected an object"] };
  if (doc.version !== LAYOUT_VERSION) {
    errors.push(`version: expected ${LAYOUT_VERSION}, got ${String(doc.version)}`);
  }
  validateDocGlobalFields(doc, errors);
  if (!Array.isArray(doc.layers)) {
    errors.push("layers: expected an array");
  } else if (doc.layers.length === 0) {
    errors.push("layers: expected at least one layer");
  }
  if (!isRecord(doc.nodes)) {
    errors.push("nodes: expected an object");
    return { ok: false, errors };
  }
  const nodes = doc.nodes;

  for (const [key, value] of Object.entries(nodes)) {
    if (!isRecord(value)) {
      errors.push(`nodes.${key}: expected an object`);
      continue;
    }
    if (value.id !== key) errors.push(`nodes.${key}: id mismatch (${String(value.id)})`);
    if (value.kind !== "pipe" && value.kind !== "pane" && value.kind !== "stack") {
      errors.push(`nodes.${key}.kind: expected pipe | pane | stack`);
      continue;
    }
    if (value.kind === "pane") {
      for (const field of PANE_FIELDS) {
        if (value[field.key] === undefined) continue;
        const error = fieldError(field, `nodes.${key}.${field.key}`, value[field.key], {
          key,
          nodes: nodes as Readonly<Record<NodeId, LayoutNode>>,
        });
        if (error) errors.push(error);
      }
      for (const forbidden of GLOBAL_FIELDS_FORBIDDEN_ON_NODES) {
        if (value[forbidden] !== undefined) {
          errors.push(`nodes.${key}.${forbidden}: ${forbidden} is a global document property`);
        }
      }
      if (value.window !== undefined) {
        errors.push(`nodes.${key}.window: window is a layer property`);
      }
      continue;
    }
    if (value.kind === "stack") {
      validateStackNodeRecord(value, `nodes.${key}`, errors, { nodes });
      continue;
    }
    for (const field of PIPE_STRUCTURAL_FIELDS) {
      if (field.kind === "children") {
        errors.push(...validateChildrenField(`nodes.${key}.children`, value.children, nodes));
        continue;
      }
      const error = fieldError(field, `nodes.${key}.${field.key}`, value[field.key]);
      if (error) errors.push(error);
    }
    for (const field of PIPE_FIELDS) {
      if (field.kind === "label") {
        const error = fieldError(field, `nodes.${key}.label`, value.label);
        if (error) errors.push(error);
        continue;
      }
      if (value[field.key] === undefined) continue;
      const error = fieldError(field, `nodes.${key}.${field.key}`, value[field.key]);
      if (error) errors.push(error);
    }
    for (const forbidden of GLOBAL_FIELDS_FORBIDDEN_ON_NODES) {
      if (value[forbidden] !== undefined) {
        errors.push(`nodes.${key}.${forbidden}: ${forbidden} is a global document property`);
      }
    }
    if (value.window !== undefined) {
      errors.push(`nodes.${key}.window: window is a layer property`);
    }
  }

  const placed = new Map<NodeId, string>();
  const placedContainers = new Map<NodeId, string>();
  if (Array.isArray(doc.layers)) {
    const layerIds = new Set<string>();
    for (const [index, value] of doc.layers.entries()) {
      if (!isRecord(value)) {
        errors.push(`layers[${index}]: expected an object`);
        continue;
      }
      const layer = value as unknown as Layer;
      if (typeof layer.id !== "string" || layer.id.length === 0) {
        errors.push(`layers[${index}].id: expected a non-empty string`);
      } else if (layerIds.has(layer.id)) {
        errors.push(`layers[${index}].id: duplicate layer id ${layer.id}`);
      } else {
        layerIds.add(layer.id);
      }
      const root = typeof layer.rootId === "string" ? nodes[layer.rootId] : undefined;
      if (!isRecord(root)) errors.push(`layers[${index}].rootId: unknown node ${String(layer.rootId)}`);
      else if (root.kind !== "pipe" && root.kind !== "stack") {
        errors.push(`layers[${index}].rootId: must be a pipe or stack`);
      }
      for (const field of LAYER_FIELDS) {
        if (field.kind !== "activePaneId" && value[field.key] === undefined) continue;
        const error = fieldError(field, `layers[${index}].${field.key}`, value[field.key]);
        if (error) errors.push(error);
      }
      // Walk the layer tree: every node may be placed once, and no cycles.
      const visiting = new Set<NodeId>();
      const visit = (id: NodeId): void => {
        const node = nodes[id];
        if (!isRecord(node)) return;
        if (visiting.has(id)) {
          errors.push(`layers[${index}]: cycle at ${id}`);
          return;
        }
        visiting.add(id);
        if (node.kind === "pane") {
          const first = placed.get(id);
          if (first !== undefined) {
            errors.push(`layers[${index}]: pane ${id} is placed twice (${first} and ${layer.id})`);
          } else {
            placed.set(id, layer.id);
          }
          if (typeof node.stackId === "string") {
            visit(node.stackId);
          }
        } else if (node.kind === "pipe") {
          const first = placedContainers.get(id);
          if (first !== undefined) {
            errors.push(`layers[${index}]: pipe ${id} is placed twice (${first} and ${layer.id})`);
          } else {
            placedContainers.set(id, layer.id);
          }
          const children = Array.isArray(node.children) ? (node.children as unknown[]) : [];
          for (const childId of children) {
            if (typeof childId === "string") visit(childId);
          }
        } else if (node.kind === "stack") {
          const first = placedContainers.get(id);
          if (first !== undefined) {
            errors.push(`layers[${index}]: stack ${id} is placed twice (${first} and ${layer.id})`);
          } else {
            placedContainers.set(id, layer.id);
          }
          const items = Array.isArray(node.items) ? (node.items as unknown[]) : [];
          for (const item of items) {
            if (isRecord(item) && typeof item.nodeId === "string") visit(item.nodeId);
          }
        }
        visiting.delete(id);
      };
      if (typeof layer.rootId === "string") visit(layer.rootId);
    }
    const interactiveLayers = new Set<string>();
    for (const value of doc.layers) {
      if (!isRecord(value) || typeof value.id !== "string") continue;
      if (
        value.visible !== false &&
        value.detached !== true &&
        value.pointerEvents !== "none" &&
        !isLayerWindowMinimized(value as unknown as Layer)
      ) {
        interactiveLayers.add(value.id);
      }
    }
    if (doc.layers.length > 0 && interactiveLayers.size === 0) {
      errors.push("layers: expected at least one interactive live layer");
    }
    if (
      doc.activeLayerId !== undefined &&
      typeof doc.activeLayerId === "string" &&
      !layerIds.has(doc.activeLayerId)
    ) {
      errors.push(`activeLayerId: ${doc.activeLayerId} is not a layer`);
    } else if (
      typeof doc.activeLayerId === "string" &&
      layerIds.has(doc.activeLayerId) &&
      !interactiveLayers.has(doc.activeLayerId)
    ) {
      errors.push(`activeLayerId: ${doc.activeLayerId} must refer to an interactive live layer`);
    }
  }

  // Panes not reachable from any layer are allowed (detached), but flagged.
  for (const [id, node] of Object.entries(nodes)) {
    if (isRecord(node) && node.kind === "pane" && !placed.has(id)) {
      errors.push(`nodes.${id}: pane is not placed in any layer`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** Throw when invalid. Handy in tests and at trust boundaries. */
export function assertValid(doc: unknown): LayoutDoc {
  const result = validate(doc);
  if (!result.ok) throw new Error(`Invalid LayoutDoc:\n  ${result.errors.join("\n  ")}`);
  return doc as LayoutDoc;
}

// --- repair ---------------------------------------------------------------

/** Rebuild a current-schema document defensively. Never throws. */
export function repair(input: unknown): LayoutDoc {
  let raw: unknown = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return emptyLayout();
    }
  }
  if (!isRecord(raw)) return emptyLayout();
  return recreateDoc(raw);
}

/**
 * Rebuild a current-schema document defensively: unknown nodes dropped, cycles
 * cut, duplicate placements removed, ids re-keyed, every layer gets a valid root.
 */
function recreateDoc(raw: Record<string, unknown>): LayoutDoc {
  const sourceNodes = isRecord(raw.nodes) ? raw.nodes : {};
  const nodes: Record<NodeId, LayoutNode> = {};

  // Pass 1: shallow sanitize every node (children/refs may still dangle).
  for (const [key, value] of Object.entries(sourceNodes)) {
    if (!isRecord(value)) continue;
    const id = typeof value.id === "string" && value.id ? value.id : key;
    if (nodes[id]) continue;
    if (value.kind === "pane") {
      nodes[id] = sanitizePaneRecord(value, id);
    } else if (value.kind === "pipe") {
      nodes[id] = sanitizePipeRecord(value, id);
    } else if (value.kind === "stack") {
      nodes[id] = sanitizeStackRecord(value, id);
    }
  }

  // Pass 2: place layers in order. First placement wins; cycles and reused
  // subtrees are cut; every layer gets its own root pipe or stack.
  const placed = new Set<NodeId>();
  const cleanNode = (nodeId: NodeId, visiting: Set<NodeId>): void => {
    const node = nodes[nodeId];
    if (!node) return;
    visiting.add(nodeId);
    if (node.kind === "pipe") {
      const out: NodeId[] = [];
      for (const childId of node.children) {
        if (childId === nodeId || visiting.has(childId)) continue;
        if (placed.has(childId)) continue;
        const child = nodes[childId];
        if (!child) continue;
        placed.add(childId);
        cleanNode(childId, visiting);
        out.push(childId);
      }
      node.children = out;
    } else if (node.kind === "stack") {
      const out: StackItem[] = [];
      const seenItemIds = new Set<string>();
      for (const item of node.items) {
        const childId = item.nodeId;
        if (seenItemIds.has(item.id)) continue;
        if (childId === nodeId || visiting.has(childId)) continue;
        if (placed.has(childId)) continue;
        const child = nodes[childId];
        if (!child) continue;
        seenItemIds.add(item.id);
        placed.add(childId);
        cleanNode(childId, visiting);
        out.push(item);
      }
      node.items = out;
      if (typeof node.activeItemId === "string" && !seenItemIds.has(node.activeItemId)) {
        delete node.activeItemId;
      }
    } else if (node.kind === "pane" && node.stackId !== undefined) {
      const targetId = node.stackId;
      const target = nodes[targetId];
      if (
        !target ||
        target.kind !== "stack" ||
        targetId === nodeId ||
        visiting.has(targetId) ||
        placed.has(targetId)
      ) {
        delete node.stackId;
      } else {
        placed.add(targetId);
        cleanNode(targetId, visiting);
      }
    }
    visiting.delete(nodeId);
  };

  const rawLayers = Array.isArray(raw.layers) ? raw.layers : [];
  const layers: Layer[] = [];
  const layerIds = new Set<string>();
  for (const layerValue of rawLayers) {
    if (!isRecord(layerValue)) continue;
    let layerId = typeof layerValue.id === "string" && layerValue.id ? layerValue.id : nextId("layer");
    while (layerIds.has(layerId)) layerId = `${layerId}-${layerIds.size}`;
    layerIds.add(layerId);

    let rootId = typeof layerValue.rootId === "string" ? layerValue.rootId : "";
    const rootNode = nodes[rootId];
    if (
      !rootNode ||
      (rootNode.kind !== "pipe" && rootNode.kind !== "stack") ||
      placed.has(rootId)
    ) {
      const fresh = createPipe({ flowAxis: "x" });
      nodes[fresh.id] = fresh;
      rootId = fresh.id;
    }
    placed.add(rootId);
    cleanNode(rootId, new Set());

    const active = typeof layerValue.activePaneId === "string" ? layerValue.activePaneId : null;
    const layer = sanitizeLayerAttributes(
      { id: layerId, rootId, activePaneId: active },
      layerValue,
    );
    layers.push(layer);
  }
  if (layers.length === 0) {
    const pipe = createPipe({ flowAxis: "x" });
    nodes[pipe.id] = pipe;
    layers.push({ id: "layer1", rootId: pipe.id, activePaneId: null });
  }

  // Drop everything unreachable from the layer roots.
  const reachable = new Set<NodeId>();
  for (const layer of layers) {
    for (const id of collectSubtreeIds(nodes, layer.rootId)) reachable.add(id);
  }
  for (const id of Object.keys(nodes)) {
    if (!reachable.has(id)) delete nodes[id];
  }

  // Every pipe has a tab-group name: roots default to "niri", nested pipes to
  // "Group N", deterministic traversal order.
  const rootIds = new Set(layers.map((layer) => layer.rootId));
  for (const layer of layers) {
    const node = nodes[layer.rootId];
    if (node?.kind === "pipe" && (!node.label || node.label.length === 0)) {
      node.label = nextRootPipeLabel(nodes);
    }
  }
  const assigned = new Set<NodeId>();
  const namePipe = (id: NodeId): void => {
    if (assigned.has(id)) return;
    assigned.add(id);
    const node = nodes[id];
    if (!node) return;
    if (node.kind === "pane") {
      if (node.stackId) namePipe(node.stackId);
      return;
    }
    if (node.kind === "stack") {
      for (const item of node.items) namePipe(item.nodeId);
      return;
    }
    if (!node.label || node.label.length === 0) {
      node.label = rootIds.has(id) ? nextRootPipeLabel(nodes) : nextPipeLabel(nodes);
    }
    for (const childId of node.children) namePipe(childId);
  };
  for (const layer of layers) namePipe(layer.rootId);

  // Repair focus per layer.
  for (const layer of layers) {
    const panes = collectSubtreePaneIds(nodes, layer.rootId);
    if (layer.activePaneId && !panes.includes(layer.activePaneId)) layer.activePaneId = null;
    if (!layer.activePaneId) layer.activePaneId = firstPaneInNodes(nodes, layer.rootId);
  }
  ensureInteractiveLiveLayer(layers);
  const rawActiveLayer = typeof raw.activeLayerId === "string" ? raw.activeLayerId : "";
  const preferred = layers.some((layer) => layer.id === rawActiveLayer)
    ? rawActiveLayer
    : layers.at(-1)!.id;
  const activeLayerId = interactiveActiveLayerId(layers, preferred);

  return {
    version: LAYOUT_VERSION,
    ...pickDocGlobalFields(
      {
        resizeMode:
          raw.resizeMode === "split" || raw.resizeMode === "push"
            ? raw.resizeMode
            : undefined,
        titleDoubleClick:
          raw.titleDoubleClick === "niri" ||
          raw.titleDoubleClick === "web" ||
          raw.titleDoubleClick === "screen"
            ? raw.titleDoubleClick
            : undefined,
        dragOutPopout:
          raw.dragOutPopout === "none" ||
          raw.dragOutPopout === "auto" ||
          raw.dragOutPopout === "pip" ||
          raw.dragOutPopout === "window" ||
          raw.dragOutPopout === "tab"
            ? raw.dragOutPopout
            : undefined,
        dragBackend:
          raw.dragBackend === "auto" ||
          raw.dragBackend === "pointer" ||
          raw.dragBackend === "native"
            ? raw.dragBackend
            : undefined,
        singleTabsBar: typeof raw.singleTabsBar === "boolean" ? raw.singleTabsBar : undefined,
        doubleClickInterval:
          typeof raw.doubleClickInterval === "number" &&
          Number.isFinite(raw.doubleClickInterval) &&
          raw.doubleClickInterval > 0
            ? raw.doubleClickInterval
            : undefined,
        longPressDuration:
          typeof raw.longPressDuration === "number" &&
          Number.isFinite(raw.longPressDuration) &&
          raw.longPressDuration > 0
            ? raw.longPressDuration
            : undefined,
        inputPriority: (() => {
          const value = raw.inputPriority;
          if (
            typeof value !== "object" ||
            value === null ||
            Array.isArray(value)
          ) {
            return undefined;
          }
          const record = value as Record<string, unknown>;
          const isOrder = (order: unknown): order is ("layout" | "host" | "pane")[] =>
            Array.isArray(order) &&
            order.length === 3 &&
            new Set(order).size === 3 &&
            order.every((item) => item === "layout" || item === "host" || item === "pane");
          return isOrder(record.shortcuts) && isOrder(record.gestures)
            ? {
                shortcuts: [...record.shortcuts],
                gestures: [...record.gestures],
              }
            : undefined;
        })(),
        ui: sanitizeUiPreferences(raw.ui),
      },
      "storage",
    ),
    layers,
    nodes,
    activeLayerId,
  };
}

// --- serialization --------------------------------------------------------

/** Deep clone (breaks shared arrays/objects). */
export function clone(doc: LayoutDoc): LayoutDoc {
  const nodes: Record<NodeId, LayoutNode> = {};
  for (const [id, node] of Object.entries(doc.nodes)) {
    nodes[id] =
      node.kind === "pipe"
        ? clonePipeRecord(node)
        : node.kind === "stack"
          ? cloneStackRecord(node)
          : clonePaneRecord(node);
  }
  return {
    version: LAYOUT_VERSION,
    ...pickDocGlobalFields(doc, "storage"),
    layers: doc.layers.map(cloneLayerRecord),
    nodes,
    activeLayerId: doc.activeLayerId,
  };
}

/** Deterministic serialization (stable key order) for storage and diffing. */
export function serialize(doc: LayoutDoc): string {
  const nodes: Record<string, unknown> = {};
  for (const id of Object.keys(doc.nodes).sort()) {
    const node = doc.nodes[id]!;
    nodes[id] =
      node.kind === "pipe"
        ? serializePipeRecord(node)
        : node.kind === "stack"
          ? serializeStackRecord(node)
          : serializePaneRecord(node);
  }
  return JSON.stringify({
    version: doc.version,
    ...pickDocGlobalFields(doc, "storage"),
    layers: doc.layers.map(serializeLayerRecord),
    nodes,
    activeLayerId: doc.activeLayerId,
  });
}

/** Parse + repair + report what was wrong. */
export function deserialize(input: string): { doc: LayoutDoc; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input) as unknown;
  } catch (error) {
    return { doc: emptyLayout(), errors: [`parse: ${(error as Error).message}`] };
  }
  const errors = validate(parsed).errors;
  return { doc: repair(parsed), errors };
}
