import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PIXELFORGE_E2E_PORT ?? 3101);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  forbidOnly: Boolean(process.env.CI),
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    locale: "zh-CN",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile-webkit", use: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: {
    command: `bun run build && bun run next start --hostname 127.0.0.1 --port ${port}`,
    env: { PIXELFORGE_E2E: "1", NEXT_TELEMETRY_DISABLED: "1" },
    url: baseURL,
    timeout: 120_000,
  },
});
