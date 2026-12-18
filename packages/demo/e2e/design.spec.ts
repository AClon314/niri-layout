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
      const rootBox = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.layout.geometry.byId.get("root")!;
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
      (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.controls.setDensity("touch");
    });
    const touch = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      const h = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle;
      return {
        density: root.dataset.density,
        header: cs.getPropertyValue("--layout-header-size").trim(),
        gap: cs.getPropertyValue("--layout-gap").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
        stripHeight: h.layout.geometry.byId.get("root")!.stripHeight,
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
      (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.controls.setDensity("compact"),
    );
    const compact = await page.evaluate(() => {
      const root = document.querySelector(".nl-root") as HTMLElement;
      const cs = getComputedStyle(root);
      return {
        density: root.dataset.density,
        header: cs.getPropertyValue("--layout-header-size").trim(),
        control: cs.getPropertyValue("--layout-control-size").trim(),
        stripHeight: (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.layout.geometry.byId.get("root")!.stripHeight,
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
    // Density shortcut is unassigned by default; toolbar button cycles it.
    await page.keyboard.press("Alt+d");
    await expect(page.locator('#actions button[data-action="density"]')).toHaveText("Density: Compact");
    await page.locator('#actions button[data-action="density"]').click();
    await expect(page.locator('#actions button[data-action="density"]')).toHaveText("Density: Default");
  });

  test("pane/pipe spacing uses one gap family and supports per-pipe inherited gap overrides", async ({ page }) => {
    await open(page);
    const result = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      const handle = demo.handle;
      const before = handle.layout.geometry.byId.get("pipe-source")!.gap;
      // Per-pipe gap override, then null resets to the root layout gap.
      const doc1 = structuredClone(handle.layout.doc);
      doc1.nodes["pipe-source"].gap = 24;
      handle.layout.update(doc1);
      const geo1 = handle.layout.geometry;
      const src1 = geo1.byId.get("pipe-source")!;
      const panes1 = src1.childIds
        .map((id: string) => geo1.byId.get(id))
        .filter((c: any) => c?.kind === "pane")
        .sort((a: any, b: any) => a.y - b.y);
      const childGap1 = panes1.length > 1 ? panes1[1].y - (panes1[0].y + panes1[0].height) : null;
      const doc2 = structuredClone(doc1);
      doc2.nodes["pipe-source"].gap = null;
      handle.layout.update(doc2);
      const src2 = handle.layout.geometry.byId.get("pipe-source")!;
      const panes2 = src2.childIds
        .map((id: string) => handle.layout.geometry.byId.get(id))
        .filter((c: any) => c?.kind === "pane")
        .sort((a: any, b: any) => a.y - b.y);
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

  test("inherited flow: a new child pipe inherits tabs from its parent; explicit scroll breaks it", async ({ page }) => {
    await open(page);
    const state = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      const handle = demo.handle;
      const doc = structuredClone(handle.layout.doc);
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
      handle.layout.update(doc);
      const child = handle.layout.geometry.byId.get(newChildId)!;
      const childFlow = child.flowMode;
      const rootEl = document.querySelector(".nl-root")!;
      handle.layout.update({ ...structuredClone(handle.layout.doc), nodes: { ...handle.layout.doc.nodes, [newChildId]: { ...handle.layout.doc.nodes[newChildId], flow: "scroll" } } });
      const childExplicit = handle.layout.geometry.byId.get(newChildId)!.flowMode;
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
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return {
        camera: demo.handle.controls.cameraAnimation,
        attr: document.querySelector(".nl-root")!.getAttribute("data-camera-motion"),
      };
    });
    expect(initial.camera.enabled).toBe(true);
    expect(initial.camera.duration).toBe(180);
    expect(initial.attr).toBe("on");

    // Long duration: immediately after activating the off-screen branch the
    // scroll is still in flight, then settles at the target.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      demo.handle.controls.setCameraAnimation({ duration: 900, easing: "linear" });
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
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      demo.handle.controls.setCameraAnimation({ easing: undefined, duration: undefined });
    });
    const fromCss = await page.evaluate(() =>
      (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.controls.cameraAnimation,
    );
    expect(fromCss.easing).toBe("ease-in-out");
    expect(fromCss.duration).toBe(400);

    // Turning it off makes camera jumps synchronous and disables transitions.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      demo.handle.controls.setCameraAnimation(false);
    });
    await rootScroller.evaluate((node) => {
      node.scrollLeft = 0;
    });
    await chip.click();
    const immediate = await rootScroller.evaluate((node) => node.scrollLeft);
    expect(immediate).toBeGreaterThan(before + 100);
    const off = await page.evaluate(() => ({
      attr: document.querySelector(".nl-root")!.getAttribute("data-camera-motion"),
      enabled: (window as unknown as { __niriDemo: { handle: any } }).__niriDemo.handle.controls.cameraAnimation.enabled,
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
      return demo.handle.controls.activate("pipe-rail", { by: "api", camera: "none", focusDom: true });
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
      return demo.handle.controls.activate("pipe-source", { by: "keyboard", camera: "nearest" });
    });
    expect(second).toBe("source");
    await expect.poll(activePane).toBe("source");
    await expect.poll(() => scroller.evaluate((node) => node.scrollLeft), { timeout: 2000 }).toBeLessThan(450);
    // A pipe target uses its layer's active pane when it lies inside the pipe.
    await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      demo.handle.controls.activate("pipe-source", { by: "api", camera: "none" });
      demo.handle.controls.activate("diagnostics", { by: "api", camera: "none" });
    });
    const resolved = await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.controls.activate("pipe-source", { by: "api", camera: "none" });
    });
    expect(resolved).toBe("diagnostics");
    expect(await page.evaluate(() => {
      const demo = (window as unknown as { __niriDemo: { handle: any } }).__niriDemo;
      return demo.handle.controls.activate("missing-node", { by: "api" });
    })).toBeNull();
  });

  test("camera center action centers across nested horizontal/vertical pipes and center-follow tracks active changes", async ({
    page,
  }) => {
    await open(page);
    // Disable tweening for deterministic scroll assertions.
    await page.evaluate(() => {
      const handle = window.__niriDemo.handle;
      handle.controls.setCameraAnimation(false);
      handle.controls.activate("doc-readme", { by: "api", camera: "none", focusDom: false });
    });
    // Fill the nested docs pipe so its vertical scroller overflows.
    await page.locator("#add-kind-select").selectOption("blank");
    await page.locator("#add-count-input").fill("12");
    await page.locator("#add-count-button").click();
    await page.waitForTimeout(100);
    const state0 = await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId)!;
      const firstActive = layer.activePaneId!;
      const docs = window.__niriDemo.handle.layout.geometry.byId.get(firstActive)!.parentId!;
      const pipe = doc.nodes[docs]!;
      // Pick a middle member so both above/below content exists and the
      // centered target is not clamped at the end of the scroll range.
      const active = pipe.kind === "pipe" ? pipe.children[Math.floor(pipe.children.length / 2)]! : firstActive;
      window.__niriDemo.handle.controls.activate(active, { by: "api", camera: "none", focusDom: false });
      return { active, docs };
    });

    const scrollers = () =>
      page.evaluate(({ docs }) => {
        const rootBody = document.querySelector(
          '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
        ) as HTMLElement;
        const docsBody = document.querySelector(
          `.nl-pipe[data-node-id="${docs}"] > .nl-pipe-body`,
        ) as HTMLElement;
        return {
          rootLeft: rootBody.scrollLeft,
          docsTop: docsBody.scrollTop,
        };
      }, state0);
    const centerReport = () =>
      page.evaluate(({ active, docs }) => {
        const pane = document.querySelector(
          `.nl-pane[data-pane-id="${active}"]`,
        ) as HTMLElement;
        const rootBody = document.querySelector(
          '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
        ) as HTMLElement;
        const docsBody = document.querySelector(
          `.nl-pipe[data-node-id="${docs}"] > .nl-pipe-body`,
        ) as HTMLElement;
        const p = pane.getBoundingClientRect();
        const r = rootBody.getBoundingClientRect();
        const d = docsBody.getBoundingClientRect();
        return {
          dx: p.left + p.width / 2 - (r.left + r.width / 2),
          dy: p.top + p.height / 2 - (d.top + d.height / 2),
          cameraCenter: window.__niriDemo.handle.controls.cameraCenter,
        };
      }, state0);

    await page.evaluate(({ docs }) => {
      const rootBody = document.querySelector(
        '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
      ) as HTMLElement;
      const docsBody = document.querySelector(
        `.nl-pipe[data-node-id="${docs}"] > .nl-pipe-body`,
      ) as HTMLElement;
      rootBody.scrollLeft = 0;
      docsBody.scrollTop = 0;
    }, state0);
    expect(await scrollers()).toEqual({ rootLeft: 0, docsTop: 0 });

    // One-shot Center closes settings (like Fill/Expand) and centers the
    // active pane in both the root x scroller and its nested vertical docs pipe.
    const rootLabel = page.locator(
      '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
    );
    await rootLabel.click();
    const rootSettings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
    await expect(rootSettings).toBeVisible();
    await rootSettings.locator('[data-settings-action="center"]').click();
    await expect(rootSettings).toHaveCount(0);
    await page.waitForTimeout(120);
    const afterOneShot = await scrollers();
    expect(afterOneShot.rootLeft).toBeGreaterThan(100);
    expect(afterOneShot.docsTop).toBeGreaterThan(30);
    const centered = await centerReport();
    expect(Math.abs(centered.dx)).toBeLessThan(30);
    expect(Math.abs(centered.dy)).toBeLessThan(30);
    expect(centered.cameraCenter).toBe("off");

    // Continuous Center follow: enabling closes settings, centers immediately,
    // and re-centers on later activations even when camera:"none" is requested.
    await page.evaluate(({ docs }) => {
      const rootBody = document.querySelector(
        '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
      ) as HTMLElement;
      const docsBody = document.querySelector(
        `.nl-pipe[data-node-id="${docs}"] > .nl-pipe-body`,
      ) as HTMLElement;
      rootBody.scrollLeft = 0;
      docsBody.scrollTop = 0;
    }, state0);
    await rootLabel.click();
    await expect(rootSettings).toBeVisible();
    await rootSettings.locator('[data-settings-action="center-follow"]').click();
    await expect(rootSettings).toHaveCount(0);
    await page.waitForTimeout(120);
    expect((await scrollers()).rootLeft).toBeGreaterThan(100);
    expect(await page.evaluate(() => window.__niriDemo.handle.controls.cameraCenter)).toBe("continuous");

    // Reopen settings shows the pressed/toggled state.
    await rootLabel.click();
    await expect(rootSettings).toBeVisible();
    const centerFollowBtn = rootSettings.locator('[data-settings-action="center-follow"]');
    await expect(centerFollowBtn).toHaveAttribute("aria-pressed", "true");
    await expect(centerFollowBtn).toHaveText("Exit center follow");
    await page.keyboard.press("Escape");
    await expect(rootSettings).toHaveCount(0);

    // Manual scroll is allowed; the next activation re-centers continuously.
    await page.evaluate(() => {
      const rootBody = document.querySelector(
        '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
      ) as HTMLElement;
      rootBody.scrollLeft = 0;
    });
    expect((await scrollers()).rootLeft).toBe(0);
    await page.evaluate(() => {
      const handle = window.__niriDemo.handle;
      handle.controls.activate("doc-changelog", { by: "api", camera: "none", focusDom: false });
    });
    await page.waitForTimeout(120);
    expect((await scrollers()).rootLeft).toBeGreaterThan(100);

    // Turning follow off restores camera:"none" behavior.
    await page.evaluate(() => {
      const handle = window.__niriDemo.handle;
      handle.controls.setCameraCenter("off");
      const rootBody = document.querySelector(
        '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
      ) as HTMLElement;
      rootBody.scrollLeft = 0;
      handle.controls.activate("outline", { by: "api", camera: "none", focusDom: false });
    });
    await page.waitForTimeout(80);
    expect(await page.evaluate(() => window.__niriDemo.handle.controls.cameraCenter)).toBe("off");
    expect((await scrollers()).rootLeft).toBe(0);
  });
});

test("demo panes, built-in shell and settings panes typography follows density", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+r");
  await expect(page.locator(".nl-pane[data-pane-type='shell']").first()).toBeVisible();
  const rootLabel = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label').first();
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  const sample = async (mode: "compact" | "default" | "touch") => {
    await page.evaluate((next) => {
      (window as unknown as { __niriDemo: { handle: { controls: { setDensity: (m: string) => void } } } }).__niriDemo.handle.controls.setDensity(next);
    }, mode);
    await page.waitForTimeout(160);
    return page.evaluate(() => {
      const px = (selector: string): string => {
        const el = document.querySelector<HTMLElement>(selector);
        return el ? getComputedStyle(el).fontSize : "";
      };
      const root = document.querySelector<HTMLElement>(".nl-root")!;
      const pane = document.querySelector<HTMLElement>('.nl-settings-pane[data-settings-panel="fields"]')!;
      const shell = document.querySelector<HTMLElement>(".nl-pane[data-pane-type='shell'] .nl-shell")!;
      return {
        density: root.dataset.density,
        htmlDensity: document.documentElement.dataset.density,
        demo: px(".demo"),
        demoHead: px(".demo-head"),
        shell: shell ? getComputedStyle(shell).fontSize : "",
        settingsPanel: getComputedStyle(pane.querySelector<HTMLElement>(".nl-pipe-settings-panel")!).fontSize,
        settingsLabel: getComputedStyle(pane.querySelector<HTMLElement>(".nl-pipe-settings-field-label")!).fontSize,
        settingsRadio: getComputedStyle(pane.querySelector<HTMLElement>(".nl-pipe-settings-radio")!).fontSize,
        settingsHeader: getComputedStyle(pane.querySelector<HTMLElement>(".nl-pane-header")!).fontSize,
        settingsHeaderHeight: pane.querySelector<HTMLElement>(".nl-pane-header")!.getBoundingClientRect().height,
      };
    });
  };
  const compact = await sample("compact");
  const normal = await sample("default");
  const touch = await sample("touch");
  expect(compact.demo).toBe("11px");
  expect(normal.demo).toBe("12px");
  expect(touch.demo).toBe("14px");
  expect(Number.parseFloat(compact.demoHead)).toBeLessThan(Number.parseFloat(normal.demoHead));
  expect(Number.parseFloat(normal.demoHead)).toBeLessThan(Number.parseFloat(touch.demoHead));
  expect(compact.shell).toBe("10px");
  expect(normal.shell).toBe("11px");
  expect(touch.shell).toBe("13px");
  for (const key of ["settingsPanel", "settingsLabel", "settingsRadio"] as const) {
    expect(Number.parseFloat(compact[key])).toBeLessThan(Number.parseFloat(normal[key]));
    expect(Number.parseFloat(normal[key])).toBeLessThan(Number.parseFloat(touch[key]));
  }
  expect(Number.parseFloat(compact.settingsHeader)).toBeLessThan(Number.parseFloat(normal.settingsHeader));
  expect(Number.parseFloat(normal.settingsHeader)).toBeLessThan(Number.parseFloat(touch.settingsHeader));
  expect(compact.settingsHeaderHeight).toBeLessThan(normal.settingsHeaderHeight);
  expect(normal.settingsHeaderHeight).toBeLessThan(touch.settingsHeaderHeight);
  expect(compact.htmlDensity).toBe("compact");
  expect(touch.density).toBe("touch");
});
