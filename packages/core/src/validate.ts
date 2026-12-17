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
  isMaxLengthValue,
  nextId,
  nextPipeLabel,
  nextRootPipeLabel,
  type Layer,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type Pane,
  type Pipe,
  type Size,
  type StripPosition,
} from "./doc.ts";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isValidSize(value: unknown): value is Size {
  return value === "fit" || value === "fill" || isFiniteNonNegative(value);
}

function isStripPosition(value: unknown): value is StripPosition {
  return value === "bottom" || value === "top" || value === "left" || value === "right";
}

/** Structural validation. Does not throw. */
export function validate(doc: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isRecord(doc)) return { ok: false, errors: ["doc: expected an object"] };
  if (doc.version !== LAYOUT_VERSION) {
    errors.push(`version: expected ${LAYOUT_VERSION}, got ${String(doc.version)}`);
  }
  if (
    doc.resizeMode !== undefined &&
    doc.resizeMode !== "extend" &&
    doc.resizeMode !== "resize"
  ) {
    errors.push('resizeMode: expected "extend" | "resize"');
  }
  if (
    doc.titleDoubleClick !== undefined &&
    doc.titleDoubleClick !== "niri" &&
    doc.titleDoubleClick !== "web" &&
    doc.titleDoubleClick !== "screen"
  ) {
    errors.push('titleDoubleClick: expected "niri" | "web" | "screen"');
  }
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
    if (value.kind !== "pipe" && value.kind !== "pane") {
      errors.push(`nodes.${key}.kind: expected pipe | pane`);
      continue;
    }
    if (value.kind === "pane") {
      if (value.title !== undefined && typeof value.title !== "string") {
        errors.push(`nodes.${key}.title: expected string`);
      }
      if (value.paneType !== undefined && typeof value.paneType !== "string") {
        errors.push(`nodes.${key}.paneType: expected string`);
      }
      for (const field of ["minWidth", "minHeight"] as const) {
        const min = value[field];
        if (min !== undefined && !isFiniteNonNegative(min)) {
          errors.push(`nodes.${key}.${field}: expected a non-negative finite number`);
        }
      }
      if (value.size !== undefined && !isValidSize(value.size)) {
        errors.push(`nodes.${key}.size: expected a number | "fit" | "fill"`);
      }
      continue;
    }
    if (value.flowAxis !== "x" && value.flowAxis !== "y") {
      errors.push(`nodes.${key}.flowAxis: expected "x" | "y"`);
    }
    if (!Array.isArray(value.children)) {
      errors.push(`nodes.${key}.children: expected an array`);
    } else {
      const seen = new Set<NodeId>();
      for (const childId of value.children) {
        if (typeof childId !== "string") {
          errors.push(`nodes.${key}.children: expected string ids`);
          continue;
        }
        if (seen.has(childId)) errors.push(`nodes.${key}.children: duplicate child ${childId}`);
        seen.add(childId);
        if (!nodes[childId]) errors.push(`nodes.${key}.children: unknown node ${childId}`);
      }
    }
    if (
      value.flow !== undefined &&
      value.flow !== null &&
      value.flow !== "scroll" &&
      value.flow !== "tabs"
    ) {
      errors.push(`nodes.${key}.flow: expected "scroll" | "tabs" | null`);
    }
    if (value.size !== undefined && !isValidSize(value.size)) {
      errors.push(`nodes.${key}.size: expected a number | "fit" | "fill"`);
    }
    if (value.minSize !== undefined && !isFiniteNonNegative(value.minSize)) {
      errors.push(`nodes.${key}.minSize: expected a non-negative finite number`);
    }
    if (typeof value.label !== "string" || value.label.length === 0) {
      errors.push(`nodes.${key}.label: expected a non-empty pipe name`);
    }
    if (value.color !== undefined && typeof value.color !== "string") {
      errors.push(`nodes.${key}.color: expected string`);
    }
    if (value.resizeMode !== undefined) {
      errors.push(`nodes.${key}.resizeMode: resizeMode is a global document property`);
    }
    if (
      value.gap !== undefined &&
      value.gap !== null &&
      (typeof value.gap !== "number" || !Number.isFinite(value.gap) || value.gap < 0)
    ) {
      errors.push(`nodes.${key}.gap: expected a non-negative finite number or null`);
    }
    if (
      value.stripPosition !== undefined &&
      value.stripPosition !== null &&
      !isStripPosition(value.stripPosition)
    ) {
      errors.push(
        `nodes.${key}.stripPosition: expected "bottom" | "top" | "left" | "right" | null`,
      );
    }
    if (
      value.maxLength !== undefined &&
      value.maxLength !== null &&
      !isMaxLengthValue(value.maxLength)
    ) {
      errors.push(
        `nodes.${key}.maxLength: expected a CSS length (e.g. "100%" | "100vw") | null (unlimited)`,
      );
    }
    if (
      value.newPaneType !== undefined &&
      value.newPaneType !== null &&
      (typeof value.newPaneType !== "string" || value.newPaneType.length === 0)
    ) {
      errors.push(`nodes.${key}.newPaneType: expected a non-empty string or null`);
    }
  }

  const placed = new Map<NodeId, string>();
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
      else if (root.kind !== "pipe") errors.push(`layers[${index}].rootId: must be a pipe`);
      if (layer.activePaneId !== null && typeof layer.activePaneId !== "string") {
        errors.push(`layers[${index}].activePaneId: expected string or null`);
      }
      if (layer.detached !== undefined && typeof layer.detached !== "boolean") {
        errors.push(`layers[${index}].detached: expected boolean`);
      }
      if (layer.style !== undefined) {
        if (!isRecord(layer.style)) errors.push(`layers[${index}].style: expected an object`);
        else {
          for (const [prop, propValue] of Object.entries(layer.style)) {
            if (typeof propValue !== "string") {
              errors.push(`layers[${index}].style.${prop}: expected string`);
            }
          }
        }
      }
      // Walk the layer tree: every pane may be placed once, and no cycles.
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
        } else if (node.kind === "pipe") {
          const children = Array.isArray(node.children) ? (node.children as unknown[]) : [];
          for (const childId of children) {
            if (typeof childId === "string") visit(childId);
          }
        }
        visiting.delete(id);
      };
      if (typeof layer.rootId === "string") visit(layer.rootId);
    }
    if (
      doc.activeLayerId !== undefined &&
      typeof doc.activeLayerId === "string" &&
      !layerIds.has(doc.activeLayerId)
    ) {
      errors.push(`activeLayerId: ${doc.activeLayerId} is not a layer`);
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

  const sanitizeSize = (value: unknown): Size | undefined =>
    value === "fit" || value === "fill" ? value : isFiniteNonNegative(value) ? value : undefined;

  // Pass 1: shallow sanitize every node (children/refs may still dangle).
  for (const [key, value] of Object.entries(sourceNodes)) {
    if (!isRecord(value)) continue;
    const id = typeof value.id === "string" && value.id ? value.id : key;
    if (nodes[id]) continue;
    if (value.kind === "pane") {
      const pane: Pane = { kind: "pane", id };
      if (typeof value.title === "string") pane.title = value.title;
      if (typeof value.paneType === "string") pane.paneType = value.paneType;
      if (isFiniteNonNegative(value.minWidth)) pane.minWidth = value.minWidth;
      if (isFiniteNonNegative(value.minHeight)) pane.minHeight = value.minHeight;
      const size = sanitizeSize(value.size);
      if (size !== undefined) pane.size = size;
      nodes[id] = pane;
    } else if (value.kind === "pipe") {
      const pipe: Pipe = {
        kind: "pipe",
        id,
        flowAxis: value.flowAxis === "y" ? "y" : "x",
        children: Array.isArray(value.children)
          ? (value.children as unknown[]).filter((child): child is string => typeof child === "string")
          : [],
      };
      if (value.flow === "scroll" || value.flow === "tabs" || value.flow === null) {
        pipe.flow = value.flow;
      }
      const size = sanitizeSize(value.size);
      if (size !== undefined) pipe.size = size;
      if (isFiniteNonNegative(value.minSize)) pipe.minSize = value.minSize;
      if (typeof value.label === "string") pipe.label = value.label;
      if (typeof value.color === "string") pipe.color = value.color;
      if (value.gap === null || isFiniteNonNegative(value.gap)) pipe.gap = value.gap;
      if (isStripPosition(value.stripPosition) || value.stripPosition === null) {
        pipe.stripPosition = value.stripPosition;
      }
      if (isMaxLengthValue(value.maxLength) || value.maxLength === null) {
        pipe.maxLength = value.maxLength;
      }
      if (
        value.newPaneType === null ||
        (typeof value.newPaneType === "string" && value.newPaneType.length > 0)
      ) {
        pipe.newPaneType = value.newPaneType;
      }
      nodes[id] = pipe;
    }
  }

  // Pass 2: place layers in order. First placement wins; cycles and reused
  // subtrees are cut; every layer gets its own root pipe.
  const placed = new Set<NodeId>();
  const cleanChildren = (pipeId: NodeId, visiting: Set<NodeId>): NodeId[] => {
    const pipe = nodes[pipeId];
    if (!pipe || pipe.kind !== "pipe") return [];
    const out: NodeId[] = [];
    visiting.add(pipeId);
    for (const childId of pipe.children) {
      if (childId === pipeId || visiting.has(childId)) continue;
      if (placed.has(childId)) continue;
      const child = nodes[childId];
      if (!child) continue;
      placed.add(childId);
      if (child.kind === "pipe") {
        child.children = cleanChildren(childId, visiting);
      }
      out.push(childId);
    }
    visiting.delete(pipeId);
    return out;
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
    if (!rootNode || rootNode.kind !== "pipe" || placed.has(rootId)) {
      const fresh = createPipe({ flowAxis: "x" });
      nodes[fresh.id] = fresh;
      rootId = fresh.id;
    }
    placed.add(rootId);
    const rootPipe = nodes[rootId] as Pipe;
    rootPipe.children = cleanChildren(rootId, new Set());

    const active = typeof layerValue.activePaneId === "string" ? layerValue.activePaneId : null;
    const layer: Layer = { id: layerId, rootId, activePaneId: active };
    if (isRecord(layerValue.style)) {
      const style: Record<string, string> = {};
      for (const [prop, propValue] of Object.entries(layerValue.style)) {
        style[prop] = typeof propValue === "string" ? propValue : String(propValue);
      }
      if (Object.keys(style).length > 0) layer.style = style;
    }
    if (layerValue.detached === true) layer.detached = true;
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
    if (node.kind === "pane") return;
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
    if (!layer.activePaneId) layer.activePaneId = panes[0] ?? null;
  }
  const rawActiveLayer = typeof raw.activeLayerId === "string" ? raw.activeLayerId : "";
  const activeLayerId = layers.some((layer) => layer.id === rawActiveLayer)
    ? rawActiveLayer
    : layers.at(-1)!.id;

  return {
    version: LAYOUT_VERSION,
    ...(raw.resizeMode === "resize" || raw.resizeMode === "extend"
      ? { resizeMode: raw.resizeMode }
      : {}),
    ...(raw.titleDoubleClick === "niri" ||
    raw.titleDoubleClick === "web" ||
    raw.titleDoubleClick === "screen"
      ? { titleDoubleClick: raw.titleDoubleClick }
      : {}),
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
    if (node.kind === "pipe") nodes[id] = { ...node, children: [...node.children] };
    else nodes[id] = { ...node };
  }
  return {
    version: LAYOUT_VERSION,
    ...(doc.resizeMode ? { resizeMode: doc.resizeMode } : {}),
    ...(doc.titleDoubleClick ? { titleDoubleClick: doc.titleDoubleClick } : {}),
    layers: doc.layers.map((layer) => ({
      ...layer,
      ...(layer.style ? { style: { ...layer.style } } : {}),
    })),
    nodes,
    activeLayerId: doc.activeLayerId,
  };
}

/** Deterministic serialization (stable key order) for storage and diffing. */
export function serialize(doc: LayoutDoc): string {
  const nodes: Record<string, unknown> = {};
  for (const id of Object.keys(doc.nodes).sort()) {
    const node = doc.nodes[id]!;
    if (node.kind === "pipe") {
      const out: Record<string, unknown> = {
        kind: "pipe",
        id: node.id,
        flowAxis: node.flowAxis,
        children: node.children,
      };
      if (node.flow !== undefined) out.flow = node.flow;
      if (node.size !== undefined) out.size = node.size;
      if (node.minSize !== undefined) out.minSize = node.minSize;
      if (node.label !== undefined) out.label = node.label;
      if (node.color !== undefined) out.color = node.color;
      if (node.gap !== undefined) out.gap = node.gap;
      if (node.stripPosition !== undefined) out.stripPosition = node.stripPosition;
      if (node.maxLength !== undefined) out.maxLength = node.maxLength;
      if (node.newPaneType !== undefined) out.newPaneType = node.newPaneType;
      nodes[id] = out;
    } else {
      const out: Record<string, unknown> = { kind: "pane", id: node.id };
      if (node.title !== undefined) out.title = node.title;
      if (node.paneType !== undefined) out.paneType = node.paneType;
      if (node.minWidth !== undefined) out.minWidth = node.minWidth;
      if (node.minHeight !== undefined) out.minHeight = node.minHeight;
      if (node.size !== undefined) out.size = node.size;
      nodes[id] = out;
    }
  }
  return JSON.stringify({
    version: doc.version,
    ...(doc.resizeMode ? { resizeMode: doc.resizeMode } : {}),
    ...(doc.titleDoubleClick ? { titleDoubleClick: doc.titleDoubleClick } : {}),
    layers: doc.layers.map((layer) => ({
      id: layer.id,
      rootId: layer.rootId,
      activePaneId: layer.activePaneId,
      ...(layer.detached ? { detached: true } : {}),
      ...(layer.style ? { style: layer.style } : {}),
    })),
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
