/**
 * Pure layout action planner: turns host-independent intents (focus/move/
 * resize/close/toggle/cycle) into the same LayoutCommand batches for the DOM
 * adapter, the TUI and host toolbars. No DOM or runtime state lives here.
 */
import {
  activeLayer,
  getLayer,
  isLayerInteractive,
  isLayerLive,
  resolvePipeTraits,
} from "./doc.ts";
import type { Axis, LayerId, LayoutDoc, PaneId, StripPosition } from "./doc.ts";
import {
  moveCommandFor,
  movePipeCommandFor,
  neighborPane,
  resizeCommandFor,
  type Direction,
} from "./navigate.ts";
import type { LayoutGeometry } from "./geometry.ts";
import type { LayoutCommand } from "./commands.ts";
import { activePipeOf, removablePipeOf } from "./operations.ts";

export interface LayoutPipeMetaPreset {
  label: string;
  color: string;
}

export type LayoutAction =
  | { type: "focus"; direction: Direction }
  | { type: "move-pane"; direction: Direction }
  | { type: "move-pipe"; direction: Direction }
  | { type: "resize"; delta: number }
  | { type: "close-pane" }
  | { type: "close-pipe" }
  | { type: "toggle-pipe-flow" }
  | { type: "set-pipe-flow-axis"; flowAxis: Axis }
  | { type: "cycle-pipe-meta"; presets: readonly LayoutPipeMetaPreset[] }
  | { type: "cycle-strip-position"; order?: readonly StripPosition[] }
  | { type: "focus-relative-layer"; step: -1 | 1 }
  | { type: "focus-layer"; layerId: LayerId };

export interface LayoutActionPlan {
  /** Commands to apply (empty when the action is a no-op). */
  commands: LayoutCommand[];
  /** For focus: the target pane (host activates with camera/DOM focus). */
  focusPaneId?: PaneId | null;
  /** For layer focus: the resolved target layer. */
  targetLayerId?: LayerId;
  /** Human-readable label when a command is produced. */
  label?: string;
  /** Why no command was produced (host notification / TUI note). */
  reason?: string;
}

const DEFAULT_STRIP_ORDER: readonly StripPosition[] = ["bottom", "top", "left", "right"];

function activePaneIdOf(doc: LayoutDoc): PaneId | null {
  return activeLayer(doc)?.activePaneId ?? null;
}

/** Plan one host-independent layout action against an immutable doc. */
export function planLayoutAction(
  doc: LayoutDoc,
  geometry: LayoutGeometry,
  action: LayoutAction,
): LayoutActionPlan {
  switch (action.type) {
    case "focus": {
      const active = activePaneIdOf(doc);
      if (!active) return { commands: [], focusPaneId: null, reason: "no active pane" };
      const next = neighborPane(geometry, active, action.direction);
      if (!next) {
        return {
          commands: [],
          focusPaneId: null,
          reason: `edge: no pane ${action.direction} of ${active}`,
        };
      }
      return {
        commands: [{ type: "focus-pane", paneId: next }],
        focusPaneId: next,
        label: `focus ${next} (${action.direction})`,
      };
    }
    case "move-pane": {
      const active = activePaneIdOf(doc);
      if (!active) return { commands: [], reason: "no active pane" };
      const command = moveCommandFor(doc, active, action.direction);
      if (!command) {
        return { commands: [], reason: `no-op: move-pane ${action.direction}` };
      }
      return { commands: [command], label: `move-pane ${action.direction}` };
    }
    case "move-pipe": {
      const pipe = removablePipeOf(doc);
      if (!pipe) return { commands: [], reason: "no movable pipe here" };
      const command = movePipeCommandFor(doc, pipe.id, action.direction);
      if (!command) {
        return { commands: [], reason: `no-op: move-pipe ${pipe.id} ${action.direction}` };
      }
      return { commands: [command], label: `move-pipe ${pipe.id} ${action.direction}` };
    }
    case "resize": {
      const active = activePaneIdOf(doc);
      if (!active) return { commands: [], reason: "no active pane" };
      const command = resizeCommandFor(doc, active, action.delta, geometry);
      if (!command) return { commands: [], reason: "no-op: resize" };
      return {
        commands: [command],
        label: `resize-node ${action.delta > 0 ? "+" : ""}${action.delta}`,
      };
    }
    case "close-pane": {
      const active = activePaneIdOf(doc);
      if (!active) return { commands: [], reason: "no active pane" };
      return { commands: [{ type: "remove-pane", paneId: active }], label: `remove-pane ${active}` };
    }
    case "close-pipe": {
      const pipe = removablePipeOf(doc);
      if (!pipe) {
        return {
          commands: [],
          reason: "no removable pipe (the active pane sits in the layer root)",
        };
      }
      return { commands: [{ type: "remove-pipe", pipeId: pipe.id }], label: `remove-pipe ${pipe.id}` };
    }
    case "toggle-pipe-flow": {
      const pipe = activePipeOf(doc);
      if (!pipe) return { commands: [], reason: "no pipe for the active pane" };
      const flow = resolvePipeTraits(doc, pipe.id).flow === "tabs" ? "scroll" : "tabs";
      return {
        commands: [{ type: "set-pipe-traits", pipeId: pipe.id, patches: [{ trait: "flow", value: flow }] }],
        label: `set-pipe-flow ${pipe.id} ${flow}`,
      };
    }
    case "set-pipe-flow-axis": {
      const pipe = activePipeOf(doc);
      if (!pipe) return { commands: [], reason: "no pipe for the active pane" };
      if (pipe.flowAxis === action.flowAxis) {
        return { commands: [], reason: `no-op: flowAxis already ${action.flowAxis}` };
      }
      return {
        commands: [{ type: "set-pipe-flow-axis", pipeId: pipe.id, flowAxis: action.flowAxis }],
        label: `set-pipe-flow-axis ${pipe.id} ${action.flowAxis}`,
      };
    }
    case "cycle-pipe-meta": {
      const pipe = activePipeOf(doc);
      if (!pipe) return { commands: [], reason: "no pipe for the active pane" };
      if (action.presets.length === 0) return { commands: [], reason: "no group presets" };
      const current = action.presets.findIndex(
        (preset) => preset.label === pipe.label && preset.color === pipe.color,
      );
      const next =
        action.presets[(current + 1 + action.presets.length) % action.presets.length] ??
        action.presets[0]!;
      return {
        commands: [
          { type: "set-pipe-traits", pipeId: pipe.id, patches: [{ trait: "label", value: next.label }, { trait: "color", value: next.color }] },
        ],
        label: `set-pipe-meta ${pipe.id} ${next.label}`,
      };
    }
    case "cycle-strip-position": {
      const pipe = activePipeOf(doc);
      if (!pipe) return { commands: [], reason: "no pipe for the active pane" };
      const order = action.order ?? DEFAULT_STRIP_ORDER;
      if (order.length === 0) return { commands: [], reason: "empty strip order" };
      const current = resolvePipeTraits(doc, pipe.id).stripPosition;
      const next = order[(order.indexOf(current) + 1) % order.length] ?? order[0]!;
      return {
        commands: [{ type: "set-pipe-traits", pipeId: pipe.id, patches: [{ trait: "stripPosition", value: next }] }],
        label: `set-pipe-strip-position ${pipe.id} ${next}`,
      };
    }
    case "focus-relative-layer": {
      const activeIndex = doc.layers.findIndex((layer) => layer.id === doc.activeLayerId);
      if (activeIndex < 0) return { commands: [], reason: "no active layer" };
      for (let offset = 1; offset < doc.layers.length; offset += 1) {
        const layer = doc.layers[activeIndex + action.step * offset];
        if (!layer) break;
        if (!isLayerInteractive(layer)) continue;
        return {
          commands: [{ type: "focus-layer", layerId: layer.id }],
          targetLayerId: layer.id,
          label: `layer ${layer.id}`,
        };
      }
      return { commands: [], reason: "no layer in that direction" };
    }
    case "focus-layer": {
      const layer = getLayer(doc, action.layerId);
      if (!layer) return { commands: [], reason: `no layer ${action.layerId}` };
      if (!isLayerLive(layer)) {
        return { commands: [], reason: `layer ${layer.id} is hidden or detached` };
      }
      if (!isLayerInteractive(layer)) {
        return {
          commands: [],
          reason: `layer ${layer.id} is not interactive (pointerEvents: "none")`,
        };
      }
      return {
        commands: [{ type: "focus-layer", layerId: layer.id }],
        targetLayerId: layer.id,
        label: `layer ${layer.id}`,
      };
    }
  }
}
