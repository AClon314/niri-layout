#!/usr/bin/env bun
/**
 * Performance baseline (TODO.md §6 M6, §7 "性能基线").
 *
 * Loads the built perf harness page (`perf.html`) in Chromium and prints
 * p50/p95 for geometry, mount, update, native scrolling and drag frames at
 * 100 / 500 / 2000 panes. Numbers are machine specific — compare them against
 * your own baseline, not against absolute expectations.
 *
 *   bun run demo:build && bun run perf
 */
import { chromium } from "@playwright/test";
import { resolveChromiumExecutable } from "./chromium.ts";

interface Percentiles {
  p50: number;
  p95: number;
  max: number;
}

interface Result {
  panes: number;
  columns: number;
  mountedPanes: number;
  totalWidth: number;
  geometry: Percentiles;
  mount: number;
  update: Percentiles;
  scroll: Percentiles & { fps: number };
  drag: Percentiles & { fps: number };
}

const baseUrl = process.env.PERF_URL ?? "http://localhost:4173";
const paneCounts = (process.env.PERF_PANES ?? "100,500,2000").split(",").map(Number);
const executablePath = resolveChromiumExecutable();
const browser = await chromium.launch(executablePath ? { executablePath } : {});

const results: Result[] = [];
for (const count of paneCounts) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (error: Error) => errors.push(String(error)));
  await page.goto(`${baseUrl}/perf.html`);
  await page.waitForFunction("window.perfReady === true");
  const result = (await page.evaluate((n: number) => window.runPerf(n), count)) as Result;
  if (errors.length > 0) throw new Error(`perf page errors: ${errors.join("\n")}`);
  results.push(result);
  await page.close();
}
await browser.close();

const pad = (value: string | number, width: number) => String(value).padStart(width);
console.log(
  `\n${pad("panes", 6)} ${pad("cols", 5)} ${pad("dom", 5)} ${pad("geom p50", 9)} ${pad("mount", 8)} ${pad("update p50", 11)} ${pad("scroll p95", 11)} ${pad("drag p95", 9)} ${pad("fps", 5)}`,
);
for (const result of results) {
  console.log(
    `${pad(result.panes, 6)} ${pad(result.columns, 5)} ${pad(result.mountedPanes, 5)} ${pad(result.geometry.p50.toFixed(2) + "ms", 9)} ${pad(result.mount.toFixed(1) + "ms", 8)} ${pad(result.update.p50.toFixed(2) + "ms", 11)} ${pad(result.scroll.p95.toFixed(1) + "ms", 11)} ${pad(result.drag.p95.toFixed(1) + "ms", 9)} ${pad(Math.min(result.scroll.fps, result.drag.fps), 5)}`,
  );
}
console.log(
  "\ngeom/update = pure core + one render pass · mount = empty container → first painted layout" +
    "\nscroll/drag = rAF frame delta p95 (16.7ms ≈ 60fps) · fps = min(scroll, drag)\n",
);
