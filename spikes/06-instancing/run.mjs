// Runs a spike page's bench in Chromium and prints window.benchResult as JSON. Not library code.
//   node spikes/06-instancing/run.mjs webgl.html [--headed] [--swiftshader] ["?query"]
// Serves the spike folder from disk and maps jsDelivr's p5 to node_modules: no network needed.
// Default: Chromium on the real GPU (ANGLE on Metal). --swiftshader: software GL, like CI.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../..");
const require = createRequire(join(root, "packages/riso-strands/package.json"));
const { chromium } = require("@playwright/test");

const args = process.argv.slice(2);
const page = args.find((a) => a.endsWith(".html")) || "webgl.html";
const query = args.find((a) => a.startsWith("?")) || "";
const headed = args.includes("--headed");
const soft = args.includes("--swiftshader");
const p5dir = join(root, "node_modules/p5/lib");
const types = { ".js": "text/javascript", ".html": "text/html", ".json": "application/json" };

const browser = await chromium.launch({
  headless: !headed,
  args: soft
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu"],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.route("**/*", async (route) => {
  const url = new URL(route.request().url());
  let file;
  if (url.hostname === "cdn.jsdelivr.net" && url.pathname.startsWith("/npm/p5@2.4.0/lib/"))
    file = join(p5dir, url.pathname.split("/lib/")[1]);
  else if (url.hostname === "localhost") file = join(here, url.pathname);
  else return route.abort();
  try {
    const body = await readFile(file);
    await route.fulfill({ body, contentType: types[extname(file)] || "application/octet-stream" });
  } catch {
    await route.fulfill({ status: 404, body: "" });
  }
});
const tab = await ctx.newPage();
tab.on("console", (m) => console.error(`[console.${m.type()}] ${m.text()}`));
tab.on("pageerror", (e) => console.error(`[pageerror] ${e.message}`));
// --probe: load without the bench, wait 8 s, print the page's log and what `window.probe()` returns.
if (args.includes("--probe")) {
  await tab.goto(`http://localhost/${page}${query}`);
  await tab.waitForTimeout(8000);
  console.log(await tab.evaluate(() => document.getElementById("log")?.textContent));
  console.log(JSON.stringify(await tab.evaluate(() => window.probe?.()), null, 2));
  await tab.screenshot({ path: join(here, `${page}.png`) });
  await browser.close();
  process.exit(0);
}
await tab.goto(`http://localhost/${page}${query}#bench`);
const result = await tab.waitForFunction(() => window.benchResult, null, { timeout: 600000, polling: 500 });
console.log(JSON.stringify(await result.jsonValue(), null, 2));
if (args.includes("--shot")) await tab.screenshot({ path: join(here, `${page}.png`) });
// --crop: a 1:1 crop (480×300 from the middle) of the print and of drum 0's master, for a look up close.
if (args.includes("--crop")) {
  const { writeFile } = await import("node:fs/promises");
  for (const show of ["print", 0]) {
    const url = await tab.evaluate(async (show) => {
      const { p, press } = window.spike;
      p.noLoop();
      press.view.show = show;
      await p.redraw();
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 300;
      c.getContext("2d").drawImage(p.canvas, p.width / 2 - 240, p.height / 2 - 150, 480, 300, 0, 0, 480, 300);
      return c.toDataURL("image/png");
    }, show);
    await writeFile(join(here, `crop-${page.replace(".html", "")}-${show}.png`), Buffer.from(url.split(",")[1], "base64"));
  }
}
await browser.close();
