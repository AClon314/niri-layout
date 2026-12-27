import { expect, test, type Page } from "@playwright/test";
import { clearLayout, replaceShellCode, useDesktopCodeMirrorKeys } from "./helpers.ts";

async function open(page: Page): Promise<void> {
  await page.goto("/");
  await expect(page.locator(".nl-pane").first()).toBeVisible();
  await page.waitForTimeout(250);
  // Keep the boot-time mobile pointer default while letting lazy CodeMirror
  // mount with desktop key handling.
  await useDesktopCodeMirrorKeys(page);
}

test("toolbar is decluttered, undo/redo use glyphs and drag preview toggles", async ({ page }) => {
  await open(page);
  await expect(page.locator(".brand")).toHaveCount(0);
  for (const id of [
    "add-pane",
    "add-pipe",
    "close-pane",
    "close-pipe",
    "group-meta",
    "clear",
    "shortcuts",
    "import",
    "layers",
  ]) {
    await expect(page.locator(`#actions button[data-action="${id}"]`)).toHaveCount(0);
  }
  await expect(page.locator('#actions button[data-action="undo"]')).toHaveText("↶");
  await expect(page.locator('#actions button[data-action="redo"]')).toHaveText("↷");
  await expect(page.locator('#actions button[data-action="floating-windows"]')).toHaveCount(0);
  // Toolbar is one horizontally scrollable row, grouped with current-state
  // indicators first and scenario/lang/copy/popout later.
  const toolbarLayout = await page.evaluate(() => {
    const actions = document.querySelector("#actions") as HTMLElement;
    const style = getComputedStyle(actions);
    const groups = Array.from(actions.querySelectorAll<HTMLElement>(":scope > .toolbar-group")).map(
      (group) => group.dataset.toolbarGroup,
    );
    const firstAction = actions.querySelector("button[data-action]") as HTMLElement | null;
    const stateGroup = actions.querySelector('.toolbar-group[data-toolbar-group="state"]') as HTMLElement;
    const select = document.querySelector("#add-kind-select") as HTMLElement;
    return {
      groups,
      flexWrap: style.flexWrap,
      overflowX: style.overflowX,
      firstAction: firstAction?.dataset.action,
      stateText: stateGroup?.textContent ?? "",
      addSelectWidth: select.getBoundingClientRect().width,
      dividers: actions.querySelectorAll(".divider").length,
    };
  });
  expect(toolbarLayout.groups).toEqual([
    "state",
    "layout",
    "context",
    "popout",
    "presentation",
  ]);
  expect(toolbarLayout.flexWrap).toBe("nowrap");
  expect(toolbarLayout.overflowX).toBe("auto");
  expect(toolbarLayout.firstAction).toBe("pipe-flow");
  expect(toolbarLayout.stateText).toContain("Theme:");
  expect(toolbarLayout.stateText).toContain("Density:");
  expect(toolbarLayout.addSelectWidth).toBeLessThanOrEqual(90);
  expect(toolbarLayout.dividers).toBe(0);
  const dragButton = page.locator('#actions button[data-action="drag-preview"]');
  await expect(dragButton).toHaveText("Preview: Title only");
  await dragButton.click();
  await expect(dragButton).toHaveText("Preview: Full pane");
  expect(
    await page.evaluate(() => window.__niriDemo.doc().ui?.dragPreview ?? null),
  ).toBe("element");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/dragPreview"))).toBeNull();
  // Drag-preview shortcut is unassigned in the simplified keymap.
  await page.keyboard.press("Alt+g");
  await expect(dragButton).toHaveText("Preview: Full pane");
  await dragButton.click();
  await expect(dragButton).toHaveText("Preview: Title only");
  expect(
    await page.evaluate(() => window.__niriDemo.doc().ui?.dragPreview ?? null),
  ).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/dragPreview"))).toBeNull();
});

test("drag preview updates existing and newly mounted window layers within the same root", async ({ page }) => {
  await open(page);
  // Pin the doc dragBackend field to pointer to exercise the pointer drag
  // preview in the main root and its window layers.
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-backend", mode: "pointer" }, "test-pointer");
    demo.handle.layout.update(demo.history.doc);
  });
  await expect(page.locator("#layout")).toHaveAttribute("data-drag-backend", "pointer");
  await page.keyboard.press("Alt+v");
  const windowLayers = page.locator('.nl-layer[data-layer-window="true"]');
  await expect(windowLayers).toHaveCount(1);
  await expect(page.locator(".nl-root")).toHaveCount(1);

  const dragGhostIsElement = async (box: { x: number; y: number; width: number; height: number }) => {
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 38, box.y + box.height / 2 + 8, { steps: 3 });
    await page.mouse.move(box.x + 66, box.y + box.height / 2 + 12, { steps: 3 });
    const ghost = page.locator(".nl-drag-ghost");
    await expect(ghost).toHaveCount(1);
    const isElement = await ghost.evaluate((el) => el.classList.contains("is-element"));
    await page.keyboard.press("Escape");
    await expect(ghost).toHaveCount(0);
    return isElement;
  };

  const firstHeader = page
    .locator('.nl-layer[data-layer-window="true"] .nl-pane[data-pane-id="graph"] .nl-pane-header')
    .first();
  const firstBox = (await firstHeader.boundingBox())!;
  expect(
    await firstHeader.evaluate((header) => {
      const root = document.querySelector(".nl-root")!;
      const win = header.closest<HTMLElement>(".nl-layer[data-layer-window='true']")!;
      return {
        sameRoot: header.closest(".nl-root") === root,
        nestedRoots: win.querySelectorAll(".nl-root").length,
        rootBackend: root.getAttribute("data-drag-backend"),
      };
    }),
  ).toEqual({ sameRoot: true, nestedRoots: 0, rootBackend: "pointer" });
  expect(await dragGhostIsElement(firstBox)).toBe(false);

  await page.evaluate(() => window.__niriDemo.runAction("drag-preview"));
  await expect(page.locator('#actions button[data-action="drag-preview"]')).toHaveText("Preview: Full pane");
  expect(await dragGhostIsElement(firstBox)).toBe(true);

  // A second window layer mounted after the toggle reads the current preview
  // from the same doc/root (no separate mini mount or nested .nl-root).
  expect(await page.evaluate(() => window.__niriDemo.toggleFloating("source"))).toBe(true);
  await expect(windowLayers).toHaveCount(2);
  await expect(page.locator(".nl-root")).toHaveCount(1);
  const secondWindow = page.locator('.nl-layer[data-layer-window="true"]').filter({
    has: page.locator('.nl-pane[data-pane-id="source"]'),
  });
  await expect(secondWindow).toHaveCount(1);
  const secondHeader = secondWindow
    .locator('.nl-pane[data-pane-id="source"] .nl-pane-header')
    .first();
  const secondBox = (await secondHeader.boundingBox())!;
  expect(
    await secondHeader.evaluate((header) => {
      const root = document.querySelector(".nl-root")!;
      return {
        sameRoot: header.closest(".nl-root") === root,
        nestedRoots: document.querySelectorAll(".nl-root .nl-root").length,
        windowCount: document.querySelectorAll(".nl-layer[data-layer-window='true']").length,
      };
    }),
  ).toEqual({ sameRoot: true, nestedRoots: 0, windowCount: 2 });
  expect(await dragGhostIsElement(secondBox)).toBe(true);
});

test("element drag preview clones the whole pane and pipe DOM", async ({ page }) => {
  await open(page);
  await page.locator('#actions button[data-action="drag-preview"]').click();
  const header = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pipe[data-node-id="pipe-notes"]').boundingBox())!;
  const viewport = page.viewportSize()!;
  await page.mouse.move(header.x + 12, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 30, header.y + header.height / 2 + 8, { steps: 3 });
  await page.mouse.move(
    Math.min(target.x + target.width / 2, viewport.width - 40),
    Math.min(target.y + target.height * 0.55, viewport.height - 80),
    { steps: 8 },
  );
  const ghost = page.locator(".nl-drag-ghost.is-element");
  await expect(ghost).toHaveCount(1);
  await expect(ghost.locator(".nl-pane")).toHaveCount(1);
  await expect(ghost.locator(".nl-pane .nl-pane-content .demo-list")).toHaveCount(1);
  await expect(ghost.locator("[data-pane-id]")).toHaveCount(0);
  await expect(page.locator('.nl-pane[data-pane-id="symbols"]')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);

  // Chip drag of a pipe clones the whole pipe (body + strip).
  await page.evaluate(() => {
    const scroller = document.querySelector(
      '.nl-layer[data-layer-id="workbench"] .nl-pipe.is-root > .nl-pipe-body',
    ) as HTMLElement;
    scroller.scrollLeft = 0;
  });
  await page.waitForTimeout(220);
  const chip = page.locator('.nl-pipe[data-node-id="pipe-source"] .nl-pipe-strip-tab[data-child-id="source"]');
  const chipBox = (await chip.boundingBox())!;
  await page.mouse.move(chipBox.x + chipBox.width / 2, chipBox.y + chipBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(chipBox.x + chipBox.width / 2 + 20, chipBox.y + chipBox.height / 2 + 20, { steps: 4 });
  await expect(ghost).toHaveCount(1);
  await expect(ghost.locator(".nl-pane")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(0);
});

test("global shortcut settings sheet rebinds, persists and runs actions", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+/");
  const settings = page.locator(".nl-pipe.is-settings-open .nl-pipe-settings");
  const sheet = settings.locator('[data-settings-panel="keys"]');
  await expect(sheet).toBeVisible();
  await expect(settings.locator('[data-settings-embed-tab="keys"]')).toHaveClass(/is-active/);
  const rows = sheet.locator(".shortcut-row");
  expect(await rows.count()).toBeGreaterThan(10);
  await page.locator("#shortcuts-search").fill("New shell");
  await expect(sheet.locator('.shortcut-row[data-shortcut-id="shell-pane"]')).toHaveCount(1);
  await expect(sheet.locator('.shortcut-row[data-shortcut-id="shell-pane"] .shortcut-title')).toHaveText("New shell");
  await page.locator("#shortcuts-search").fill("History");
  await expect(sheet.locator('.shortcut-row[data-shortcut-id="history-pane"]')).toHaveCount(1);
  await page.locator("#shortcuts-search").fill("Pane +");
  await expect(sheet.locator('.shortcut-row[data-shortcut-id="add-pane"]')).toHaveCount(1);
  await sheet.locator('[data-shortcut-record="add-pane"]').click();
  await expect(sheet.locator('[data-shortcut-record="add-pane"]')).toHaveText(/Press keys/);
  await page.keyboard.press("Control+Alt+n");
  await expect(sheet.locator('[data-shortcut-record="add-pane"]')).toHaveText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))).toContain("Mod+Alt+N");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  const before = await page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length);
  await page.keyboard.press("Control+Alt+n");
  await expect
    .poll(() => page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length))
    .toBe(before + 1);
  // Opening again and Reset all restores default Alt+T.
  await page.keyboard.press("Alt+/");
  await expect(settings).toBeVisible();
  await page.locator("#shortcuts-reset").click();
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/shortcuts"))).toBeNull();
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await page.keyboard.press("Alt+t");
  await expect
    .poll(() => page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length))
    .toBe(before + 2);
});

test("history lives in the root settings pipe and supports undo/redo/jump", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+H");
  const settings = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-settings');
  await expect(settings).toBeVisible();
  await expect(settings.locator('[data-settings-embed-tab="history"]')).toHaveClass(/is-active/);
  const historyPane = settings.locator('.nl-settings-pane[data-settings-panel="history"]');
  await expect(historyPane).toBeVisible();
  await expect(historyPane.locator(".demo-history")).toBeVisible();
  await expect(historyPane.locator(".demo-history .tag")).toHaveText("history");
  await expect(historyPane.locator(".demo-history .demo-foot .mono")).toHaveText("");
  await expect(historyPane.locator(".history-row")).toHaveCount(0);
  await page.keyboard.press("Alt+t");
  await expect(historyPane.locator(".history-row")).toHaveCount(1);
  const labels = await historyPane.locator(".history-row .history-label").allTextContents();
  expect(labels.join("\n")).toContain("insert-");
  const rowStyle = await historyPane.locator(".history-row").first().evaluate((node) => {
    const cs = getComputedStyle(node);
    const label = node.querySelector<HTMLElement>(".history-label")!;
    const labelCs = getComputedStyle(label);
    return {
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      paddingTop: cs.paddingTop,
      labelFontSize: labelCs.fontSize,
      labelLineHeight: labelCs.lineHeight,
    };
  });
  expect(rowStyle.fontSize).toBe("12px");
  expect(rowStyle.labelFontSize).toBe("12px");
  expect(parseFloat(rowStyle.lineHeight)).toBeGreaterThan(15);
  expect(parseFloat(rowStyle.paddingTop)).toBeGreaterThan(3);
  expect(parseFloat(rowStyle.labelLineHeight)).toBeGreaterThan(15);
  // Undo/redo buttons update the list live (future rows are dimmed).
  const pastRows = historyPane.locator(".history-row:not(.is-future)");
  await historyPane.locator(".history-btn").first().click();
  await expect(pastRows).toHaveCount(0);
  await expect(historyPane.locator(".history-row.is-future")).toHaveCount(1);
  await historyPane.locator(".history-btn").nth(1).click();
  await expect(pastRows).toHaveCount(1);
  await expect(historyPane.locator(".history-row.is-future")).toHaveCount(0);
  // Clicking the first past row undoes it again and leaves history visible.
  await historyPane.locator('.history-row[data-history-index="0"]').click();
  await expect(pastRows).toHaveCount(0);
  await expect(historyPane.locator(".history-row.is-future")).toHaveCount(1);
  await expect(historyPane).toBeVisible();
});

test("JS shell pane evaluates browser code, guards typing and reports missing bridge", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+R");
  const shellPane = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shellPane).toBeVisible();
  await expect(shellPane.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  // The compact shell bar lives in the pane title/header, not in the body.
  await expect(shellPane.locator(".nl-pane-title-text")).toHaveText("shell · js shell");
  await expect(shellPane.locator(".nl-pane-header .nl-shell-bar")).toHaveCount(1);
  await expect(shellPane.locator(".nl-pane-body .nl-shell-bar")).toHaveCount(0);
  await expect(shellPane.locator(".nl-pane-header .nl-shell-runtime")).toBeVisible();
  await expect(shellPane.locator(".nl-pane-header .nl-shell-run")).toHaveText("▶ Run");
  await expect(shellPane.locator(".nl-pane-header .nl-shell-clear")).toHaveText("Clear");
  const editor = shellPane.locator(".nl-shell-editor .cm-content");
  const output = shellPane.locator(".nl-shell-output");
  await expect(editor).toContainText('niri.pane.add("blank"');
  const beforeDefaultRun = await page.evaluate(
    () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
  );
  await shellPane.locator(".nl-shell-run").click();
  await expect(output).toContainText("added blank pane");
  await expect
    .poll(() =>
      page.evaluate(
        () => Object.values(window.__niriDemo.doc().nodes).filter((node) => node.kind === "pane").length,
      ),
    )
    .toBe(beforeDefaultRun + 1);
  const blank = page.locator(".nl-pane[data-pane-type=blank]").last();
  await expect(blank).toBeVisible();
  expect(
    await blank.locator(".nl-pane-content").evaluate((element) => element.innerHTML),
  ).toBe("");
  await replaceShellCode(page, shellPane, "return (await Promise.resolve(3)) + 4;");
  await editor.press("Control+Enter");
  await expect(output).toContainText("7");
  // Typing in the shell must not fire global shortcuts like Alt+T.
  const before = await page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length);
  await editor.click();
  await page.keyboard.press("Alt+t");
  expect(await page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length)).toBe(before);
  await shellPane.locator(".nl-shell-runtime").selectOption("nodejs");
  await shellPane.locator(".nl-shell-run").click();
  await expect(output).toContainText("No nodejs bridge");
  // Demo renderPaneActions adds a close button inside the header.
  await shellPane.locator(".pane-close-btn").click();
  await expect(shellPane).toHaveCount(0);
});

test("JS shell is one full-bleed surface with inline output, expression-first eval and smart Enter", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell).toBeVisible();
  await expect(shell.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  // Pane body has only the single editor/input surface: output lives inline
  // inside the CodeMirror component (block widget at the end of .cm-content),
  // not a sibling card or a separate editor box.
  const surface = await page.evaluate(() => {
    const shells = Array.from(document.querySelectorAll<HTMLElement>('.nl-pane[data-pane-id^="shell-"]'));
    const target = shells.at(-1)!;
    const root = target.querySelector(".nl-shell") as HTMLElement;
    const editorSlot = target.querySelector(".nl-shell-editor") as HTMLElement;
    const cm = target.querySelector(".cm-editor") as HTMLElement;
    const output = target.querySelector(".nl-shell-output") as HTMLElement;
    const body = target.querySelector(".nl-pane-body") as HTMLElement;
    return {
      rootChildren: Array.from(root.children).map((el) => el.className),
      bodyBar: target.querySelectorAll(".nl-pane-body .nl-shell-bar").length,
      outputInEditor: Boolean(output.closest(".nl-shell-editor")),
      outputInCm: Boolean(output.closest(".cm-editor")),
      outputInScroller: Boolean(output.closest(".cm-scroller")),
      cmHeight: cm.getBoundingClientRect().height,
      bodyHeight: body.getBoundingClientRect().height,
      editorHeight: editorSlot.getBoundingClientRect().height,
      borderWidth: getComputedStyle(cm).borderTopWidth,
    };
  });
  expect(surface.rootChildren).toEqual(["nl-shell-editor", "nl-shell-foot"]);
  expect(surface.bodyBar).toBe(0);
  expect(surface.outputInEditor).toBe(true);
  expect(surface.outputInCm).toBe(true);
  expect(surface.outputInScroller).toBe(true);
  expect(surface.borderWidth).toBe("0px");
  expect(surface.cmHeight).toBeGreaterThan(surface.bodyHeight - 6);
  expect(surface.editorHeight).toBeGreaterThan(surface.bodyHeight - 6);

  // Expression-first eval: no explicit return needed, and top-level await works.
  const editor = shell.locator(".nl-shell-editor .cm-content");
  await replaceShellCode(page, shell, "1 + 2");
  await shell.locator(".nl-shell-run").click();
  await expect(shell.locator(".nl-shell-output")).toContainText("3");
  await replaceShellCode(page, shell, "await Promise.resolve(40) + 2");
  await editor.press("Enter"); // smart Enter runs a complete single-line snippet
  await expect(shell.locator(".nl-shell-output")).toContainText("42");
  // Shift+Enter always inserts a newline rather than running.
  await replaceShellCode(page, shell, "return 1");
  await editor.press("Shift+Enter");
  await page.keyboard.insertText("+ 2");
  await expect.poll(async () => (await shell.locator(".cm-line").allTextContents()).filter((line) => line.length > 0))
    .toEqual(["return 1", "+ 2"]);
  await editor.press("Control+Enter");
  await expect(shell.locator(".nl-shell-output")).toContainText("3");
  // Mod+K clears the inline output but keeps the draft.
  await editor.press("Control+k");
  await expect(shell.locator(".nl-shell-output")).toBeHidden();
  await expect(editor).toContainText("return 1");
});

test("JS shell console inspector expands lazy values, never triggers getters, and can cancel reads", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  // Let the pane's camera/transform transition settle before precise clicks.
  await page.waitForTimeout(280);
  const output = shell.locator(".nl-shell-output");
  await replaceShellCode(
    page,
    shell,
    `window.__niriShellProbe = {
       plain: 41,
       get risky() { window.__niriShellCalls++; return 99; }
     };
     window.__niriShellCalls = 0;
     console.log("probe", window.__niriShellProbe);
     const big = {};
     for (let i = 0; i < 400; i += 1) big["k" + i] = i;
     window.__niriShellBig = big;`,
  );
  await shell.locator(".nl-shell-run").click();
  await expect(output).toContainText("probe");
  const expanders = output.locator(".nl-shell-expander");
  await expect(expanders).toHaveCount(1);
  // Lazy object summary: no properties were read to render it.
  expect(await page.evaluate(() => (window as unknown as { __niriShellCalls: number }).__niriShellCalls)).toBe(0);
  await expanders.first().click();
  await expect(output).toContainText("plain");
  await expect(output).toContainText("41");
  await expect(output).toContainText("(…)");
  expect(await page.evaluate(() => (window as unknown as { __niriShellCalls: number }).__niriShellCalls)).toBe(0);
  // Plain data properties refresh on re-expansion (live snapshot) while getters
  // remain untriggered.
  await page.evaluate(() => {
    (window as unknown as { __niriShellProbe: { plain: number } }).__niriShellProbe.plain = 42;
  });
  await expanders.first().click();
  await expanders.first().click();
  await expect(output).toContainText("42");
  expect(await page.evaluate(() => (window as unknown as { __niriShellCalls: number }).__niriShellCalls)).toBe(0);

  // Large objects are inspected in cancellable chunks; the Cancel control
  // aborts pending descriptor reads.
  await replaceShellCode(page, shell, 'console.log(window.__niriShellBig);');
  await shell.locator(".nl-shell-run").click();
  await expect(output).toContainText("{…}");
  // The shell pane is fit-height in this column: wait for its resize/camera
  // transition to settle before clicking the transient Cancel control.
  await page.waitForTimeout(320);
  await output.locator(".nl-shell-expander").first().click();
  const cancel = shell.locator(".nl-shell-cancel-inspect");
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(output).toContainText("(cancelled)");
  await expect(cancel).toBeHidden();
});

test("JS shell launcher primitives search, activate panes, configure pipes and expose help", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shell.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  await replaceShellCode(
    page,
    shell,
    `const found = niri.pane.search({ title: /graph|symbols/ });
     console.log("found", found.map((p) => p.id).join(","));
     const activated = niri.pane.activate({ title: /list · symbols/ });
     console.log("activated", activated?.id, activated?.active);
     const pipe = niri.pipe.set("pipe-source", { stripPosition: "top" });
     console.log("pipe", pipe?.stripPosition);
     const missing = niri.pane.activate({ title: /does not exist/ });
     console.log("missing", missing);
     console.log("help", niri.help().includes("niri.pane.activate"), niri.action.list().includes("theme"));`,
  );
  const output = shell.locator(".nl-shell-output");
  await shell.locator(".nl-shell-run").click();
  await expect(output).toContainText("found graph");
  await expect(output).toContainText("activated symbols true");
  await expect(output).toContainText("pipe top");
  await expect(output).toContainText("missing null");
  await expect(output).toContainText("help true true");
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId);
      return {
        activePaneId: layer?.activePaneId,
        stripPosition: (doc.nodes["pipe-source"] as { stripPosition?: string }).stripPosition,
      };
    }),
  ).toEqual({ activePaneId: "symbols", stripPosition: "top" });
});

test("shell editor toggle falls back to the native plain textarea for new JS shells", async ({ page }) => {
  await open(page);
  const toggle = page.locator('#actions button[data-action="shell-editor"]');
  await expect(toggle).toContainText("CodeMirror");
  await toggle.click();
  await expect(toggle).toContainText("Plain text");
  expect(await page.evaluate(() => window.__niriDemo.doc().ui?.shellEditor)).toBe("plain");
  expect(await page.evaluate(() => localStorage.getItem("niri-layout-demo/shellEditor"))).toBeNull();
  await page.keyboard.press("Alt+R");
  const shellPane = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shellPane).toBeVisible();
  await expect(shellPane.locator(".cm-editor")).toHaveCount(0);
  const textarea = shellPane.locator("textarea.nl-shell-code");
  await expect(textarea).toBeVisible();
  await textarea.fill('return 21 * 2;');
  await shellPane.locator(".nl-shell-run").click();
  await expect(shellPane.locator(".nl-shell-output")).toContainText("42");
  // Toggle back: a newly mounted shell uses CodeMirror again.
  await toggle.click();
  await expect(toggle).toContainText("CodeMirror");
  await page.keyboard.press("Alt+R");
  const cmShell = page.locator(".nl-pane").filter({ has: page.locator(".cm-editor") }).last();
  await expect(cmShell).toBeVisible();
});

test("shell title toolbar stays usable when the pane becomes narrow", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(100);
  await page.keyboard.press("Alt+R");
  await expect(page.locator(".nl-pane .nl-shell-editor .cm-editor")).toHaveCount(1);
  const shellPane = page.locator(".nl-pane[data-pane-type=shell]").last();
  const shellId = (await shellPane.getAttribute("data-pane-id"))!;
  const setWidth = async (width: number) => {
    await page.evaluate(({ id, w }) => {
      const demo = window.__niriDemo;
      demo.history.apply({ type: "set-node-size", nodeId: id, size: w });
      demo.handle.layout.update(demo.history.doc);
    }, { id: shellId, w: width });
    await page.waitForTimeout(120);
  };
  const boxes = async () => {
    const pane = (await shellPane.boundingBox())!;
    const run = (await shellPane.locator(".nl-shell-run").boundingBox())!;
    const clear = (await shellPane.locator(".nl-shell-clear").boundingBox())!;
    return { pane, run, clear };
  };

  await setWidth(330);
  await expect(shellPane.locator(".nl-shell-runtime")).toBeVisible();
  let layout = await boxes();
  expect(layout.run.x).toBeGreaterThanOrEqual(layout.pane.x);
  expect(layout.run.x + layout.run.width).toBeLessThanOrEqual(layout.pane.x + layout.pane.width + 0.5);
  expect(layout.clear.x + layout.clear.width).toBeLessThanOrEqual(layout.pane.x + layout.pane.width + 0.5);
  // The toolbar stays right-aligned against the close action.
  expect(layout.pane.x + layout.pane.width - (layout.clear.x + layout.clear.width)).toBeLessThan(80);

  await expect(shellPane.locator(".nl-pane-title-slot")).toHaveAttribute("data-drag-handle", "true");
  await expect(shellPane.locator(".nl-pane-title-slot .nl-shell-bar")).toHaveCount(1);

  for (const width of [210, 150, 120]) {
    await setWidth(width);
    await expect(shellPane.locator(".nl-shell-runtime")).toBeHidden();
    await expect(shellPane.locator(".nl-shell-run")).toBeVisible();
    await expect(shellPane.locator(".nl-shell-clear")).toBeVisible();
    layout = await boxes();
    expect(layout.run.x).toBeGreaterThanOrEqual(layout.pane.x);
    expect(layout.run.x + layout.run.width).toBeLessThanOrEqual(layout.pane.x + layout.pane.width + 0.5);
    expect(layout.clear.x).toBeGreaterThanOrEqual(layout.pane.x);
    expect(layout.clear.x + layout.clear.width).toBeLessThanOrEqual(layout.pane.x + layout.pane.width + 0.5);
    // Buttons collapse to icon-only at compact widths but stay fully inside.
    expect(layout.run.width).toBeGreaterThanOrEqual(20);
    expect(layout.clear.width).toBeGreaterThanOrEqual(20);
    if (width <= 150) {
      const icons = await shellPane.evaluate((pane) => {
        const run = pane.querySelector(".nl-shell-run") as HTMLElement;
        const clear = pane.querySelector(".nl-shell-clear") as HTMLElement;
        return {
          run: getComputedStyle(run, "::before").content,
          clear: getComputedStyle(clear, "::before").content,
          runFont: getComputedStyle(run).fontSize,
        };
      });
      expect(icons.run).toContain("▶");
      expect(icons.clear).toContain("⌫");
      expect(icons.runFont).toBe("0px");
    }
  }
  // During resizing the in-pane crosshair shows live dimensions while the old
  // header size tail stays hidden and must not squeeze Run/Clear away.
  await setWidth(120);
  await page.evaluate(() => document.querySelector(".nl-root")!.classList.add("is-resizing"));
  await expect(shellPane.locator(".nl-pane-header-tail")).toBeHidden();
  const shellCrosshair = shellPane.locator(".nl-pane-resize-crosshair");
  await expect(shellCrosshair).toBeVisible();
  await expect(shellCrosshair.locator('[data-resize-dim="width"]')).toContainText("px");
  await expect(shellCrosshair.locator('[data-resize-dim="height"]')).toContainText("px");
  await expect(shellPane.locator(".nl-shell-run")).toBeVisible();
  await expect(shellPane.locator(".nl-shell-clear")).toBeVisible();
  await page.evaluate(() => document.querySelector(".nl-root")!.classList.remove("is-resizing"));
  // Run remains clickable (executes the default niri.addPane code).
  const beforePanes = await page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length);
  await shellPane.locator(".nl-shell-run").click();
  await expect
    .poll(() => page.evaluate(() => Object.values(window.__niriDemo.doc().nodes).filter((n) => n.kind === "pane").length))
    .toBe(beforePanes + 1);
});

test("CodeMirror shell highlights JS, completes niri API and loads lazily", async ({ page }) => {
  await open(page);
  const scriptRequests: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scriptRequests.push(request.url());
  });
  await page.keyboard.press("Alt+R");
  const shellPane = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  await expect(shellPane.locator(".nl-shell-editor .cm-editor")).toBeVisible();
  // Static bundling would leave the main entry self-contained; the editor
  // should have been fetched as a separate async script chunk on first mount.
  await expect.poll(() => scriptRequests.length).toBeGreaterThan(0);

  const editor = shellPane.locator(".nl-shell-editor .cm-content");
  await expect.poll(async () => {
    const colors = await shellPane.locator(".cm-content span").evaluateAll((nodes) => [
      ...new Set(nodes.map((node) => getComputedStyle(node).color)),
    ]);
    return colors.length;
  }).toBeGreaterThan(1);

  await editor.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("niri.");
  const tooltip = page.locator(".cm-tooltip-autocomplete");
  await expect(tooltip).toBeVisible();
  expect((await tooltip.locator(".cm-completionLabel").allTextContents()).sort()).toEqual([
    "action",
    "help",
    "kinds",
    "layer",
    "pane",
    "pipe",
  ]);
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+a");
  await page.keyboard.type('niri.pane.add("');
  await expect(tooltip).toBeVisible();
  await expect(tooltip.locator(".cm-completionLabel").first()).toBeVisible();
  await expect(tooltip).toContainText("blank");
});

test("CodeMirror default shortcuts: Shift+Backspace deletes line, Alt+Space completes; keys settings has CodeMirror section", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("Alt+R");
  const shell = page.locator('.nl-pane[data-pane-id^="shell-"]').last();
  const editor = shell.locator(".nl-shell-editor .cm-content");
  await expect(editor).toBeVisible();
  await replaceShellCode(page, shell, "const a = 1;\nconst b = 2;\nconst c = 3;");
  await editor.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Backspace");
  await expect
    .poll(async () => (await shell.locator(".cm-line").allTextContents()).filter((line) => line.length > 0))
    .toEqual(["const a = 1;", "const c = 3;"]);

  await replaceShellCode(page, shell, "niri.");
  const tooltip = page.locator(".cm-tooltip-autocomplete");
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await page.keyboard.press("Alt+Space");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText("pane");

  // The Keys settings panel has a dedicated CodeMirror section/rows bound to
  // the editor commands (and editable through the same shortcut registry).
  await page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-label').click();
  const settings = page.locator(".nl-pipe[data-node-id='root'] > .nl-pipe-settings");
  await expect(settings).toBeVisible();
  await settings.locator('[data-settings-embed-tab="keys"]').click();
  for (const [id, combo] of [
    ["cm-run", /Ctrl\+Enter|⌘\+Enter/],
    ["cm-delete-line", /Shift\+Backspace/],
    ["cm-complete", /Alt\+Space/],
  ] as const) {
    const row = page.locator(`.shortcut-row[data-shortcut-id="${id}"]`);
    await expect(row.locator(".shortcut-category")).toHaveText("CodeMirror");
    await expect(row.locator(".shortcut-key-btn")).toContainText(combo);
  }
});

test("handle exposes stable pane/pipe parts and header action slot", async ({ page }) => {
  await open(page);
  const parts = await page.evaluate(() => {
    const handle = window.__niriDemo.handle;
    const pane = handle.dom.getPaneParts("source");
    const pipe = handle.dom.getPipeParts("pipe-source");
    return {
      paneKeys: pane ? Object.keys(pane).sort() : [],
      headerClass: pane?.header.className,
      contentClass: pane?.content.className,
      actionButtons: pane?.actions.querySelectorAll("button").length ?? 0,
      pipeKeys: pipe ? Object.keys(pipe).sort() : [],
      trackClass: pipe?.track.className,
      hasStrip: Boolean(pipe?.strip),
      emptyParts: handle.dom.getPipeParts("source"),
    };
  });
  expect(parts.paneKeys).toEqual([
    "actions",
    "body",
    "content",
    "header",
    "root",
    "tail",
    "title",
    "titleSlot",
    "titleText",
  ]);
  expect(parts.headerClass).toBe("nl-pane-header");
  expect(parts.contentClass).toBe("nl-pane-content");
  expect(parts.actionButtons).toBe(1);
  expect(parts.pipeKeys).toEqual(["body", "root", "strip", "track"]);
  expect(parts.trackClass).toBe("nl-pipe-track");
  expect(parts.hasStrip).toBe(true);
  expect(parts.emptyParts).toBeNull();

  // Close action sits at the bottom-right, right of the pane size tail.
  const headerLayout = await page.evaluate(() => {
    const pane = document.querySelector('.nl-pane[data-pane-id="source"]') as HTMLElement;
    const header = pane.querySelector(".nl-pane-header") as HTMLElement;
    const tail = pane.querySelector(".nl-pane-header-tail") as HTMLElement;
    const close = pane.querySelector(".pane-close-btn") as HTMLElement;
    const h = header.getBoundingClientRect();
    const t = tail.getBoundingClientRect();
    const c = close.getBoundingClientRect();
    return {
      closeRightOfTail: c.left >= t.right - 1,
      closeRightInset: h.right - c.right,
      closeBottomInset: h.bottom - c.bottom,
      headerHeight: h.height,
      closeWidth: c.width,
      closeFontSize: Number.parseFloat(getComputedStyle(close).fontSize),
    };
  });
  expect(headerLayout.closeRightOfTail).toBe(true);
  expect(headerLayout.closeRightInset).toBeLessThan(24);
  expect(headerLayout.closeBottomInset).toBeLessThan(headerLayout.headerHeight / 2);
  expect(headerLayout.closeWidth).toBeGreaterThanOrEqual(26);
  expect(headerLayout.closeFontSize).toBeGreaterThanOrEqual(15);
});

test("dragging a pane outside wraps it in a pipe when dragOutPopout is none; two singleton panes regroup", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const demo = window.__niriDemo;
    demo.history.apply({ type: "set-drag-out-popout", popout: "none" });
    demo.handle.layout.update(demo.history.doc);
  });
  const docState = () =>
    page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const root = doc.nodes["root"] as { children: string[] };
      return {
        rootChildren: root.children,
        pipes: Object.values(doc.nodes)
          .filter((node) => node.kind === "pipe")
          .map((pipe) => ({ id: pipe.id, children: [...(pipe as { children: string[] }).children] })),
      };
    });

  // Pane header drag outside the layout now defaults to a wrapped pipe.
  const header = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-header').boundingBox())!;
  const viewport = page.viewportSize()!;
  await page.mouse.move(header.x + 24, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 40, header.y + 12, { steps: 3 });
  await page.mouse.move(viewport.width / 2, 18, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => (await docState()).rootChildren.length)
    .toBeGreaterThanOrEqual(5);
  const detached = await docState();
  const wrapper = detached.pipes.find(
    (pipe) => pipe.children.length === 1 && pipe.children[0] === "symbols",
  );
  expect(wrapper).toBeTruthy();
  // Removing symbols from the two-pane pipe-graph ungrouped the surviving
  // graph pane directly into root (the old singleton wrapper was dissolved).
  expect(detached.rootChildren).toContain("graph");
  expect(detached.pipes.some((pipe) => pipe.id === "pipe-graph")).toBe(false);

  // Drag the other singleton pane onto the wrapped pane body: both merge into
  // the wrapper pipe and its strip appears (2 chips).
  const graphHeader = (await page.locator('.nl-pane[data-pane-id="graph"] .nl-pane-header').boundingBox())!;
  const symbolsBody = (await page.locator('.nl-pane[data-pane-id="symbols"] .nl-pane-body').boundingBox())!;
  await page.mouse.move(graphHeader.x + graphHeader.width / 2, graphHeader.y + graphHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(graphHeader.x + 20, graphHeader.y + 8, { steps: 3 });
  await page.mouse.move(symbolsBody.x + symbolsBody.width / 2, symbolsBody.y + 50, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const state = await docState();
      return state.pipes.find((pipe) => pipe.id === wrapper!.id)?.children.slice().sort() ?? [];
    })
    .toEqual(["graph", "symbols"]);
  const wrapperEl = page.locator(`.nl-pipe[data-node-id="${wrapper!.id}"]`);
  await expect(wrapperEl.locator(":scope > .nl-pipe-strip .nl-pipe-strip-tab")).toHaveCount(2);
});

test("default add pane is a JS shell and shell code can launch other pane kinds", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(150);

  // Strip "+" on the empty horizontal root defaults to a JS shell pane.
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const first = doc.nodes[root.children[0]!];
    return first?.kind === "pane" ? first.title : null;
  })).toMatch(/^shell · /);
  await expect(page.locator(".nl-shell-editor .cm-editor")).toHaveCount(1);

  // Alt+T shortcut also inserts a JS shell pane; run code in it to launch a graph pane.
  await page.keyboard.press("Alt+t");
  const shells = page.locator(".nl-pane .nl-shell-editor .cm-editor");
  await expect(shells).toHaveCount(2);
  const shellPane = page.locator(".nl-pane").filter({ has: page.locator(".nl-shell") }).last();
  await replaceShellCode(page, shellPane, 'return niri.pane.add("graph", { title: "graph · from shell" }).id;');
  await shellPane.locator(".nl-shell-run").click();
  await expect(shellPane.locator(".nl-shell-output")).toContainText("graph-");
  const launched = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return Object.values(doc.nodes).find(
      (node) => node.kind === "pane" && node.title === "graph · from shell",
    );
  });
  expect(launched).toBeTruthy();
  await expect(page.locator('.nl-pane[data-pane-type=graph]')).toHaveCount(1);

  // Explicit launch kind wins over a custom title that names another kind
  // (previously the title prefix "blank · ..." reclassified the iframe pane).
  await replaceShellCode(
    page,
    shellPane,
    'const info = niri.pane.add("iframe", { title: "blank · from shell" }); console.log("added blank pane:", info.id);',
  );
  await shellPane.locator(".nl-shell-run").click();
  await expect(shellPane.locator(".nl-shell-output")).toContainText("added blank pane: iframe-");
  const iframePane = page.locator('.nl-pane[data-pane-type=iframe]').filter({
    has: page.locator(".demo-iframe-frame"),
  });
  await expect(iframePane).toHaveCount(1);
  expect(await iframePane.locator(".demo-iframe-frame").getAttribute("title")).toBe(
    "blank · from shell",
  );
  expect(
    await page.evaluate(() => {
      const node = Object.values(window.__niriDemo.doc().nodes).find(
        (item) => item.kind === "pane" && item.title === "blank · from shell",
      ) as { paneType?: string } | undefined;
      return node?.paneType;
    }),
  ).toBe("iframe");
});

test("dragging pane2 below pane1 in the horizontal root creates a vertical pipe", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(150);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const paneIds = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  expect(paneIds).toHaveLength(2);
  const [pane1Id, pane2Id] = paneIds as [string, string];

  const header = (await page.locator(`.nl-pane[data-pane-id="${pane2Id}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${pane1Id}"]`).boundingBox())!;
  const dropX = target.x + target.width / 2;
  const dropY = target.y + target.height * 0.78;
  await page.mouse.move(header.x + 50, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 66, header.y + header.height / 2 + 8, { steps: 3 });
  await page.mouse.move(dropX, dropY, { steps: 12 });
  // X-shaped drop zone highlights the bottom wedge and names the operation.
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "bottom");
  await expect(page.locator(".nl-drop-hint")).toContainText("New vertical group");
  await expect(indicator.locator(".nl-pane-drop-zone")).toHaveCount(4);
  await expect(indicator.locator(".nl-pane-drop-diamond")).toHaveCount(1);
  // Hint lives in the pointer's lower-left quadrant, not under the cursor.
  const hintBox = (await page.locator(".nl-drop-hint").boundingBox())!;
  expect(hintBox.x + hintBox.width).toBeLessThan(dropX - 8);
  expect(hintBox.y).toBeGreaterThan(dropY + 8);
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return {
      rootChildren: root.children,
      pipe: (() => {
        const child = doc.nodes[root.children[0]!];
        if (!child || child.kind !== "pipe") return null;
        return { id: child.id, flowAxis: child.flowAxis, children: child.children };
      })(),
    };
  })).toEqual({
    rootChildren: [expect.any(String)],
    pipe: { id: expect.any(String), flowAxis: "y", children: [pane1Id, pane2Id] },
  });
  const state = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const pipe = doc.nodes[root.children[0]!] as { id: string; children: string[] };
    return pipe;
  });
  const pipeEl = page.locator(`.nl-pipe[data-node-id="${state.id}"]`);
  await expect(pipeEl.locator(":scope > .nl-pipe-strip .nl-pipe-strip-tab")).toHaveCount(2);
  await expect
    .poll(() =>
      page.evaluate(([firstId, secondId]) => {
        const first = document.querySelector(`.nl-pane[data-pane-id="${firstId}"]`)!.getBoundingClientRect();
        const second = document.querySelector(`.nl-pane[data-pane-id="${secondId}"]`)!.getBoundingClientRect();
        return second.top - first.bottom;
      }, [pane1Id, pane2Id]),
    )
    .toBeGreaterThanOrEqual(0);
});


test("X inner diamond creates a nested vertical pipe on drop at center", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [first, second] = ids as [string, string];
  const header = (await page.locator(`.nl-pane[data-pane-id="${first}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${second}"]`).boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "bottom");
  await expect(page.locator(".nl-drop-hint")).toContainText("New vertical group");
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const child = doc.nodes[root.children[0]!];
    return {
      rootChildren: root.children.length,
      childKind: child?.kind,
      childFlow: child?.kind === "pipe" ? child.flowAxis : null,
      childChildren: child?.kind === "pipe" ? [...child.children] : [],
      extraPipes: Object.values(doc.nodes).filter(
        (node) => node.kind === "pipe" && !doc.layers.some((layer) => layer.rootId === node.id),
      ).length,
    };
  })).toEqual({
    rootChildren: 1,
    childKind: "pipe",
    childFlow: "y",
    childChildren: [second, first],
    extraPipes: 1,
  });
});

test("X highlights the full wedge when inner/outer actions match, inner kite when they differ", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [first, second] = ids as [string, string];
  const header = (await page.locator(`.nl-pane[data-pane-id="${second}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${first}"]`).boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });

  const readZone = () =>
    page.evaluate(() => {
      const root = document.querySelector(".nl-drop-indicator.is-pane-zone") as HTMLElement;
      const zones = Object.fromEntries(
        Array.from(root.querySelectorAll<HTMLElement>(".nl-pane-drop-zone")).map((el) => [
          el.dataset.zone,
          {
            display: getComputedStyle(el).display,
            opacity: Number.parseFloat(getComputedStyle(el).opacity),
            width: el.getBoundingClientRect().width,
            clipPath: getComputedStyle(el).clipPath,
          },
        ]),
      );
      const diamonds = Object.fromEntries(
        Array.from(root.querySelectorAll<HTMLElement>(".nl-pane-drop-diamond-part")).map((el) => [
          el.dataset.part,
          Number.parseFloat(getComputedStyle(el).opacity),
        ]),
      );
      const style = getComputedStyle(root);
      return {
        highlight: root.dataset.highlight,
        rootWidth: root.getBoundingClientRect().width,
        zones,
        diamonds,
        diagonalCount: root.querySelectorAll(".nl-pane-drop-x").length,
        dropNewVar: style.getPropertyValue("--layout-drop-new-color").trim(),
        dropHoistVar: style.getPropertyValue("--layout-drop-hoist-color").trim(),
      };
    });

  // 1) Inner top on an x-flow root: top/bottom outer mismatch => outer and inner
  // both create a new vertical pipe, so the whole top X wedge highlights.
  await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.35, { steps: 12 });
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "top");
  await expect(indicator).toHaveAttribute("data-kind", "group");
  await expect(indicator).toHaveAttribute("data-highlight", "wedge");
  await expect(indicator.locator(".nl-pane-drop-diamond-part")).toHaveCount(4);
  await page.waitForTimeout(140);
  const innerTop = await readZone();
  expect(innerTop.zones.top!.display).toBe("block");
  expect(innerTop.zones.top!.opacity).toBe(1);
  expect(innerTop.zones.top!.width).toBeGreaterThan(innerTop.rootWidth - 1);
  expect(innerTop.zones.top!.clipPath).toContain("polygon");
  expect(innerTop.zones.right!.display).toBe("none");
  expect(innerTop.zones.bottom!.display).toBe("none");
  expect(innerTop.zones.left!.display).toBe("none");
  expect(innerTop.diamonds.top).toBeLessThan(0.5);
  expect(innerTop.diamonds.top).toBeCloseTo(innerTop.diamonds.left!, 5);

  // 2) Inner left on an x-flow root: left/right outer would reorder (parent axis)
  // while inner creates a new pipe => actions differ, so only the inner diamond
  // left kite highlights; outer X stays hidden (edge line handles outer hover).
  await page.mouse.move(target.x + target.width * 0.24, target.y + target.height * 0.5, { steps: 12 });
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "left");
  await expect(indicator).toHaveAttribute("data-kind", "group");
  await expect(indicator).toHaveAttribute("data-highlight", "kite");
  await expect(page.locator(".nl-drop-hint")).toContainText("New horizontal group");
  await page.waitForTimeout(140);
  const innerLeft = await readZone();
  expect(innerLeft.zones.top!.display).toBe("none");
  expect(innerLeft.zones.right!.display).toBe("none");
  expect(innerLeft.zones.bottom!.display).toBe("none");
  expect(innerLeft.zones.left!.display).toBe("none");
  expect(innerLeft.diamonds.left).toBeGreaterThan(0.9);
  expect(innerLeft.diamonds.top).toBeLessThan(0.5);
  expect(innerLeft.diamonds.right).toBeLessThan(0.5);
  expect(innerLeft.diamonds.bottom).toBeLessThan(0.5);

  // 3) Outer top wedge on the same x-flow root: outer also resolves to a new
  // vertical pipe (same action) => full top X wedge highlights again.
  await page.mouse.move(target.x + target.width / 2, target.y + 6, { steps: 12 });
  await expect(indicator).toHaveAttribute("data-zone", "outer");
  await expect(indicator).toHaveAttribute("data-direction", "top");
  await expect(indicator).toHaveAttribute("data-kind", "group");
  await expect(indicator).toHaveAttribute("data-highlight", "wedge");
  await expect(page.locator(".nl-drop-hint")).toContainText("New vertical group");
  await page.waitForTimeout(140);
  const outerTop = await readZone();
  expect(outerTop.zones.top!.display).toBe("block");
  expect(outerTop.zones.top!.opacity).toBe(1);
  expect(outerTop.zones.top!.width).toBeGreaterThan(outerTop.rootWidth - 1);
  expect(outerTop.zones.right!.display).toBe("none");
  expect(outerTop.zones.bottom!.display).toBe("none");
  expect(outerTop.zones.left!.display).toBe("none");
  expect(outerTop.diamonds.top).toBeLessThan(0.5);
  expect(outerTop.diamonds.top).toBeCloseTo(outerTop.diamonds.left!, 5);
  expect(outerTop.diagonalCount).toBe(0);
  expect(outerTop.dropNewVar).toBe("");
  expect(outerTop.dropHoistVar).toBe("");
  await page.mouse.up();
  const grouped = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const child = doc.nodes[root.children[0]!];
    return {
      rootChildren: root.children.length,
      kind: child?.kind,
      flow: child?.kind === "pipe" ? child.flowAxis : null,
      children: child?.kind === "pipe" ? [...child.children] : [],
    };
  });
  expect(grouped).toEqual({
    rootChildren: 1,
    kind: "pipe",
    flow: "y",
    children: [second, first],
  });
});

test("dragging one pane out of a two-pane group ungroups the remaining sibling", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [pane1, pane2] = ids as [string, string];
  // Group pane2 below pane1 (inner diamond bottom) into a vertical pipe.
  const h2 = (await page.locator(`.nl-pane[data-pane-id="${pane2}"] .nl-pane-header`).boundingBox())!;
  const p1Box = (await page.locator(`.nl-pane[data-pane-id="${pane1}"]`).boundingBox())!;
  await page.mouse.move(h2.x + 40, h2.y + h2.height / 2);
  await page.mouse.down();
  await page.mouse.move(h2.x + 56, h2.y + h2.height / 2 + 6, { steps: 3 });
  await page.mouse.move(p1Box.x + p1Box.width * 0.5, p1Box.y + p1Box.height * 0.72, { steps: 12 });
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveAttribute("data-zone", "inner");
  await page.mouse.up();
  await page.waitForTimeout(220);
  const grouped = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return {
      rootChildren: [...root.children],
      childKind: doc.nodes[root.children[0]!]?.kind,
      extraPipes: Object.values(doc.nodes).filter(
        (node) => node.kind === "pipe" && !doc.layers.some((layer) => layer.rootId === node.id),
      ).length,
    };
  });
  expect(grouped.rootChildren).toHaveLength(1);
  expect(grouped.childKind).toBe("pipe");
  expect(grouped.extraPipes).toBe(1);

  // Drag pane1 out to the root's empty right area.
  const root = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-body');
  const rootBox = (await root.boundingBox())!;
  const h1 = (await page.locator(`.nl-pane[data-pane-id="${pane1}"] .nl-pane-header`).boundingBox())!;
  await page.mouse.move(h1.x + 40, h1.y + h1.height / 2);
  await page.mouse.down();
  await page.mouse.move(h1.x + 56, h1.y + h1.height / 2 + 6, { steps: 3 });
  await page.mouse.move(rootBox.x + rootBox.width - 24, rootBox.y + rootBox.height / 2, { steps: 12 });
  await expect(page.locator(".nl-drag-ghost")).toHaveCount(1);
  await page.mouse.up();
  await page.waitForTimeout(240);
  const flat = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const rootNode = doc.nodes.root as { children: string[] };
    return {
      rootChildren: [...rootNode.children],
      kinds: rootNode.children.map((id) => doc.nodes[id]?.kind),
      extraPipes: Object.values(doc.nodes).filter(
        (node) => node.kind === "pipe" && !doc.layers.some((layer) => layer.rootId === node.id),
      ).length,
    };
  });
  expect(flat).toEqual({
    rootChildren: [pane2, pane1],
    kinds: ["pane", "pane"],
    extraPipes: 0,
  });

  // One undo restores the two-pane group.
  await page.locator('#actions button[data-action="undo"]').click();
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const rootNode = doc.nodes.root as { children: string[] };
    return doc.nodes[rootNode.children[0]!]?.kind;
  })).toBe("pipe");
});

test("X left wedge creates a horizontal pipe inside a vertical parent", async ({ page }) => {
  await open(page);
  const header = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  // Inner X wedge (outside the outer reorder ring) creates a nested pipe.
  await page.mouse.move(target.x + target.width * 0.25, target.y + target.height * 0.5, { steps: 12 });
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "left");
  await expect(indicator).toHaveAttribute("data-kind", "group");
  // Left/right is perpendicular to this vertical parent, so inner and outer
  // both resolve to a new horizontal pipe => highlight the whole left X wedge.
  await expect(indicator).toHaveAttribute("data-highlight", "wedge");
  await expect(page.locator(".nl-drop-hint")).toContainText("New horizontal group");
  await page.waitForTimeout(140);
  const wedge = await page.evaluate(() => {
    const root = document.querySelector(".nl-drop-indicator.is-pane-zone") as HTMLElement;
    const left = root.querySelector(".nl-pane-drop-zone.is-left") as HTMLElement;
    const kite = root.querySelector(".nl-pane-drop-diamond-part.is-left") as HTMLElement;
    return {
      display: getComputedStyle(left).display,
      opacity: Number.parseFloat(getComputedStyle(left).opacity),
      width: left.getBoundingClientRect().width,
      rootWidth: root.getBoundingClientRect().width,
      clipPath: getComputedStyle(left).clipPath,
      kiteOpacity: Number.parseFloat(getComputedStyle(kite).opacity),
    };
  });
  expect(wedge.display).toBe("block");
  expect(wedge.opacity).toBe(1);
  expect(wedge.width).toBeGreaterThan(wedge.rootWidth - 1);
  expect(wedge.clipPath).toContain("polygon");
  expect(wedge.kiteOpacity).toBeLessThan(0.5);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const graphPipe = doc.nodes["pipe-graph"] as { children: string[] };
    const last = doc.nodes[graphPipe.children.at(-1)!];
    return {
      graphChildren: graphPipe.children.length,
      lastKind: last?.kind,
      lastFlow: last?.kind === "pipe" ? last.flowAxis : null,
      lastChildren: last?.kind === "pipe" ? [...last.children] : [],
      sourceChildren: [...(doc.nodes["pipe-source"] as { children: string[] }).children],
    };
  })).toEqual({
    graphChildren: 2,
    lastKind: "pipe",
    lastFlow: "x",
    lastChildren: ["source", "symbols"],
    sourceChildren: ["diagnostics", "imports"],
  });
});

test("X inner wedge allows same-axis nesting (multiple strips) and outer ring reorders", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [first, second] = ids as [string, string];

  // Outer right band on the same x-flow parent reorders in place (no new pipe,
  // no pane overlay/hint: uses the existing pipe edge insertion line).
  const beforeIds = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pipe").length;
  });
  const firstHeader = (await page.locator(`.nl-pane[data-pane-id="${first}"] .nl-pane-header`).boundingBox())!;
  const secondPane = (await page.locator(`.nl-pane[data-pane-id="${second}"]`).boundingBox())!;
  await page.mouse.move(firstHeader.x + 40, firstHeader.y + firstHeader.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstHeader.x + 56, firstHeader.y + firstHeader.height / 2 + 6, { steps: 3 });
  await page.mouse.move(secondPane.x + secondPane.width - 6, secondPane.y + secondPane.height * 0.5, {
    steps: 12,
  });
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveCount(0);
  await expect(page.locator('.nl-drop-indicator[data-axis="x"]')).toHaveCount(1);
  await expect(page.locator(".nl-drop-hint")).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return [...(doc.nodes.root as { children: string[] }).children];
  })).toEqual([second, first]);
  expect(await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return Object.keys(doc.nodes).filter((id) => doc.nodes[id]?.kind === "pipe").length;
  })).toBe(beforeIds);
  await page.waitForTimeout(220);

  // Inner-left wedge on an x-flow root creates an x-flow child pipe (x > x).
  const header = (await page.locator(`.nl-pane[data-pane-id="${second}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${first}"]`).boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  await page.mouse.move(target.x + target.width * 0.24, target.y + target.height * 0.5, { steps: 12 });
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(page.locator(".nl-drop-hint")).toContainText("New horizontal group");
  await page.mouse.up();
  const nested = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const child = doc.nodes[root.children[0]!];
    return {
      rootChildren: root.children.length,
      childKind: child?.kind,
      childFlow: child?.kind === "pipe" ? child.flowAxis : null,
      childChildren: child?.kind === "pipe" ? [...child.children] : [],
    };
  });
  expect(nested).toEqual({
    rootChildren: 1,
    childKind: "pipe",
    childFlow: "x",
    childChildren: [second, first],
  });
  // Root x strip + nested x pipe strip = two stacked tab bars.
  await expect(
    page.locator('.nl-layer[data-layer-id="workbench"] .nl-pipe-strip'),
  ).toHaveCount(2);
});

test("same-direction inner diamond preserves original pane widths", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  await page.waitForTimeout(180);
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [pane1, pane2] = ids as [string, string];
  const before = await page.evaluate(({ a, b }) => {
    const rect = (id: string) =>
      (document.querySelector(`.nl-pane[data-pane-id="${id}"]`) as HTMLElement).getBoundingClientRect();
    return { a: rect(a).width, b: rect(b).width };
  }, { a: pane1, b: pane2 });

  // Drag pane2 into pane1's inner-right diamond: same-axis (x) nested pipe.
  const header2 = (await page.locator(`.nl-pane[data-pane-id="${pane2}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${pane1}"]`).boundingBox())!;
  await page.mouse.move(header2.x + 30, header2.y + header2.height / 2);
  await page.mouse.down();
  await page.mouse.move(header2.x + 46, header2.y + header2.height / 2 + 6, { steps: 3 });
  await page.mouse.move(target.x + target.width * 0.75, target.y + target.height * 0.5, { steps: 12 });
  const indicator = page.locator(".nl-drop-indicator.is-pane-zone");
  await expect(indicator).toHaveAttribute("data-zone", "inner");
  await expect(indicator).toHaveAttribute("data-direction", "right");
  await expect(page.locator(".nl-drop-hint")).toContainText("New horizontal group");
  await page.mouse.up();
  await page.waitForTimeout(220);

  const after = await page.evaluate(({ a, b }) => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const child = doc.nodes[root.children[0]!] as {
      id: string;
      flowAxis: string;
      children: string[];
      size?: unknown;
    };
    const rect = (id: string) =>
      (document.querySelector(`.nl-pane[data-pane-id="${id}"]`) as HTMLElement).getBoundingClientRect();
    const pipeRect = (document.querySelector(`.nl-pipe[data-node-id="${child.id}"]`) as HTMLElement).getBoundingClientRect();
    return {
      flowAxis: child.flowAxis,
      children: [...child.children],
      aWidth: rect(a).width,
      bWidth: rect(b).width,
      pipeWidth: pipeRect.width,
      scrollPadding: window.__niriDemo.handle.layout.geometry.options.scrollPadding,
      sizes: [(doc.nodes[a] as { size?: unknown }).size, (doc.nodes[b] as { size?: unknown }).size],
    };
  }, { a: pane1, b: pane2 });
  expect(after.flowAxis).toBe("x");
  expect(after.children).toEqual([pane1, pane2]);
  // Both implicit/default widths are materialized on the panes, and the fresh
  // horizontal pipe keeps the original root slot width. Its inherited
  // maxLength 100% now caps children to its inner content length (slot width
  // minus scroll padding), so the panes stay 8px inside that slot.
  expect(typeof after.sizes[0]).toBe("number");
  expect(typeof after.sizes[1]).toBe("number");
  expect(after.pipeWidth).toBeCloseTo(before.a, 0);
  expect(after.aWidth).toBeCloseTo(before.a - after.scrollPadding * 2, 0);
  expect(after.bWidth).toBeCloseTo(before.b - after.scrollPadding * 2, 0);
});

test("combining panes remembers the target width; Ungroup restores it", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  await page.waitForTimeout(200);
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [pane1, pane2] = ids as [string, string];

  // Give pane1 a distinct numeric width via keyboard resize.
  const pane1El = page.locator(`.nl-pane[data-pane-id="${pane1}"]`);
  const header1 = (await pane1El.locator(".nl-pane-header").boundingBox())!;
  await page.mouse.click(header1.x + 30, header1.y + header1.height / 2);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("Alt+Minus");
  await page.waitForTimeout(240);
  const before = await page.evaluate((id) => {
    const doc = window.__niriDemo.doc();
    const pane = doc.nodes[id] as { size?: unknown };
    const rect = (document.querySelector(`.nl-pane[data-pane-id="${id}"]`) as HTMLElement).getBoundingClientRect();
    return { size: pane.size ?? null, width: rect.width };
  }, pane1);
  expect(typeof before.size).toBe("number");

  // Drag pane2 into pane1's inner bottom wedge → new vertical pipe.
  const header2 = (await page.locator(`.nl-pane[data-pane-id="${pane2}"] .nl-pane-header`).boundingBox())!;
  const target = (await pane1El.boundingBox())!;
  await page.mouse.move(header2.x + 30, header2.y + header2.height / 2);
  await page.mouse.down();
  await page.mouse.move(header2.x + 46, header2.y + header2.height / 2 + 6, { steps: 3 });
  await page.mouse.move(target.x + target.width / 2, target.y + target.height * 0.78, { steps: 12 });
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveAttribute("data-zone", "inner");
  await page.mouse.up();
  await page.waitForTimeout(250);
  const grouped = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const pipe = doc.nodes[root.children[0]!] as { id: string; flowAxis: string; size?: unknown; children: string[] };
    const w = (document.querySelector(`.nl-pipe[data-node-id="${pipe.id}"]`) as HTMLElement).getBoundingClientRect().width;
    return { pipeId: pipe.id, flowAxis: pipe.flowAxis, size: pipe.size ?? null, width: w };
  });
  expect(grouped.flowAxis).toBe("y");
  expect(grouped.size).toBe(before.size);
  expect(grouped.width).toBeCloseTo(before.width, 0);

  // Ungroup from its settings: promoted children get the remembered width.
  const pipeEl = page.locator(`.nl-pipe[data-node-id="${grouped.pipeId}"]`);
  await pipeEl.locator(":scope > .nl-pipe-strip .nl-pipe-strip-label").click();
  await page.locator('.nl-pipe.is-settings-open .nl-pipe-settings [data-settings-action="dissolve"]').click();
  await page.waitForTimeout(250);
  const ungrouped = await page.evaluate((ids) => {
    const doc = window.__niriDemo.doc();
    const [a, b] = ids as [string, string];
    const root = doc.nodes.root as { children: string[] };
    const sizes = [a, b].map((id) => (doc.nodes[id] as { size?: unknown }).size ?? null);
    const widths = [a, b].map((id) =>
      (document.querySelector(`.nl-pane[data-pane-id="${id}"]`) as HTMLElement).getBoundingClientRect().width,
    );
    return { rootChildren: root.children, sizes, widths };
  }, [pane1, pane2]);
  expect(ungrouped.rootChildren).toEqual([pane1, pane2]);
  expect(ungrouped.sizes).toEqual([before.size, before.size]);
  expect(ungrouped.widths[0]).toBeCloseTo(before.width, 0);
  expect(ungrouped.widths[1]).toBeCloseTo(before.width, 0);
});

test("dragging in the root uses edge insertion line without a full-body drop wash", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(120);
  const rootAdd = page.locator('.nl-pipe[data-node-id="root"] > .nl-pipe-strip .nl-pipe-strip-add');
  await rootAdd.click();
  await rootAdd.click();
  const ids = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    return (doc.nodes.root as { children: string[] }).children;
  });
  const [first, second] = ids as [string, string];
  const header = (await page.locator(`.nl-pane[data-pane-id="${second}"] .nl-pane-header`).boundingBox())!;
  const target = (await page.locator(`.nl-pane[data-pane-id="${first}"]`).boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  await page.mouse.move(target.x + target.width - 24, target.y + target.height * 0.5, { steps: 10 });
  const probe = await page.evaluate(() => {
    const root = document.querySelector('.nl-pipe[data-node-id="root"]') as HTMLElement;
    const body = root.querySelector(":scope > .nl-pipe-body") as HTMLElement;
    const strip = root.querySelector(":scope > .nl-pipe-strip") as HTMLElement;
    const br = body.getBoundingClientRect();
    const sr = strip.getBoundingClientRect();
    return {
      rootBg: getComputedStyle(root).backgroundColor,
      bodyBg: getComputedStyle(body).backgroundColor,
      gap: sr.top - br.bottom,
    };
  });
  expect(probe.rootBg).toBe("rgba(0, 0, 0, 0)");
  // No translucent body rectangle; target semantics stay in DOM + edge line.
  expect(probe.bodyBg).toBe("rgba(0, 0, 0, 0)");
  expect(probe.gap).toBeGreaterThanOrEqual(-1);
  const dropState = await page.evaluate(() => {
    const root = document.querySelector('.nl-pipe[data-node-id="root"]') as HTMLElement;
    const indicator = document.querySelector(".nl-drop-indicator") as HTMLElement | null;
    return {
      rootTarget: root.classList.contains("is-drop-target"),
      targetKind: root.dataset.dropTargetKind ?? null,
      indicatorKind: indicator?.dataset.dropKind ?? null,
      indicatorPipe: indicator?.dataset.dropPipeId ?? null,
    };
  });
  expect(dropState.rootTarget).toBe(true);
  expect(dropState.targetKind).toBe("move");
  expect(dropState.indicatorKind).toBe("pane-move");
  expect(dropState.indicatorPipe).toBe("root");
  await page.mouse.up();
  await expect(page.locator(".nl-pipe.is-drop-target")).toHaveCount(0);
});

test("Shift + X wedge hoists into the nearest matching-axis ancestor pipe", async ({ page }) => {
  await open(page);
  const header = (await page.locator('.nl-pane[data-pane-id="source"] .nl-pane-header').boundingBox())!;
  const target = (await page.locator('.nl-pane[data-pane-id="symbols"]').boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  await page.keyboard.down("Shift");
  await page.mouse.move(target.x + target.width * 0.25, target.y + target.height * 0.5, { steps: 12 });
  // Hoist is a move/reorder into an ancestor pipe: use its edge insertion line.
  await expect(page.locator(".nl-drop-indicator.is-pane-zone")).toHaveCount(0);
  await expect(page.locator('.nl-drop-indicator[data-axis="x"]')).toHaveCount(1);
  await expect(page.locator(".nl-drop-hint")).toHaveCount(0);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await expect.poll(() => page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    return {
      rootFirst: root.children[0],
      rootFirstKind: doc.nodes[root.children[0]!]?.kind,
      graphChildren: [...(doc.nodes["pipe-graph"] as { children: string[] }).children],
      sourceChildren: [...(doc.nodes["pipe-source"] as { children: string[] }).children],
    };
  })).toEqual({
    rootFirst: "source",
    rootFirstKind: "pane",
    graphChildren: ["graph", "symbols"],
    sourceChildren: ["diagnostics", "imports"],
  });
});


test("new empty-layout shell is a direct root pane with 100cqmin height and corner-resizable cross axis", async ({
  page,
}) => {
  await open(page);
  await clearLayout(page);
  await page.waitForTimeout(140);
  const layout = (await page.locator("#layout").boundingBox())!;
  await page.mouse.click(layout.x + layout.width * 0.45, layout.y + layout.height * 0.4);
  const shellPane = page.locator(".nl-pane[data-pane-id^='shell-']").last();
  await expect(shellPane).toBeVisible();
  await page.waitForTimeout(380);
  const before = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const paneId = root.children[0]!;
    const pane = doc.nodes[paneId];
    const box = window.__niriDemo.handle.layout.geometry.byId.get(paneId)!;
    const rootBox = window.__niriDemo.handle.layout.geometry.byId.get("root")!;
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId)!;
    const activeIds: string[] = [];
    const walk = (id: string): void => {
      activeIds.push(id);
      const node = doc.nodes[id];
      if (node?.kind === "pipe") for (const child of node.children) walk(child);
    };
    walk(layer.rootId);
    return {
      rootChildren: [...root.children],
      paneId,
      paneKind: pane?.kind,
      paneCount: activeIds.filter((id) => doc.nodes[id]?.kind === "pane").length,
      pipeCount: activeIds.filter((id) => doc.nodes[id]?.kind === "pipe").length,
      paneWidth: box.width,
      paneHeight: box.height,
      rootInnerWidth: rootBox.inner.width,
      rootInnerHeight: rootBox.inner.height,
      crossSize: (pane as { crossSize?: unknown } | undefined)?.crossSize ?? null,
    };
  });
  expect(before.rootChildren).toHaveLength(1);
  expect(before.paneKind).toBe("pane");
  expect(before.paneCount).toBe(1);
  expect(before.pipeCount).toBe(1); // root only — no wrapper pipe
  expect(before.crossSize).toBeNull(); // default 100cqmin, not materialized
  // Landscape root: 100cqmin of the visible inner box equals full height.
  expect(before.paneHeight).toBeCloseTo(before.rootInnerHeight, 0);
  // Unsized x child keeps niri's ~half-width default column.
  expect(before.paneWidth).toBeLessThan(before.rootInnerWidth * 0.55);
  expect(before.paneWidth).toBeGreaterThan(before.rootInnerWidth * 0.45);

  // Drag the top-right corner downward: cross-axis height shrinks and commits
  // one resize-nodes undo step without a nested pipe.
  const paneBox = (await shellPane.boundingBox())!;
  const cornerX = paneBox.x + paneBox.width - 4;
  const cornerY = paneBox.y + 4;
  await page.mouse.move(cornerX, cornerY);
  await expect(page.locator(".nl-root")).toHaveAttribute("data-corner-cursor", "nesw");
  await page.mouse.down();
  await page.mouse.move(cornerX, cornerY + 150, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const resized = await page.evaluate((paneId) => {
    const doc = window.__niriDemo.doc();
    const pane = doc.nodes[paneId] as { crossSize?: unknown };
    const box = window.__niriDemo.handle.layout.geometry.byId.get(paneId)!;
    return { crossSize: pane.crossSize, height: box.height };
  }, before.paneId);
  expect(typeof resized.crossSize).toBe("number");
  expect(resized.height).toBeLessThan(before.paneHeight - 80);
  expect(
    await page.evaluate(() => {
      const doc = window.__niriDemo.doc();
      const layer = doc.layers.find((item) => item.id === doc.activeLayerId)!;
      let pipes = 0;
      const walk = (id: string): void => {
        const node = doc.nodes[id];
        if (node?.kind === "pipe") {
          pipes += 1;
          for (const child of node.children) walk(child);
        }
      };
      walk(layer.rootId);
      return pipes;
    }),
  ).toBe(1);

  // Dragging the pane onto the root blank area never wraps it into a pipe.
  const header = (await shellPane.locator(".nl-pane-header").boundingBox())!;
  const rootBody = (await page.locator(".nl-pipe[data-node-id='root'] > .nl-pipe-body").boundingBox())!;
  await page.mouse.move(header.x + 40, header.y + header.height / 2);
  await page.mouse.down();
  await page.mouse.move(header.x + 56, header.y + header.height / 2 + 6, { steps: 3 });
  await page.mouse.move(rootBody.x + rootBody.width - 30, rootBody.y + rootBody.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(260);
  const after = await page.evaluate(() => {
    const doc = window.__niriDemo.doc();
    const root = doc.nodes.root as { children: string[] };
    const pane = doc.nodes[root.children[0]!] as { kind: string; crossSize?: unknown };
    const layer = doc.layers.find((item) => item.id === doc.activeLayerId)!;
    let pipes = 0;
    const walk = (id: string): void => {
      const node = doc.nodes[id];
      if (node?.kind === "pipe") {
        pipes += 1;
        for (const child of node.children) walk(child);
      }
    };
    walk(layer.rootId);
    return {
      rootChildren: [...root.children],
      kind: pane.kind,
      crossSize: pane.crossSize,
      pipeCount: pipes,
    };
  });
  expect(after.rootChildren).toEqual(before.rootChildren);
  expect(after.kind).toBe("pane");
  expect(after.pipeCount).toBe(1);
  expect(after.crossSize).toBe(resized.crossSize);
});


test("NO PANES hint reflects the live add-tab shortcut binding and clearing", async ({ page }) => {
  await open(page);
  await clearLayout(page);
  const hint = page.locator("#empty-hint");
  const body = hint.locator("p");
  await expect(hint).toBeVisible();
  await expect(body).toContainText("Alt+T");

  // Rebind "Pane +" (add-pane / new tab) through the Keys panel.
  await page.keyboard.press("Alt+/");
  const sheet = page.locator('.nl-pipe-settings [data-settings-panel="keys"]');
  await expect(sheet).toBeVisible();
  await page.locator("#shortcuts-search").fill("Pane +");
  await sheet.locator('[data-shortcut-record="add-pane"]').click();
  await page.keyboard.press("Control+Alt+n");
  await expect(sheet.locator('[data-shortcut-record="add-pane"]')).toHaveText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);
  await page.keyboard.press("Escape");
  await expect(hint).toBeVisible();
  await expect(body).toContainText(/Ctrl\+Alt\+N|⌘\+⌥\+N/);

  // Clearing the binding falls back to the no-shortcut sentence.
  await page.keyboard.press("Alt+/");
  await expect(sheet).toBeVisible();
  await page.locator("#shortcuts-search").fill("Pane +");
  await sheet.locator('.shortcut-row[data-shortcut-id="add-pane"] .shortcut-clear').click();
  await page.keyboard.press("Escape");
  await expect(hint).toBeVisible();
  await expect(body).toHaveText("Click anywhere to add a pane.");
});
