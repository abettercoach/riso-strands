// Browser tests (ADR-0004): real Chromium. CI renders on software GL, so these check
// correctness, never speed.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "test/browser",
  reporter: process.env.CI ? "github" : "list",
  // CI's software GL draws a full frame about 20x slower than a Mac's (1.3 to 3.9 s for the big
  // glyph tests' canvases), and some runners twice as slow again: one test at a time, more time each.
  workers: process.env.CI ? 1 : undefined,
  timeout: process.env.CI ? 300_000 : 30_000,
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Tests compare type with the browser's own text. Headless Chromium on Linux hints glyphs
        // to whole pixels by default, so its text drifts from the outlines (macOS doesn't hint).
        launchOptions: { args: ["--font-render-hinting=none"] },
      },
    },
  ],
});
