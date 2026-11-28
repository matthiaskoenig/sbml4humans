import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /equationExpansion\.spec\.ts/,
  workers: 1,
  outputDir: "test-results/expansion",
  reporter: "list",
  use: {
    baseURL:
      process.env.EXPANSION_BASE_URL ??
      process.env.EXPANSION_PREVIEW_URL ??
      "http://127.0.0.1:3456",
    viewport: { width: 1600, height: 1000 },
    trace: "retain-on-failure",
    launchOptions: {
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    },
  },
});
