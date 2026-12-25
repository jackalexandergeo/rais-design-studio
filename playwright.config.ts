import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  retries: process.env.CI ? 2 : 0, // CI renders in software at under 1 fps: a retry tells a timing fluke from a fault
  timeout: 300_000,
  expect: { timeout: 30_000 },
  use: { baseURL: "http://localhost:4173", acceptDownloads: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1920, height: 1080 } } },
    ...[["mobile", 390, 844], ["tablet", 820, 1180], ["laptop", 1366, 768]].map(([name, width, height]) => ({
      name: String(name), testMatch: /layout\.spec\.ts/, use: { viewport: { width: Number(width), height: Number(height) } },
    })),
  ],
  webServer: {
    command: "python3 -m http.server 4173 --directory apps/web/out",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
});
