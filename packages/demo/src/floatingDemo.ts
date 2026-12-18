/**
 * Demo-only floating-window seed/loader/content. The floating document lives
 * outside `LayoutDoc` and persists under its own localStorage key.
 */
import {
  createFloatingDoc,
  deserializeFloatingDoc,
  serializeFloatingDoc,
  type FloatingDoc,
  type FloatingWindow,
  type FloatingWindowId,
} from "@niri-layout/floating";
import type { Pane } from "@niri-layout/core";
import {
  ALL_PANE_KINDS,
  STORAGE_KEY,
  renderPaneContent,
  type PaneKind,
} from "./layoutDoc.ts";

export const FLOATING_STORAGE_KEY = `${STORAGE_KEY}/floating`;

export function seedFloatingDoc(): FloatingDoc {
  return createFloatingDoc([
    {
      id: "float-1",
      title: "graph · floating call graph",
      paneType: "graph",
      bounds: { x: 170, y: 110, width: 380, height: 260 },
    },
    {
      id: "float-2",
      title: "list · floating symbols",
      paneType: "list",
      bounds: { x: 570, y: 220, width: 340, height: 240 },
    },
  ]);
}

export interface FloatingBoot {
  doc: FloatingDoc;
  errors: string[];
  restored: boolean;
}

export function bootFloatingDoc(): FloatingBoot {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(FLOATING_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === null) {
    return { doc: seedFloatingDoc(), errors: [], restored: false };
  }
  const { doc, errors } = deserializeFloatingDoc(raw);
  if (errors.some((error) => error.startsWith("parse:"))) {
    return { doc: seedFloatingDoc(), errors, restored: false };
  }
  return { doc, errors, restored: true };
}

export function saveFloatingDoc(doc: FloatingDoc): void {
  try {
    window.localStorage.setItem(FLOATING_STORAGE_KEY, serializeFloatingDoc(doc));
  } catch {
    // Storage can be disabled or full; the demo keeps working in memory.
  }
}

export function renderFloatingDemoWindow(
  windowId: FloatingWindowId,
  slot: HTMLElement,
  window: FloatingWindow,
): void | (() => void) {
  const requested = window.paneType;
  const kind: PaneKind =
    requested && ALL_PANE_KINDS.includes(requested as PaneKind)
      ? (requested as PaneKind)
      : "list";
  const pane: Pane = {
    kind: "pane",
    id: windowId,
    title: window.title ?? windowId,
    paneType: kind,
  };
  return renderPaneContent(pane, slot, slot);
}
