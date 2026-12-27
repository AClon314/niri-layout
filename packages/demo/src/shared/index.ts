/**
 * Headless shared demo logic barrel for cross-runtime consumers (web demo,
 * TUI renderer, tests). None of these modules touch DOM globals at import time.
 */
export * from "../layoutDoc.ts";
export * from "../blenderScenario.ts";
export * from "../scenarios.ts";
export * from "../metaLayers.ts";
export * from "../windowLayer.ts";
export * from "../branchTransfer.ts";
export * from "../demoHistory.ts";
export * from "../actionTarget.ts";
export * from "../keymap.ts";
export * from "../i18n.ts";
