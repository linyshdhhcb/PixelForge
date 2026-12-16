import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PIXELFORGE_E2E_PORT ?? 3101);
const baseURL = `http://127.0.0.1:${port}`;
const testHmr = process.env.PIXELFORGE_E2E_HMR === "1";

export default defineConfig({
  testDir: "./e2e",
  testMatch: testHmr ? "**/*.hmr.ts" : "**/*.e2e.ts",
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
    {
      name: "mobile-webkit",
      // Windows 下并行启动多个 WebKit 实例会让页面计时器停顿数秒。仅限此项目，保留原断言时限。
      ...(process.platform === "win32" ? { workers: 1 } : {}),
      use: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } },
    },
  ],
  webServer: {
    command: testHmr
      ? `bun run next dev --hostname 127.0.0.1 --port ${port}`
      : `bun run build && bun run next start --hostname 127.0.0.1 --port ${port}`,
    env: { PIXELFORGE_E2E: "1", NEXT_TELEMETRY_DISABLED: "1" },
    url: baseURL,
    timeout: 120_000,
  },
});
