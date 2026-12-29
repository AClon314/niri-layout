/**
 * NodeSpec bridge exposing the native Pipe node kind to `@addonrpc/layer-layout`
 * traversals (validation, cloning, layer management, move planning, stage
 * rendering) without teaching the generic layer kernel about Pipe fields.
 */
import type { NodeId, NodeSpec } from "@addonrpc/layer-layout";
import type { Pipe } from "./doc.ts";

export const PIPE_NODE_SPEC: NodeSpec<Pipe> = {
  kind: "pipe",
  childIds: (pipe) => (Array.isArray(pipe.children) ? pipe.children : []),
  clone: (pipe) => {
    const next: Pipe = {
      ...pipe,
      children: Array.isArray(pipe.children) ? [...pipe.children] : [],
    };
    if (pipe.inputPriority !== undefined) {
      next.inputPriority =
        pipe.inputPriority === null
          ? null
          : {
              shortcuts: Array.isArray(pipe.inputPriority.shortcuts)
                ? [...pipe.inputPriority.shortcuts]
                : [],
              gestures: Array.isArray(pipe.inputPriority.gestures)
                ? [...pipe.inputPriority.gestures]
                : [],
            };
    }
    return next;
  },
  mapChildIds: (pipe, map) => ({
    ...pipe,
    children: (Array.isArray(pipe.children) ? pipe.children : [])
      .map(map)
      .filter((id): id is NodeId => id !== null),
  }),
  validate: (pipe, doc) => {
    if (!Array.isArray(pipe.children)) return "children must be an array";
    for (const child of pipe.children) {
      if (typeof child !== "string" || child.length === 0) {
        return "children must contain non-empty node ids";
      }
      if (!Object.prototype.hasOwnProperty.call(doc.nodes, child)) {
        return `unknown child node ${child}`;
      }
    }
    return null;
  },
  label: (pipe) =>
    pipe.label || (pipe.flowAxis === "y" ? "Vertical Pipe" : "Horizontal Pipe"),
};

export const PIPE_NODE_SPECS = {
  pipe: PIPE_NODE_SPEC,
} as const;
