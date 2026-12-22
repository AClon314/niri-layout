import { defineConfig, devices } from "@playwright/test";
import { resolveChromiumExecutable } from "./chromium.ts";
import { ANDROID_CHROME_USER_AGENT } from "./e2e/testEnv.ts";

const chromiumExecutable = resolveChromiumExecutable();

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  retries: 0,
  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    trace: "off",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 900 },
        // Default tests exercise the Chromium-mobile pointer backend; desktop
        // Chrome/native-default coverage uses explicit contexts in
        // drag-backend-default.spec.ts.
        userAgent: ANDROID_CHROME_USER_AGENT,
        ...(chromiumExecutable ? { launchOptions: { executablePath: chromiumExecutable } } : {}),
      },
    },
  ],
  webServer: {
    command: "bun run preview",
    port: 4173,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
