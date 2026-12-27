import { expect, test, type Page } from "@playwright/test";
import { clearLayout } from "./helpers.ts";
import { DESKTOP_CHROME_USER_AGENT, DESKTOP_FIREFOX_USER_AGENT } from "./testEnv.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
}

function paneCount(page: Page): Promise<number> {
  return page.evaluate(
    () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
  );
}

test("demo scenarios: code-graph ↔ mock Blender workspace with panels", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  const select = page.locator("#scenario-select");
  await expect(select).toHaveValue("code-graph");
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();

  await select.selectOption("blender");
  const viewport = page.locator('.nl-pane[data-pane-id="blender-viewport"]');
  await expect(viewport).toBeVisible();
  await expect(page.locator(".demo-blender-viewport .blender-vp-scene")).toBeVisible();
  await expect(page.locator(".demo-blender-outliner .blender-outliner-tree")).toContainText("Cube");
  await expect(page.locator(".demo-blender-properties")).toContainText("Transform");
  await expect(page.locator(".demo-blender-timeline .blender-timeline-svg")).toBeVisible();
  await expect(page.locator(".demo-blender-toolbar")).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="blender-timeline"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="blender-outliner"]')).toBeVisible();
  await expect(page.locator('.nl-pane[data-pane-id="blender-properties"]')).toBeVisible();
  expect(await page.evaluate(() => window.__niriDemo.scenario())).toBe("blender");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/scenario"))).toBe("blender");
  const vp = (await viewport.boundingBox())!;
  expect(vp.width).toBeGreaterThan(300);
  expect(vp.height).toBeGreaterThan(240);

  // Scenario + doc persist across reloads.
  await page.reload();
  await expect(page.locator('.nl-pane[data-pane-id="blender-viewport"]')).toBeVisible();
  await expect(page.locator("#scenario-select")).toHaveValue("blender");

  await page.locator("#scenario-select").selectOption("code-graph");
  await expect(page.locator('.nl-pane[data-pane-id="graph"]')).toBeVisible();
  await expect(page.locator(".demo-blender-viewport")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("iframe pane: local srcdoc mock, gradual batch stress and clean undo", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  const before = await paneCount(page);
  const kindSelect = page.locator("#add-kind-select");
  const countInput = page.locator("#add-count-input");
  const addButton = page.locator("#add-count-button");
  await expect(kindSelect).toHaveValue("iframe");
  await countInput.fill("8");

  const start8 = Date.now();
  await addButton.click();
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(8);
  await expect(page.locator(".nl-pane[data-pane-type=iframe]")).toHaveCount(8);
  expect(await paneCount(page)).toBe(before + 8);
  expect(Date.now() - start8).toBeLessThan(5000);
  const frame = page.locator(".demo-iframe-frame").first();
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  await expect(frame).toHaveAttribute("loading", "lazy");
  const srcdoc = await frame.getAttribute("srcdoc");
  expect(srcdoc).toContain("iframe");
  const box = await frame.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(40);
  expect(box?.height ?? 0).toBeGreaterThan(100);
  const frameText = await frame.evaluate((node) => {
    const doc = (node as HTMLIFrameElement).contentDocument;
    return doc?.body?.textContent ?? "";
  });
  expect(frameText).toContain("iframe");

  // Second batch: 16 iframes total; one history entry per batch.
  const start16 = Date.now();
  await addButton.click();
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(16);
  expect(await paneCount(page)).toBe(before + 16);
  expect(Date.now() - start16).toBeLessThan(6000);

  // Undo both batches cleanly (no leftover iframe DOM or nodes).
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(8);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(0);
  await expect(page.locator(".nl-pane[data-pane-type=iframe]")).toHaveCount(0);
  expect(await paneCount(page)).toBe(before);
  await page.locator('#actions button[data-action="redo"]').click();
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(8);
  expect(errors).toEqual([]);
});

test("toolbar add control: kind select + count adds blank ×5 to the current pipe in one undo step", async ({
  page,
}) => {
  await open(page);
  const pipeId = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const pane = (doc.layers.find((layer) => layer.id === doc.activeLayerId)?.activePaneId ?? null) as string | null;
    if (!pane) return null;
    for (const node of Object.values(doc.nodes)) {
      if (node.kind === "pipe" && node.children.includes(pane)) return node.id;
    }
    return null;
  });
  expect(pipeId).not.toBeNull();
  const before = await page.evaluate((id) => {
    const node = window.__niriDemo.doc().nodes[id!] as { kind: "pipe"; children: string[] };
    return node.children.length;
  }, pipeId);
  await page.locator("#add-kind-select").selectOption("blank");
  await page.locator("#add-count-input").fill("5");
  await page.locator("#add-count-button").click();
  await expect.poll(async () => page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const node = doc.nodes[id!] as { kind: "pipe"; children: string[] };
    return node.children.filter((childId) => {
      const child = doc.nodes[childId] as { kind: string; title?: string };
      return child.kind === "pane" && (child.title ?? "").startsWith("blank");
    }).length;
  }, pipeId)).toBeGreaterThanOrEqual(0);
  const after = await page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const node = doc.nodes[id!] as { kind: "pipe"; children: string[] };
    return node.children.length;
  }, pipeId);
  expect(after).toBe(before + 5);
  await expect(page.locator(".nl-pane[data-pane-type=blank]")).toHaveCount(5);
  await page.locator('#actions button[data-action="undo"]').click();
  await expect(page.locator(".nl-pane[data-pane-type=blank]")).toHaveCount(0);
  expect(
    await page.evaluate((id) => {
      const node = window.__niriDemo.doc().nodes[id!] as { kind: "pipe"; children: string[] };
      return node.children.length;
    }, pipeId),
  ).toBe(before);
});

test("i18n: en_US/zh_CN pure JSON catalogs switch chrome, settings, shell and help", async ({ page }) => {
  await open(page);
  const locale = page.locator("#locale-select");
  // No stored preference: Auto is selected and browser detection resolves English.
  await expect(locale).toHaveValue("auto");
  await expect(locale.locator("option")).toHaveText(["Auto (English)", "English", "简体中文"]);
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("Theme:");

  await locale.selectOption("zh_CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("主题：");
  await expect(page.locator('#actions button[data-action="density"]')).toContainText("密度：");
  await expect(page.locator("#status-panes + i")).toHaveText("窗格");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/locale"))).toBe("zh_CN");
  // Stored document titles stay data, not translated.
  await expect(page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-title')).toHaveText("graph · call graph");

  // DOM chrome injected translator: settings + strip + splitter titles.
  const rootLabel = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label');
  await rootLabel.click();
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect(settings.locator('[data-settings-action="rename"]')).toHaveText("重命名");
  await expect(settings.locator('[data-settings-action="close-all"]')).toHaveText("全部关闭");
  await expect(settings.locator(".nl-pipe-settings-count")).toHaveText(/个标签/);
  await expect(settings.locator('[data-settings-embed-tab="tabs"]')).toHaveText("标签页");
  await expect(settings.locator('[data-settings-embed-tab="layers"]')).toHaveText("图层");
  await expect(settings.locator('[data-settings-embed-tab="fields"]')).toHaveText("偏好");
  await expect(settings.locator('[data-settings-embed-tab="history"]')).toHaveText("历史");
  await expect(settings.locator('[data-settings-embed-tab="keys"]')).toHaveText("快捷键");
  await expect(settings.locator('[data-settings-embed-tab="import"]')).toHaveText("导入 JSON");
  await settings.locator('[data-settings-embed-tab="history"]').click();
  const historyPane = settings.locator('.nl-settings-pane[data-settings-panel="history"]');
  await expect(historyPane.locator(".demo-history .tag")).toHaveText("历史");
  await expect(historyPane.locator(".demo-history .demo-foot .mono")).toHaveText("");
  const historyTypography = await historyPane.evaluate((pane) => {
    const head = pane.querySelector<HTMLElement>(".demo-history .demo-head")!;
    const foot = pane.querySelector<HTMLElement>(".demo-history .demo-foot")!;
    const btn = pane.querySelector<HTMLElement>(".history-btn")!;
    const style = (node: HTMLElement) => {
      const cs = getComputedStyle(node);
      return {
        fontSize: cs.fontSize,
        lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing,
        textTransform: cs.textTransform,
        fontFamily: cs.fontFamily,
        minHeight: cs.minHeight,
      };
    };
    return { head: style(head), foot: style(foot), btn: style(btn) };
  });
  expect(historyTypography.head.fontSize).toBe("11px");
  expect(historyTypography.head.textTransform).toBe("none");
  expect(historyTypography.head.letterSpacing).toBe("normal");
  expect(historyTypography.head.fontFamily).toContain("system-ui");
  expect(historyTypography.foot.fontSize).toBe("11px");
  expect(historyTypography.foot.textTransform).toBe("none");
  expect(historyTypography.foot.letterSpacing).toBe("normal");
  expect(historyTypography.btn.fontSize).toBe("11px");
  expect(historyTypography.btn.minHeight).toBe("28px");
  const popoutButton = page.locator('#actions button[data-action="popout"]');
  await expect(popoutButton).toHaveText("弹窗（新标签页）");
  await expect(popoutButton).toHaveAttribute("title", /电脑优先画中画/);
  await settings.locator('[data-settings-embed-tab="fields"]').click();
  await expect(settings.locator('[data-settings-form="pipe"]')).toContainText("拖出弹窗方式");
  await expect(settings.locator('input[data-settings-field="dragOutPopout"]')).toHaveCount(4);
  const radioLabels = async (field: string) =>
    settings
      .locator(`input[type="radio"][data-settings-field="${field}"]`)
      .evaluateAll((inputs) =>
        inputs.map((input) => [
          (input as HTMLInputElement).value,
          input.closest(".nl-pipe-settings-radio")?.querySelector(".nl-pipe-settings-radio-text")?.textContent,
        ]),
      );
  expect(await radioLabels("resizeMode")).toEqual([
    ["push", "单侧推挤"],
    ["split", "双侧联动"],
  ]);
  expect(await radioLabels("flow")).toEqual([
    ["scroll", "滚动"],
    ["tabs", "标签页"],
  ]);
  expect(await radioLabels("stripPosition")).toEqual([
    ["bottom", "底部"],
    ["top", "顶部"],
    ["left", "左侧"],
    ["right", "右侧"],
  ]);
  expect(await radioLabels("dragOutPopout")).toEqual([
    ["auto", "自动（新标签页）"],
    ["pip", "画中画"],
    ["window", "新窗口"],
    ["tab", "新标签页"],
  ]);
  expect(await radioLabels("dragBackend")).toEqual([
    ["auto", "自动（指针事件）"],
    ["pointer", "指针事件"],
    ["native", "原生拖拽"],
  ]);
  await settings.locator('input[data-settings-field="dragOutPopout"][value="window"]').check();
  await expect(popoutButton).toHaveText("新窗口");
  await expect(popoutButton).toHaveAttribute("title", /浏览器窗口/);
  await settings.locator('input[data-settings-field="dragOutPopout"][value="pip"]').check();
  await page.locator("#locale-select").selectOption("en_US");
  await expect(popoutButton).toHaveText("PiP window");
  await page.locator("#locale-select").selectOption("zh_CN");
  await expect(popoutButton).toHaveText("画中画弹窗");
  await expect(page.locator("body")).not.toContainText("演示偏好");
  await expect(
    page.locator('.nl-pipe[data-node-id="docs"] > .nl-pipe-strip .nl-pipe-strip-add'),
  ).toHaveAttribute("title", "在这里新建一个窗格");
  await expect(
    page.locator('.nl-pipe[data-node-id="pipe-graph"] .nl-splitter').first(),
  ).toHaveAttribute("title", /拖动/);
  // Separate clicks (not a double-click): wait past the default double-click interval.
  await page.waitForTimeout(260);
  await rootLabel.click();

  // Shell pane uses localized UI strings (textarea fallback + labels).
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell).toBeVisible();
  await expect(shell.locator(".nl-shell-run")).toHaveText("▶ 运行");
  // Check localized strings from injected catalog via direct shell render:
  // the demo passes i18n, so toolbar/footer/status are localized.
  await expect(shell.locator(".nl-shell-foot span").first()).toContainText("沙箱");

  // Help sheet is regenerated from the zh catalog.
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toBeVisible();
  await expect(page.locator("#help")).toContainText("键盘");
  await expect(page.locator("#help")).toContainText("独立弹窗");
  await expect(page.locator("#help")).toContainText("窗口图层");
  await page.locator("#help-close").click();

  // Persisted locale survives reload; switching back restores English.
  await page.reload();
  await expect(page.locator("#locale-select")).toHaveValue("zh_CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await page.locator("#locale-select").selectOption("en_US");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("Theme:");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/locale"))).toBe("en_US");
  await page.keyboard.press("F1");
  await expect(page.locator("#help")).toContainText("group strip");
  await expect(page.locator("#help")).toContainText("Alt+V");
});

test("i18n auto locale detects Chinese browser preference and can return to Auto", async ({
  page,
}) => {
  // Simulate a zh-CN browser before any demo script runs (fresh storage).
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "language", { configurable: true, get: () => "zh-CN" });
    Object.defineProperty(navigator, "languages", {
      configurable: true,
      get: () => ["zh-CN", "zh", "en-US"],
    });
  });
  await open(page);
  const locale = page.locator("#locale-select");
  await expect(locale).toHaveValue("auto");
  await expect(locale.locator('option[value="auto"]')).toHaveText("自动（简体中文）");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("主题：");
  await expect(page.locator("#status-panes + i")).toHaveText("窗格");
  // Auto follows live languagechange events while the preference stays Auto.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "languages", {
      configurable: true,
      get: () => ["en-US", "zh-CN"],
    });
    Object.defineProperty(navigator, "language", { configurable: true, get: () => "en-US" });
    window.dispatchEvent(new Event("languagechange"));
  });
  await expect(locale).toHaveValue("auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("Theme:");
  // Restoring a Chinese browser preference switches live again (still Auto).
  await page.evaluate(() => {
    Object.defineProperty(navigator, "languages", {
      configurable: true,
      get: () => ["zh-CN", "zh", "en-US"],
    });
    Object.defineProperty(navigator, "language", { configurable: true, get: () => "zh-CN" });
    window.dispatchEvent(new Event("languagechange"));
  });
  await expect(locale).toHaveValue("auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  // Explicit English overrides detection and stores the preference.
  await locale.selectOption("en_US");
  await expect(page.locator("html")).toHaveAttribute("lang", "en-US");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("Theme:");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/locale"))).toBe("en_US");
  // Returning to Auto re-resolves from browser languages immediately.
  await locale.selectOption("auto");
  await expect(locale).toHaveValue("auto");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator('#actions button[data-action="theme"]')).toContainText("主题：");
  await expect(page.locator("#status-panes + i")).toHaveText("窗格");
  // Explicit Chinese storage still wins after reload.
  await locale.selectOption("zh_CN");
  await page.reload();
  await expect(page.locator("#locale-select")).toHaveValue("zh_CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
});

test("default shortcuts follow niri-style Alt modifier vocabulary", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+/");
  const keyPanel = page.locator('.nl-pipe-settings [data-settings-panel="keys"]');
  await expect(keyPanel).toBeVisible();
  const keyText = async (id: string) =>
    (await page.locator(`.shortcut-row[data-shortcut-id="${id}"] .shortcut-key-btn`).textContent()) ?? "";
  expect(await keyText("add-pane")).toContain("Alt+T");
  await expect(page.locator('.shortcut-row[data-shortcut-id="add-pipe"]')).toHaveCount(0);
  expect(await keyText("close-pane")).toContain("Alt+Q");
  expect(await keyText("close-pipe")).toContain("Alt+Shift+Q");
  expect(await keyText("pipe-flow")).toContain("Alt+W");
  expect(await keyText("undo")).toContain("Alt+Z");
  expect(await keyText("redo")).toContain("Alt+Shift+Z");
  expect(await keyText("history-pane")).toContain("Alt+H");
  expect(await keyText("shell-pane")).toContain("Alt+R");
  expect(await keyText("group-meta")).toContain("Alt+Shift+R");
  expect(await keyText("strip-cycle")).toContain("Alt+Shift+T");
  expect(await keyText("toggle-floating")).toContain("Alt+V");
  expect(await keyText("layer-prev")).toContain("Alt+PageDown");
  expect(await keyText("layer-next")).toContain("Alt+PageUp");
  expect(await keyText("overlay")).toContain("Alt+L");
  expect(await keyText("layers")).toContain("Alt+Shift+L");
  expect(await keyText("popout")).toContain("Alt+Shift+V");
  expect(await keyText("input-exclusive")).toMatch(/Ctrl\+Shift\+Enter|⌘\+Shift\+Enter/);
  expect(await keyText("shortcuts")).toContain("Alt+/");
  expect(await keyText("help")).toContain("F1");
  for (const id of ["copy", "import", "theme", "density"]) {
    expect(await keyText(id)).toContain("Unassigned");
  }
  // Other unassigned toolbar/pop-out actions are not shortcut rows in Keys.
  for (const id of [
    "add-pipe",
    "reset",
    "drag-preview",
    "shell-editor",
    "popout-pip",
    "popout-window",
    "popout-tab",
    "popout-layer",
  ]) {
    await expect(page.locator(`.shortcut-row[data-shortcut-id="${id}"]`)).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(keyPanel).toHaveCount(0);
  // Alt+Q closes the active pane.
  const before = await paneCount(page);
  await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Alt+q");
  await expect.poll(() => paneCount(page)).toBe(before - 1);
});

test("popout action follows resolved dragOutPopout mode and syncs label/title/Keys hint", async ({
  page,
  browser,
}) => {
  await open(page);
  const button = page.locator('#actions button[data-action="popout"]');
  // Default project UA is Android Chrome (mobile) → auto resolves to New tab.
  await expect(button).toHaveText("Pop out (New tab)");
  await expect(button).toHaveAttribute("title", /Picture-in-Picture.*new tab/i);
  expect(await page.evaluate(() => window.__niriDemo.popoutEffective())).toBe("tab");
  const openFields = async () => {
    const rootLabel = page.locator(
      ".nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label",
    );
    await rootLabel.click();
    const settings = page.locator(
      ".nl-layer.is-active .nl-pipe.is-root > .nl-pipe-settings",
    );
    await expect(settings).toBeVisible();
    await settings.locator('[data-settings-embed-tab="fields"]').click();
    return settings;
  };
  let settings = await openFields();
  const keyRow = settings.locator('.shortcut-row[data-shortcut-id="popout"]');
  await expect(keyRow.locator(".shortcut-key-btn")).toContainText("Alt+Shift+V");
  await expect(keyRow.locator(".shortcut-title")).toHaveText("Pop out (New tab)");
  await expect(keyRow.locator(".shortcut-hint")).toContainText("New tab");
  const modeRadios = settings.locator('input[type="radio"][data-settings-field="dragOutPopout"]');
  await expect(modeRadios).toHaveCount(4);
  expect(
    await modeRadios.evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    ),
  ).toEqual(["auto", "pip", "window", "tab"]);

  // Switching mode through DOM settings updates toolbar label/title and Keys hint live.
  await settings.locator('input[data-settings-field="dragOutPopout"][value="window"]').check();
  await expect(button).toHaveText("New window");
  await expect(button).toHaveAttribute("title", /browser window/i);
  await expect(keyRow.locator(".shortcut-title")).toHaveText("New window");
  await expect(keyRow.locator(".shortcut-hint")).toContainText("browser window");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  // Window mode opens a separate popup through the same action shortcut.
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"),
    page.keyboard.press("Alt+Shift+v"),
  ]);
  await popup.waitForSelector('.nl-pane[data-pane-id="graph"]');
  expect(popup.url()).toContain("popout.html");
  await popup.close();
  await expect
    .poll(() =>
      page.evaluate(() => window.__niriDemo.doc().layers.some((layer) => layer.id === "popout")),
    )
    .toBe(false);

  // Tab mode also drives the same action and label.
  settings = await openFields();
  await settings.locator('input[data-settings-field="dragOutPopout"][value="tab"]').check();
  await expect(button).toHaveText("New tab");
  await expect(keyRow.locator(".shortcut-hint")).toContainText("browser tab");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  // Host-only none disables the action and is reflected honestly when present.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-out-popout", popout: "none" });
    demo.handle.layout.update(demo.history.doc);
  });
  await expect(button).toBeDisabled();
  await expect(button).toHaveText("Pop-out (disabled)");
  await expect(button).toHaveAttribute("title", /disabled/i);
  expect(await page.evaluate(() => window.__niriDemo.runAction("popout"))).toBe(false);

  settings = await openFields();
  const radios = settings.locator('input[type="radio"][data-settings-field="dragOutPopout"]');
  await expect(radios).toHaveCount(5);
  await expect(
    settings.locator('input[data-settings-field="dragOutPopout"][value="none"]'),
  ).toBeChecked();
  await expect(
    settings
      .locator('input[data-settings-field="dragOutPopout"][value="none"]')
      .locator("xpath=.."),
  ).toContainText("Disabled (host only)");
  await settings.locator('input[data-settings-field="dragOutPopout"][value="pip"]').check();
  await expect(button).toBeEnabled();
  await expect(button).toHaveText("PiP window");

  // Locale switch keeps the dynamic toolbar and Keys wording in sync.
  await page.locator("#locale-select").selectOption("zh_CN");
  await expect(button).toHaveText("画中画弹窗");
  await expect(button).toHaveAttribute("title", /画中画/);
  await expect(keyRow.locator(".shortcut-hint")).toContainText("画中画");

  // Desktop Chrome prefers PiP under auto; desktop without Document PiP falls back to New window.
  const desktopContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: DESKTOP_CHROME_USER_AGENT,
  });
  try {
    const desktopPage = await desktopContext.newPage();
    await open(desktopPage);
    const hasPip = await desktopPage.evaluate(() => "documentPictureInPicture" in window);
    expect(await desktopPage.evaluate(() => window.__niriDemo.popoutEffective())).toBe(
      hasPip ? "pip" : "window",
    );
    await expect(desktopPage.locator('#actions button[data-action="popout"]')).toHaveText(
      hasPip ? "Pop out (Picture-in-Picture)" : "Pop out (New window)",
    );
  } finally {
    await desktopContext.close();
  }

  const desktopNoPipContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    userAgent: DESKTOP_FIREFOX_USER_AGENT,
  });
  try {
    const noPipPage = await desktopNoPipContext.newPage();
    await noPipPage.addInitScript(() => {
      Object.defineProperty(window, "documentPictureInPicture", {
        configurable: true,
        value: undefined,
      });
    });
    await open(noPipPage);
    expect(await noPipPage.evaluate(() => window.__niriDemo.popoutEffective())).toBe("window");
    await expect(noPipPage.locator('#actions button[data-action="popout"]')).toHaveText(
      "Pop out (New window)",
    );
  } finally {
    await desktopNoPipContext.close();
  }
});

test("exclusive input shortcut is configurable in Keys; active border uses its CSS token with motion-aware transition", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+/");
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  const row = settings.locator('.shortcut-row[data-shortcut-id="input-exclusive"]');
  await expect(row).toHaveCount(1);
  await expect(row.locator(".shortcut-key-btn")).toContainText(/Ctrl\+Shift\+Enter|⌘\+Shift\+Enter/);
  await row.locator(".shortcut-key-btn").click();
  await page.keyboard.press("Control+Alt+e");
  await expect(row.locator(".shortcut-key-btn")).toContainText(/Ctrl\+Alt\+E|⌘\+Alt\+E/);
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  const root = page.locator(".nl-root");
  const activePane = page.locator(".nl-layer.is-active .nl-pane.is-active").first();
  await activePane.locator(".nl-pane-header").click({ position: { x: 12, y: 10 } });
  // Rebinding replaces the old combo (the built-in adapter shortcut is off).
  await page.keyboard.press("Control+Shift+Enter");
  await expect(root).not.toHaveAttribute("data-input-exclusive");
  await page.evaluate(() => {
    document.querySelector<HTMLElement>(".nl-root")!.style.setProperty(
      "--layout-exclusive-color",
      "oklch(0.62 0.21 28)",
    );
  });
  await page.keyboard.press("Control+Alt+e");
  await expect(root).toHaveAttribute("data-input-exclusive", "true");
  await page.waitForTimeout(260);
  const exclusiveStyle = await page.evaluate(() => {
    const rootEl = document.querySelector<HTMLElement>(".nl-root")!;
    const probe = document.createElement("span");
    probe.style.color = "var(--layout-exclusive-color)";
    rootEl.appendChild(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    const pane = document.querySelector<HTMLElement>(".nl-pane.is-active")!;
    const before = getComputedStyle(pane, "::before");
    const style = getComputedStyle(pane);
    return {
      token: getComputedStyle(rootEl).getPropertyValue("--layout-exclusive-color").trim(),
      expected,
      pseudoBorder: before.borderTopColor,
      pseudoTransitionProperty: before.transitionProperty,
      pseudoTransitionDuration: before.transitionDuration,
      paneBoxShadow: style.boxShadow,
      paneTransitionProperty: style.transitionProperty,
      paneTransitionDuration: style.transitionDuration,
    };
  });
  expect(exclusiveStyle.token).toBe("oklch(0.62 0.21 28)");
  expect(exclusiveStyle.pseudoBorder).toBe(exclusiveStyle.expected);
  expect(exclusiveStyle.paneBoxShadow).toContain(exclusiveStyle.expected);
  expect(exclusiveStyle.pseudoTransitionProperty).toContain("border-color");
  expect(Number.parseFloat(exclusiveStyle.pseudoTransitionDuration)).toBeGreaterThan(0);
  expect(exclusiveStyle.paneTransitionProperty).toContain("border-color");
  expect(Number.parseFloat(exclusiveStyle.paneTransitionDuration)).toBeGreaterThan(0);
  // Turning CSS camera motion off also disables the exclusive border fade.
  await page.evaluate(() => window.__niriDemo.handle.controls.setCameraAnimation(false));
  const durationOff = await activePane.evaluate((pane) => ({
    rootMotion: document.querySelector<HTMLElement>(".nl-root")!.dataset.cameraMotion,
    pseudo: getComputedStyle(pane, "::before").transitionDuration,
    pane: getComputedStyle(pane).transitionDuration,
  }));
  expect(durationOff.rootMotion).toBe("off");
  expect(Number.parseFloat(durationOff.pseudo)).toBe(0);
  expect(Number.parseFloat(durationOff.pane)).toBe(0);
  // Toggling off works while exclusive mode is active, with the custom combo.
  await page.keyboard.press("Control+Alt+e");
  await expect(root).not.toHaveAttribute("data-input-exclusive");
});

test("iframe pane title-bar address field: presets, URL apply, reload and local mock restore", async ({
  page,
}) => {
  await open(page);
  await page.locator("#add-kind-select").selectOption("iframe");
  await page.locator("#add-count-input").fill("1");
  await page.locator("#add-count-button").click();
  const pane = page.locator(".nl-pane[data-pane-type=iframe]").last();
  await expect(pane).toBeVisible();
  // The host still marks iframe panes exclusive-capable, but default input
  // priority is layout-first: layout shortcuts win until runtime exclusive
  // mode is toggled with Ctrl+Shift+Enter (or inputPriority puts pane first).
  await expect(pane).toHaveAttribute("data-exclusive", "true");
  const iframeId = (await pane.getAttribute("data-pane-id"))!;
  expect(
    await page.evaluate(
      (id) => window.__niriDemo.handle.controls.isPaneExclusive(id),
      iframeId,
    ),
  ).toBe(true);
  const nodeCount = () => page.evaluate(() => Object.keys(window.__niriDemo.doc().nodes).length);
  const beforeShortcut = await nodeCount();
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(100);
  expect(await nodeCount()).toBe(beforeShortcut + 1);
  await page.keyboard.press("Alt+z");
  await expect.poll(nodeCount).toBe(beforeShortcut);
  // Focus the iframe pane, then toggle runtime exclusive input.
  await page.evaluate((id) => {
    window.__niriDemo.handle.controls.focusPane(id);
  }, iframeId);
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator(".nl-root")).toHaveAttribute("data-input-exclusive", "true");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.inputExclusive)).toBe(true);
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(100);
  expect(await nodeCount()).toBe(beforeShortcut);
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.locator(".nl-root")).not.toHaveAttribute("data-input-exclusive");
  await page.keyboard.press("Alt+t");
  await page.waitForTimeout(100);
  expect(await nodeCount()).toBe(beforeShortcut + 1);
  await page.keyboard.press("Alt+z");
  await expect.poll(nodeCount).toBe(beforeShortcut);
  const frame = pane.locator(".demo-iframe-frame");
  expect(await frame.evaluate((node) => getComputedStyle(node).pointerEvents)).toBe("auto");
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  await expect(frame).toHaveAttribute("loading", "lazy");
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(await frame.getAttribute("srcdoc")).toContain("iframe");

  // The address datalist includes embed-friendly presets: Three.js demos and
  // the niri-layout GitHub repo / Pages demo. Address + reload live in the
  // pane title/header bar (progressive title render hook).
  await expect(pane.locator('.nl-pane-header .demo-iframe-url')).toHaveCount(1);
  await expect(pane.locator('.nl-pane-header .demo-iframe-reload')).toHaveCount(1);
  await expect(pane.locator('.nl-pane-body .demo-iframe-url')).toHaveCount(0);
  await expect(pane.locator(".demo-iframe-url")).toHaveAttribute("list", /iframe-presets-/);
  const presets = await pane.locator("datalist option").evaluateAll((options) =>
    options.map((option) => ({
      value: (option as HTMLOptionElement).value,
      label: option.getAttribute("label") ?? "",
    })),
  );
  expect(presets.some((item) => item.value.includes("threejs.org/examples/") && item.label.includes("Three.js"))).toBe(true);
  expect(presets.some((item) => item.value === "https://github.com/AClon314/niri-layout")).toBe(true);
  expect(presets.some((item) => item.value === "https://aclon314.github.io/niri-layout/")).toBe(true);

  const url = pane.locator(".demo-iframe-url");
  const sentinel = "https://threejs.org/examples/games_fps.html";
  await url.fill(sentinel);
  await url.press("Enter");
  await expect(frame).toHaveAttribute("src", sentinel);
  await expect(frame).not.toHaveAttribute("srcdoc", /./);
  await expect(frame).toHaveAttribute(
    "sandbox",
    "allow-scripts allow-forms allow-popups allow-pointer-lock allow-presentation",
  );
  await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect(pane.locator(".demo-iframe-source")).toHaveText("external url");

  await pane.locator(".demo-iframe-reload").click();
  await expect(frame).toHaveAttribute("src", sentinel);

  // Emptying the address restores the local sandboxed mock.
  await url.fill("");
  await url.dispatchEvent("change");
  await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
  await expect(frame).not.toHaveAttribute("src", /./);
  await expect(await frame.getAttribute("srcdoc")).toContain("iframe");
  await expect(pane.locator(".demo-iframe-source")).toHaveText("local mock");

  // Exclusive panes still drag by their title slot handles (address input and
  // reload stay interactive; the local mock badge drags the pane).
  await expect(pane.locator(".nl-pane-title-slot")).toHaveAttribute("data-drag-handle", "true");
  const parentBefore = await page.evaluate((id) => {
    const doc = window.__niriDemo.doc() as {
      nodes: Record<string, { id: string; kind: string; children?: string[] }>;
    };
    const position = Object.values(doc.nodes).find(
      (node) => node.kind === "pipe" && node.children?.includes(id),
    );
    return position?.id ?? null;
  }, iframeId);
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-out-popout", popout: "none" });
    demo.handle.layout.update(demo.history.doc);
  });
  const badge = (await pane.locator(".demo-iframe-source").boundingBox())!;
  const viewport = page.viewportSize()!;
  await page.mouse.move(badge.x + badge.width / 2, badge.y + badge.height / 2);
  await page.mouse.down();
  await page.mouse.move(badge.x + 18, badge.y - 12, { steps: 4 });
  await page.mouse.move(viewport.width / 2, 18, { steps: 12 });
  await expect(page.locator(".nl-drag-ghost.is-detach")).toHaveCount(1);
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate((id) => {
        const doc = window.__niriDemo.doc() as {
          nodes: Record<string, { id: string; kind: string; children?: string[] }>;
        };
        const parent = Object.values(doc.nodes).find(
          (node) => node.kind === "pipe" && node.children?.includes(id),
        );
        return parent ? { id: parent.id, children: parent.children } : null;
      }, iframeId),
    )
    .toMatchObject({ children: [iframeId] });
  expect(
    await page.evaluate((id) => {
      const doc = window.__niriDemo.doc() as {
        nodes: Record<string, { id: string; kind: string; children?: string[] }>;
      };
      const parent = Object.values(doc.nodes).find(
        (node) => node.kind === "pipe" && node.children?.includes(id),
      );
      return parent?.id ?? null;
    }, iframeId),
  ).not.toBe(parentBefore);
  const movedPane = page.locator(`.nl-pane[data-pane-id="${iframeId}"]`);
  await expect(movedPane).toBeVisible();

  // Closing the pane removes its iframe DOM.
  await movedPane.locator(".pane-close-btn").click();
  await expect(page.locator(".nl-pane[data-pane-type=iframe]")).toHaveCount(0);
  await expect(page.locator(".demo-iframe-frame")).toHaveCount(0);
});


test("iframe fills a tall pane body and address/reload live in the title bar", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(140);
  await page.locator("#add-kind-select").selectOption("iframe");
  await page.locator("#add-count-input").fill("1");
  await page.locator("#add-count-button").click();
  const pane = page.locator(".nl-pane[data-pane-type=iframe]").last();
  await expect(pane).toBeVisible();
  await page.waitForTimeout(420);
  const metrics = await pane.evaluate((el) => {
    const rect = (sel: string) => {
      const node = el.querySelector(sel) as HTMLElement | null;
      return node?.getBoundingClientRect();
    };
    const paneRect = el.getBoundingClientRect();
    const header = rect(".nl-pane-header");
    const content = rect(".nl-pane-content");
    const frame = rect(".demo-iframe-frame");
    const input = el.querySelector(".nl-pane-header .demo-iframe-url");
    const reload = el.querySelector(".nl-pane-header .demo-iframe-reload");
    return {
      paneHeight: paneRect.height,
      headerHeight: header?.height ?? 0,
      contentHeight: content?.height ?? 0,
      frameHeight: frame?.height ?? 0,
      frameWidth: frame?.width ?? 0,
      contentWidth: content?.width ?? 0,
      inputInHeader: Boolean(input?.closest(".nl-pane-header")),
      reloadInHeader: Boolean(reload?.closest(".nl-pane-header")),
      bodyBar: el.querySelectorAll(".nl-pane-body .demo-iframe-bar, .nl-pane-body .demo-head").length,
    };
  });
  expect(metrics.paneHeight).toBeGreaterThan(500);
  expect(metrics.contentHeight).toBeGreaterThan(450);
  // The frame occupies the pane body (no large blank area below a fixed 200px box).
  expect(metrics.frameHeight).toBeGreaterThan(metrics.contentHeight - 20);
  expect(metrics.frameWidth).toBeGreaterThan(metrics.contentWidth - 20);
  expect(metrics.inputInHeader).toBe(true);
  expect(metrics.reloadInHeader).toBe(true);
  expect(metrics.bodyBar).toBe(0);
  expect(metrics.headerHeight).toBeGreaterThan(0);
});

test("invalid import leaves the draft, workspace and undo history intact", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Alt+t");
  await page.evaluate(() => window.__niriDemo.runAction("import"));
  const snapshot = () => page.evaluate(() => {
    const demo = window.__niriDemo;
    return [demo.serialize(), demo.history.entries.length];
  });
  const before = await snapshot();
  for (const draft of ['{"layers":', '{}']) {
    await page.locator("#import-text").fill(draft);
    await page.locator("#import-apply").click();
    await expect(page.locator("#import-text")).toHaveValue(draft);
    expect(await snapshot()).toEqual(before);
  }
});

test("shortcut recording yields to search and accepts Space combinations", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Alt+/");
  const key = page.locator('[data-shortcut-id="add-pane"] .shortcut-key-btn');
  await key.click();
  const search = page.locator("#shortcuts-search");
  await search.click();
  await page.keyboard.type("undo");
  await expect(search).toHaveValue("undo");
  await search.fill("");
  await expect(key).toContainText("Alt+T");
  await key.click();
  await page.keyboard.press("Shift+Space");
  await expect(key).toContainText("Shift+Space");
});

test("a controlled update does not focus the layout over a host input", async ({ page }) => {
  await page.goto("/");
  const input = page.locator('#actions input[type="number"]');
  await input.focus();
  await page.evaluate(() => {
    const { handle, history } = window.__niriDemo;
    history.apply({ type: "set-resize-mode", mode: "split" });
    handle.layout.update(history.doc);
  });
  await expect(input).toBeFocused();
});

test("copy/import JSON includes layout + doc.ui + window layers + shortcuts + modifier: all round-trip", async ({
  page,
}) => {
  await open(page);
  // Float graph into a built-in window layer, then refocus workbench for
  // root settings. Set explicit world/size/minimized state through history.
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("graph"))).toBe(true);
  const windowLayerId = await page.evaluate(() => {
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.window !== undefined)!;
    demo.history.applyBatch(
      [
        { type: "set-layer-world", layerId: layer.id, world: { x: 111, y: 88 } },
        { type: "set-layer-window", layerId: layer.id, window: { width: 410, height: 310 } },
        { type: "set-layer-window-state", layerId: layer.id, state: "minimized" },
        { type: "focus-pane", paneId: "source" },
      ],
      "window layer setup",
    );
    demo.handle.layout.update(demo.history.doc);
    return layer.id;
  });
  await expect
    .poll(() =>
      page.evaluate(
        (id) => window.__niriDemo.doc().layers.find((item) => item.id === id)?.window?.state ?? null,
        windowLayerId,
      ),
    )
    .toBe("minimized");
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-pipe-traits", pipeId: "pipe-source", patches: [{ trait: "maxLength", value: "50%" }] });
    demo.history.apply({
      type: "set-node-size",
      nodeId: "source",
      size: 222,
    });
    demo.handle.layout.update(demo.doc());
  });
  // Change UI preferences through the toolbar/state API (stored on doc.ui).
  await page.locator('#actions button[data-action="theme"]').click();
  await page.locator('#actions button[data-action="density"]').click();
  // Change a shortcut, clear another, and switch the Mod+ modifier via Keys UI.
  const rootLabel = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label');
  await rootLabel.click();
  const settings = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-embed-tab="keys"]').click();
  const keysPanel = settings.locator('[data-settings-panel="keys"]');
  await expect(keysPanel).toBeVisible();
  await keysPanel
    .locator('#shortcuts-list .shortcut-row[data-shortcut-id="modifier"] select')
    .selectOption("Control");
  await page.locator("#shortcuts-search").fill("Pane +");
  await keysPanel.locator('[data-shortcut-record="add-pane"]').click();
  await page.keyboard.press("Control+Alt+n");
  await expect(keysPanel.locator('[data-shortcut-record="add-pane"]')).toHaveText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);
  await page.locator("#shortcuts-search").fill("Overlay");
  await keysPanel.locator('.shortcut-row[data-shortcut-id="overlay"] .shortcut-clear').click();
  await page.locator("#shortcuts-search").fill("");
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-pipe-settings")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/modifier"))).toBe("Control");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))).toContain("Mod+Alt+N");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/v0.1.0/floating"))).toBeNull();

  const json = await page.evaluate(() => window.__niriDemo.serialize());
  const parsed = JSON.parse(json) as {
    version: string;
    layers: Array<{
      id: string;
      rootId: string;
      activePaneId?: string | null;
      world?: { x: number; y: number };
      window?: { width: number; height: number; state?: "minimized" | "maximized" };
      [key: string]: unknown;
    }>;
    nodes: Record<string, { kind: string; maxLength?: string; size?: unknown }>;
    activeLayerId: string;
    ui: Record<string, unknown>;
    modifierKey: string;
    shortcuts: Record<string, string[]>;
    floating?: unknown;
  };
  expect(Object.keys(parsed).sort()).toEqual([
    "activeLayerId",
    "layers",
    "modifierKey",
    "nodes",
    "shortcuts",
    "ui",
    "version",
  ]);
  expect(Object.prototype.hasOwnProperty.call(parsed, "floating")).toBe(false);
  expect(parsed.layers.map((layer) => layer.id)).toEqual([
    "workbench",
    "overlay",
    "toolbar",
    "status",
    windowLayerId,
  ]);
  const exportedWindowLayer = parsed.layers.find((layer) => layer.id === windowLayerId)!;
  expect(exportedWindowLayer.world).toEqual({ x: 111, y: 88 });
  expect(exportedWindowLayer.window).toEqual({
    width: 410,
    height: 310,
    state: "minimized",
  });
  expect(exportedWindowLayer.detached).toBeUndefined();
  expect(parsed.nodes["pipe-source"]!.maxLength).toBe("50%");
  expect(parsed.nodes.source!.size).toBe(222);
  expect(parsed.ui).toEqual({
    theme: "day",
    density: "compact",
  });
  expect(parsed.modifierKey).toBe("Control");
  expect(parsed.shortcuts["add-pane"]).toEqual(["Mod+Alt+N"]);
  expect(parsed.shortcuts.overlay).toEqual([]);
  expect(parsed.shortcuts.copy).toEqual([]);
  expect(parsed.shortcuts.help).toEqual(["F1"]);
  expect(Object.keys(parsed.shortcuts)).toContain("cm-run");
  expect(Object.prototype.hasOwnProperty.call(parsed, "preferences")).toBe(false);
  // layoutJson stays pure LayoutDoc (no shortcuts/modifierKey) with window layers.
  const layoutJson = await page.evaluate(() => window.__niriDemo.layoutJson());
  expect(layoutJson).not.toContain('"shortcuts"');
  expect(layoutJson).not.toContain('"modifierKey"');
  const pureDoc = JSON.parse(layoutJson) as {
    layers: Array<{ id: string; window?: { width: number; height: number; state?: string } }>;
    floating?: unknown;
  };
  expect(Object.prototype.hasOwnProperty.call(pureDoc, "floating")).toBe(false);
  expect(pureDoc.layers.find((layer) => layer.id === windowLayerId)?.window).toEqual({
    width: 410,
    height: 310,
    state: "minimized",
  });
  // Modify imported layout + doc.ui + window layer fields and re-import.
  parsed.nodes["pipe-source"]!.maxLength = "320px";
  parsed.ui.theme = "warm";
  parsed.ui.density = "touch";
  parsed.ui.flush = true;
  parsed.ui.fullPage = true;
  // Legacy top-level preferences are ignored rather than converted.
  (parsed as unknown as { preferences?: unknown }).preferences = {
    theme: "night",
    density: "compact",
    flush: false,
  };
  exportedWindowLayer.world = { x: 321, y: 88 };
  exportedWindowLayer.window = { width: 500, height: 333, state: "maximized" };
  // Reset local shortcuts/modifier first so import must restore exported values.
  await rootLabel.click();
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-embed-tab="keys"]').click();
  await page.locator("#shortcuts-reset").click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("niri-layout-demo/modifier"))).toBe("Alt");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))).toBeNull();
  await settings.locator('[data-settings-embed-tab="import"]').click();
  await expect(page.locator("#import-apply")).toHaveText("Import");
  await expect(page.locator("#import-fill")).toHaveText("Export & Copy");
  await page.locator("#import-text").fill(JSON.stringify(parsed));
  await page.locator("#import-apply").click();
  await expect.poll(() => page.evaluate(() => {
    const node = window.__niriDemo.doc().nodes["pipe-source"] as { maxLength?: string } | undefined;
    return node?.maxLength ?? null;
  })).toBe("320px");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "warm");
  await expect(page.locator("html")).toHaveAttribute("data-density", "touch");
  await expect(page.locator("#layout")).toHaveAttribute("data-flush", "true");
  await expect(page.locator("#layout")).toHaveAttribute("data-full-page", "true");
  await expect
    .poll(() => page.locator("#layout").evaluate((node) => node.matches(":popover-open")))
    .toBe(true);
  const importedWindow = await page.evaluate((id) => {
    const demo = window.__niriDemo;
    const layer = demo.doc().layers.find((item) => item.id === id)!;
    const el = document.querySelector<HTMLElement>(`.nl-layer[data-layer-id="${id}"]`);
    return {
      world: layer.world ?? null,
      window: layer.window ?? null,
      dataset: el ? { ...el.dataset } : null,
      paneCount: el?.querySelectorAll('.nl-pane[data-pane-id="graph"]').length ?? 0,
    };
  }, windowLayerId);
  expect(importedWindow.world).toEqual({ x: 321, y: 88 });
  expect(importedWindow.window).toEqual({
    width: 500,
    height: 333,
    state: "maximized",
  });
  expect(importedWindow.dataset).toEqual(
    expect.objectContaining({
      layerWindow: "true",
      windowState: "maximized",
      layerWorldX: "321",
      layerWorldY: "88",
    }),
  );
  expect(importedWindow.paneCount).toBe(1);
  expect(await page.evaluate(() => window.__niriDemo.doc().ui)).toEqual({
    theme: "warm",
    density: "touch",
    flush: true,
    fullPage: true,
  });
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/theme"))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/v0.1.0/floating"))).toBeNull();
  // Import applies shortcuts/modifier and syncs both local storage keys.
  const storedShortcuts = JSON.parse(
    (await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))) ?? "{}",
  ) as Record<string, string[]>;
  expect(storedShortcuts["add-pane"]).toEqual(["Mod+Alt+N"]);
  expect(storedShortcuts.overlay).toEqual([]);
  expect(storedShortcuts.copy).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/modifier"))).toBe("Control");
  expect(await page.evaluate(() => window.__niriDemo.handle.controls.modifierKey)).toBe("Control");
  // Reopened Keys panel reflects the imported shortcut/modifier state.
  await rootLabel.click();
  const reopened = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-settings');
  await expect(reopened).toBeVisible();
  await reopened.locator('[data-settings-embed-tab="keys"]').click();
  const reopenedKeys = reopened.locator('[data-settings-panel="keys"]');
  await expect(reopenedKeys.locator('#shortcuts-list .shortcut-row[data-shortcut-id="modifier"] select')).toHaveValue("Control");
  await expect(reopenedKeys.locator('.shortcut-row[data-shortcut-id="add-pane"] .shortcut-key-btn')).toContainText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);
  await expect(reopenedKeys.locator('.shortcut-row[data-shortcut-id="overlay"] .shortcut-key-btn')).toContainText("Unassigned");
  // Export & Copy fills the textarea with the current envelope and updates it.
  await reopened.locator('[data-settings-embed-tab="import"]').click();
  await page.locator("#import-fill").click();
  const exported = JSON.parse(await page.locator("#import-text").inputValue()) as {
    ui: Record<string, unknown>;
    modifierKey: string;
    shortcuts: Record<string, string[]>;
    layers: Array<{
      id: string;
      world?: { x: number; y: number };
      window?: { width: number; height: number; state?: string };
    }>;
    preferences?: unknown;
    floating?: unknown;
  };
  expect(exported.ui).toEqual({
    theme: "warm",
    density: "touch",
    flush: true,
    fullPage: true,
  });
  expect(exported.modifierKey).toBe("Control");
  expect(exported.shortcuts["add-pane"]).toEqual(["Mod+Alt+N"]);
  expect(exported.shortcuts.overlay).toEqual([]);
  expect(exported.preferences).toBeUndefined();
  expect(exported.floating).toBeUndefined();
  const exportedLayer = exported.layers.find((layer) => layer.id === windowLayerId)!;
  expect(exportedLayer.world).toEqual({ x: 321, y: 88 });
  expect(exportedLayer.window).toEqual({
    width: 500,
    height: 333,
    state: "maximized",
  });
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/v0.1.0/floating"))).toBeNull();
});

test("import validates shortcuts/modifierKey and preserves current settings when fields are invalid or missing", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+/");
  const keys = page.locator('.nl-pipe-settings [data-settings-panel="keys"]');
  await expect(keys).toBeVisible();
  await keys.locator('#shortcuts-list .shortcut-row[data-shortcut-id="modifier"] select').selectOption("Control");
  await page.locator("#shortcuts-search").fill("Pane +");
  await keys.locator('[data-shortcut-record="add-pane"]').click();
  await page.keyboard.press("Control+Alt+n");
  await expect(keys.locator('[data-shortcut-record="add-pane"]')).toHaveText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);
  await page.locator("#shortcuts-search").fill("");
  await page.keyboard.press("Escape");
  const base = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize())) as Record<string, unknown>;
  const rootLabel = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-strip .nl-pipe-strip-label');
  const openImport = async () => {
    await rootLabel.click();
    const settings = page.locator('.nl-layer.is-active .nl-pipe.is-root > .nl-pipe-settings');
    await expect(settings).toBeVisible();
    await settings.locator('[data-settings-embed-tab="import"]').click();
    return settings;
  };

  // Invalid field types are reported as import issues and do not apply.
  await openImport();
  await page.locator("#import-text").fill(
    JSON.stringify({ ...base, shortcuts: ["not", "an", "object"], modifierKey: "Shift" }),
  );
  await page.locator("#import-apply").click();
  await expect(page.locator("#chip")).toHaveAttribute("data-kind", "warn");
  await expect(page.locator("#chip")).toContainText("2");
  const afterInvalid = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize())) as {
    modifierKey: string;
    shortcuts: Record<string, string[]>;
  };
  expect(afterInvalid.modifierKey).toBe("Control");
  expect(afterInvalid.shortcuts["add-pane"]).toEqual(["Mod+Alt+N"]);
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/modifier"))).toBe("Control");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))).toContain("Mod+Alt+N");

  // Partial shortcut maps apply known arrays, ignore unknown ids, and reset
  // omitted known actions to defaults; missing top-level fields keep current.
  const { shortcuts: _shortcuts, modifierKey: _modifierKey, ...withoutSettings } = base;
  await openImport();
  await page.locator("#import-text").fill(JSON.stringify(withoutSettings));
  await page.locator("#import-apply").click();
  const afterMissing = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize())) as {
    modifierKey: string;
    shortcuts: Record<string, string[]>;
  };
  expect(afterMissing.modifierKey).toBe("Control");
  expect(afterMissing.shortcuts["add-pane"]).toEqual(["Mod+Alt+N"]);

  await openImport();
  await page.locator("#import-text").fill(
    JSON.stringify({
      ...base,
      shortcuts: { "add-pane": ["alt+k"], unknown: ["Mod+Z"] },
      modifierKey: "Meta",
    }),
  );
  await page.locator("#import-apply").click();
  const afterPartial = JSON.parse(await page.evaluate(() => window.__niriDemo.serialize())) as {
    modifierKey: string;
    shortcuts: Record<string, string[]>;
  };
  expect(afterPartial.modifierKey).toBe("Meta");
  expect(afterPartial.shortcuts["add-pane"]).toEqual(["Alt+K"]);
  expect(afterPartial.shortcuts["close-pane"]).toEqual(["Alt+Q"]);
  expect(afterPartial.shortcuts.unknown).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/modifier"))).toBe("Meta");
  const stored = JSON.parse(
    (await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))) ?? "{}",
  ) as Record<string, string[]>;
  expect(stored).toEqual({ "add-pane": ["Alt+K"] });
});
