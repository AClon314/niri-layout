/**
 * Demo Layers panel shell wiring.
 *
 * The shared, data-source-driven component lives in `@niri-layout/dom`
 * (`mountLayerManager`). Demo supplies the global data source plus its stage
 * HUD host hooks; pure helpers remain re-exported for tests and host code.
 */
import { createLayerManagerDataSource } from "@niri-layout/core";
import {
  mountLayerManager,
  type LayersPanelController,
  type LayersPanelHost,
} from "@niri-layout/dom";

export {
  planDuplicateLayer,
  planGroupLayers,
  planNewLayer,
  planUngroupLayer,
} from "@niri-layout/core";

export {
  COPY_GLYPH,
  DEFAULT_LAYER_VIEWPORT,
  EYE_OFF_GLYPH,
  EYE_OPEN_GLYPH,
  FIT_GLYPH,
  FOLDER_GLYPH,
  GEAR_GLYPH,
  LAYERS_GLYPH,
  LAYERS_PANEL_MARGIN,
  LAYERS_PANEL_MIN_HEIGHT,
  LAYERS_PANEL_MIN_WIDTH,
  LAYERS_PANEL_STORAGE_KEY,
  LOCK_GLYPH,
  MOVE_GLYPH,
  NEW_LAYER_WORLD_GAP,
  PIN_FILLED_GLYPH,
  PIN_GLYPH,
  PLUS_GLYPH,
  THUMB_EMPTY_GLYPH,
  TRASH_GLYPH,
  UNGROUP_GLYPH,
  UNLOCK_GLYPH,
  clampLayersPanelFrame,
  collectGlobalLayersTreePage,
  copyLayerId,
  deleteLayerCommand,
  deriveLayerRowStates,
  docIndexToVisualIndex,
  formatOpacityPercent,
  layerDisplayName,
  layerThumbnailBlocks,
  listedDocIndexToVisualIndex,
  listedVisualIndexToDocIndex,
  loadLayersPanelFrame,
  moveLayerCommandForVisualTarget,
  moveLayerVisualStep,
  newLayerInsertionIndex,
  normalizeLayerNameInput,
  opacityCommand,
  opacityCommandValue,
  opacityToPercent,
  parseLayersPanelFrame,
  parseOpacityPercent,
  renameCommand,
  resizeLayersPanelFrame,
  resolveSelectedLayerId,
  saveLayersPanelFrame,
  serializeLayersPanelFrame,
  visualIndexToDocIndex,
  visualLayers,
  type DuplicateLayerPlan,
  type GlobalLayersTreePage,
  type LayerRowState,
  type LayersPanelController,
  type LayersPanelFrame,
  type LayersPanelHost,
  type LayerThumbBlock,
  type NewLayerPlan,
} from "@niri-layout/dom";

/** Create the global HUD layers panel using the shared component. */
export function createLayersPanel(input: {
  container: HTMLElement;
  list: HTMLElement;
  host: LayersPanelHost;
}): LayersPanelController {
  const dataSource = createLayerManagerDataSource(input.host.getDoc, { kind: "global" });
  return mountLayerManager(input.container, {
    dataSource,
    variant: "hud",
    t: input.host.t,
    getDoc: input.host.getDoc,
    host: input.host,
    list: input.list,
  }) as LayersPanelController;
}
