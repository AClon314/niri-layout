import { existsSync } from "node:fs";
import { expect, test } from "bun:test";

import {
  captureShot,
  waitFor,
  waitForScreen,
} from "./helpers.ts";
import {
  cleanupFresh,
  createFreshFixture,
  freshBin,
  freshWarnings,
  launchFresh,
  waitForFreshDemo,
} from "./freshHarness.ts";

const freshUnavailable = freshBin === null;
if (freshUnavailable) {
  console.warn(
    "[e2e:fresh] Skipping real Fresh PTY tests: no `fresh` binary found (set FRESH_BIN or install fresh).",
  );
}

test.skipIf(freshUnavailable)(
  "real Fresh 0.5.13 renders the niri-layout buffer and handles mouse interactions",
  { timeout: 60_000 },
  async () => {
    const fixture = createFreshFixture();
    const app = await launchFresh(fixture);
    try {
      await app.getByText("Scenario: code-graph").first().expect({ timeout: 20_000 });
      await app.getByText("graph · call graph").first().expect({ timeout: 10_000 });
      await app.getByText("code · resolver.ts").first().expect({ timeout: 10_000 });
      await captureShot(app, "10-fresh-main.png");

      // [Settings] opens the embedded settings panel inside the Fresh buffer.
      await app.getByText("[Settings]").click();
      await app.getByText("⚙ niri · Settings").first().expect({ timeout: 5000 });
      await captureShot(app, "11-fresh-settings.png");

      await app.getByText("[layers]").click();
      await waitForScreen(app, (screen) => screen.includes("+ Stack"));
      await app.getByText("[preferences]").click();
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge"));

      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("⚙ niri · Settings"), {
        message: "Fresh settings closed with Escape",
      });

      // [Layers] opens the Global Layers HUD; expand a layer in the lazy tree.
      await app.getByText("[Layers]").click();
      await waitForScreen(app, (screen) => screen.includes("Global Layers (6)"), {
        message: "Fresh Global Layers HUD",
      });
      const triangles = await app.getByText("▸").locations();
      expect(triangles.length).toBeGreaterThan(0);
      const triangle = triangles[0]!;
      await app.mouse.click(triangle.start.column, triangle.start.row);
      await waitFor(async () => (await app.getByText("▾").locations()).length > 0);
      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("Global Layers"), {
        message: "Fresh Layers HUD closed",
      });

      // [+Pane] inserts a new JS shell pane.
      await app.getByText("[+Pane]").click();
      await waitForScreen(app, (screen) => screen.includes("js shell"), {
        message: "new shell pane inserted",
      });

      // [Theme] cycles the theme tokens (background style changes).
      const beforeTheme = await app.cells(0, 2, 1, 1);
      await app.getByText("[Theme]").click();
      await waitFor(
        async () => {
          const afterTheme = await app.cells(0, 2, 1, 1);
          return (
            afterTheme[0]?.bg !== beforeTheme[0]?.bg ||
            afterTheme[0]?.fg !== beforeTheme[0]?.fg
          );
        },
        { message: "theme tokens updated" },
      );

      expect(freshWarnings(fixture)).not.toContain("Failed to parse key binding");
    } finally {
      await app.closeQuiet();
      cleanupFresh(fixture);
    }
    expect(existsSync(fixture.root)).toBe(false);
  },
);

test.skipIf(freshUnavailable)(
  "keyboard navigation works inside the Fresh custom mode",
  { timeout: 60_000 },
  async () => {
    const fixture = createFreshFixture();
    const app = await launchFresh(fixture);
    try {
      await waitForFreshDemo(app);

      // Alt+S opens embedded settings, Tab cycles tabs, Esc closes.
      await app.press("Alt+s");
      await waitForScreen(app, (screen) => screen.includes("⚙ niri · Settings"), {
        message: "Alt+S settings",
      });
      await app.press("Tab");
      await waitForScreen(app, (screen) => screen.includes("+ Stack"), {
        message: "Tab -> layers settings tab",
      });
      await app.press("Tab");
      await waitForScreen(app, (screen) => screen.includes("Tabs bar edge"), {
        message: "Tab -> preferences settings tab",
      });
      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("⚙ niri · Settings"), {
        message: "Esc closes embedded settings",
      });

      // Alt+Shift+L opens the Global Layers HUD; Esc closes it.
      await app.press("Alt+Shift+L");
      await waitForScreen(app, (screen) => screen.includes("Global Layers (6)"), {
        message: "Alt+Shift+L layers HUD",
      });
      await app.press("Escape");
      await waitForScreen(app, (screen) => !screen.includes("Global Layers"), {
        message: "Esc closes layers HUD",
      });

      // Alt+V floats the active pane into a window layer.
      await app.press("Alt+v");
      await waitForScreen(app, (screen) => screen.includes("float-layer-1"), {
        message: "Alt+V float window layer",
      });

      expect(freshWarnings(fixture)).not.toContain("Failed to parse key binding");
    } finally {
      await app.closeQuiet();
      cleanupFresh(fixture);
    }
    expect(existsSync(fixture.root)).toBe(false);
  },
);
