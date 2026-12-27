import { expect, test, type Page } from "@playwright/test";
import { clearLayout } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(260);
}

async function openRootSettings(page: Page) {
  const label = page.locator(
    '.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await label.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  return settings;
}

test("gear icon is a crisp special-character gear >= 15px and the flat form lets a nested pipe override resizeMode independently", async ({
  page,
}) => {
  await open(page);
  const rootSettings = await openRootSettings(page);
  // Tabs tree pipe rows expose a special-character gear (not SVG).
  const gear = rootSettings
    .locator('.nl-pipe-settings-open-pipe .nl-icon-gear')
    .first();
  await expect(gear).toBeVisible();
  const gearInfo = await gear.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      text: el.textContent,
      svgCount: el.querySelectorAll("svg").length,
      width: rect.width,
      height: rect.height,
    };
  });
  expect(gearInfo.tag).toBe("span");
  expect(gearInfo.text).toContain("⚙");
  expect(gearInfo.svgCount).toBe(0);
  expect(gearInfo.width).toBeGreaterThanOrEqual(15);
  expect(gearInfo.height).toBeGreaterThanOrEqual(15);
  await expect(rootSettings.locator("svg")).toHaveCount(0);

  await rootSettings.locator('[data-settings-embed-tab="fields"]').click();
  const rootForm = rootSettings.locator(".nl-pipe-settings-form");
  await expect(rootForm).toHaveCount(1);
  await expect(rootSettings.locator("fieldset")).toHaveCount(0);
  await expect(rootSettings.locator("[data-settings-section]")).toHaveCount(0);
  await expect(rootForm.locator("[data-settings-field]")).toHaveCount(47);
  const rootResize = rootForm.locator(
    'input[type="radio"][data-settings-field="resizeMode"]',
  );
  await expect(rootResize).toHaveCount(2);
  await expect(rootResize.first()).toBeChecked();
  expect(await rootResize.first().inputValue()).toBe("push");
  await page.keyboard.press("Escape");
  await expect(rootSettings).toHaveCount(0);

  // Nested pipe inherits root push, overrides split locally; root stays push.
  const nestedLabel = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await nestedLabel.click();
  const nestedSettings = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings',
  );
  await expect(nestedSettings).toBeVisible();
  await nestedSettings.locator('[data-settings-embed-tab="fields"]').click();
  await expect(nestedSettings.locator("fieldset")).toHaveCount(0);
  await expect(nestedSettings.locator("[data-settings-section]")).toHaveCount(0);
  const nestedForm = nestedSettings.locator(".nl-pipe-settings-form");
  const nestedResize = nestedForm.locator(
    'input[type="radio"][data-settings-field="resizeMode"]',
  );
  await expect(nestedResize).toHaveCount(3);
  expect(await nestedResize.first().inputValue()).toBe("");
  await expect(nestedResize.first()).toBeChecked();
  const nestedInherited = await page.evaluate(() => {
    const box = window.__niriDemo.handle.layout.geometry.byId.get("pipe-graph")!;
    return box.resizeMode;
  });
  expect(nestedInherited).toBe("push");
  await nestedResize
    .locator('xpath=..')
    .locator('input[value="split"]')
    .check();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes["pipe-graph"] as {
          resizeMode?: string;
        };
        return node.resizeMode ?? null;
      }),
    )
    .toBe("split");
  const independence = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const geo = window.__niriDemo.handle.layout.geometry;
    return {
      rootTrait: (doc.nodes.root as { resizeMode?: string }).resizeMode ?? null,
      nestedTrait: (doc.nodes["pipe-graph"] as { resizeMode?: string }).resizeMode ?? null,
      rootBox: geo.byId.get("root")!.resizeMode,
      nestedBox: geo.byId.get("pipe-graph")!.resizeMode,
    };
  });
  expect(independence).toEqual({
    rootTrait: null,
    nestedTrait: "split",
    rootBox: "push",
    nestedBox: "split",
  });
});

test("pipe-scoped layers tab exists in root and nested settings, is protected, and manages only its subtree", async ({
  page,
}) => {
  await open(page);
  const rootSettings = await openRootSettings(page);
  await expect(rootSettings.locator('[data-settings-embed-tab="layers"]')).toHaveCount(1);
  const rootLayersPane = rootSettings.locator(
    '.nl-settings-pane[data-settings-panel="layers"]',
  );
  await expect(rootLayersPane).toHaveAttribute("data-protected", "true");
  await expect(rootLayersPane).toHaveAttribute("data-closeable", "false");
  await rootSettings.locator('[data-settings-embed-tab="layers"]').click();
  await expect(rootLayersPane).toBeVisible();
  await expect(rootLayersPane.locator("[data-settings-layers-add-stack]")).toBeVisible();
  await expect(rootLayersPane.locator("[data-settings-close]")).toHaveCount(0);
  const beforeDrag = await page.evaluate(() => window.__niriDemo.serialize());
  const layersTab = rootSettings.locator('[data-settings-embed-tab="layers"]');
  const tabBox = (await layersTab.boundingBox())!;
  await page.mouse.move(tabBox.x + tabBox.width / 2, tabBox.y + tabBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(24, 24, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  await expect(rootLayersPane).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.serialize())).toBe(beforeDrag);
  await page.keyboard.press("Escape");
  await expect(rootSettings).toHaveCount(0);

  // Nested pipe-scoped layers pane: add stack/item, toggle item visibility.
  const nestedLabel = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await nestedLabel.click();
  const nestedSettings = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings',
  );
  await expect(nestedSettings).toBeVisible();
  await expect(nestedSettings.locator('[data-settings-embed-tab="layers"]')).toHaveCount(1);
  await nestedSettings.locator('[data-settings-embed-tab="layers"]').click();
  const nestedLayers = nestedSettings.locator(
    '.nl-settings-pane[data-settings-panel="layers"]',
  );
  await expect(nestedLayers).toBeVisible();
  await expect(nestedLayers).toHaveAttribute("data-protected", "true");
  await nestedLayers.locator("[data-settings-layers-add-stack]").click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const doc = window.__niriDemo.doc();
        const pipe = doc.nodes["pipe-graph"];
        if (!pipe || pipe.kind !== "pipe") return null;
        return (
          pipe.children.find((id) => doc.nodes[id]?.kind === "stack") ?? null
        );
      }),
    )
    .not.toBeNull();
  const stackId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const pipe = doc.nodes["pipe-graph"] as { children: string[] };
    return pipe.children.find((id) => doc.nodes[id]?.kind === "stack")!;
  });
  const scopedRows = await nestedLayers
    .locator("[data-settings-layers-row]")
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).dataset.settingsLayersId),
    );
  expect(scopedRows).toContain(stackId);
  expect(scopedRows).not.toContain("source");
  expect(scopedRows).not.toContain("root");
  const stackRow = nestedLayers.locator(
    `[data-settings-layers-id="${stackId}"][data-settings-layers-kind="stack"]`,
  );
  await expect(stackRow).toHaveCount(1);
  await nestedLayers
    .locator(
      `[data-settings-layers-action="addItem"][data-settings-layers-target="${stackId}"]`,
    )
    .click();
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const node = window.__niriDemo.doc().nodes[id];
        return node?.kind === "stack" ? node.items.length : -1;
      }, stackId),
    )
    .toBe(1);
  const itemId = await page.evaluate((id) => {
    const node = window.__niriDemo.doc().nodes[id] as { items: Array<{ id: string }> };
    return node.items[0]!.id;
  }, stackId);
  const toggleVisible = nestedLayers.locator(
    `[data-settings-layers-action="toggleVisible"][data-settings-layers-stack="${stackId}"][data-settings-layers-item="${itemId}"]`,
  );
  await expect(toggleVisible).toHaveCount(1);
  await toggleVisible.click();
  await expect
    .poll(() =>
      page.evaluate(
        ([id, item]) => {
          const node = window.__niriDemo.doc().nodes[id!];
          if (node?.kind !== "stack") return null;
          return node.items.find((entry) => entry.id === item)?.visible ?? true;
        },
        [stackId, itemId],
      ),
    )
    .toBe(false);
  const scopeCheck = await page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const rootPipe = doc.nodes.root as { children: string[] };
    const graphPipe = doc.nodes["pipe-graph"] as { children: string[] };
    return {
      underGraph: graphPipe.children.includes(id),
      directUnderRoot: rootPipe.children.includes(id),
      rootKind: doc.nodes.root?.kind,
    };
  }, stackId);
  expect(scopeCheck).toEqual({
    underGraph: true,
    directUnderRoot: false,
    rootKind: "pipe",
  });
});

test("lazy tree pagination shows Load more for >60 items in settings tabs and global layers trees", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    const commands = [];
    for (let index = 0; index < 65; index += 1) {
      commands.push({
        type: "insertPane" as const,
        pane: { kind: "pane" as const, id: `bulk-${index}`, title: `Bulk ${index}` },
        parentId: "root",
      });
    }
    demo.history.applyBatch(commands, "bulk panes");
    demo.handle.layout.update(demo.history.doc);
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = window.__niriDemo.doc().nodes.root;
        return root?.kind === "pipe" ? root.children.length : 0;
      }),
    )
    .toBe(65);
  const settings = await openRootSettings(page);
  const tabsPane = settings.locator('.nl-settings-pane[data-settings-panel="tabs"]');
  await expect(tabsPane).toBeVisible();
  await expect(tabsPane.locator(".nl-pipe-settings-tree-row")).toHaveCount(60);
  const tabsMore = tabsPane.locator("[data-settings-tree-more]");
  await expect(tabsMore).toBeVisible();
  await tabsMore.click();
  await expect(tabsPane.locator(".nl-pipe-settings-tree-row")).toHaveCount(65);
  await expect(tabsPane.locator("[data-settings-tree-more]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  // Global Layer Manager tree shares the same lazy page limit + Load more.
  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();
  await page.locator('[data-layer-tree-toggle="layer:workbench"]').click();
  await page.locator('[data-layer-tree-toggle="node:root"]').click();
  await expect(page.locator("#layer-list .layer-tree-row")).toHaveCount(56);
  const layersMore = page.locator("#layers [data-layers-tree-more]");
  await expect(layersMore).toBeVisible();
  await layersMore.click();
  await expect(page.locator("#layer-list .layer-tree-row")).toHaveCount(66);
  await expect(page.locator("#layers [data-layers-tree-more]")).toHaveCount(0);
});


test("flowAxis radio switches x/y on root and nested pipes without inherit and is undoable", async ({
  page,
}) => {
  await open(page);
  const rootSettings = await openRootSettings(page);
  await rootSettings.locator('[data-settings-embed-tab="fields"]').click();
  const rootForm = rootSettings.locator(".nl-pipe-settings-form");
  const rootAxis = rootForm.locator(
    'input[type="radio"][data-settings-field="flowAxis"]',
  );
  await expect(rootAxis).toHaveCount(2);
  expect(await rootAxis.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual([
    "x",
    "y",
  ]);
  await expect(rootForm.locator('input[type="radio"][data-settings-field="flowAxis"][value="x"]')).toBeChecked();
  const rootAxisLabels = await rootAxis.evaluateAll((els) =>
    els.map((el) => el.closest("label")?.textContent?.trim() ?? ""),
  );
  expect(rootAxisLabels[0]).toMatch(/Horizontal|横向/);
  expect(rootAxisLabels[1]).toMatch(/Vertical|竖向/);
  await rootForm
    .locator('input[type="radio"][data-settings-field="flowAxis"][value="y"]')
    .check();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes.root as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe("y");
  // Undo restores x (single undoable command).
  await page.evaluate(() => {
    window.__niriDemo.history.undo();
    window.__niriDemo.handle.layout.update(window.__niriDemo.doc());
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes.root as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe("x");
  await page.keyboard.press("Escape");
  await expect(rootSettings).toHaveCount(0);

  // Nested pipe exposes x|y only (no inherit option) and does not change root.
  const nestedLabel = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-strip .nl-pipe-strip-label',
  );
  await nestedLabel.click();
  const nestedSettings = page.locator(
    '.nl-pipe[data-node-id="pipe-graph"] > .nl-pipe-settings',
  );
  await expect(nestedSettings).toBeVisible();
  await nestedSettings.locator('[data-settings-embed-tab="fields"]').click();
  const nestedAxis = nestedSettings.locator(
    'input[type="radio"][data-settings-field="flowAxis"]',
  );
  await expect(nestedAxis).toHaveCount(2);
  expect(await nestedAxis.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual([
    "x",
    "y",
  ]);
  const nestedInitial = await page.evaluate(() => {
    const node = window.__niriDemo.doc().nodes["pipe-graph"] as { flowAxis?: string };
    return node.flowAxis;
  });
  const nextAxis = nestedInitial === "x" ? "y" : "x";
  await nestedSettings
    .locator(`input[type="radio"][data-settings-field="flowAxis"][value="${nextAxis}"]`)
    .check();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes["pipe-graph"] as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe(nextAxis);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes.root as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe("x");
});

test("vertical root pipe keeps its strip visible at every stripPosition and can switch back to x", async ({
  page,
}) => {
  await open(page);
  const rootSettings = await openRootSettings(page);
  await rootSettings.locator('[data-settings-embed-tab="fields"]').click();
  const rootForm = rootSettings.locator(".nl-pipe-settings-form");
  await rootForm
    .locator('input[type="radio"][data-settings-field="flowAxis"][value="y"]')
    .check();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes.root as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe("y");
  await page.keyboard.press("Escape");
  await expect(rootSettings).toHaveCount(0);

  const rootPipe = page.locator('.nl-pipe[data-node-id="root"]');
  const rootStrip = rootPipe.locator(":scope > .nl-pipe-strip");
  for (const pos of ["bottom", "top", "left", "right"] as const) {
    await page.evaluate((stripPosition) => {
      const demo = window.__niriDemo;
      demo.history.apply({
        type: "setPipeTraits",
        pipeId: "root",
        patches: [{ trait: "stripPosition", value: stripPosition }],
      });
      demo.handle.layout.update(demo.doc());
    }, pos);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const root = window.__niriDemo.handle.layout.geometry.byId.get("root")!;
          return root.stripRect !== null;
        }),
      )
      .toBe(true);
    await expect(rootPipe).toHaveAttribute("data-strip-position", pos);
    await expect(rootStrip).toBeVisible();
    const box = (await rootStrip.boundingBox())!;
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);
    await expect(rootStrip.locator(".nl-pipe-strip-label")).toBeVisible();
  }

  // The visible root strip still opens root settings while vertical; switch
  // flowAxis back to x through the radio.
  await rootStrip.locator(".nl-pipe-strip-label").click();
  const reopened = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(reopened).toBeVisible();
  await reopened.locator('[data-settings-embed-tab="fields"]').click();
  const reopenedForm = reopened.locator(".nl-pipe-settings-form");
  await reopenedForm
    .locator('input[type="radio"][data-settings-field="flowAxis"][value="x"]')
    .check();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const node = window.__niriDemo.doc().nodes.root as { flowAxis?: string };
        return node.flowAxis;
      }),
    )
    .toBe("x");
  await page.keyboard.press("Escape");
  await expect(reopened).toHaveCount(0);
  await expect(rootStrip).toBeVisible();
});

test("UI chrome uses special-character icons while GitHub keeps the only SVG", async ({
  page,
}) => {
  await open(page);
  const rootSettings = await openRootSettings(page);
  await expect(rootSettings.locator("svg")).toHaveCount(0);
  await rootSettings.locator('[data-settings-embed-tab="layers"]').click();
  const layersPane = rootSettings.locator('.nl-settings-pane[data-settings-panel="layers"]');
  await expect(layersPane).toBeVisible();
  await expect(layersPane.locator("svg")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(rootSettings).toHaveCount(0);

  await page.keyboard.press("Alt+Shift+L");
  const panel = page.locator("#layers");
  await expect(panel).toBeVisible();
  await expect(panel.locator("svg")).toHaveCount(0);
  await expect(panel.locator(".layer-title-icon")).toHaveText("▤");
  const gearChar = await panel
    .locator('.layer-tree-row .nl-pipe-settings-open-pipe .nl-icon-gear')
    .first();
  // Tree rows start collapsed in the lazy tree; expanding exposes the gear.
  await page.locator('[data-layer-tree-toggle="layer:workbench"]').click();
  await page.locator('[data-layer-tree-toggle="node:root"]').click();
  await expect(gearChar).toBeVisible();
  await expect(gearChar).toContainText("⚙");
  const panelSvg = await panel.locator("svg").count();
  expect(panelSvg).toBe(0);
  const githubSvg = page.locator('#github-link svg');
  await expect(githubSvg).toHaveCount(1);
  await expect(githubSvg.locator("path")).not.toHaveCount(0);
  // No stray UI SVG sprites outside mock pane content / favicon / GitHub.
  const straySvg = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll("svg"));
    return all.filter((svg) => !svg.closest(".demo-graph, .demo-blender, #github-link")).length;
  });
  expect(straySvg).toBe(0);
});
