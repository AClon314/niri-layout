import {
  isLayerVisible,
  resolveLayerOpacity,
  resolveLayerWorld,
  type Layer,
  type LayoutDoc,
} from "@niri-layout/core";
import {
  DEMO_STATUS_LAYER_ID,
  DEMO_TOOLBAR_LAYER_ID,
  META_LAYERS_LAYER_ID,
} from "./metaLayers.ts";

export interface DemoChromeElements {
  toolbarEl: HTMLElement;
  statusEl: HTMLElement;
  layersEl: HTMLElement;
  isLayersOpen(): boolean;
  onMetaLayersHidden?: () => void;
  onMetaLayersShown?: () => void;
}

function syncChromeElement(el: HTMLElement, layer: Layer | undefined): void {
  if (!layer) {
    el.hidden = false;
    el.style.removeProperty("opacity");
    el.style.removeProperty("transform");
    delete el.dataset.layerHidden;
    return;
  }
  const visible = isLayerVisible(layer);
  el.hidden = !visible;
  if (!visible) el.dataset.layerHidden = "true";
  else delete el.dataset.layerHidden;
  const opacity = resolveLayerOpacity(layer);
  if (opacity < 1) el.style.opacity = String(opacity);
  else el.style.removeProperty("opacity");
  const world = resolveLayerWorld(layer);
  if (world.x !== 0 || world.y !== 0) {
    el.style.transform = `translate3d(${world.x}px, ${world.y}px, 0)`;
  } else {
    el.style.removeProperty("transform");
  }
}

/**
 * Mirror `toolbar`, `status`, and `_layers` layer metadata (`visible`, `opacity`,
 * `world`) onto the live demo chrome elements.
 */
export function syncDemoChromeFromDoc(
  doc: LayoutDoc,
  elements: DemoChromeElements,
): void {
  const toolbarLayer = doc.layers.find((layer) => layer.id === DEMO_TOOLBAR_LAYER_ID);
  const statusLayer = doc.layers.find((layer) => layer.id === DEMO_STATUS_LAYER_ID);
  const layersLayer = doc.layers.find((layer) => layer.id === META_LAYERS_LAYER_ID);

  syncChromeElement(elements.toolbarEl, toolbarLayer);
  syncChromeElement(elements.statusEl, statusLayer);

  if (layersLayer) {
    const opacity = resolveLayerOpacity(layersLayer);
    if (opacity < 1) elements.layersEl.style.opacity = String(opacity);
    else elements.layersEl.style.removeProperty("opacity");
    const visible = isLayerVisible(layersLayer);
    const open = elements.isLayersOpen();
    if (!visible && open) {
      elements.onMetaLayersHidden?.();
    } else if (visible && !open) {
      elements.onMetaLayersShown?.();
    }
  } else {
    elements.layersEl.style.removeProperty("opacity");
  }
}
