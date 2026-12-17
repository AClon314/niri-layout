import { expect, test, type Page } from "@playwright/test";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
}

test.describe("density, spacing, inherited pipe traits and camera motion", () => {
  test("density fans out into typography, spacing and 32px controls; variables stay independently overridable", async ({ page }) => {
    await open(page);
    const defaults = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      const toolbar = document.querySelector(".toolbar .btn") as HTMLElement;
      const rootBox = (window as unknown as { __niriDemo: { handle: { geometry: { byId: Map<string, { stripHeight: number }> } } } }).__niriDemo.handle.geometry.byId.get("root")!;
      return {
        density: root.dataset.density,
        mode: root.dataset.densityMode,
        header: cs.getPropertyValue("--layout-header-size").trim(),
        gap: cs.getPropertyValue("--layout-gap").trim(),
        padding: cs.getPropertyValue("--layout-padding").trim(),
        font: cs.getPropertyValue("--layout-font-size").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
        stripHeight: rootBox.stripHeight,
        toolbarHeight: toolbar.getBoundingClientRect().height,
      };
    });
    expect(defaults).toEqual({
      density: "default",
      mode: "auto",
      header: "34px",
      gap: "8px",
      padding: "8px",
      font: "12px",
      control: "32px",
      stripHeight: 34,
      toolbarHeight: 32,
    });

    // Built-in settings buttons use the 32px control size by default.
    await page.locator('.nl-pipe[data-node-id="pipe-source"] > .nl-pipe-strip .nl-pipe-strip-label').click();
    const settingsBtn = page.locator('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-settings-btn').first();
    const btnBox = (await settingsBtn.boundingBox())!;
    expect(btnBox.height).toBeGreaterThanOrEqual(32);

    // Individual variables override independently of the density preset.
    await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      root.style.setProperty("--layout-font-size", "15px");
      root.style.setProperty("--layout-gap", "18px");
    });
    const overridden = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      return {
        font: cs.getPropertyValue("--layout-font-size").trim(),
        gap: cs.getPropertyValue("--layout-gap").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
      };
    });
    expect(overridden).toEqual({ font: "15px", gap: "18px", control: "32px" });

    // Touch preset enlarges everything; compact shrinks it; geometry reflows.
    await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      root.style.removeProperty("--layout-font-size");
      root.style.removeProperty("--layout-gap");
      (window as unknown as { __niriDemo: { handle: { setDensity(mode: string): void } } }).__niriDemo.handle.setDensity("touch");
    });
    const touch = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      const h = (window as unknown as { __niriDemo: { handle: { geometry: { byId: Map<string, { stripHeight: number }> } } } }).__niriDemo.handle;
      return {
        density: root.dataset.density,
        header: cs.getPropertyValue("--layout-header-size").trim(),
        gap: cs.getPropertyValue("--layout-gap").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
        stripHeight: h.geometry.byId.get("root")!.stripHeight,
        toolbarHeight: (document.querySelector(".toolbar .btn") as HTMLElement).getBoundingClientRect().height,
      };
    });
    expect(touch).toEqual({
      density: "touch",
      header: "46px",
      gap: "12px",
      control: "44px",
      stripHeight: 46,
      toolbarHeight: 44,
    });

    await page.evaluate(() =>
      (window as unknown as { __niriDemo: { handle: { setDensity(mode: string): void } } }).__niriDemo.handle.setDensity("compact"),
    );
    const compact = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      return {
        density: root.dataset.density,
        header: cs.getPropertyValue("--layout-header-size").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
        stripHeight: (window as unknown as { __niriDemo: { handle: { geometry: { byId: Map<string, { stripHeight: number }> } } } }).__niriDemo.handle.geometry.byId.get("root")!.stripHeight,
      };
    });
    expect(compact).toEqual({ density: "compact", header: "28px", control: "26px", stripHeight: 28 });

    // Demo button cycles and persists; keyboard D also cycles.
    await page.reload();
    await expect(page.locator(".nl-pane").first()).toBeVisible();
    const densityButton = page.locator('#actions button[data-action="density"]');
    await expect(densityButton).toHaveText("Density: Auto · Default");
    await densityButton.click();
    await expect(densityButton).toHaveText("Density: Compact");
    await expect.poll(() => page.evaluate(() => document.querySelector(".nl-root")!.getAttribute("data-density"))).toBe("compact");
    await page.reload();
    await expect(page.locator(".nl-pane").first()).toBeVisible();
    await expect(page.locator('#actions button[data-action="density"]')).toHaveText("Density: Compact");
    await page.keyboard.press("Alt+d");
    await expect(page.locator('#actions button[data-action="density"]')).toHaveText("Density: Default");
  });

  test("pane/pipe spacing uses one gap family and supports per-pipe inherited gap overrides", async ({ page }) => {
    await open(page);
    const result = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: { doc: Record<string, any>; update(doc: any): void; geometry: any; invalidate(): void } } }).__niriDemo;
      const handle = demo.handle;
      const before = handle.geometry.byId.get("pipe-source")!.gap;
      // Per-pipe gap override, then null resets to the root layout gap.
      const doc1 = structuredClone(handle.doc);
      doc1.nodes["pipe-source"].gap = 24;
      handle.update(doc1);
      const geo1 = handle.geometry;
      const src1 = geo1.byId.get("pipe-source")!;
      const panes1 = src1.children.filter((c: any) => c.kind === "pane").sort((a: any, b: any) => a.y - b.y);
      const childGap1 = panes1.length > 1 ? panes1[1].y - (panes1[0].y + panes1[0].height) : null;
      const doc2 = structuredClone(doc1);
      doc2.nodes["pipe-source"].gap = null;
      handle.update(doc2);
      const src2 = handle.geometry.byId.get("pipe-source")!;
      const panes2 = src2.children.filter((c: any) => c.kind === "pane").sort((a: any, b: any) => a.y - b.y);
      const childGap2 = panes2.length > 1 ? panes2[1].y - (panes2[0].y + panes2[0].height) : null;
      return {
        before,
        after: src1.gap,
        childGap1,
        resetGap: src2.gap,
        childGap2,
        rootGap: geo1.options.gap,
      };
    });
    expect(result.before).toBe(8);
    expect(result.after).toBe(24);
    expect(result.childGap1).toBeCloseTo(24, 1);
    expect(result.resetGap).toBe(8);
    expect(result.childGap2).toBeCloseTo(8, 1);
    expect(result.rootGap).toBe(8);
  });

  test("inherited flow/resizeMode: a new child pipe inherits tabs from its parent; explicit scroll breaks it", async ({ page }) => {
    await open(page);
    const state = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: { doc: any; update(doc: any): void; geometry: any } } }).__niriDemo;
      const handle = demo.handle;
      const doc = structuredClone(handle.doc);
      const parent = doc.nodes["pipe-source"];
      parent.flow = "tabs";
      const newChildId = "child-inherit";
      doc.nodes[newChildId] = {
        kind: "pipe",
        id: newChildId,
        flowAxis: "y",
        label: "Child inherit",
        children: ["source", "imports"],
      };
      parent.children = [newChildId, "diagnostics"];
      doc.layers = doc.layers.map((l: any) => (l.activePaneId === "diagnostics" ? { ...l, activePaneId: "source" } : l));
      // Remove panes from parent except what lives inside the child to keep doc valid.
      handle.update(doc);
      const child = handle.geometry.byId.get(newChildId)!;
      const childFlow = child.flowMode;
      const rootEl = document.querySelector(".nl-root")!;
      handle.update({ ...structuredClone(handle.doc), nodes: { ...handle.doc.nodes, [newChildId]: { ...handle.doc.nodes[newChildId], flow: "scroll" } } });
      const childExplicit = handle.geometry.byId.get(newChildId)!.flowMode;
      return { childFlow, childExplicit, rootEl: rootEl.className, data: document.querySelector(`[data-node-id="${newChildId}"]`)!.getAttribute("data-flow-mode") };
    });
    expect(state.childFlow).toBe("tabs");
    expect(state.childExplicit).toBe("scroll");
    expect(state.data).toBe("scroll");
  });

  test("camera scroll tween is on by default, configurable via CSS easing/duration, and can be turned off", async ({ page }) => {
    await open(page);
    const rootScroller = page.locator('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body');
    const chip = page.locator('.nl-pipe[data-node-id="root"] .nl-pipe-strip-tab[data-child-id="pipe-rail"]');

    const initial = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: { cameraAnimation: any } } }).__niriDemo;
      return {
        camera: demo.handle.cameraAnimation,
        attr: document.querySelector(".nl-root")!.getAttribute("data-camera-motion"),
      };
    });
    expect(initial.camera.enabled).toBe(true);
    expect(initial.camera.duration).toBe(180);
    expect(initial.attr).toBe("on");

    // Long duration: immediately after activating the off-screen branch the
    // scroll is still in flight, then settles at the target.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: { setCameraAnimation(v: any): void; scrollOffsets(): any } } }).__niriDemo;
      demo.handle.setCameraAnimation({ duration: 900, easing: "linear" });
    });
    const before = await rootScroller.evaluate((node) => node.scrollLeft);
    await chip.click();
    await page.waitForTimeout(60);
    const mid = await rootScroller.evaluate((node) => node.scrollLeft);
    expect(mid).toBeGreaterThan(before);
    await expect.poll(() => rootScroller.evaluate((node) => node.scrollLeft), { timeout: 2000 }).toBeGreaterThan(before + 100);
    const settled = await rootScroller.evaluate((node) => node.scrollLeft);
    expect(mid).toBeLessThan(settled);

    // CSS custom props supply the defaults too.
    await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      root.style.setProperty("--layout-camera-easing", "ease-in-out");
      root.style.setProperty("--layout-camera-duration", "0.4s");
      const demo = (window as unknown as { __niriDemo: { handle: { setCameraAnimation(v: any): void } } }).__niriDemo;
      demo.handle.setCameraAnimation({ easing: undefined, duration: undefined });
    });
    const fromCss = await page.evaluate(() =>
      (window as unknown as { __niriDemo: { handle: { cameraAnimation: any } } }).__niriDemo.handle.cameraAnimation,
    );
    expect(fromCss.easing).toBe("ease-in-out");
    expect(fromCss.duration).toBe(400);

    // Turning it off makes camera jumps synchronous and disables transitions.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: { setCameraAnimation(v: any): void } } }).__niriDemo;
      demo.handle.setCameraAnimation(false);
    });
    await rootScroller.evaluate((node) => {
      node.scrollLeft = 0;
    });
    await chip.click();
    const immediate = await rootScroller.evaluate((node) => node.scrollLeft);
    expect(immediate).toBeGreaterThan(before + 100);
    const off = await page.evaluate(() => ({
      attr: document.querySelector(".nl-root")!.getAttribute("data-camera-motion"),
      enabled: (window as unknown as { __niriDemo: { handle: { cameraAnimation: any } } }).__niriDemo.handle.cameraAnimation.enabled,
    }));
    expect(off).toEqual({ attr: "off", enabled: false });
  });

  test("wheel over pipeName activates the next tab and brings the camera to it", async ({ page }) => {
    await open(page);
    await page.keyboard.press("Escape");
    const scroller = page.locator('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body');
    const label = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label');
    const box = (await label.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await scroller.evaluate((node) => {
      node.scrollLeft = 0;
    });
    const activePane = () =>
      page.evaluate(() => {
        const demo = (window as unknown as { __niriDemo: { doc(): any } }).__niriDemo;
        const doc = demo.doc();
        return doc.layers.find((layer: any) => layer.id === doc.activeLayerId)?.activePaneId;
      });
    // Seed active pane is graph (pipe-graph #0); 4 steps reach outline (pipe-rail #4).
    for (let i = 0; i < 4; i += 1) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(40);
    }
    await expect.poll(activePane).toBe("outline");
    // Camera follows the newly active off-screen tab (animated, default on).
    await expect.poll(() => scroller.evaluate((node) => node.scrollLeft), { timeout: 2000 }).toBeGreaterThan(250);
  });

  test("activate(target, options) resolves Pipe/Pane and honours camera policies", async ({ page }) => {
    await open(page);
    const scroller = page.locator('.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body');
    const activePane = () =>
      page.evaluate(() => {
        const demo = (window as unknown as { __niriDemo: { doc(): any } }).__niriDemo;
        const doc = demo.doc();
        return doc.layers.find((layer: any) => layer.id === doc.activeLayerId)?.activePaneId;
      });
    // Preserve camera: activate an off-screen pipe while scrolled to the left;
    // target Pipe resolves to its first pane, DOM focuses it, camera doesn't move.
    await scroller.evaluate((node) => {
      node.scrollLeft = 0;
    });
    const first = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.activate("pipe-rail", { by: "api", camera: "none", focusDom: true });
    });
    expect(first).toBe("outline");
    await expect.poll(activePane).toBe("outline");
    expect(await page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute("data-pane-id"))).toBe("outline");
    expect(await scroller.evaluate((node) => node.scrollLeft)).toBe(0);
    // Nearest camera: from the far right, activating pipe-source resolves its
    // first pane ("source") and scrolls it into view.
    await scroller.evaluate((node) => {
      node.scrollLeft = 500;
    });
    const second = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.activate("pipe-source", { by: "keyboard", camera: "nearest" });
    });
    expect(second).toBe("source");
    await expect.poll(activePane).toBe("source");
    await expect.poll(() => scroller.evaluate((node) => node.scrollLeft), { timeout: 2000 }).toBeLessThan(450);
    // A pipe target uses its layer's active pane when it lies inside the pipe.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      demo.handle.activate("pipe-source", { by: "api", camera: "none" });
      demo.handle.activate("diagnostics", { by: "api", camera: "none" });
    });
    const resolved = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.activate("pipe-source", { by: "api", camera: "none" });
    });
    expect(resolved).toBe("diagnostics");
    expect(await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.activate("missing-node", { by: "api" });
    })).toBeNull();
  });
});
