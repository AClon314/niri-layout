/**
 * Unified pop-out surfaces.
 *
 * One capability, three targets:
 * - `"pip"`    Document Picture-in-Picture window (same realm: we mount directly
 *              into the PiP document, no serialization at all)
 * - `"window"` a new browser window/tab running `mountPopoutPage()` — this
 *              module opens it and replicates the layer's slice of the doc over
 *              a `BroadcastChannel` (same-origin)
 * - `"tab"`    same as `"window"`, just `window.open` without popup features
 *
 * The main `LayoutHandle` stays the single source of truth: the pop-out renders
 * a filtered document (one layer) and turns gestures into commands that are
 * dispatched through the host. Nothing here enters `LayoutDoc` except the
 * `layer.detached` flag, which lets a reload know the layer lives elsewhere and
 * lets the main renderer hide it.
 */
import {
  applyCommand,
  LAYOUT_VERSION,
  layerNodeIds,
  validateCommand,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
  type NodeId,
} from "@niri-layout/core";
import { mountLayout, type LayoutHandle, type MountOptions } from "./mount.ts";
import type { InteractionConfig } from "./pointer.ts";
import type { DragSourceInfo, NativeDragOrigin } from "./dnd/types.ts";
import {
  ensureStyles,
  type DensityMode,
  type ThemeMode,
} from "./styles.ts";

export type SurfaceKind = "pip" | "window" | "tab";

/** Everything the pop-out's second mount needs, minus the doc/plumbing. */
export type PopoutMountOptions = Omit<MountOptions, "doc" | "callbacks"> & {
  callbacks?: Omit<NonNullable<MountOptions["callbacks"]>, "onCommand" | "onFocus">;
};

export interface SurfaceOptions {
  layerId: LayerId;
  kind: SurfaceKind;
  /** Apply a command to the host (usually `history.apply` + `handle.layout.update`). */
  dispatch: (command: LayoutCommand) => void;
  /**
   * Apply a batch atomically as one undo step (when supported by the host).
   * Falls back to repeated `dispatch` calls when omitted.
   */
  dispatchBatch?: (commands: readonly LayoutCommand[]) => void;
  /** Entry page URL for `"window"` / `"tab"` surfaces (same origin). */
  url?: string;
  windowName?: string;
  windowFeatures?: string;
  /** BroadcastChannel name suffix; random by default. */
  channel?: string;
  /** Mount options for the pop-out's own `mountLayout` (renderPane, …). */
  mount?: PopoutMountOptions;
  /** PiP window size. */
  pipSize?: { width: number; height: number };
  /**
   * Copy the main document's `<link rel="stylesheet">` / `<style>` elements into
   * the PiP document (default true). Needed for host themes and pane content
   * styles; PiP is same-origin so links are re-fetched from cache.
   */
  copyStyles?: boolean;
  /** Called when the surface closes (user closed window, PiP closed, …). */
  onClose?: () => void;
  /**
   * Pointer/native drag out of this surface's layout root ("dock back").
   * Pointer Events cannot detect a cross-window drop target, so leaving a
   * pop-out surface treats the node as a request to move the existing main-doc
   * node back into the main layout. Return `true` when the host accepted the
   * request (skips the in-surface detach/wrap fallback).
   */
  onDockRequest?: (info: {
    layerId: LayerId;
    nodeId: NodeId;
    isPipe: boolean;
  }) => boolean | void;
}

export interface Surface {
  readonly kind: SurfaceKind;
  readonly layerId: LayerId;
  readonly window: Window | null;
  readonly closed: boolean;
  /** Bring the layer back and close the pop-out window. */
  close(): void;
}

// Theme variables are copied from computed style (all `--*` names), so adding
// a CSS variable needs no separate allow-list here.

/** Tag every native drag started inside a pop-out surface with its layer. */
function popoutOriginResolver(
  layerId: LayerId,
): (source: DragSourceInfo) => NativeDragOrigin {
  return (source) => ({
    layerId,
    nodeId: source.nodeId,
    kind: source.isPipe ? "pipe" : "pane",
  });
}


/** The slice of `doc` that belongs to `layerId`, ready to be mounted alone. */
export function filterDocForLayer(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  // Preserve every document-global property (version, resizeMode,
  // titleDoubleClick, and any future global fields); only slice layers/nodes.
  // A layer slice is never the host page: keep doc.ui fields but force
  // fullPage off so floating mini/pop-out mounts cannot steal the top layer.
  const { layers: _layers, nodes: _nodes, activeLayerId: _active, ui, ...rest } = doc;
  void _layers;
  void _nodes;
  void _active;
  const viewUi = ui?.fullPage ? { ...ui, fullPage: false } : ui;
  const globals = {
    ...rest,
    ...(viewUi !== undefined ? { ui: viewUi } : {}),
  };
  const layer = doc.layers.find((item) => item.id === layerId);
  if (!layer) {
    return {
      ...globals,
      version: doc.version ?? LAYOUT_VERSION,
      layers: [],
      nodes: {},
      activeLayerId: layerId,
    };
  }
  const nodes: LayoutDoc["nodes"] = {};
  for (const id of layerNodeIds(doc, layerId)) {
    const node = doc.nodes[id];
    if (node) nodes[id] = node;
  }
  const copy = { ...layer };
  delete copy.detached;
  // A pop-out surface is the layer's own viewport: main-stack visibility is
  // orthogonal and must not hide the detached content inside the pop-out.
  delete copy.visible;
  // Slices are always interactive and start at the local world origin: drop
  // canvas/through/opacity/window/follow presentation fields but keep the layer name.
  delete copy.world;
  delete copy.opacity;
  delete copy.pointerEvents;
  delete copy.window;
  delete copy.follow;
  return {
    ...globals,
    version: doc.version ?? LAYOUT_VERSION,
    layers: [copy],
    nodes,
    activeLayerId: layerId,
  };
}

/**
 * Open a pop-out surface for a layer. The layer must exist in the current doc.
 * Returns a handle whose `close()` brings the layer back.
 */
export function openSurface(handle: LayoutHandle, options: SurfaceOptions): Surface {
  const layer = handle.layout.doc.layers.find((item) => item.id === options.layerId);
  if (!layer) throw new Error(`niri-layout: unknown layer ${options.layerId}`);
  const container = handle.element;
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const channel = options.channel ?? `s${Math.random().toString(36).slice(2, 10)}`;
  const channelName = `niri-layout:${channel}`;

  let closed = false;
  let popupWindow: Window | null = null;
  let pipHandle: LayoutHandle | null = null;
  let channelPort: BroadcastChannel | null = null;
  let unsubscribe: (() => void) | null = null;
  let closePoll = 0;
  let popoutPageHide: (() => void) | null = null;

  const cleanup = (bringBack: boolean): void => {
    if (closed) return;
    closed = true;
    if (closePoll !== 0) {
      clearInterval(closePoll);
      closePoll = 0;
    }
    unsubscribe?.();
    unsubscribe = null;
    if (popoutPageHide) {
      doc.defaultView?.removeEventListener?.("pagehide", popoutPageHide);
      popoutPageHide = null;
    }
    try {
      channelPort?.postMessage({ t: "close" });
      channelPort?.close();
    } catch {
      // channel already closed
    }
    channelPort = null;
    pipHandle?.destroy();
    pipHandle = null;
    if (bringBack) {
      const current = handle.layout.doc.layers.find((item) => item.id === options.layerId);
      if (current?.detached) {
        options.dispatch({ type: "set-layer-detached", layerId: options.layerId, detached: false });
      }
    }
    options.onClose?.();
  };

  const sendDoc = (): void => {
    if (closed) return;
    channelPort?.postMessage({
      t: "doc",
      doc: filterDocForLayer(handle.layout.doc, options.layerId),
      // Main is the single source of truth: pop-out imports must avoid every
      // id in the full document, not just the mounted layer slice.
      reservedNodeIds: Object.keys(handle.layout.doc.nodes),
      // Pop-out pages only route drag-out back to the host when it can dock.
      dockBack: Boolean(options.onDockRequest),
    });
  };

  if (options.kind === "pip") {
    const builder = (win as unknown as {
      documentPictureInPicture?: {
        requestWindow(opts: { width: number; height: number }): Promise<Window>;
      };
    }).documentPictureInPicture;
    if (!builder) {
      throw new Error("niri-layout: documentPictureInPicture is not available in this browser");
    }
    const width = options.pipSize?.width ?? 720;
    const height = options.pipSize?.height ?? 480;
    const promise = builder.requestWindow({ width, height });
    promise.then(
      (pipWin) => {
        if (closed) {
          pipWin.close();
          return;
        }
        // Detach only once the PiP window really exists.
        options.dispatch({ type: "set-layer-detached", layerId: options.layerId, detached: true });
        popupWindow = pipWin;
        const pipDoc = pipWin.document;
        if (options.copyStyles !== false) copyDocumentStyles(doc, pipDoc);
        ensureStyles(pipDoc);
        const syncPipDocumentTheme = (): void => {
          if (container.dataset.theme) pipDoc.documentElement.dataset.theme = container.dataset.theme;
          if (container.dataset.density) pipDoc.documentElement.dataset.density = container.dataset.density;
          if (container.dataset.themeMode) pipDoc.documentElement.dataset.themeMode = container.dataset.themeMode;
          if (container.dataset.densityMode) pipDoc.documentElement.dataset.densityMode = container.dataset.densityMode;
          copyThemeVars(container, pipDoc);
          copyBodyTheme(doc, pipDoc);
        };
        syncPipDocumentTheme();
        const mountEl = pipDoc.createElement("div");
        mountEl.style.cssText = "position:fixed;inset:0;";
        pipDoc.body.appendChild(mountEl);
        const sync = (next: LayoutDoc): void => {
          pipHandle?.layout.update(filterDocForLayer(next, options.layerId));
          // Keep the PiP page chrome (root tokens/body background) aligned with
          // the host's latest resolved theme as doc.ui changes.
          syncPipDocumentTheme();
        };
        const sourceTheme = container.dataset.themeMode as ThemeMode | undefined;
        const sourceDensity = container.dataset.densityMode as DensityMode | undefined;
        const baseMount = options.mount ?? {};
        const baseAppearance = baseMount.appearance ?? {};
        const baseCallbacks = baseMount.callbacks ?? {};
        const baseInteraction = baseMount.interaction;
        const interaction: InteractionConfig | false =
          baseInteraction === false
            ? false
            : {
                ...(baseInteraction ?? {}),
                ...(options.onDockRequest
                  ? {
                      onDragOut: (info) => {
                        const handled = options.onDockRequest?.({
                          layerId: options.layerId,
                          nodeId: info.nodeId,
                          isPipe: info.isPipe,
                        });
                        return handled === true;
                      },
                    }
                  : {}),
                nativeDrag: {
                  ...(baseInteraction?.nativeDrag ?? {}),
                  origin: popoutOriginResolver(options.layerId),
                },
              };
        const theme = baseAppearance.theme ?? sourceTheme;
        const density = baseAppearance.density ?? sourceDensity;
        const mountInput: MountOptions = {
          ...baseMount,
          doc: filterDocForLayer(handle.layout.doc, options.layerId),
          interaction,
          appearance: {
            ...baseAppearance,
            ...(theme ? { theme } : {}),
            ...(density ? { density } : {}),
          },
          callbacks: {
            ...baseCallbacks,
            onCommand: (command) => options.dispatch(command),
          },
        };
        pipHandle = mountLayout(mountEl, mountInput);
        unsubscribe = handle.layout.onUpdate(sync);
        pipWin.addEventListener("pagehide", () => cleanup(true), { once: true });
      },
      () => {
        // PiP refused (permissions / gesture): leave the layer where it is.
        if (!closed) {
          closed = true;
          options.onClose?.();
        }
      },
    );
    return {
      kind: "pip",
      layerId: options.layerId,
      get window() {
        return popupWindow;
      },
      get closed() {
        return closed;
      },
      close() {
        cleanup(true);
        popupWindow?.close();
      },
    };
  }

  // window / tab: a separate document loads `options.url` and mounts itself.
  if (!options.url) {
    throw new Error(`niri-layout: a "${options.kind}" surface needs options.url (pop-out entry page)`);
  }
  const targetUrl = new URL(options.url, win.location.href);
  targetUrl.searchParams.set("layer", options.layerId);
  targetUrl.searchParams.set("channel", channel);
  const features =
    options.windowFeatures ?? (options.kind === "window" ? "popup=yes,width=1040,height=720" : "");
  const popup = win.open(
    targetUrl.toString(),
    options.windowName ?? (options.kind === "tab" ? "_blank" : `niri-layout-${options.layerId}`),
    features,
  );
  if (!popup) {
    throw new Error("niri-layout: the pop-out window was blocked (call openSurface from a user gesture)");
  }
  popupWindow = popup;
  const bc = new BroadcastChannel(channelName);
  channelPort = bc;
  bc.onmessage = (event: MessageEvent) => {
    const msg = event.data as
      | { t: "hello"; layerId?: string }
      | { t: "commands"; cmds?: unknown }
      | { t: "dock"; nodeId?: unknown; isPipe?: unknown }
      | { t: "bye" }
      | undefined;
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello") {
      sendDoc();
      return;
    }
    if (msg.t === "dock") {
      if (
        typeof msg.nodeId !== "string" ||
        msg.nodeId.trim().length === 0 ||
        typeof msg.isPipe !== "boolean"
      ) {
        return;
      }
      options.onDockRequest?.({
        layerId: options.layerId,
        nodeId: msg.nodeId,
        isPipe: msg.isPipe,
      });
      return;
    }
    if (msg.t === "commands" && Array.isArray(msg.cmds)) {
      // Main is the single source of truth: validate the whole transaction
      // against the live doc before dispatching it as one batch.
      let simulated = handle.layout.doc;
      const valid: LayoutCommand[] = [];
      for (const item of msg.cmds) {
        if (!item || typeof item !== "object") {
          valid.length = 0;
          break;
        }
        const command = item as LayoutCommand;
        if (validateCommand(simulated, command) !== null) {
          valid.length = 0;
          break;
        }
        simulated = applyCommand(simulated, command);
        valid.push(command);
      }
      if (valid.length > 0) {
        if (options.dispatchBatch) options.dispatchBatch(valid);
        else for (const command of valid) options.dispatch(command);
      }
      sendDoc();
      return;
    }
    if (msg.t === "bye") cleanup(true);
  };
  unsubscribe = handle.layout.onUpdate(sendDoc);
  closePoll = win.setInterval(() => {
    if (popup.closed) cleanup(true);
  }, 400);
  popoutPageHide = () => cleanup(false);
  doc.defaultView?.addEventListener?.("pagehide", popoutPageHide);

  options.dispatch({ type: "set-layer-detached", layerId: options.layerId, detached: true });
  return {
    kind: options.kind,
    layerId: options.layerId,
    get window() {
      return popupWindow;
    },
    get closed() {
      return closed;
    },
    close() {
      cleanup(true);
      try {
        popupWindow?.close();
      } catch {
        // cross-origin handle already gone
      }
    },
  };
}

export interface PopoutPageOptions extends PopoutMountOptions {
  /** Override the `?channel=` / `?layer=` query parameters. */
  channel?: string;
  layerId?: string;
  onHandle?: (handle: LayoutHandle) => void;
  /** Called with each received document before it is mounted/updated. */
  onDoc?: (doc: LayoutDoc) => void;
}

/**
 * Entry point for a pop-out document (`/popout.html?layer=…&channel=…`).
 * Mounts one layer, requests the doc from the opener over the channel, sends
 * commands back, and says `bye` on unload.
 */
export function mountPopoutPage(
  container: HTMLElement,
  options: PopoutPageOptions = {},
): { destroy(): void } {
  const params = new URLSearchParams(location.search);
  const channel = options.channel ?? params.get("channel") ?? "";
  const layerId = options.layerId ?? params.get("layer") ?? "";
  if (!channel || !layerId) {
    throw new Error("mountPopoutPage: ?channel= and ?layer= are required (open via openSurface)");
  }
  const {
    channel: _channel,
    layerId: _layerId,
    onHandle,
    onDoc,
    callbacks,
    ...mountOptions
  } = options;
  const bc = new BroadcastChannel(`niri-layout:${channel}`);
  let handle: LayoutHandle | null = null;
  let closed = false;
  let reservedNodeIds: string[] = [];
  let dockBack = false;
  const baseInteraction = mountOptions.interaction;
  const interaction: InteractionConfig | false =
    baseInteraction === false
      ? false
      : {
          ...(baseInteraction ?? {}),
          onDragOut: (info) => {
            if (dockBack) {
              bc.postMessage({
                t: "dock",
                nodeId: info.nodeId,
                isPipe: info.isPipe,
              });
              return true;
            }
            return baseInteraction?.onDragOut?.(info) ?? false;
          },
          nativeDrag: {
            ...(baseInteraction?.nativeDrag ?? {}),
            origin: popoutOriginResolver(layerId as LayerId),
            reservedNodeIds: () => reservedNodeIds,
          },
        };

  const onMessage = (event: MessageEvent): void => {
    const msg = event.data as
      | { t: "doc"; doc?: LayoutDoc; reservedNodeIds?: string[]; dockBack?: boolean }
      | { t: "close" }
      | undefined;
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "close") {
      window.close();
      return;
    }
    if (msg.t !== "doc" || !msg.doc) return;
    dockBack = msg.dockBack === true;
    if (Array.isArray(msg.reservedNodeIds)) reservedNodeIds = msg.reservedNodeIds;
    onDoc?.(msg.doc);
    if (!handle) {
      handle = mountLayout(container, {
        ...mountOptions,
        interaction,
        doc: msg.doc,
        callbacks: {
          ...(callbacks ?? {}),
          onCommand: (command) => bc.postMessage({ t: "commands", cmds: [command] }),
        },
      });
      onHandle?.(handle);
    } else {
      handle.layout.update(msg.doc);
    }
  };

  bc.onmessage = onMessage;
  const onPageHide = (): void => {
    if (closed) return;
    closed = true;
    bc.postMessage({ t: "bye" });
  };
  window.addEventListener("pagehide", onPageHide);
  bc.postMessage({ t: "hello", layerId });

  return {
    destroy() {
      closed = true;
      window.removeEventListener("pagehide", onPageHide);
      handle?.destroy();
      handle = null;
      bc.close();
    },
  };
}

function copyDocumentStyles(source: Document, target: Document): void {
  const head = target.head;
  for (const node of Array.from(source.querySelectorAll('link[rel="stylesheet"], style'))) {
    if (node.id === "niri-layout-base-styles") continue; // injected by ensureStyles
    const clone = target.importNode(node, true);
    head.appendChild(clone);
  }
}

function copyThemeVars(source: HTMLElement, target: Document): void {
  const computed = source.ownerDocument.defaultView?.getComputedStyle(source);
  if (!computed) return;
  const write = (name: string): void => {
    const value = computed.getPropertyValue(name).trim();
    if (value) target.documentElement.style.setProperty(name, value);
  };
  // Copy every custom property the host themed on the layout root.
  for (let index = 0; index < computed.length; index += 1) {
    const name = computed[index];
    if (name && name.startsWith("--")) write(name);
  }
}

function copyBodyTheme(source: Document, target: Document): void {
  const computed = source.defaultView?.getComputedStyle(source.body);
  if (!computed) return;
  target.body.style.background = computed.background || computed.backgroundColor;
  target.body.style.color = computed.color;
  target.body.style.font = computed.font;
  target.body.style.margin = "0";
  target.documentElement.style.height = "100%";
  target.body.style.height = "100%";
  target.body.style.overflow = "hidden";
}
