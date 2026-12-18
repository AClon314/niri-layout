/**
 * Performance harness page (TODO.md §6 M6 / §7 "性能基线").
 *
 * Exposes `window.runPerf(n)` which measures, in a real browser:
 * - `geometry`: pure core geometry for an n-pane doc
 * - `mount`:     mountLayout() from empty container to first painted layout
 * - `update`:    handle.layout.update() after a structural command batch
 * - `scroll`:    frame deltas while the root layer is scrolled (native scrolling)
 * - `drag`:      frame deltas of the rAF loop during a synthetic pointer drag
 *
 * Driven by `packages/demo/perf.ts`; results are printed as p50 / p95.
 *
 * Shape: n panes spread over ~sqrt(n) y-flow pipes with `size: "fit"` panes
 * inside one x-flow root pipe — the same "scrolling columns" outline as the
 * demo. Since v0.1.0 a pipe with >1 child also renders its bottom group strip;
 * geometry includes that `headerSize` in each pipe. `columns` in the result is
 * the number of root-level pipes (kept for the driver script's table).
 */
import {
  applyCommands,
  computeGeometry,
  createLayout,
  type LayoutCommand,
  type LayoutDoc,
  type PaneInput,
  type PipeInput,
} from "@niri-layout/core";
import { mountLayout, type LayoutHandle } from "@niri-layout/dom";

const stage = document.getElementById("stage")!;
const LAYER_ID = "layer1";

interface Percentiles {
  p50: number;
  p95: number;
  max: number;
}

function percentiles(values: number[]): Percentiles {
  if (values.length === 0) return { p50: 0, p95: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
  return { p50: round(at(0.5)), p95: round(at(0.95)), max: round(sorted.at(-1)!) };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** n panes over ~sqrt(n) y-flow pipes, all inside one x-flow root pipe. */
function buildDoc(paneCount: number): LayoutDoc {
  const pipeCount = Math.max(1, Math.round(Math.sqrt(paneCount)));
  const perPipe = Math.max(1, Math.ceil(paneCount / pipeCount));
  const children: PipeInput[] = [];
  let created = 0;
  for (let index = 0; index < pipeCount && created < paneCount; index += 1) {
    const panes: PaneInput[] = [];
    for (let slot = 0; slot < perPipe && created < paneCount; slot += 1) {
      created += 1;
      panes.push({ kind: "pane", id: `p${created}`, title: `pane ${created}` });
    }
    // `size: "fit"` panes: the pipe scrolls, panes only take what they need.
    children.push({ kind: "pipe", id: `pipe${index + 1}`, flowAxis: "y", size: 320, children: panes });
  }
  return createLayout({
    layers: [
      {
        id: LAYER_ID,
        activePaneId: "p1",
        root: { kind: "pipe", id: "root", flowAxis: "x", children },
      },
    ],
  });
}

function viewport(): { viewportWidth: number; viewportHeight: number } {
  return {
    viewportWidth: stage.clientWidth || 1440,
    viewportHeight: stage.clientHeight || 900,
  };
}

function measureFrameDeltas(durationMs: number): Promise<{ frames: number[]; fps: number }> {
  return new Promise((resolve) => {
    const frames: number[] = [];
    let last = performance.now();
    const start = last;
    const tick = (now: number) => {
      frames.push(now - last);
      last = now;
      if (now - start < durationMs) requestAnimationFrame(tick);
      else resolve({ frames: frames.slice(3), fps: round(1000 / percentiles(frames.slice(3)).p95) });
    };
    requestAnimationFrame(tick);
  });
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Wait until frame deltas are quiet (measurement re-renders finished). */
async function settle(maxFrames = 20): Promise<void> {
  let calm = 0;
  let last = performance.now();
  for (let frame = 0; frame < maxFrames; frame += 1) {
    await nextFrame();
    const now = performance.now();
    calm = now - last < 20 ? calm + 1 : 0;
    last = now;
    if (calm >= 3) return;
  }
}

async function runPerf(paneCount: number): Promise<unknown> {
  const doc = buildDoc(paneCount);
  const pipes = Object.values(doc.nodes).filter((node) => node.kind === "pipe");
  const rootPipe = doc.nodes[doc.layers[0]!.rootId]!;
  const rootChildren = rootPipe.kind === "pipe" ? rootPipe.children : [];

  // 1. pure geometry
  const geometrySamples: number[] = [];
  for (let index = 0; index < 25; index += 1) {
    const started = performance.now();
    computeGeometry(doc, viewport());
    geometrySamples.push(performance.now() - started);
  }

  // 2. fresh mount (elements + first render)
  stage.replaceChildren();
  const mountStart = performance.now();
  let handle: LayoutHandle = mountLayout(stage, {
    doc,
    hooks: {
      renderPane(pane, slot) {
        slot.textContent = pane.title ?? pane.id;
      },
    },
  });
  const mountMs = performance.now() - mountStart;
  const mountedPanes = stage.querySelectorAll(".nl-pane").length;
  const totalWidth = handle.layout.geometry.layerById.get(LAYER_ID)?.root.contentWidth ?? 0;

  // 3. update: structural batch (move one pane out of the last pipe and back,
  //    so the pipe tree and both endpoints re-render)
  const updateSamples: number[] = [];
  const lastPipe = pipes.at(-1)!;
  const firstPipe = pipes.find((pipe) => pipe.kind === "pipe" && pipe.id !== rootPipe.id)!;
  const movingPane =
    lastPipe.kind === "pipe" ? lastPipe.children.at(-1) : undefined;
  if (movingPane && firstPipe.kind === "pipe" && lastPipe.kind === "pipe") {
    for (let index = 0; index < 5; index += 1) {
      const commands: LayoutCommand[] = [
        { type: "move-pane", paneId: movingPane, parentId: firstPipe.id, index: index % 3 },
        { type: "move-pane", paneId: movingPane, parentId: lastPipe.id, index: 0 },
      ];
      const started = performance.now();
      const next = applyCommands(handle.layout.doc, commands).doc;
      handle.layout.update(next);
      updateSamples.push(performance.now() - started);
    }
  }

  // Let the `size: "fit"` measurement pass settle: mount/update above already
  // measured the synchronous cost, and the scroll phase should read steady state.
  await settle();

  // 4. native scroll frames: the root pipe scrolls through its own body
  const layerEl = handle.dom
    .getNodeElement(rootPipe.id)
    ?.querySelector<HTMLElement>(":scope > .nl-pipe-body") ?? null;
  if (layerEl) layerEl.scrollLeft = 0;
  const scrollFrames = measureFrameDeltas(900);
  const scrollStart = performance.now();
  let dir = 40;
  while (performance.now() - scrollStart < 900) {
    if (layerEl) {
      layerEl.scrollLeft += dir;
      const max = layerEl.scrollWidth - layerEl.clientWidth;
      if (layerEl.scrollLeft <= 0 || layerEl.scrollLeft >= max) dir *= -1;
    }
    await nextFrame();
  }
  const scroll = await scrollFrames;

  // 5. drag frames: synthetic pointer sequence through the real adapter
  const dragPaneId =
    firstPipe.kind === "pipe" ? firstPipe.children.find((id) => id.startsWith("p")) : undefined;
  const dragPaneEl = dragPaneId ? handle.dom.getPaneElement(dragPaneId) : null;
  const header = dragPaneEl?.querySelector<HTMLElement>(".nl-pane-header") ?? dragPaneEl;
  const dragFrames = measureFrameDeltas(700);
  if (header) {
    const rect = header.getBoundingClientRect();
    const fire = (type: string, x: number, y: number) => {
      header.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    fire("pointerdown", rect.x + 10, rect.y + 8);
    const dragStart = performance.now();
    let step = 0;
    while (performance.now() - dragStart < 700) {
      step += 1;
      fire("pointermove", rect.x + 10 + (step % 24) * 6, rect.y + 8 + (step % 12) * 4);
      await nextFrame();
    }
    fire("pointerup", rect.x + 10, rect.y + 8);
  }
  const drag = await dragFrames;
  handle.destroy();

  return {
    panes: paneCount,
    // "columns" is the number of root-level pipes.
    columns: rootChildren.length,
    mountedPanes,
    totalWidth: Math.round(totalWidth),
    geometry: percentiles(geometrySamples),
    mount: round(mountMs),
    update: percentiles(updateSamples),
    scroll: { ...percentiles(scroll.frames), fps: scroll.fps },
    drag: { ...percentiles(drag.frames), fps: drag.fps },
  };
}

declare global {
  interface Window {
    runPerf: (paneCount: number) => Promise<unknown>;
    perfReady: boolean;
  }
}

window.runPerf = runPerf;
window.perfReady = true;
