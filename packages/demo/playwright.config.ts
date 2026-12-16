import { defineConfig, devices } from "@playwright/test";
import { resolveChromiumExecutable } from "./chromium.ts";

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
