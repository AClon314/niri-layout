/**
 * 分支切出/还原的纯计划原语：浮动窗口与 pop-out 共用。
 *
 * 只生成 core `LayoutCommand`，不读写 DOM、不改入参 doc，也不引入 core 新 API。
 * carrier 层和分支 id 由调用方分配；计划可整体交给 `applyCombined` / `applyBatch`
 * 成为单步历史（popout 保存时也可离线重放到副本）。
 */
import {
  PIPE_TRAIT_KEYS,
  activeLayer,
  defaultPipeTraits,
  findNodePosition,
  firstPaneInSubtree,
  getLayer,
  getNode,
  getPipe,
  isLayerInteractive,
  isLayerLive,
  layerOfNode,
  resolveNodeFloatable,
  resolveNodePopoutable,
  resolvePipeTraits,
  sameInputPriority,
  type Axis,
  type CrossSize,
  type Layer,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type NodeId,
  type PaneId,
  type InputPriority,
  type Pipe,
  type Size,
} from "@niri-layout/core";

/** 原父管道消失后沿祖先链回退的插入锚点。 */
export interface BranchAnchor {
  pipeId: NodeId;
  index: number;
}

/** 分支移动所需的全部槽位元数据（源位置 + carrier 标识）。 */
export interface BranchOrigin {
  carrierLayerId: LayerId;
  carrierRootId: NodeId;
  sourceLayerId: LayerId;
  sourceRootId: NodeId;
  sourceParentId: NodeId;
  sourceParentFlowAxis: Axis;
  sourceIndex: number;
  branchId: NodeId;
  branchKind: "pane" | "pipe";
  branchSize: Size | undefined;
  branchCrossSize: CrossSize | undefined;
  activePaneId: PaneId | null;
  fallbackAnchors: readonly BranchAnchor[];
}

/** 接收切出分支的临时层根管道（`label` 供根条带识别来源）。 */
export interface BranchCarrier {
  layerId: LayerId;
  rootId: NodeId;
  label: string;
  flowAxis?: Axis;
  detached?: boolean;
}

export interface BranchDetachOptions {
  /** 覆盖默认活动窗格（pop-out 取层 activePaneId；浮动默认取分支首 pane）。 */
  activePaneId?: PaneId | null;
  /** Protection mode (`float` checks floatable, `popout` checks popoutable). */
  mode?: "float" | "popout";
}

export interface BranchDetachPlan {
  origin: BranchOrigin;
  layer: Layer;
  rootPipe: Pipe;
  commands: LayoutCommand[];
}

export interface BranchRestoreOptions {
  /** origin 缺失（重载/导入后的浮动窗口）时由调用方提供 carrier 层。 */
  carrierLayerId?: LayerId;
  /** 源层不存在/不 live 时退到当前活动 live 层（浮窗停靠）；pop-out 保持原行为不迁移。 */
  fallbackToLiveLayer?: boolean;
}

function fallbackAnchorsFor(
  doc: LayoutDoc,
  rootId: NodeId,
  parentId: NodeId,
): BranchAnchor[] {
  const anchors: BranchAnchor[] = [];
  const seen = new Set<NodeId>();
  let cursorId = parentId;
  while (!seen.has(cursorId)) {
    seen.add(cursorId);
    const cursorPos = findNodePosition(doc, cursorId);
    if (!cursorPos) break;
    const grand = getPipe(doc, cursorPos.parentId);
    if (!grand) break;
    anchors.push({ pipeId: grand.id, index: cursorPos.index });
    if (grand.id === rootId) break;
    cursorId = grand.id;
  }
  return anchors;
}

function focusPaneOfBranch(
  doc: LayoutDoc,
  nodeId: NodeId,
  override: PaneId | null | undefined,
): PaneId | null {
  if (override !== undefined) return override;
  const node = getNode(doc, nodeId);
  if (!node) return null;
  if (node.kind === "pane") return node.id;
  const layer = layerOfNode(doc, nodeId);
  return firstPaneInSubtree(doc, nodeId) ?? layer?.activePaneId ?? null;
}

/**
 * 把 `nodeId` 所在分支切入新建的 carrier 层。保留源父（`keepSourcePipe`），
 * 单成员源管道不会自动 ungroup；分支在 carrier 中设为 `"fill"`。
 */
export function planBranchDetach(
  doc: LayoutDoc,
  nodeId: NodeId,
  carrier: BranchCarrier,
  options: BranchDetachOptions = {},
): BranchDetachPlan | null {
  const node = getNode(doc, nodeId);
  if (!node || node.kind === "stack") return null;
  const mode = options.mode ?? "float";
  if (mode === "popout" ? !resolveNodePopoutable(doc, nodeId) : !resolveNodeFloatable(doc, nodeId)) {
    return null;
  }
  const position = findNodePosition(doc, nodeId);
  if (!position) return null;
  const layerOfSource = layerOfNode(doc, nodeId);
  if (!layerOfSource || !isLayerLive(layerOfSource)) return null;
  const parent = getPipe(doc, position.parentId);
  if (!parent) return null;

  const activePaneId = focusPaneOfBranch(doc, nodeId, options.activePaneId);
  // Carry the source pipe's resolved inherited traits onto the carrier root
  // whenever they differ from schema defaults, so a popped-out/floating window
  // preserves all 16 settings (resizeMode/dragBackend/.../autoCloseEmpty).
  const sourceTraits = resolvePipeTraits(
    doc,
    node.kind === "pipe" ? nodeId : parent.id,
  );
  const defaultTraits = defaultPipeTraits();
  const traitFields: Record<string, unknown> = {};
  for (const trait of PIPE_TRAIT_KEYS) {
    const value = sourceTraits[trait];
    const fallback = defaultTraits[trait];
    if (trait === "inputPriority") {
      const priority = value as InputPriority;
      const fallbackPriority = fallback as InputPriority;
      if (!sameInputPriority(priority, fallbackPriority)) {
        traitFields[trait] = {
          shortcuts: [...priority.shortcuts],
          gestures: [...priority.gestures],
        };
      }
      continue;
    }
    if (value !== fallback) traitFields[trait] = value;
  }
  const rootPipe: Pipe = {
    kind: "pipe",
    id: carrier.rootId,
    flowAxis: carrier.flowAxis ?? "y",
    label: carrier.label,
    ...(traitFields as Partial<Pipe>),
    children: [],
  };
  const layer: Layer = {
    id: carrier.layerId,
    rootId: carrier.rootId,
    activePaneId: null,
    ...(carrier.detached ? { detached: true } : {}),
  };
  const origin: BranchOrigin = {
    carrierLayerId: carrier.layerId,
    carrierRootId: carrier.rootId,
    sourceLayerId: layerOfSource.id,
    sourceRootId: layerOfSource.rootId,
    sourceParentId: parent.id,
    sourceParentFlowAxis: parent.flowAxis,
    sourceIndex: position.index,
    branchId: nodeId,
    branchKind: node.kind,
    branchSize: node.size,
    branchCrossSize: node.crossSize,
    activePaneId,
    fallbackAnchors: fallbackAnchorsFor(doc, layerOfSource.rootId, parent.id),
  };
  const commands: LayoutCommand[] = [
    { type: "insert-layer", layer, nodes: { [rootPipe.id]: rootPipe } },
    node.kind === "pipe"
      ? {
          type: "move-pipe",
          pipeId: nodeId,
          parentId: carrier.rootId,
          index: 0,
          keepSourcePipe: true,
        }
      : {
          type: "move-pane",
          paneId: nodeId,
          parentId: carrier.rootId,
          index: 0,
          keepSourcePipe: true,
        },
    { type: "set-node-size", nodeId, size: "fill" },
    ...(activePaneId && doc.nodes[activePaneId]?.kind === "pane"
      ? [{ type: "focus-pane", paneId: activePaneId } as LayoutCommand]
      : []),
  ];
  return { origin, layer, rootPipe, commands };
}

/**
 * True when a detached pop-out carrier root became empty and its resolved
 * `autoCloseEmpty` trait allows closing the standalone surface.
 */
export function shouldAutoCloseCarrier(doc: LayoutDoc, carrierLayerId: LayerId): boolean {
  const layer = getLayer(doc, carrierLayerId);
  if (!layer) return false;
  const root = getPipe(doc, layer.rootId);
  if (!root || root.children.length > 0) return false;
  return resolvePipeTraits(doc, root.id).autoCloseEmpty === true;
}

/**
 * pop-out 入口：活动层中直接挂在根管道下、包含活动窗格的分支。
 * 与 `planBranchDetach` 相同，但活动窗格取 `layer.activePaneId`。
 */
export function planActiveRootBranchDetach(
  doc: LayoutDoc,
  carrier: BranchCarrier,
): BranchDetachPlan | null {
  const layer = activeLayer(doc);
  if (!layer || !layer.activePaneId) return null;
  const root = getPipe(doc, layer.rootId);
  if (!root) return null;
  const activePaneId = layer.activePaneId;
  let cursorId: NodeId = activePaneId;
  let position = findNodePosition(doc, cursorId);
  if (!position) return null;
  while (position.parentId !== root.id) {
    const parent = getNode(doc, position.parentId);
    if (!parent || parent.kind !== "pipe") return null;
    const parentPos = findNodePosition(doc, parent.id);
    if (!parentPos) return null;
    cursorId = parent.id;
    position = parentPos;
  }
  return planBranchDetach(doc, cursorId, carrier, { activePaneId, mode: "popout" });
}

function crossSizeRestoreCommand(
  nodeId: NodeId,
  crossSize: CrossSize | undefined,
): LayoutCommand | null {
  // core 只有数值 resize-nodes 可写 crossSize；token 保持现状（同轴时未被清除）。
  if (typeof crossSize !== "number" || !Number.isFinite(crossSize)) return null;
  return { type: "resize-nodes", sizes: [{ nodeId, crossSize }] };
}

/**
 * 停靠/关闭 pop-out 时的还原计划：survivors 按原父槽位（或原父已消失时的
 * 祖先锚点 / 活动 live 层根末尾）放回，恢复原 size（同轴）与数值 crossSize，
 * 移除 carrier 层并聚焦恢复的分支窗格。`origin` 缺失时只按活动 live 层根还原。
 */
export function planBranchRestore(
  doc: LayoutDoc,
  origin: BranchOrigin | undefined,
  options: BranchRestoreOptions = {},
): LayoutCommand[] {
  const carrierLayerId = origin?.carrierLayerId ?? options.carrierLayerId;
  if (!carrierLayerId) return [];
  const carrierLayer = getLayer(doc, carrierLayerId);
  if (!origin && !carrierLayer) return [];
  const layerStill = carrierLayer !== null;
  const carrierRoot = carrierLayer
    ? getPipe(doc, origin?.carrierRootId ?? carrierLayer.rootId)
    : null;
  const survivors = carrierRoot
    ? carrierRoot.children.filter((id) => Boolean(doc.nodes[id]))
    : [];

  // Never pick the carrier being restored as its own fallback destination
  // (e.g. a reloaded window layer is active, then docked without origin).
  const active = activeLayer(doc);
  const liveCandidates = [...doc.layers]
    .reverse()
    .filter((layer) => layer.id !== carrierLayerId && isLayerLive(layer));
  // Prefer an interactive live layer so pointer-through demo chrome layers
  // (toolbar/status) never become fallback dock destinations.
  const liveFallback =
    (active && active.id !== carrierLayerId ? active : null) ??
    liveCandidates.find((layer) => isLayerInteractive(layer)) ??
    liveCandidates[0] ??
    null;
  let destLayer: Layer | null;
  if (origin) {
    const sourceLayer = getLayer(doc, origin.sourceLayerId);
    const sourceUsable =
      sourceLayer !== null &&
      (!options.fallbackToLiveLayer || isLayerLive(sourceLayer));
    destLayer = sourceUsable
      ? sourceLayer
      : options.fallbackToLiveLayer
        ? liveFallback
        : null;
  } else {
    destLayer = liveFallback;
  }

  const commands: LayoutCommand[] = [];
  if (destLayer) {
    let destParentId: NodeId | null = null;
    let destIndex = 0;
    if (origin && destLayer.id === origin.sourceLayerId) {
      const originalParent = getPipe(doc, origin.sourceParentId);
      if (originalParent && layerOfNode(doc, originalParent.id)?.id === destLayer.id) {
        destParentId = originalParent.id;
        destIndex = origin.sourceIndex;
      } else {
        const anchor = origin.fallbackAnchors.find((item) => {
          const pipe = getPipe(doc, item.pipeId);
          return Boolean(pipe && layerOfNode(doc, pipe.id)?.id === destLayer.id);
        });
        if (anchor) {
          destParentId = anchor.pipeId;
          destIndex = anchor.index;
        }
      }
    }
    if (destParentId === null) {
      destParentId = destLayer.rootId;
      destIndex = getPipe(doc, destLayer.rootId)?.children.length ?? 0;
    }
    const destParent = getPipe(doc, destParentId);
    if (destParent) {
      const destFlowAxis = destParent.flowAxis;
      const branchStillExists = Boolean(origin && doc.nodes[origin.branchId]);
      let offset = 0;
      for (const childId of survivors) {
        const child = doc.nodes[childId];
        if (!child) continue;
        const targetIndex = Math.max(0, destIndex + offset);
        commands.push(
          child.kind === "pipe"
            ? {
                type: "move-pipe",
                pipeId: childId,
                parentId: destParentId,
                index: targetIndex,
                keepSourcePipe: true,
              }
            : {
                type: "move-pane",
                paneId: childId,
                parentId: destParentId,
                index: targetIndex,
                keepSourcePipe: true,
              },
        );
        offset += 1;
        if (!origin) continue;
        const sameAxis = destFlowAxis === origin.sourceParentFlowAxis;
        if (childId === origin.branchId) {
          commands.push({
            type: "set-node-size",
            nodeId: childId,
            size: sameAxis ? (origin.branchSize ?? null) : null,
          });
          if (sameAxis) {
            const cross = crossSizeRestoreCommand(childId, origin.branchCrossSize);
            if (cross) commands.push(cross);
          }
        } else if (!branchStillExists && sameAxis) {
          if (origin.branchSize !== undefined) {
            commands.push({ type: "set-node-size", nodeId: childId, size: origin.branchSize });
          }
          const cross = crossSizeRestoreCommand(childId, origin.branchCrossSize);
          if (cross) commands.push(cross);
        }
      }
    }
  }

  if (layerStill) commands.push({ type: "remove-layer", layerId: carrierLayerId });

  if (destLayer) {
    let focusPane: PaneId | null = null;
    if (
      origin &&
      origin.activePaneId &&
      doc.nodes[origin.activePaneId]?.kind === "pane"
    ) {
      focusPane = origin.activePaneId;
    }
    if (!focusPane) {
      for (const childId of survivors) {
        const paneId = firstPaneInSubtree(doc, childId);
        if (paneId) {
          focusPane = paneId;
          break;
        }
      }
    }
    if (focusPane) commands.push({ type: "focus-pane", paneId: focusPane });
    if (isLayerLive(destLayer)) {
      commands.push({ type: "focus-layer", layerId: destLayer.id });
    }
  }
  return commands;
}
