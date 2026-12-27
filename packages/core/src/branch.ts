/**
 * Cross-window / cross-layout native drag-and-drop branch protocol.
 *
 * A branch payload is a self-contained, strict JSON subtree snapshot: no
 * layers, global document fields, UI preferences or runtime state. Parsing and
 * validation are hostile-input safe (prototype pollution keys, unknown fields,
 * dangling/cyclic/duplicate references and size/depth limits are rejected).
 *
 * All functions here are pure data operations. `planBranchImport` only returns
 * core commands; hosts apply them through `createHistory` / `applyCommands`.
 */
import {
  LAYOUT_VERSION,
  collectSubtreeIds,
  firstPaneInNodes,
  getPipe,
  type LayerId,
  type LayoutDoc,
  type LayoutNode,
  type NodeId,
  type Pane,
  type PaneId,
  type Pipe,
} from "./doc.ts";
import {
  DOCUMENT_FIELDS_FORBIDDEN_ON_NODES,
  PANE_FIELDS,
  PIPE_FIELDS,
  PIPE_STRUCTURAL_FIELDS,
  PIPE_TRAIT_FIELD_NAMES,
  clonePaneRecord,
  clonePipeRecord,
  cloneStackRecord,
  fieldValidationError,
  sanitizeStackRecord,
  validateStackNodeRecord,
} from "./schema.ts";
import type { LayoutCommand } from "./commands.ts";

export const BRANCH_FORMAT = "niri-layout/branch" as const;
export const BRANCH_VERSION = 1 as const;

/** Default hostile-input limits (root depth = 1, UTF-8 bytes for text). */
export const DEFAULT_BRANCH_MAX_BYTES = 1024 * 1024;
export const DEFAULT_BRANCH_MAX_NODES = 2000;
export const DEFAULT_BRANCH_MAX_DEPTH = 128;

export interface BranchPayload {
  format: typeof BRANCH_FORMAT;
  version: typeof BRANCH_VERSION;
  layoutVersion: typeof LAYOUT_VERSION;
  rootKind: LayoutNode["kind"];
  rootId: NodeId;
  nodes: Record<NodeId, LayoutNode>;
}

export interface BranchValidationOptions {
  /** Maximum UTF-8 byte length accepted by `parseBranchPayload`. */
  maxBytes?: number;
  /** Maximum node count in the branch subtree. */
  maxNodes?: number;
  /** Maximum subtree depth (root = 1). */
  maxDepth?: number;
}

export type BranchPayloadResult =
  | { ok: true; payload: BranchPayload }
  | { ok: false; error: string };
export type BranchParseResult = BranchPayloadResult;
export type BranchValidationResult = BranchPayloadResult;

export type BranchNodesValidationResult =
  | { ok: true; rootKind: LayoutNode["kind"]; nodes: Record<NodeId, LayoutNode> }
  | { ok: false; error: string };

export interface BranchRemapResult {
  rootId: NodeId;
  nodes: Record<NodeId, LayoutNode>;
  focusPaneId: PaneId | null;
}

export interface BranchRemapOptions {
  /**
   * Extra ids (e.g. nodes in other layers/surfaces of the same host document)
   * that allocated `import-*` ids must also avoid. Not mutated.
   */
  reservedIds?: Iterable<NodeId>;
}

export interface BranchImportTarget {
  parentId: NodeId;
  /** Omitted / non-finite = append; otherwise truncated and clamped. */
  index?: number;
  /** Extra ids remapped imports must avoid (see `BranchRemapOptions`). */
  reservedIds?: Iterable<NodeId>;
}

export interface BranchImportPlan {
  /** `insert-branch` followed by `focus-pane` when the branch has a pane. */
  commands: LayoutCommand[];
  rootId: NodeId;
  focusPaneId: PaneId | null;
}

const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const PIPE_TRAIT_FIELD_SET = new Set<string>(PIPE_TRAIT_FIELD_NAMES);
const DOCUMENT_FIELD_SET = new Set<string>(DOCUMENT_FIELDS_FORBIDDEN_ON_NODES);
const PANE_KEYS = new Set<string>(["kind", "id", ...PANE_FIELDS.map((field) => field.key)]);
const PIPE_KEYS = new Set<string>([
  "kind",
  "id",
  ...PIPE_STRUCTURAL_FIELDS.map((field) => field.key),
  ...PIPE_FIELDS.map((field) => field.key),
]);
const PAYLOAD_KEYS = new Set([
  "format",
  "version",
  "layoutVersion",
  "rootKind",
  "rootId",
  "nodes",
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(record: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function limitOption(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}
/**
 * Serialize the complete subtree rooted at `nodeId`, preserving pane/pipe
 * metadata (title/paneType/sizes/min sizes/traits/flowAxis/label/color).
 * Returns `null` for an unknown node id. Runtime/DOM state is never stored on
 * nodes in the first place, and layers/globals/UI preferences are excluded.
 */
export function serializeBranch(doc: LayoutDoc, nodeId: NodeId): BranchPayload | null {
  const root = doc.nodes[nodeId];
  if (!root) return null;
  const ids = collectSubtreeIds(doc.nodes, nodeId).sort();
  const nodes: Record<NodeId, LayoutNode> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node) continue;
    nodes[id] =
      node.kind === "pipe"
        ? clonePipeRecord(node)
        : node.kind === "stack"
          ? cloneStackRecord(node)
          : clonePaneRecord(node);
  }
  return {
    format: BRANCH_FORMAT,
    version: BRANCH_VERSION,
    layoutVersion: LAYOUT_VERSION,
    rootKind: root.kind,
    rootId: nodeId,
    nodes,
  };
}

/**
 * Strictly validate a node map + root as one closed branch subtree.
 *
 * Every node must be a plain JSON-compatible record using only schema fields,
 * with `id` matching its map key, valid field values, children referencing
 * existing nodes exactly once, no cycles, and no extra/unreachable nodes.
 * Defaults: max 2000 nodes, depth 128 (root = 1). Used by both payload parsing
 * and the `insert-branch` command.
 */
export function validateBranchNodes(
  rawNodes: unknown,
  rootId: unknown,
  options: BranchValidationOptions = {},
): BranchNodesValidationResult {
  try {
    if (!isPlainRecord(rawNodes)) return fail("nodes: expected an object");
    const maxNodes = limitOption(options.maxNodes, DEFAULT_BRANCH_MAX_NODES);
    const maxDepth = limitOption(options.maxDepth, DEFAULT_BRANCH_MAX_DEPTH);
    const keys = Object.keys(rawNodes);
    for (const key of keys) {
      if (DANGEROUS_KEYS.has(key)) return fail(`nodes.${key}: forbidden key`);
      if (key.length === 0) return fail("nodes: node id must be a non-empty string");
    }
    if (keys.length === 0) return fail("nodes: expected at least one node");
    if (keys.length > maxNodes) {
      return fail(`nodes: too many nodes (${keys.length} > maxNodes ${maxNodes})`);
    }
    if (typeof rootId !== "string" || rootId.length === 0) {
      return fail("rootId: expected a non-empty string");
    }
    if (DANGEROUS_KEYS.has(rootId)) return fail("rootId: forbidden key");
    if (!hasOwn(rawNodes, rootId)) {
      return fail(`rootId: unknown node ${rootId}`);
    }

    const cleanNodes: Record<NodeId, LayoutNode> = {};
    for (const key of keys) {
      const raw = rawNodes[key];
      const path = `nodes.${key}`;
      if (!isPlainRecord(raw)) return fail(`${path}: expected an object`);
      for (const fieldKey of Object.keys(raw)) {
        if (DANGEROUS_KEYS.has(fieldKey)) {
          return fail(`${path}.${fieldKey}: forbidden key`);
        }
      }
      const kind = raw.kind;
      if (kind !== "pane" && kind !== "pipe" && kind !== "stack") {
        return fail(`${path}.kind: expected pipe | pane | stack`);
      }
      if (typeof raw.id !== "string" || raw.id !== key) {
        return fail(`${path}.id: expected "${key}"`);
      }
      if (kind === "stack") {
        const stackErrors: string[] = [];
        validateStackNodeRecord(raw, path, stackErrors, {
          nodes: rawNodes,
          strictJson: true,
        });
        if (stackErrors.length > 0) return fail(stackErrors[0]!);
        cleanNodes[key] = sanitizeStackRecord(raw, key);
        continue;
      }
      const allowedKeys = kind === "pane" ? PANE_KEYS : PIPE_KEYS;
      for (const fieldKey of Object.keys(raw)) {
        if (allowedKeys.has(fieldKey)) continue;
        if (PIPE_TRAIT_FIELD_SET.has(fieldKey)) {
          return fail(`${path}.${fieldKey}: ${fieldKey} is a pipe trait`);
        }
        if (DOCUMENT_FIELD_SET.has(fieldKey)) {
          return fail(`${path}.${fieldKey}: ${fieldKey} is a document property`);
        }
        return fail(`${path}.${fieldKey}: unknown field`);
      }
      if (kind === "pane") {
        const clean: Record<string, unknown> = { kind: "pane", id: key };
        for (const field of PANE_FIELDS) {
          if (!hasOwn(raw, field.key)) continue;
          const value = raw[field.key];
          if (value === undefined) {
            return fail(`${path}.${field.key}: expected a JSON value`);
          }
          if (field.kind === "stackId") {
            if (typeof value !== "string" || value.length === 0) {
              return fail(`${path}.stackId: expected a non-empty stack node id`);
            }
            if (DANGEROUS_KEYS.has(value)) {
              return fail(`${path}.stackId: forbidden key ${value}`);
            }
            if (!hasOwn(rawNodes, value)) {
              return fail(`${path}.stackId: unknown stack node ${value}`);
            }
            const target = rawNodes[value];
            if (!isPlainRecord(target) || target.kind !== "stack") {
              return fail(`${path}.stackId: node ${value} must be a stack`);
            }
            clean.stackId = value;
            continue;
          }
          const reason = fieldValidationError(field, value);
          if (reason) return fail(`${path}.${field.key}: ${reason}`);
          if (
            field.kind === "closeable" ||
            field.kind === "floatable" ||
            field.kind === "popoutable"
          ) {
            if (value === false) clean[field.key] = false;
          } else {
            clean[field.key] = value;
          }
        }
        cleanNodes[key] = clean as unknown as Pane;
        continue;
      }

      if (!hasOwn(raw, "flowAxis")) {
        return fail(`${path}.flowAxis: expected "x" | "y"`);
      }
      const flowAxisField = PIPE_STRUCTURAL_FIELDS.find((field) => field.kind === "flowAxis");
      const flowAxisReason = flowAxisField
        ? fieldValidationError(flowAxisField, raw.flowAxis)
        : null;
      if (flowAxisReason) return fail(`${path}.flowAxis: ${flowAxisReason}`);

      if (!hasOwn(raw, "children")) {
        return fail(`${path}.children: expected an array`);
      }
      const rawChildren = raw.children;
      if (!Array.isArray(rawChildren)) {
        return fail(`${path}.children: expected an array`);
      }
      const children: NodeId[] = [];
      const seenChildren = new Set<string>();
      for (const child of rawChildren) {
        if (typeof child !== "string") {
          return fail(`${path}.children: expected string ids`);
        }
        if (child.length === 0) {
          return fail(`${path}.children: expected non-empty string ids`);
        }
        if (DANGEROUS_KEYS.has(child)) {
          return fail(`${path}.children: forbidden key ${child}`);
        }
        if (seenChildren.has(child)) {
          return fail(`${path}.children: duplicate child ${child}`);
        }
        seenChildren.add(child);
        if (!hasOwn(rawNodes, child)) {
          return fail(`${path}.children: unknown node ${child}`);
        }
        children.push(child);
      }

      const clean: Record<string, unknown> = {
        kind: "pipe",
        id: key,
        flowAxis: raw.flowAxis,
        children,
      };
      for (const field of PIPE_FIELDS) {
        if (field.kind === "label") {
          const value = hasOwn(raw, "label") ? raw.label : undefined;
          const reason = fieldValidationError(field, value);
          if (reason) return fail(`${path}.label: ${reason}`);
          clean.label = value;
          continue;
        }
        if (!hasOwn(raw, field.key)) continue;
        const value = raw[field.key];
        if (value === undefined) {
          return fail(`${path}.${field.key}: expected a JSON value`);
        }
        const reason = fieldValidationError(field, value);
        if (reason) return fail(`${path}.${field.key}: ${reason}`);
        if (
          field.kind === "ungroupable" ||
          field.kind === "floatable" ||
          field.kind === "popoutable"
        ) {
          if (value === false) clean[field.key] = false;
        } else {
          clean[field.key] = value;
        }
      }
      cleanNodes[key] = clean as unknown as Pipe;
    }

    const rootNode = cleanNodes[rootId];
    if (!rootNode) return fail(`rootId: unknown node ${rootId}`);

    const parents = new Map<NodeId, NodeId>();
    const claimChild = (parentId: NodeId, childId: NodeId): string | null => {
      const existing = parents.get(childId);
      if (existing !== undefined) {
        return `nodes.${childId}: multiple parents ${existing} and ${parentId} (cycle or duplicate reference)`;
      }
      parents.set(childId, parentId);
      return null;
    };
    for (const [id, node] of Object.entries(cleanNodes)) {
      if (node.kind === "pipe") {
        for (const childId of node.children) {
          const err = claimChild(id, childId);
          if (err) return fail(err);
        }
      } else if (node.kind === "stack") {
        for (const item of node.items) {
          const err = claimChild(id, item.nodeId);
          if (err) return fail(err);
        }
      } else if (node.kind === "pane" && node.stackId) {
        const err = claimChild(id, node.stackId);
        if (err) return fail(err);
      }
    }
    if (parents.has(rootId)) {
      return fail(`rootId: ${rootId} has a parent (cycle or root is not top)`);
    }

    const visited = new Set<NodeId>();
    const stack: Array<{ id: NodeId; depth: number }> = [{ id: rootId, depth: 1 }];
    while (stack.length > 0) {
      const frame = stack.pop()!;
      const { id, depth } = frame;
      if (visited.has(id)) {
        return fail(`nodes.${id}: cycle or duplicate reference`);
      }
      visited.add(id);
      if (depth > maxDepth) {
        return fail(`nodes.${id}: depth ${depth} exceeds maxDepth ${maxDepth}`);
      }
      const node = cleanNodes[id];
      if (!node) return fail(`nodes.${id}: unknown node`);
      if (node.kind === "pipe") {
        for (let index = node.children.length - 1; index >= 0; index -= 1) {
          const childId = node.children[index]!;
          stack.push({ id: childId, depth: depth + 1 });
        }
      } else if (node.kind === "stack") {
        for (let index = node.items.length - 1; index >= 0; index -= 1) {
          const childId = node.items[index]!.nodeId;
          stack.push({ id: childId, depth: depth + 1 });
        }
      } else if (node.kind === "pane" && node.stackId) {
        stack.push({ id: node.stackId, depth: depth + 1 });
      }
    }
    if (visited.size !== Object.keys(cleanNodes).length) {
      for (const id of Object.keys(cleanNodes)) {
        if (!visited.has(id)) {
          return fail(`nodes.${id}: not reachable from root ${rootId}`);
        }
      }
    }
    return { ok: true, rootKind: rootNode.kind, nodes: cleanNodes };
  } catch (error) {
    return fail(`nodes: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Strictly validate a parsed/raw branch payload. Rejects unknown top-level or
 * node fields (including layer/global/UI fields), wrong format/version/schema
 * version, prototype pollution keys, dangling/duplicate/cyclic references,
 * unreachable nodes and configured size/depth overruns.
 */
export function validateBranchPayload(
  raw: unknown,
  options: BranchValidationOptions = {},
): BranchValidationResult {
  try {
    if (!isPlainRecord(raw)) return fail("payload: expected an object");
    for (const key of Object.keys(raw)) {
      if (DANGEROUS_KEYS.has(key)) return fail(`payload.${key}: forbidden key`);
      if (!PAYLOAD_KEYS.has(key)) return fail(`payload.${key}: unknown field`);
    }
    if (raw.format !== BRANCH_FORMAT) {
      return fail(`format: expected "${BRANCH_FORMAT}"`);
    }
    if (raw.version !== BRANCH_VERSION) {
      return fail(`version: expected ${BRANCH_VERSION}`);
    }
    if (raw.layoutVersion !== LAYOUT_VERSION) {
      return fail(`layoutVersion: expected ${LAYOUT_VERSION}`);
    }
    if (raw.rootKind !== "pane" && raw.rootKind !== "pipe" && raw.rootKind !== "stack") {
      return fail('rootKind: expected "pane" | "pipe" | "stack"');
    }
    if (typeof raw.rootId !== "string" || raw.rootId.length === 0) {
      return fail("rootId: expected a non-empty string");
    }
    if (DANGEROUS_KEYS.has(raw.rootId)) return fail("rootId: forbidden key");
    const subtree = validateBranchNodes(raw.nodes, raw.rootId, options);
    if (!subtree.ok) {
      return fail(subtree.error);
    }
    if (subtree.rootKind !== raw.rootKind) {
      return fail(`rootKind: expected "${subtree.rootKind}" to match node ${raw.rootId}`);
    }
    return {
      ok: true,
      payload: {
        format: BRANCH_FORMAT,
        version: BRANCH_VERSION,
        layoutVersion: LAYOUT_VERSION,
        rootKind: raw.rootKind,
        rootId: raw.rootId,
        nodes: subtree.nodes,
      },
    };
  } catch (error) {
    return fail(`payload: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Parse JSON text and strictly validate it as a branch payload. Never throws. */
export function parseBranchPayload(
  text: string,
  options: BranchValidationOptions = {},
): BranchParseResult {
  if (typeof text !== "string") return fail("payload: expected a string");
  const maxBytes = limitOption(options.maxBytes, DEFAULT_BRANCH_MAX_BYTES);
  const bytes = utf8ByteLength(text);
  if (bytes > maxBytes) {
    return fail(`payload: too large (${bytes} bytes > maxBytes ${maxBytes})`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch (error) {
    return fail(`payload: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  return validateBranchPayload(raw, options);
}

/**
 * Allocate deterministic, collision-free ids in target `doc` (preorder:
 * `import-pipe-N` / `import-pane-N`, skipping every existing id) and rewrite
 * the entire subtree's ids/children. Existing target nodes are never touched.
 * `focusPaneId` is the first pane in reading order (mapped), or `null`.
 * Optional `reservedIds` are avoided in addition to the ids in `doc.nodes`.
 */
export function remapBranchIds(
  doc: LayoutDoc,
  payload: BranchPayload,
  options: BranchRemapOptions = {},
): BranchRemapResult {
  const used = new Set<NodeId>(Object.keys(doc.nodes));
  for (const layer of doc.layers) used.add(layer.id);
  if (options.reservedIds) {
    for (const id of options.reservedIds) used.add(id);
  }
  const counters = { pane: 0, pipe: 0, stack: 0, item: 0 };
  const allocate = (kind: "pane" | "pipe" | "stack" | "item"): NodeId => {
    const prefix =
      kind === "pane"
        ? "import-pane-"
        : kind === "pipe"
          ? "import-pipe-"
          : kind === "stack"
            ? "import-stack-"
            : "import-item-";
    let next = counters[kind];
    let candidate = "";
    do {
      next += 1;
      candidate = `${prefix}${next}`;
    } while (used.has(candidate));
    counters[kind] = next;
    used.add(candidate);
    return candidate;
  };

  const idMap = new Map<NodeId, NodeId>();
  const order: NodeId[] = [];
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    if (seen.has(id)) return;
    const node = payload.nodes[id];
    if (!node) return;
    seen.add(id);
    idMap.set(id, allocate(node.kind));
    order.push(id);
    if (node.kind === "pipe") {
      for (const childId of node.children) visit(childId);
    } else if (node.kind === "stack") {
      for (const item of node.items) visit(item.nodeId);
    } else if (node.kind === "pane" && node.stackId) {
      visit(node.stackId);
    }
  };
  visit(payload.rootId);

  const nodes: Record<NodeId, LayoutNode> = {};
  for (const oldId of order) {
    const node = payload.nodes[oldId];
    const newId = idMap.get(oldId);
    if (!node || !newId) continue;
    if (node.kind === "pipe") {
      const clone = clonePipeRecord(node);
      clone.id = newId;
      clone.children = node.children
        .map((childId) => idMap.get(childId))
        .filter((childId): childId is NodeId => childId !== undefined);
      nodes[newId] = clone;
    } else if (node.kind === "stack") {
      const clone = cloneStackRecord(node);
      clone.id = newId;
      const itemIdMap = new Map<LayerId, LayerId>();
      clone.items = clone.items
        .map((item) => {
          const mappedNodeId = idMap.get(item.nodeId);
          if (!mappedNodeId) return null;
          const mappedItemId = allocate("item");
          itemIdMap.set(item.id, mappedItemId);
          return { ...item, id: mappedItemId, nodeId: mappedNodeId };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);
      if (typeof clone.activeItemId === "string") {
        const mappedActive = itemIdMap.get(clone.activeItemId);
        if (mappedActive) clone.activeItemId = mappedActive;
        else delete clone.activeItemId;
      }
      nodes[newId] = clone;
    } else {
      const clone = clonePaneRecord(node);
      clone.id = newId;
      if (clone.stackId !== undefined) {
        const mappedStackId = idMap.get(clone.stackId);
        if (mappedStackId) clone.stackId = mappedStackId;
        else delete clone.stackId;
      }
      nodes[newId] = clone;
    }
  }

  const rootId = idMap.get(payload.rootId);
  if (!rootId) return { rootId: payload.rootId, nodes: {}, focusPaneId: null };
  const firstPane = firstPaneInNodes(payload.nodes, payload.rootId);
  return {
    rootId,
    nodes,
    focusPaneId: firstPane ? (idMap.get(firstPane) ?? null) : null,
  };
}

function clampBranchIndex(index: number | undefined, length: number): number {
  if (index === undefined || !Number.isFinite(index)) return length;
  return Math.min(length, Math.max(0, Math.trunc(index)));
}

/**
 * Plan importing a validated branch into an existing target pipe.
 *
 * Returns `null` when `target.parentId` is not an existing pipe or the payload
 * is invalid. `target.index` is truncated/clamped to `0..children.length`
 * (omitted/non-finite appends). Uses only commands: `[insert-branch]` plus a
 * `focus-pane` command for `focusPaneId` when the branch contains a pane.
 */
export function planBranchImport(
  doc: LayoutDoc,
  payload: BranchPayload,
  target: BranchImportTarget,
): BranchImportPlan | null {
  const parentId = target?.parentId;
  if (typeof parentId !== "string" || parentId.length === 0) return null;
  const parent = getPipe(doc, parentId);
  if (!parent) return null;
  const validation = validateBranchPayload(payload);
  if (!validation.ok) return null;
  const index = clampBranchIndex(target.index, parent.children.length);
  const remapped = remapBranchIds(doc, validation.payload, {
    ...(target.reservedIds !== undefined ? { reservedIds: target.reservedIds } : {}),
  });
  const commands: LayoutCommand[] = [
    {
      type: "insert-branch",
      parentId: parent.id,
      index,
      rootId: remapped.rootId,
      nodes: remapped.nodes,
    },
  ];
  if (remapped.focusPaneId !== null) {
    commands.push({ type: "focus-pane", paneId: remapped.focusPaneId });
  }
  return {
    commands,
    rootId: remapped.rootId,
    focusPaneId: remapped.focusPaneId,
  };
}
