import { expect, test, type Page } from "@playwright/test";
import { setPopoutMode } from "./helpers.ts";
import {
  CHROMIUM_MOBILE_DND_BUG_FORM_URL,
  CHROMIUM_MOBILE_DND_BUG_URL,
  LEGACY_DRAG_BACKEND_STORAGE_KEY as LEGACY_KEY,
} from "./testEnv.ts";

/**
 * Native HTML5 Drag & Drop backend + doc-level dragBackend coverage:
 * toolbar/doc JSON/undo/persistence, real mouse same-window native drag,
 * synthetic cross-window branch copy/invalid payloads, same-window move
 * (no copy), pop-out -> main move + autoCloseEmpty, iframe shield/drop and
 * same-origin popout/window-layer synchronization from the owning LayoutDoc.
 */

const NATIVE_MIME = "application/x-niri-layout+branch+json";
const NATIVE_KIND_MIME = "application/x-niri-layout+branch-kind";
const NATIVE_ORIGIN_MIME = "application/x-niri-layout+origin";

interface DocSnapshot {
  activeLayerId: string;
  activePane: Record<string, string | null>;
  children: Record<string, string[]>;
  panes: number;
  nodeIds: string[];
}

async function snapshot(page: Page): Promise<DocSnapshot> {
  return page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const children: Record<string, string[]> = {};
    const activePane: Record<string, string | null> = {};
    let panes = 0;
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pipe") children[node.id] = [...node.children];
      if (node.kind === "pane") panes += 1;
    }
    for (const layer of doc.layers) activePane[layer.id] = layer.activePaneId;
    return {
      activeLayerId: doc.activeLayerId,
      activePane,
      children,
      panes,
      nodeIds: Object.keys(doc.nodes).sort(),
    };
  });
}

interface NativePreviewCall {
  className: string;
  text: string;
  isElement: boolean;
  paneCount: number;
  pipeCount: number;
  identityCount: number;
  selfIdentity: string[];
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  connected: boolean;
  theme: string | null;
  density: string | null;
  position: string;
  display: string;
  opacity: string;
}

/**
 * Wrap `DataTransfer.prototype.setDragImage` so tests can assert the native
 * backend supplies the shared custom `.nl-drag-ghost` preview instead of the
 * browser's default translucent drag image. The original is still invoked
 * (synthetic DataTransfer failures are swallowed).
 */
async function installNativePreviewRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store: unknown[] = [];
    Object.defineProperty(window, "__nativeDragPreviewCalls", {
      value: store,
      writable: true,
      configurable: true,
    });
    const proto = DataTransfer.prototype;
    const original = proto.setDragImage;
    proto.setDragImage = function (
      this: DataTransfer,
      element: Element,
      x: number,
      y: number,
    ): void {
      const el = element instanceof HTMLElement ? element : null;
      const style = el ? getComputedStyle(el) : null;
      const rect = el?.getBoundingClientRect();
      store.push({
        className: el?.className ?? "",
        text: el?.textContent ?? "",
        isElement: Boolean(el?.classList.contains("is-element")),
        paneCount: el?.querySelectorAll(".nl-pane").length ?? 0,
        pipeCount: el?.querySelectorAll(".nl-pipe").length ?? 0,
        identityCount:
          el?.querySelectorAll(
            "[data-node-id], [data-pane-id], [data-layer-id], [data-pipe-id], [data-child-id], [id]",
          ).length ?? 0,
        selfIdentity: el
          ? ["data-node-id", "data-pane-id", "data-layer-id", "data-pipe-id", "data-child-id", "id"].filter(
              (name) => el.hasAttribute(name),
            )
          : [],
        width: rect?.width ?? 0,
        height: rect?.height ?? 0,
        offsetX: x,
        offsetY: y,
        connected: Boolean(el?.isConnected),
        theme: el?.dataset.theme ?? null,
        density: el?.dataset.density ?? null,
        position: style?.position ?? "",
        display: style?.display ?? "",
        opacity: style?.opacity ?? "",
      });
      try {
        return original.call(this, element, x, y);
      } catch {
        return undefined;
      }
    } as typeof proto.setDragImage;
  });
}

async function previewCalls(page: Page): Promise<NativePreviewCall[]> {
  return page.evaluate(
    () =>
      ((window as unknown as { __nativeDragPreviewCalls?: NativePreviewCall[] })
        .__nativeDragPreviewCalls ?? []),
  );
}

async function resetPreviewCalls(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = (window as unknown as { __nativeDragPreviewCalls?: unknown[] })
      .__nativeDragPreviewCalls;
    if (store) store.length = 0;
  });
}

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(240);
}

async function switchToNative(page: Page): Promise<void> {
  await page.evaluate(() => window.__niriDemo.setDragBackend("native"));
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.dragBackendPreference()))
    .toBe("native");
  await dismissChip(page);
}

/** The in-flow notification chip changes stage height; dismiss it before pointer math. */
async function dismissChip(page: Page): Promise<void> {
  const chip = page.locator("#chip");
  if (await chip.isVisible()) {
    await page.locator("#chip-dismiss").click();
    await expect(chip).toBeHidden();
    await page.waitForTimeout(80);
  }
}

interface CapturedDrag {
  json: string;
  kind: string;
  origin: string;
}

async function captureBranchPayload(page: Page, selector: string): Promise<CapturedDrag> {
  return page.evaluate((targetSelector) => {
    const target = document.querySelector(targetSelector);
    if (!(target instanceof Element)) throw new Error(`missing drag source ${targetSelector}`);
    const rect = target.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    const start = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    target.dispatchEvent(start);
    const json = dataTransfer.getData("application/x-niri-layout+branch+json");
    const kind = dataTransfer.getData("application/x-niri-layout+branch-kind");
    const origin = dataTransfer.getData("application/x-niri-layout+origin");
    window.dispatchEvent(
      new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer }),
    );
    return { json, kind, origin };
  }, selector);
}

interface DropOptions {
  mime?: string;
  kindMime?: string;
  originMime?: string;
  origin?: string;
  rawJson?: string;
  oversize?: number;
  xRatio?: number;
  yRatio?: number;
}

async function dispatchNativeDrop(
  page: Page,
  selector: string,
  payload: CapturedDrag | null,
  options: DropOptions = {},
): Promise<void> {
  await page.evaluate(
    ({
      targetSelector,
      json,
      kind,
      origin,
      mime,
      kindMime,
      originMime,
      rawJson,
      oversize,
      xRatio,
      yRatio,
    }) => {
      const target = document.querySelector(targetSelector);
      if (!(target instanceof Element)) throw new Error(`missing drop target ${targetSelector}`);
      const rect = target.getBoundingClientRect();
      const clientX = Math.min(rect.left + rect.width * xRatio, window.innerWidth - 24);
      const clientY = Math.min(rect.top + rect.height * yRatio, window.innerHeight - 60);
      const dataTransfer = new DataTransfer();
      if (oversize !== undefined) {
        dataTransfer.setData(mime, `{"blob":"${"a".repeat(oversize)}"}`);
      } else if (rawJson !== undefined) {
        dataTransfer.setData(mime, rawJson);
      } else if (json !== undefined) {
        dataTransfer.setData(mime, json);
        dataTransfer.setData(kindMime, kind ?? "");
        if (origin) dataTransfer.setData(originMime, origin);
      }
      const init = { bubbles: true, cancelable: true, dataTransfer, clientX, clientY };
      target.dispatchEvent(new DragEvent("dragenter", init));
      target.dispatchEvent(new DragEvent("dragover", init));
      target.dispatchEvent(new DragEvent("drop", init));
      target.dispatchEvent(new DragEvent("dragend", init));
    },
    {
      targetSelector: selector,
      json: payload?.json,
      kind: payload?.kind,
      origin: options.origin ?? payload?.origin,
      mime: options.mime ?? NATIVE_MIME,
      kindMime: options.kindMime ?? NATIVE_KIND_MIME,
      originMime: options.originMime ?? NATIVE_ORIGIN_MIME,
      rawJson: options.rawJson,
      oversize: options.oversize,
      xRatio: options.xRatio ?? 0.5,
      yRatio: options.yRatio ?? 0.55,
    },
  );
}

test("toolbar cycles drag backend preference, writes doc/JSON, syncs locale/popout and is undoable", async ({
  page,
  context,
}) => {
  await open(page);
  const button = page.locator('#actions button[data-action="drag-backend"]');
  await expect(button).toBeVisible();
  await expect(button).toHaveText("Drag: Auto (Pointer)");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(button).toHaveAttribute("title", /Switch drag engine/);
  await expect(button).toHaveAttribute("aria-label", /Drag engine: Auto \(Pointer\)/);
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  expect(await page.evaluate(() => window.__niriDemo.dragBackend())).toBe("pointer");
  expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("auto");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("pointer");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
  expect(await page.evaluate(() => window.__niriDemo.serialize())).not.toContain("dragBackend");
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();

  // auto → pointer: the preference becomes an explicit doc field in layout/export JSON.
  const entriesStart = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await button.click();
  await expect(button).toHaveText("Drag: Pointer");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(button).toHaveAttribute("aria-label", /Drag engine: Pointer/);
  await expect(button).toHaveAttribute("data-drag-backend", "pointer");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await expect(page.locator("#status-command")).toContainText("drag-backend · pointer");
  await expect(page.locator("#chip")).toContainText("Drag engine: Pointer");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
  expect(await page.evaluate(() => window.__niriDemo.dragBackendPreference())).toBe("pointer");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("pointer");
  expect(await page.evaluate(() => JSON.parse(window.__niriDemo.layoutJson()).nodes.root.dragBackend)).toBe(
    "pointer",
  );
  expect(await page.evaluate(() => JSON.parse(window.__niriDemo.serialize()).nodes.root.dragBackend)).toBe(
    "pointer",
  );
  expect(
    await page.evaluate(() => "dragBackend" in (window.__niriDemo.doc().ui ?? {})),
  ).toBe(false);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesStart + 1,
  );
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();

  // Undo/redo of the preference command through normal history.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(button).toHaveText("Drag: Auto (Pointer)");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).not.toContain("dragBackend");
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(button).toHaveText("Drag: Pointer");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");

  // pointer → native
  await button.click();
  await expect(button).toHaveText("Drag: Native DnD");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(button).toHaveAttribute("aria-label", /Drag engine: Native DnD/);
  await expect(button).toHaveAttribute("data-drag-backend", "native");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await expect(page.locator("#status-command")).toContainText("drag-backend · native");
  await expect(page.locator("#chip")).toContainText("Drag engine: Native DnD");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.dragBackend)).toBe("native");
  expect(await page.evaluate(() => JSON.parse(window.__niriDemo.layoutJson()).nodes.root.dragBackend)).toBe(
    "native",
  );
  expect(await page.evaluate(() => JSON.parse(window.__niriDemo.serialize()).nodes.root.dragBackend)).toBe(
    "native",
  );

  // Locale switch updates the dynamic label/title/aria/Chromium links without changing state.
  await page.locator("#locale-select").selectOption("zh_CN");
  await expect(button).toHaveText("拖拽：原生拖拽");
  await expect(button).toHaveAttribute("title", /切换拖拽方式/);
  await expect(button).toHaveAttribute("aria-label", /当前拖拽方式：原生拖拽/);
  const zhAria = (await button.getAttribute("aria-label")) ?? "";
  expect(zhAria).toContain(CHROMIUM_MOBILE_DND_BUG_URL);
  expect(zhAria).toContain(CHROMIUM_MOBILE_DND_BUG_FORM_URL);
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await page.locator("#locale-select").selectOption("en_US");
  await expect(button).toHaveText("Drag: Native DnD");

  // Pop-out carriers copy resolved branch traits (dragBackend: native) onto
  // their carrier root, so clearing the main root trait leaves the popup native.
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  await expect(
    popup.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header'),
  ).toHaveAttribute("draggable", "true");
  await button.click(); // native → auto (Android auto resolves pointer)
  await expect(button).toHaveText("Drag: Auto (Pointer)");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
  expect(await popup.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  await popup.close();
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]'),
  ).toBeVisible();

  // Switch to explicit pointer: the original pointer backend still drags with a
  // ghost + indicator and commits one undo step.
  await button.click(); // auto → pointer
  await expect(button).toHaveText("Drag: Pointer");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await expect(page.locator("#status-command")).toContainText("drag-backend · pointer");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("pointer");
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  await expect(page.locator(".nl-pane-header").first()).not.toHaveAttribute("draggable", "true");
  await dismissChip(page);

  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 16, header.y + header.height / 2 + 8, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 8, { steps: 12 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);
  await expect(page.locator(".nl-drop-indicator").first()).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-source"])
    .toContain("graph");
  await expect(page.locator("#status-command")).toContainText("move-pane");
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-graph"])
    .toEqual(["graph", "symbols"]);
});

test("native backend drags same-window pane with setDragImage label ghost, drop indicator and one undo", async ({
  page,
}) => {
  await installNativePreviewRecorder(page);
  await open(page);
  await switchToNative(page);
  await expect(
    page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header'),
  ).toHaveAttribute("draggable", "true");

  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="source"]').boundingBox())!;
  const before = await snapshot(page);
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await resetPreviewCalls(page);

  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, { steps: 4 });
  // Native HTML5 drag should have started (Chromium): shield + dragging class
  // and a custom setDragImage snapshot of the shared `.nl-drag-ghost` label.
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(1);
  await expect(page.locator("#layout")).toHaveClass(/is-native-dragging/);
  await expect.poll(async () => (await previewCalls(page)).length).toBe(1);
  const [labelCall] = await previewCalls(page);
  expect(labelCall).toMatchObject({
    isElement: false,
    text: "graph · call graph",
    offsetX: 24,
    offsetY: 16,
    connected: true,
    position: "fixed",
  });
  expect(labelCall!.className).toContain("nl-drag-ghost");
  expect(labelCall!.width).toBeGreaterThan(0);
  expect(labelCall!.height).toBeGreaterThan(0);
  // The snapshot element is transient and removed on the next task.
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);

  await page.mouse.move(target.x + target.width / 2, target.y + target.height - 8, { steps: 14 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-drop-indicator").first()).toBeVisible();
  await page.mouse.up();

  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await expect(page.locator("#layout")).not.toHaveClass(/is-native-dragging/);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-source"])
    .toContain("graph");
  const after = await snapshot(page);
  // Same-window native drag moves the existing node id (no copy/import):
  // the emptied two-pane pipe-graph is ungrouped, but no import-* ids appear
  // and the pane count/id set otherwise survives.
  expect(after.nodeIds.filter((id) => id.startsWith("import-"))).toEqual([]);
  expect(after.nodeIds).not.toContain("pipe-graph");
  expect(after.nodeIds).toEqual(before.nodeIds.filter((id) => id !== "pipe-graph"));
  expect(after.panes).toBe(before.panes);
  expect(after.children["pipe-graph"]).toBeUndefined();
  expect(after.children.root).toContain("symbols");
  expect(after.children["pipe-source"]).toContain("source");
  await expect(page.locator("#status-command")).toContainText("move-pane");
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore + 1);

  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => (await snapshot(page)).children["pipe-graph"])
    .toEqual(["graph", "symbols"]);
  expect((await snapshot(page)).nodeIds).toEqual(before.nodeIds);
});

test("native mouse drag out to toolbar/status shows popout cue and opens a popout without fallback", async ({
  page,
  context,
}) => {
  await open(page);
  await setPopoutMode(page, "pip");
  await switchToNative(page);
  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    return {
      rootChildren: root.kind === "pipe" ? [...root.children] : [],
      entries: window.__niriDemo.history.entries.length,
      surface: window.__niriDemo.surface(),
    };
  });
  expect(before.rootChildren).toContain("pipe-graph");
  expect(before.surface).toBe("none");

  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const toolbar = (await page.locator(".toolbar").boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, {
    steps: 4,
  });
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(1);
  // Drag out over page chrome outside #layout (no synthetic DragEvent).
  await page.mouse.move(toolbar.x + toolbar.width * 0.7, toolbar.y + toolbar.height / 2, {
    steps: 16,
  });
  const hint = page.locator(".nl-popout-hint");
  await expect(hint).toHaveCount(1);
  await expect(hint).toHaveAttribute("data-drop-kind", "popout");
  await expect(hint).toHaveAttribute("data-popout", "pip");
  await expect(page.locator("#layout")).toHaveClass(/is-detaching-popout/);
  await expect(page.locator("#layout")).toHaveClass(/is-native-dragging/);

  const pipPagePromise = context.waitForEvent("page");
  await page.mouse.up();
  const pipPage = await pipPagePromise;
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("popout:pip");
  await expect(hint).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await expect(page.locator("#layout")).not.toHaveClass(/is-detaching-popout/);
  await expect(page.locator("#status-command")).toContainText("set-layer-detached popout true");

  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    const carrier = doc.layers.find((item) => item.id === "popout")!;
    const carrierRoot = doc.nodes[carrier.rootId]!;
    return {
      rootChildren: root.kind === "pipe" ? [...root.children] : [],
      carrierChildren: carrierRoot.kind === "pipe" ? [...carrierRoot.children] : [],
      detached: Boolean(carrier.detached),
      created: Object.keys(doc.nodes).filter((id) => id.startsWith("grp-")),
      entries: window.__niriDemo.history.entries.length,
    };
  });
  // Branch moved into the pop-out carrier; no second fallback wrap-pane ran.
  expect(after.detached).toBe(true);
  expect(after.rootChildren).not.toContain("pipe-graph");
  expect(after.carrierChildren).toContain("pipe-graph");
  expect(after.created).toEqual([]);
  expect(after.entries).toBe(before.entries + 2);

  // Closing the PiP restores the branch (pop-out record is wired).
  await pipPage.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
});

test("native mouse drag of pipe label to status opens window popout; Escape cancels without popout", async ({
  page,
  context,
}) => {
  await open(page);
  await switchToNative(page);
  await setPopoutMode(page, "window");
  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    return {
      rootChildren: root.kind === "pipe" ? [...root.children] : [],
      entries: window.__niriDemo.history.entries.length,
    };
  });

  const label = (await page
    .locator('.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label')
    .boundingBox())!;
  const status = (await page.locator(".status").boundingBox())!;
  await page.mouse.move(label.x + label.width / 2, label.y + label.height / 2);
  await page.mouse.down();
  await page.mouse.move(label.x + label.width / 2 + 16, label.y + label.height / 2 + 8, {
    steps: 4,
  });
  await page.mouse.move(status.x + status.width / 2, status.y + status.height / 2, { steps: 16 });
  const hint = page.locator(".nl-popout-hint");
  await expect(hint).toHaveCount(1);
  await expect(hint).toHaveAttribute("data-popout", "window");
  await expect(page.locator("#layout")).toHaveClass(/is-detaching-popout/);

  const popupPromise = context.waitForEvent("page");
  await page.mouse.up();
  const popup = await popupPromise;
  expect(popup.url()).toContain("popout.html");
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe(
    "popout:window",
  );
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    const carrier = doc.layers.find((item) => item.id === "popout")!;
    const carrierRoot = doc.nodes[carrier.rootId]!;
    return {
      rootChildren: root.kind === "pipe" ? [...root.children] : [],
      carrierChildren: carrierRoot.kind === "pipe" ? [...carrierRoot.children] : [],
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(after.rootChildren).not.toContain("pipe-graph");
  expect(after.carrierChildren).toContain("pipe-graph");
  expect(after.entries).toBe(before.entries + 2);
  await popup.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");

  // A canceled native drag out (Escape) never opens a popout or mutates layout.
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const docBefore = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const toolbar = (await page.locator(".toolbar").boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, {
    steps: 4,
  });
  await page.mouse.move(toolbar.x + toolbar.width * 0.7, toolbar.y + toolbar.height / 2, {
    steps: 16,
  });
  await expect(hint).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(hint).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await expect(page.locator("#layout")).not.toHaveClass(/is-detaching-popout/);
  expect(await page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(docBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore);
});

test("native drag out falls back to in-layout wrap when the popout surface fails", async ({
  page,
}) => {
  await page.addInitScript(() => {
    try {
      Object.defineProperty(window, "documentPictureInPicture", {
        value: undefined,
        configurable: true,
      });
    } catch {
      // ignore
    }
  });
  await open(page);
  await setPopoutMode(page, "pip");
  await switchToNative(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    return {
      rootChildren: root.kind === "pipe" ? [...root.children] : [],
      entries: window.__niriDemo.history.entries.length,
    };
  });
  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const toolbar = (await page.locator(".toolbar").boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, {
    steps: 4,
  });
  await page.mouse.move(toolbar.x + toolbar.width * 0.7, toolbar.y + toolbar.height / 2, {
    steps: 16,
  });
  await expect(page.locator(".nl-popout-hint")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
  await expect(page.locator("#status-command")).toContainText("wrap-pane");
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[layer.rootId]!;
    const children = root.kind === "pipe" ? [...root.children] : [];
    const wrappers = children.flatMap((id) => {
      const node = doc.nodes[id];
      return node?.kind === "pipe" ? [[...node.children]] : [];
    });
    return {
      rootChildren: children,
      wrappers,
      entries: window.__niriDemo.history.entries.length,
      graphPipe: doc.nodes["pipe-graph"],
    };
  });
  expect(after.rootChildren.length).toBeGreaterThan(before.rootChildren.length);
  expect(after.wrappers.some((children) => children.includes("graph"))).toBe(true);
  expect(after.graphPipe).toBeUndefined();
  expect(after.entries).toBeGreaterThan(before.entries);
  expect(errors).toEqual([]);
});

test("native drag preview follows doc.ui dragPreview element clone and cleans transient DOM", async ({
  page,
}) => {
  await installNativePreviewRecorder(page);
  await open(page);
  await switchToNative(page);

  // Explicit element mode via the shared UI preference (history-neutral).
  await page.evaluate(() => window.__niriDemo.runAction("drag-preview"));
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().ui?.dragPreview ?? "label"))
    .toBe("element");

  const startDrag = async (selector: string) => {
    await resetPreviewCalls(page);
    const box = (await page.locator(selector).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 16, box.y + box.height / 2 + 8, { steps: 4 });
    await expect(page.locator(".nl-dnd-shield")).toHaveCount(1);
    await expect.poll(async () => (await previewCalls(page)).length).toBe(1);
    const calls = await previewCalls(page);
    return { box, call: calls[0]! };
  };

  // Pane element preview: cloned pane, layout identity scrubbed, transient DOM
  // removed while the drag is still active.
  const paneDrag = await startDrag('.nl-pane[data-pane-id="symbols"] .nl-pane-header');
  expect(paneDrag.call.isElement).toBe(true);
  expect(paneDrag.call.className).toContain("nl-drag-ghost");
  expect(paneDrag.call.className).toContain("is-element");
  expect(paneDrag.call.paneCount).toBe(1);
  expect(paneDrag.call.identityCount).toBe(0);
  expect(paneDrag.call.selfIdentity).toEqual([]);
  expect(paneDrag.call.connected).toBe(true);
  expect(paneDrag.call.width).toBeGreaterThan(0);
  expect(paneDrag.call.height).toBeGreaterThan(0);
  expect(paneDrag.call.offsetX).toBeGreaterThanOrEqual(0);
  expect(paneDrag.call.offsetY).toBeGreaterThanOrEqual(0);
  expect(paneDrag.call.offsetX).toBeLessThanOrEqual(paneDrag.call.width);
  expect(paneDrag.call.offsetY).toBeLessThanOrEqual(paneDrag.call.height);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);

  // Pipe branch preview: whole pipe clone (strip + panes) without identity ids.
  const pipeDrag = await startDrag(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  expect(pipeDrag.call.isElement).toBe(true);
  expect(pipeDrag.call.pipeCount).toBeGreaterThan(0);
  expect(pipeDrag.call.paneCount).toBeGreaterThan(0);
  expect(pipeDrag.call.identityCount).toBe(0);
  expect(pipeDrag.call.selfIdentity).toEqual([]);
  expect(pipeDrag.call.connected).toBe(true);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);

  // Switching back applies to the very next native dragstart (not cached at init).
  await page.evaluate(() => window.__niriDemo.runAction("drag-preview"));
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().ui?.dragPreview ?? "label"))
    .toBe("label");
  const labelDrag = await startDrag('.nl-pane[data-pane-id="symbols"] .nl-pane-header');
  expect(labelDrag.call.isElement).toBe(false);
  expect(labelDrag.call.text).toBe("list · symbols");
  expect(labelDrag.call.offsetX).toBe(24);
  expect(labelDrag.call.offsetY).toBe(16);
  await page.mouse.up();
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
});

test("synthetic native drop across two windows copies a nested branch with traits/titles and one-step undo", async ({
  page,
  context,
}) => {
  await open(page);
  const targetPage = await context.newPage();
  await installNativePreviewRecorder(targetPage);
  await open(targetPage);

  await switchToNative(page);
  // Top-level tabs own independent LayoutDocs: enable native explicitly on the
  // target document too (no cross-tab localStorage propagation).
  await expect(targetPage.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await switchToNative(targetPage);
  await expect(targetPage.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await expect(
    targetPage.locator('#actions button[data-action="drag-backend"]'),
  ).toHaveText("Drag: Native DnD");
  expect(await targetPage.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
  expect(await targetPage.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();

  // Give the source pipe branch explicit inherited traits and a custom title.
  const changed = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const ok = demo.history.apply({
      type: "set-pipe-traits",
      pipeId: "pipe-graph",
      patches: [
        { trait: "label", value: "Exported Group" },
        { trait: "gap", value: 12 },
        { trait: "stripPosition", value: "top" },
        { trait: "newPaneType", value: "list" },
      ],
    });
    demo.handle.layout.update(demo.history.doc);
    return ok;
  });
  expect(changed).toBe(true);
  await page.waitForTimeout(60);

  const payload = await captureBranchPayload(
    page,
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  expect(payload.kind).toBe("pipe");
  expect(payload.json.length).toBeGreaterThan(0);
  // Synthetic dragstart/dragend still cleans up the transient preview.
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await resetPreviewCalls(targetPage);
  const sourceBefore = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const sourceEntries = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const targetBefore = await targetPage.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const targetEntries = await targetPage.evaluate(() => window.__niriDemo.history.entries.length);
  const targetNodesBefore = (await snapshot(targetPage)).nodeIds;

  await dispatchNativeDrop(
    targetPage,
    '.nl-pane[data-pane-id="source"]',
    payload,
  );
  // External drop-in dragstart never runs in the target window: no source
  // preview is created there and no transient ghost lingers.
  await expect.poll(async () => (await previewCalls(targetPage)).length).toBe(0);
  await expect(targetPage.locator(".nl-drag-ghost")).toHaveCount(0);

  // Target gained a remapped copy with new ids; nested traits and titles survive.
  const imported = await targetPage.evaluate((oldIds) => {
    const doc = window.__niriDemo.doc();
    const newIds = Object.keys(doc.nodes).filter((id) => !oldIds.includes(id));
    const pipeId = newIds.find((id) => doc.nodes[id]?.kind === "pipe");
    const pipe = pipeId ? doc.nodes[pipeId] : null;
    if (!pipe || pipe.kind !== "pipe") return null;
    return {
      pipeId,
      newIds,
      label: pipe.label,
      gap: pipe.gap,
      stripPosition: pipe.stripPosition,
      newPaneType: pipe.newPaneType,
      flowAxis: pipe.flowAxis,
      size: pipe.size,
      children: pipe.children.map((id) => {
        const child = doc.nodes[id];
        return child && child.kind === "pane"
          ? { id, title: child.title, paneType: child.paneType, size: child.size }
          : null;
      }),
      activePane: doc.layers.find((layer) => layer.id === "workbench")?.activePaneId,
    };
  }, targetNodesBefore);
  expect(imported).not.toBeNull();
  expect(imported!.pipeId).not.toBe("pipe-graph");
  expect(imported!.newIds).not.toContain("graph");
  expect(imported!.newIds).not.toContain("symbols");
  expect(imported!.label).toBe("Exported Group");
  expect(imported!.gap).toBe(12);
  expect(imported!.stripPosition).toBe("top");
  expect(imported!.newPaneType).toBe("list");
  expect(imported!.flowAxis).toBe("y");
  expect(imported!.size).toBe(360);
  expect(imported!.children).toHaveLength(2);
  expect(imported!.children.map((child) => child?.title)).toEqual([
    "graph · call graph",
    "list · symbols",
  ]);
  expect(imported!.children.map((child) => child?.paneType)).toEqual(["graph", "list"]);
  expect(imported!.children.map((child) => child?.size)).toEqual(["fill", "fill"]);
  expect(imported!.activePane).toBe(imported!.children[0]?.id);
  expect(await targetPage.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    targetEntries + 1,
  );
  // Source window/document is untouched by the copy.
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(sourceBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(sourceEntries);

  // One undo removes the whole imported branch and restores target exactly.
  await targetPage.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => await targetPage.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(targetBefore);
  await targetPage.close();
});

test("invalid, unknown and oversized native payloads are rejected without touching the document", async ({
  page,
}) => {
  await open(page);
  await switchToNative(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));

  const docBefore = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const layoutBefore = await page.evaluate(() => window.__niriDemo.layoutJson());
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);

  // Malformed JSON with the expected MIME is rejected and announced.
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', null, {
    rawJson: "{not valid json",
  });
  await expect(page.locator(".nl-root .nl-live-region")).toContainText("Drop ignored");
  // Wrong envelope, unknown node fields and an oversized payload are rejected.
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', null, {
    rawJson: JSON.stringify({
      format: "niri-layout/branch",
      version: 1,
      layoutVersion: "0.1.0",
      rootKind: "pane",
      rootId: "p",
      nodes: { p: { kind: "pane", id: "p", title: "x", dragBackend: "native" } },
    }),
  });
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', null, {
    oversize: 1024 * 1024 + 128,
  });
  // Unknown MIME is ignored by the native drop protocol.
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', null, {
    mime: "text/plain",
    rawJson: '{"hello":"world"}',
  });
  await page.waitForTimeout(80);

  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(docBefore);
  expect(await page.evaluate(() => window.__niriDemo.layoutJson())).toBe(layoutBefore);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(entriesBefore);
  expect(await page.locator(".nl-dnd-shield").count()).toBe(0);
  expect(errors).toEqual([]);
});

test("native drag over an iframe pane is shielded and drops into the layout", async ({ page }) => {
  await open(page);
  await switchToNative(page);
  const payload = await captureBranchPayload(
    page,
    '.nl-pane[data-pane-id="source"] .nl-pane-header',
  );
  expect(payload.kind).toBe("pane");

  await page.locator("#add-kind-select").selectOption("iframe");
  await page.locator("#add-count-button").click();
  const iframePane = page.locator('.nl-pane[data-pane-type="iframe"]');
  await expect(iframePane).toHaveCount(1);
  const iframeId = await iframePane.getAttribute("data-pane-id");
  expect(iframeId).toBeTruthy();
  await page.evaluate((id) => {
    window.__niriDemo.handle.controls.scrollToPane(id!, "center");
  }, iframeId);
  await page.waitForTimeout(180);
  await expect(iframePane.locator("iframe")).toBeVisible();

  const nodesBefore = (await snapshot(page)).nodeIds;
  const result = await page.evaluate(
    ({ targetId, json, kind, mime, kindMime }) => {
      const pane = document.querySelector(`.nl-pane[data-pane-id="${targetId}"]`);
      if (!(pane instanceof Element)) throw new Error("missing iframe pane");
      const rect = pane.getBoundingClientRect();
      const clientX = rect.left + rect.width / 2;
      const clientY = rect.top + rect.height / 2;
      const dataTransfer = new DataTransfer();
      dataTransfer.setData(mime, json);
      dataTransfer.setData(kindMime, kind ?? "");
      const root = document.querySelector("#layout");
      if (!(root instanceof Element)) throw new Error("missing root");
      const init = { bubbles: true, cancelable: true, dataTransfer, clientX, clientY };
      root.dispatchEvent(new DragEvent("dragenter", init));
      const shield = root.querySelector(".nl-dnd-shield");
      const under = document.elementFromPoint(clientX, clientY);
      const shieldCoversIframe = Boolean(
        shield && under && under.closest(".nl-dnd-shield") === shield,
      );
      const dropTarget = shield ?? root;
      dropTarget.dispatchEvent(new DragEvent("dragover", init));
      dropTarget.dispatchEvent(new DragEvent("drop", init));
      return {
        shieldCoversIframe,
        shieldAfterDrop: Boolean(root.querySelector(".nl-dnd-shield")),
      };
    },
    {
      targetId: iframeId!,
      json: payload.json,
      kind: payload.kind,
      mime: NATIVE_MIME,
      kindMime: NATIVE_KIND_MIME,
    },
  );
  expect(result.shieldCoversIframe).toBe(true);
  expect(result.shieldAfterDrop).toBe(false);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await expect(iframePane).toHaveCount(1);
  const nodesAfter = (await snapshot(page)).nodeIds;
  const added = nodesAfter.filter((id) => !nodesBefore.includes(id));
  expect(added.length).toBe(1);
  expect(added[0]).toMatch(/^import-pane-/);
  expect(nodesAfter).toContain("source");
});

test("dragBackend stays an independent doc field per tab and syncs popout and window layers without localStorage", async ({
  page,
  context,
}) => {
  await open(page);
  const second = await context.newPage();
  await open(second);

  const mainButton = page.locator('#actions button[data-action="drag-backend"]');
  const secondButton = second.locator('#actions button[data-action="drag-backend"]');

  // Each tab owns its own doc: switching tab 1 to native does not touch tab 2.
  await expect(secondButton).toHaveText("Drag: Auto (Pointer)");
  await expect(second.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await switchToNative(page);
  await expect(mainButton).toHaveText("Drag: Native DnD");
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  expect(await page.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBe("native");
  await expect(secondButton).toHaveText("Drag: Auto (Pointer)");
  await expect(second.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  expect(await second.evaluate(() => (window.__niriDemo.doc().nodes.root as any).dragBackend)).toBeUndefined();
  expect(await second.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  await page.waitForTimeout(260);
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  expect(await second.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();

  // Pop-out carriers keep their copied resolved dragBackend trait even after
  // the main root clears back to auto.
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  await mainButton.click(); // native → auto (Android auto resolves pointer)
  await expect(mainButton).toHaveText("Drag: Auto (Pointer)");
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  await popup.close();
  await expect(page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"]')).toBeVisible();

  // Window layers live inside the same .nl-root, so the doc dragBackend field
  // applies automatically to every window without a separate nested mount.
  await mainButton.click(); // auto → pointer
  await mainButton.click(); // pointer → native
  await expect(mainButton).toHaveText("Drag: Native DnD");
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating())).toBe(true);
  const windowLayers = page.locator('.nl-layer[data-layer-window="true"]');
  await expect(windowLayers).toHaveCount(1);
  await expect(page.locator(".nl-root")).toHaveCount(1);
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  expect(
    await page.evaluate(() => {
      const mainRoot = document.querySelector(".nl-root")!;
      const win = document.querySelector(".nl-layer[data-layer-window='true']")!;
      return {
        inSameRoot: win.closest(".nl-root") === mainRoot,
        nestedRoots: win.querySelectorAll(".nl-root").length,
        backend: mainRoot.getAttribute("data-drag-backend"),
      };
    }),
  ).toEqual({ inSameRoot: true, nestedRoots: 0, backend: "native" });
  await mainButton.click(); // native → auto (pointer)
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await expect(windowLayers).toHaveCount(1);
  await mainButton.click(); // auto → pointer
  await mainButton.click(); // pointer → native
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  await expect(windowLayers).toHaveCount(2);
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  await expect(page.locator(".nl-root")).toHaveCount(1);
  await mainButton.click(); // native → auto (pointer)
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await expect(windowLayers).toHaveCount(2);
  expect(
    await page.evaluate(() => {
      const mainRoot = document.querySelector(".nl-root")!;
      return Array.from(
        document.querySelectorAll<HTMLElement>(".nl-layer[data-layer-window='true']"),
      ).every((win) => win.closest(".nl-root") === mainRoot && win.querySelectorAll(".nl-root").length === 0);
    }),
  ).toBe(true);
  expect(await page.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  expect(await second.evaluate((key) => localStorage.getItem(key), LEGACY_KEY)).toBeNull();
  await second.close();
});

test("native drop into a window layer avoids main-document import id collisions", async ({
  page,
}) => {
  await open(page);
  await switchToNative(page);
  const payload = await captureBranchPayload(
    page,
    '.nl-pane[data-pane-id="source"] .nl-pane-header',
  );
  expect(payload.json.length).toBeGreaterThan(0);
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', payload);
  await expect
    .poll(async () => (await snapshot(page)).nodeIds)
    .toContain("import-pane-1");
  // Float source into a window layer; main doc still owns import-pane-1 in
  // the remaining workbench pipe-source slice.
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  const windowLayer = page.locator('.nl-layer[data-layer-window="true"]');
  await expect(windowLayer).toHaveCount(1);
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "native");
  const windowTarget = windowLayer.locator('.nl-pane[data-pane-id="source"]');
  await expect(windowTarget).toBeVisible();
  expect(
    await page.evaluate(() => {
      const win = document.querySelector(".nl-layer[data-layer-window='true']")!;
      return {
        rootCount: document.querySelectorAll(".nl-root").length,
        nestedRoots: win.querySelectorAll(".nl-root").length,
        backend: document.querySelector(".nl-root")!.getAttribute("data-drag-backend"),
      };
    }),
  ).toEqual({ rootCount: 1, nestedRoots: 0, backend: "native" });
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await dispatchNativeDrop(
    page,
    '.nl-layer[data-layer-window="true"] .nl-pane[data-pane-id="source"]',
    payload,
  );
  await expect
    .poll(async () => (await snapshot(page)).nodeIds)
    .toContain("import-pane-2");
  const afterIds = (await snapshot(page)).nodeIds;
  expect(afterIds).toContain("import-pane-1");
  expect(afterIds).toContain("import-pane-2");
  expect(new Set(afterIds).size).toBe(afterIds.length);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
  await expect(
    windowLayer.locator('.nl-pane[data-pane-id="import-pane-2"]'),
  ).toBeVisible();
  // The main-document import stays in workbench; only the new copy is in the window.
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="import-pane-2"]'),
  ).toHaveCount(0);
});

test("native drop into a pop-out window avoids main-document import id collisions", async ({
  page,
  context,
}) => {
  await open(page);
  await switchToNative(page);
  const payload = await captureBranchPayload(
    page,
    '.nl-pane[data-pane-id="source"] .nl-pane-header',
  );
  expect(payload.json.length).toBeGreaterThan(0);
  await dispatchNativeDrop(page, '.nl-pane[data-pane-id="source"]', payload);
  await expect
    .poll(async () => (await snapshot(page)).nodeIds)
    .toContain("import-pane-1");
  // Detach pipe-graph (not pipe-source where import-pane-1 lives) into a pop-out.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-pane", paneId: "graph" });
    demo.handle.layout.update(demo.history.doc);
  });
  await setPopoutMode(page, "window");
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  // The popup's doc slice carries the main document's explicit native preference.
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  await expect(
    popup.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header'),
  ).toHaveAttribute("draggable", "true");
  const entriesBefore = await page.evaluate(() => window.__niriDemo.history.entries.length);
  await dispatchNativeDrop(popup, '.nl-pane[data-pane-id="graph"]', payload);
  await expect
    .poll(async () => (await snapshot(page)).nodeIds)
    .toContain("import-pane-2");
  const afterIds = (await snapshot(page)).nodeIds;
  expect(afterIds).toContain("import-pane-1");
  expect(afterIds).toContain("import-pane-2");
  expect(new Set(afterIds).size).toBe(afterIds.length);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBefore + 1,
  );
  await expect(popup.locator('.nl-pane[data-pane-id="import-pane-2"]')).toBeVisible();
  await popup.close();
});


test("native drop from a pop-out window moves the top branch back into the main layout, restores size/crossSize and auto-closes the carrier", async ({
  page,
  context,
}) => {
  await open(page);
  await switchToNative(page);
  await setPopoutMode(page, "window");
  // Give the active top branch numeric flow size + crossSize and focus graph.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "focus-pane", paneId: "graph" });
    demo.history.apply({
      type: "resize-nodes",
      sizes: [{ nodeId: "pipe-graph", crossSize: 320 }],
    });
    demo.handle.layout.update(demo.history.doc);
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const pipe = window.__niriDemo.doc().nodes["pipe-graph"];
        return pipe && pipe.kind === "pipe" ? { size: pipe.size, crossSize: pipe.crossSize } : null;
      }),
    )
    .toEqual({ size: 360, crossSize: 320 });
  const nodeIdsBeforePopout = await page.evaluate(() =>
    Object.keys(window.__niriDemo.doc().nodes).sort(),
  );

  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  await expect(popup.locator(".nl-root")).toHaveAttribute("data-drag-backend", "native");
  const beforeDrop = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "popout")!;
    const carrierRoot = doc.nodes[layer.rootId];
    const workbench = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[workbench.rootId];
    return {
      doc: JSON.stringify(doc),
      entries: window.__niriDemo.history.entries.length,
      detached: layer.detached === true,
      carrierHasAutoCloseEmpty: Boolean(
        carrierRoot && carrierRoot.kind === "pipe" && "autoCloseEmpty" in carrierRoot,
      ),
      carrierChildren: carrierRoot && carrierRoot.kind === "pipe" ? [...carrierRoot.children] : [],
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
    };
  });
  expect(beforeDrop.detached).toBe(true);
  // Default autoCloseEmpty omits the explicit trait (resolves true).
  expect(beforeDrop.carrierHasAutoCloseEmpty).toBe(false);
  expect(beforeDrop.carrierChildren).toContain("pipe-graph");
  expect(beforeDrop.rootChildren).not.toContain("pipe-graph");

  // Capture the native drag payload + origin metadata from the popup pipe label.
  const payload = await captureBranchPayload(
    popup,
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  expect(payload.kind).toBe("pipe");
  expect(JSON.parse(payload.origin)).toMatchObject({
    format: "niri-layout/origin",
    version: 1,
    layerId: "popout",
    nodeId: "pipe-graph",
    kind: "pipe",
  });
  // Popup drag source/dragend cleans its transient ghost.
  await expect(popup.locator(".nl-drag-ghost")).toHaveCount(0);

  // Drop onto the main root strip: same axis (root x) as the original slot.
  await dispatchNativeDrop(
    page,
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-tabs',
    payload,
    { xRatio: 0.5, yRatio: 0.5 },
  );
  await expect.poll(() => popup.isClosed()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const afterDrop = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const workbench = doc.layers.find((item) => item.id === "workbench")!;
    const root = doc.nodes[workbench.rootId];
    const pipe = doc.nodes["pipe-graph"];
    return {
      doc: JSON.stringify(doc),
      activeLayerId: doc.activeLayerId,
      activePaneId: workbench.activePaneId,
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
      pipe:
        pipe && pipe.kind === "pipe"
          ? { size: pipe.size, crossSize: pipe.crossSize, children: [...pipe.children] }
          : null,
      layers: doc.layers.map((item) => item.id),
      nodes: Object.keys(doc.nodes).sort(),
      imports: Object.keys(doc.nodes).filter((id) => id.startsWith("import-")),
      entries: window.__niriDemo.history.entries.length,
      status: document.querySelector("#status-command")?.textContent ?? "",
    };
  });
  // Existing node ids moved (no import-* copies); top-level branch restored its
  // original same-axis size and numeric crossSize; carrier auto-closed.
  expect(afterDrop.rootChildren).toContain("pipe-graph");
  expect(afterDrop.pipe).toEqual({ size: 360, crossSize: 320, children: ["graph", "symbols"] });
  expect(afterDrop.layers).not.toContain("popout");
  expect(afterDrop.nodes).toEqual(nodeIdsBeforePopout);
  expect(afterDrop.imports).toEqual([]);
  expect(afterDrop.activeLayerId).toBe("workbench");
  expect(afterDrop.activePaneId).toBe("graph");
  expect(afterDrop.entries).toBe(beforeDrop.entries + 1);
  expect(afterDrop.status).toContain("move-pipe");
  expect(await page.locator("#layout").getAttribute("data-drag-backend")).toBe("native");

  // Undo/redo are a single history step for the whole move + auto-close batch.
  // Known limitation observed here: undo restores the detached carrier layer /
  // branch from history, but the auto-closed popup window/surface record is not
  // recreated (the layer stays an orphan detached layer until reload or redo).
  await page.locator('#actions button[data-action="undo"]').click();
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(beforeDrop.doc);
  const undoState = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const detached = doc.layers.find((layer) => layer.detached === true);
    return {
      surface: window.__niriDemo.surface(),
      detachedLayerId: detached?.id ?? null,
      entries: window.__niriDemo.history.entries.length,
    };
  });
  expect(undoState.surface).toBe("none");
  expect(undoState.detachedLayerId).toBe("popout");
  expect(undoState.entries).toBe(beforeDrop.entries);
  expect(popup.isClosed()).toBe(true);
  await page.locator('#actions button[data-action="redo"]').click();
  await expect
    .poll(async () => page.evaluate(() => JSON.stringify(window.__niriDemo.doc())))
    .toBe(afterDrop.doc);
});

test("autoCloseEmpty false keeps an emptied pop-out window open; default true closes it and removes the carrier", async ({
  page,
  context,
}) => {
  await open(page);
  await setPopoutMode(page, "window");
  // Opt out on the source pipe; the carrier root inherits autoCloseEmpty:false.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({
      type: "set-pipe-traits",
      pipeId: "pipe-graph",
      patches: [{ trait: "autoCloseEmpty", value: false }],
    });
    demo.handle.layout.update(demo.history.doc);
  });

  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  const carrier = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.id === "popout")!;
    const root = doc.nodes[layer.rootId];
    return root && root.kind === "pipe" ? root.autoCloseEmpty : "missing";
  });
  expect(carrier).toBe(false);

  // Remove both panes inside the popup; the carrier empties but stays open.
  await popup.locator('.nl-pane[data-pane-id="graph"] .pane-close-btn').click();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.doc().nodes["symbols"] !== undefined)).toBe(true);
  await popup.locator('.nl-pane[data-pane-id="symbols"] .pane-close-btn').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const layer = doc.layers.find((item) => item.id === "popout");
        if (!layer) return null;
        const root = doc.nodes[layer.rootId];
        return root && root.kind === "pipe" ? root.children.length : -1;
      }),
    )
    .toBe(0);
  await popup.waitForTimeout(120);
  expect(popup.isClosed()).toBe(false);
  await expect(popup.locator(".nl-pane")).toHaveCount(0);
  expect(await page.evaluate(() => window.__niriDemo.surface())).toBe("popout:window");
  expect(
    await page.evaluate(() => {
      const layer = window.__niriDemo.doc().layers.find((item) => item.id === "popout");
      return Boolean(layer?.detached);
    }),
  ).toBe(true);

  // Closing the empty popup removes the carrier and restores the surface state.
  await popup.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  await expect
    .poll(() => page.evaluate(() => window.__niriDemo.doc().layers.some((item) => item.id === "popout")))
    .toBe(false);

  // Now test the default autoCloseEmpty=true path on a fresh popout.
  expect(await page.evaluate(() => window.__niriDemo.runAction("reset"))).toBe(true);
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
  await page.waitForTimeout(160);
  await setPopoutMode(page, "window");
  const [closedPopup] = await Promise.all([
    context.waitForEvent("page"),
    page.locator('#actions button[data-action="popout"]').click(),
  ]);
  await closedPopup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  const defaultCarrier = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const layer = doc.layers.find((item) => item.detached === true)!;
    const root = doc.nodes[layer.rootId];
    return root && root.kind === "pipe" && "autoCloseEmpty" in root
      ? root.autoCloseEmpty
      : "omitted";
  });
  expect(defaultCarrier).toBe("omitted");
  await closedPopup.locator('.nl-pane[data-pane-id="graph"] .pane-close-btn').click();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.doc().nodes["symbols"] !== undefined)).toBe(true);
  await closedPopup.locator('.nl-pane[data-pane-id="symbols"] .pane-close-btn').click();
  await expect.poll(() => closedPopup.isClosed()).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  const state = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const workbench = doc.layers.find((item) => item.id === "workbench");
    const root = workbench ? doc.nodes[workbench.rootId] : undefined;
    return {
      layers: doc.layers.map((item) => item.id),
      hasGraphNode: Boolean(doc.nodes["graph"]),
      hasSymbols: Boolean(doc.nodes["symbols"]),
      hasPipeGraph: Boolean(doc.nodes["pipe-graph"]),
      rootChildren: root && root.kind === "pipe" ? [...root.children] : [],
    };
  });
  expect(state.layers).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    "_layers",
    "_settings",
  ]);
  expect(state.hasGraphNode).toBe(false);
  expect(state.hasSymbols).toBe(false);
  expect(state.hasPipeGraph).toBe(false);
  expect(state.rootChildren).not.toContain("pipe-graph");
});

test("native drag preview is disabled in document presentation", async ({ page }) => {
  await installNativePreviewRecorder(page);
  await open(page);
  await switchToNative(page);
  await page.evaluate(() => window.__niriDemo.setPresentation("document"));
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "document");
  await resetPreviewCalls(page);

  const result = await page.evaluate(() => {
    const target = document.querySelector('.nl-pane[data-pane-id="source"] .nl-pane-header')!;
    const rect = target.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    const start = new DragEvent("dragstart", {
      bubbles: true,
      cancelable: true,
      dataTransfer,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    });
    target.dispatchEvent(start);
    window.dispatchEvent(
      new DragEvent("dragend", { bubbles: true, cancelable: true, dataTransfer }),
    );
    return {
      prevented: start.defaultPrevented,
      json: dataTransfer.getData("application/x-niri-layout+branch+json"),
    };
  });
  expect(result).toEqual({ prevented: true, json: "" });
  await page.waitForTimeout(40);
  expect(await previewCalls(page)).toHaveLength(0);
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await page.evaluate(() => window.__niriDemo.setPresentation("layout"));
  await expect(page.locator("#layout")).toHaveAttribute("data-nl-presentation", "layout");
});

test("native drag released outside the browser window opens popout; Escape and cross-layout copy do not", async ({
  page,
  context,
}) => {
  await open(page);
  await switchToNative(page);
  await setPopoutMode(page, "window");

  // Releasing the button outside the browser viewport produces no `drop` event;
  // Chromium only fires `dragend` with dropEffect "none" at the outside point.
  const header = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, {
    steps: 4,
  });
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(1);
  await page.mouse.move(-80, -80, { steps: 12 });
  await expect(page.locator(".nl-popout-hint")).toHaveCount(1);
  await expect(page.locator(".nl-popout-hint")).toHaveAttribute("data-popout", "window");

  const popupPromise = context.waitForEvent("page");
  await page.mouse.up();
  const popup = await popupPromise;
  expect(popup.url()).toContain("popout.html");
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("popout:window");
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await popup.close();
  await expect.poll(() => page.evaluate(() => window.__niriDemo.surface())).toBe("none");

  // Escape cancels the native drag (Chromium swallows keydown during drag and
  // delivers keyup after dragend) and must not trigger the dragend fallback.
  const entriesBeforeEscape = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const docBeforeEscape = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const pagesBeforeEscape = context.pages().length;
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + header.width / 2 + 18, header.y + header.height / 2 + 10, {
    steps: 4,
  });
  await page.mouse.move(-80, -80, { steps: 12 });
  await expect(page.locator(".nl-popout-hint")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(context.pages().length).toBe(pagesBeforeEscape);
  expect(await page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(docBeforeEscape);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBeforeEscape,
  );

  // Successful cross-layout/cross-window drops report dropEffect copy/move
  // (Chrome sets it from the accepting target's dragover/drop). That dragend
  // must only clean up and never trigger the out-of-window pop-out fallback.
  const entriesBeforeCopy = await page.evaluate(() => window.__niriDemo.history.entries.length);
  const docBeforeCopy = await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()));
  const pagesBeforeCopy = context.pages().length;
  const freshHeader = (await page
    .locator('.nl-layer[data-layer-id="workbench"] .nl-pane[data-pane-id="graph"] .nl-pane-header')
    .boundingBox())!;
  await page.mouse.move(
    freshHeader.x + freshHeader.width / 2,
    freshHeader.y + freshHeader.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    freshHeader.x + freshHeader.width / 2 + 18,
    freshHeader.y + freshHeader.height / 2 + 10,
    { steps: 4 },
  );
  await page.mouse.move(-80, -80, { steps: 12 });
  await expect(page.locator(".nl-popout-hint")).toHaveCount(1);
  await page.evaluate(() => {
    const end = new Event("dragend");
    Object.defineProperty(end, "dataTransfer", {
      value: { dropEffect: "copy" },
    });
    window.dispatchEvent(end);
  });
  await page.mouse.up();
  await expect(page.locator(".nl-popout-hint")).toHaveCount(0);
  await expect(page.locator(".nl-dnd-shield")).toHaveCount(0);
  await page.waitForTimeout(200);
  expect(context.pages().length).toBe(pagesBeforeCopy);
  expect(await page.evaluate(() => window.__niriDemo.surface())).toBe("none");
  expect(await page.evaluate(() => JSON.stringify(window.__niriDemo.doc()))).toBe(docBeforeCopy);
  expect(await page.evaluate(() => window.__niriDemo.history.entries.length)).toBe(
    entriesBeforeCopy,
  );
});
