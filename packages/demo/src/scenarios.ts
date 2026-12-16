/**
 * Demo scenario registry: code-graph (default) and a mock Blender workspace.
 * Each scenario owns a deterministic seed; switching resets history and closes
 * pop-out surfaces first, so runtime state never leaks between presets.
 */
import type { LayoutDoc } from "@niri-layout/core";
import { seedDoc } from "./layoutDoc.ts";
import { blenderSeedDoc } from "./blenderScenario.ts";

export type ScenarioId = "code-graph" | "blender";

export interface ScenarioDefinition {
  id: ScenarioId;
  seed(): LayoutDoc;
}

export const SCENARIOS: readonly ScenarioDefinition[] = [
  { id: "code-graph", seed: seedDoc },
  { id: "blender", seed: blenderSeedDoc },
];

export function isScenarioId(value: unknown): value is ScenarioId {
  return value === "code-graph" || value === "blender";
}

export function scenarioSeed(id: ScenarioId): LayoutDoc {
  return (SCENARIOS.find((scenario) => scenario.id === id) ?? SCENARIOS[0]!).seed();
}
