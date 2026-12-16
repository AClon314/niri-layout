/**
 * Unified pop-out surfaces.
 *
 * One capability, four targets:
 * - `"layer"`  in-document layer (no pop-out; the host just focuses it)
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
  LAYOUT_VERSION,
  layerNodeIds,
  validateCommand,
  type LayerId,
  type LayoutCommand,
  type LayoutDoc,
} from "@niri-layout/core";
import { mountLayout, type LayoutHandle, type MountOptions } from "./mount.ts";
import {
  ensureStyles,
  type DensityMode,
  type DensityName,
  type ThemeMode,
  type ThemeName,
} from "./styles.ts";
import type { InteractionConfig } from "./pointer.ts";

export type SurfaceKind = "layer" | "pip" | "window" | "tab";

/** Everything the pop-out's second mount needs, minus the doc/plumbing. */
export type PopoutMountOptions = Omit<MountOptions, "doc" | "onCommand" | "onFocus">;

export interface SurfaceOptions {
  layerId: LayerId;
  kind: Exclude<SurfaceKind, "layer">;
  /** Apply a command to the host (usually `history.apply` + `handle.update`). */
  dispatch: (command: LayoutCommand) => void;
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
}

export interface Surface {
  readonly kind: SurfaceKind;
  readonly layerId: LayerId;
  readonly window: Window | null;
  readonly closed: boolean;
  /** Bring the layer back and close the pop-out window. */
  close(): void;
}

const KNOWN_CSS_VARS = [
  "--layout-gap",
  "--layout-padding",
  "--layout-radius",
  "--layout-transition",
  "--layout-header-size",
  "--layout-font-family",
  "--layout-font-size",
  "--layout-font-size-sm",
  "--layout-font-size-xs",
  "--layout-control-size",
  "--layout-ui-gap",
  "--layout-camera-duration",
  "--layout-camera-easing",
  "--layout-accent",
  "--layout-bg",
  "--layout-layer-bg",
  "--layout-pipe-bg",
  "--layout-pane-bg",
  "--layout-pane-border",
  "--layout-pane-header-bg",
  "--layout-pane-header-fg",
  "--layout-tab-bg",
  "--layout-tab-active",
  "--layout-min-pane-width",
  "--layout-min-pane-height",
  "--layout-min-pipe-size",
  "--layout-max-pipe-size",
  "--layout-collapsed-width",
];

/** The slice of `doc` that belongs to `layerId`, ready to be mounted alone. */
export function filterDocForLayer(doc: LayoutDoc, layerId: LayerId): LayoutDoc {
  const layer = doc.layers.find((item) => item.id === layerId);
  if (!layer) {
    return { version: LAYOUT_VERSION, layers: [], nodes: {}, activeLayerId: layerId };
  }
  const nodes: LayoutDoc["nodes"] = {};
  for (const id of layerNodeIds(doc, layerId)) {
    const node = doc.nodes[id];
    if (node) nodes[id] = node;
  }
  const copy = { ...layer };
  delete copy.detached;
  return {
    version: LAYOUT_VERSION,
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
  const layer = handle.doc.layers.find((item) => item.id === options.layerId);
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
  let popoutUnload: (() => void) | null = null;

  const cleanup = (bringBack: boolean): void => {
    if (closed) return;
    closed = true;
    if (closePoll !== 0) {
      clearInterval(closePoll);
      closePoll = 0;
    }
    unsubscribe?.();
    unsubscribe = null;
    if (popoutUnload) {
      doc.defaultView?.removeEventListener?.("pagehide", popoutUnload);
      popoutUnload = null;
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
      const current = handle.doc.layers.find((item) => item.id === options.layerId);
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
      doc: filterDocForLayer(handle.doc, options.layerId),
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
        copyThemeVars(container, pipDoc);
        copyBodyTheme(doc, pipDoc);
        const mountEl = pipDoc.createElement("div");
        mountEl.style.cssText = "position:fixed;inset:0;";
        pipDoc.body.appendChild(mountEl);
        const sync = (next: LayoutDoc): void => {
          pipHandle?.update(filterDocForLayer(next, options.layerId));
        };
        const sourceTheme = container.dataset.themeMode as ThemeMode | undefined;
        const sourceDensity = container.dataset.densityMode as DensityMode | undefined;
        const mountInput: MountOptions = {
          ...(options.mount ?? {}),
          ...(options.mount?.theme === undefined && sourceTheme ? { theme: sourceTheme } : {}),
          ...(options.mount?.density === undefined && sourceDensity ? { density: sourceDensity } : {}),
          doc: filterDocForLayer(handle.doc, options.layerId),
          onCommand: (command) => options.dispatch(command),
        };
        pipHandle = mountLayout(mountEl, mountInput);
        unsubscribe = handle.onUpdate(sync);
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
      | { t: "command"; cmd?: LayoutCommand }
      | { t: "bye" }
      | undefined;
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello") {
      sendDoc();
      return;
    }
    if (msg.t === "command" && msg.cmd) {
      // Main is the single source of truth: re-validate against the live doc.
      if (validateCommand(handle.doc, msg.cmd) === null) options.dispatch(msg.cmd);
      sendDoc();
      return;
    }
    if (msg.t === "bye") cleanup(true);
  };
  unsubscribe = handle.onUpdate(sendDoc);
  closePoll = win.setInterval(() => {
    if (popup.closed) cleanup(true);
  }, 400);
  doc.defaultView?.addEventListener?.("pagehide", () => cleanup(false));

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

export interface PopoutPageOptions {
  i18n?: PopoutMountOptions["i18n"];
  renderPane?: PopoutMountOptions["renderPane"];
  paneClass?: PopoutMountOptions["paneClass"];
  onAddPane?: PopoutMountOptions["onAddPane"];
  onPipeLabelClick?: PopoutMountOptions["onPipeLabelClick"];
  onPipeRenameRequest?: PopoutMountOptions["onPipeRenameRequest"];
  interactive?: PopoutMountOptions["interactive"] | InteractionConfig | false;
  options?: PopoutMountOptions["options"];
  bounds?: PopoutMountOptions["bounds"];
  measure?: PopoutMountOptions["measure"];
  maxSplitterChildren?: PopoutMountOptions["maxSplitterChildren"];
  showSplitters?: PopoutMountOptions["showSplitters"];
  theme?: ThemeMode;
  onThemeChange?: (theme: ThemeName, mode: ThemeMode) => void;
  density?: DensityMode;
  onDensityChange?: (density: DensityName, mode: DensityMode) => void;
  /** Override the `?channel=` / `?layer=` query parameters. */
  channel?: string;
  layerId?: string;
  onHandle?: (handle: LayoutHandle) => void;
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
  const bc = new BroadcastChannel(`niri-layout:${channel}`);
  let handle: LayoutHandle | null = null;
  let closed = false;

  const onMessage = (event: MessageEvent): void => {
    const msg = event.data as
      | { t: "doc"; doc?: LayoutDoc }
      | { t: "close" }
      | undefined;
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "close") {
      window.close();
      return;
    }
    if (msg.t !== "doc" || !msg.doc) return;
    if (!handle) {
      handle = mountLayout(container, {
        doc: msg.doc,
        ...(options.i18n ? { i18n: options.i18n } : {}),
        ...(options.options ? { options: options.options } : {}),
        ...(options.bounds ? { bounds: options.bounds } : {}),
        ...(options.renderPane ? { renderPane: options.renderPane } : {}),
        ...(options.paneClass ? { paneClass: options.paneClass } : {}),
        ...(options.onAddPane ? { onAddPane: options.onAddPane } : {}),
        ...(options.onPipeLabelClick ? { onPipeLabelClick: options.onPipeLabelClick } : {}),
        ...(options.onPipeRenameRequest
          ? { onPipeRenameRequest: options.onPipeRenameRequest }
          : {}),
        ...(options.interactive !== undefined ? { interactive: options.interactive } : {}),
        ...(options.measure !== undefined ? { measure: options.measure } : {}),
        ...(options.maxSplitterChildren !== undefined
          ? { maxSplitterChildren: options.maxSplitterChildren }
          : {}),
        ...(options.showSplitters !== undefined
          ? { showSplitters: options.showSplitters }
          : {}),
        ...(options.theme !== undefined ? { theme: options.theme } : {}),
        ...(options.onThemeChange ? { onThemeChange: options.onThemeChange } : {}),
        ...(options.density !== undefined ? { density: options.density } : {}),
        ...(options.onDensityChange ? { onDensityChange: options.onDensityChange } : {}),
        onCommand: (command) => bc.postMessage({ t: "command", cmd: command }),
      });
      options.onHandle?.(handle);
    } else {
      handle.update(msg.doc);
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
  for (const name of KNOWN_CSS_VARS) write(name);
  // Anything else the host themed with custom properties on the layout root.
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
