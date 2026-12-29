/**
 * `@niri-layout/core/stack` — lightweight Stack/Pane layer-management kernel.
 *
 * Zero runtime dependency on Pipe commands / traits / geometry / branch code.
 * Documents are standard `LayoutDoc` values (same schema and version) and can
 * be passed to the full `@niri-layout/core` package.
 */
export * from "./primitives.ts";
export * from "./commands.ts";
export * from "./geometry.ts";
export * from "./history.ts";
export * from "./layerManager.ts";
export * from "../canvas.ts";
export * from "../move.ts";
