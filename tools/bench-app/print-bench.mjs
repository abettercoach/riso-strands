// The print on its own, on this machine's GPU: an app's played session held at one moment, then
// each variant's print (switches of the artwork, one difference each) timed by playing its GL calls
// again (phone-record.page.js __printBench). Needs the recorder serving the app (phone-record.mjs).
//
//   node tools/bench-app/print-bench.mjs --port=8105 [--at=17] [--query=deck=made] [--K=40] [--N=5]
//     [--rounds=8] [--only=V0,V2] [--sources=<dir>] [--out=<file.json>]
//   node tools/bench-app/print-bench.mjs --port=8105 --profile [--frames=300] [--base=V0] [--out=<file.json>]
//
// --profile: a CPU profile of frames as when a card moved (the artwork drawn and printed), per
// variant (V0 no runs, V1 per pixel, V2 by run), and each function's own time, V2 against V1.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const opt = Object.fromEntries(process.argv.slice(2).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
const pw = createRequire(path.join(process.cwd(), "package.json"))("@playwright/test");

/** Each one difference from the print by run (V2), as the artwork's switches. */
const VARIANTS = [
  { name: "V0", what: "no runs (fresh.5's print)", set: { _runs: false } },
  { name: "V1", what: "per pixel (rf-h)", set: { _printDraws: false } },
  { name: "V2", what: "by run (rf-i)", set: {} },
  { name: "V3", what: "V2, every run with the press's rows", set: { _printProbe: "pressRows" } },
  { name: "V4", what: "V2, every run with the press's table brick", set: { _printProbe: "pressTable" } },
  { name: "V5", what: "V2's program, one full-screen draw (run 0), no depth step", set: { _printProbe: "one" } },
  { name: "V6", what: "V2 without the clip", set: { _printClip: false } },
  { name: "V7", what: "the depth step alone", set: { _printProbe: "depthOnly" } },
  { name: "V2c", what: "V2's calls without its draws", set: {}, filter: "noDraws" },
  { name: "V2u", what: "V2's calls without its uploads", set: {}, filter: "noUploads" },
];

const browser = await pw.chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 393, height: 695 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("page error:", String(e).slice(0, 300)));
const at = Number(opt.at ?? 17);
const url = `http://localhost:${opt.port ?? 8105}/?engine=beta&script=drag&canvas=set&appruns=1&hold=${at}&holdfor=3600${opt.query ? `&${opt.query}` : ""}`;
await page.goto(url);
// Held: the recorder's button says so.
for (let i = 0; ; i++) {
  await page.waitForTimeout(500);
  const label = await page.evaluate(() => [...document.querySelectorAll("button")].map((b) => b.textContent).join(" | ")).catch(() => "");
  if (/Held at/.test(label)) break;
  if (i > 400) throw new Error(`never held: ${label}`);
}
await page.waitForTimeout(1500);

const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
const mean = (/** @type {number[]} */ v) => v.reduce((a, b) => a + b, 0) / v.length;
/** Mean and 95% half-width (t, small n). */
const stat = (/** @type {number[]} */ v) => {
  const m = mean(v);
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1));
  const t = [12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.2, 2.18, 2.16, 2.14, 2.13][v.length - 2] ?? 2.0;
  return { m, ci: (t * sd) / Math.sqrt(v.length) };
};

if (opt.switches) {
  // Each probe's switch, on and off (and on again): whether it flips, the print's bytes against
  // on, the engine's prints a frame, the plate engine's GL calls against on's, the 3D table bound.
  const res = await page.evaluate(async (NAMES) => {
    const R = globalThis.__phoneRecord;
    const art = R.art;
    const press = art.press;
    const gl = art.p.drawingContext;
    const engine = press.plateEngine();
    const settle = async () => {
      for (let i = 0; i < 30; i++) {
        art.moved();
        art.draw();
        press.lastKey = "";
        press.print();
        await new Promise((ok) => setTimeout(ok, 15));
      }
    };
    const look = async () => {
      await settle();
      const b0 = engine.stats.byRun;
      art.moved();
      art.draw();
      press.lastKey = "";
      const calls = R.glCalls(gl, engine, () => press.print());
      const prints = engine.stats.byRun - b0;
      const w = Math.floor(press.cache.width * press.cache.density);
      const h = Math.floor(press.cache.height * press.cache.density);
      const px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, press.cache.framebuffer);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const names = calls.map(([n]) => n).join(",");
      const t3 = calls.filter(([n, a]) => n === "bindTexture" && a[0] === gl.TEXTURE_3D && a[1]).map(([, a]) => a[1]);
      return { px, prints, names, t3, n: calls.length, draws: calls.filter(([n]) => n === "drawArrays").length };
    };
    const diff = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
      let d = 0;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
      return d;
    };
    // Bytes off by more than 1, and the most.
    const far = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
      let d = 0;
      let m = 0;
      for (let i = 0; i < a.length; i++) {
        const e = Math.abs(a[i] - b[i]);
        if (e > 1) d++;
        if (e > m) m = e;
      }
      return [d, m];
    };
    const colours = (/** @type {Uint8Array} */ a) => {
      const s = new Set();
      for (let i = 0; i < a.length && s.size < 9; i += 4) s.add((a[i] << 16) | (a[i + 1] << 8) | a[i + 2]);
      return s.size;
    };
    const out = [];
    for (const [name, runs] of NAMES ?? [["_printTwice", true], ["_printTwice", false], ["_printFlat", true], ["_printTableTex", true], ["_printTableMath", true], ["_printPinFetch", true], ["_printRunsProgram", true]]) {
      const was = art[name];
      art._runs = runs;
      art.changed();
      art[name] = true;
      const on = await look();
      art[name] = false;
      const off = await look();
      art[name] = true;
      const again = await look();
      art[name] = was;
      out.push({
        name: `${name}${runs ? "" : " (runs off)"}`,
        bytesOffVsOn: diff(on.px, off.px),
        bytesOnVsOn: diff(on.px, again.px),
        farOffVsOn: far(on.px, off.px),
        bands: engine.stats.bands,
        printsOn: on.prints,
        printsOff: off.prints,
        drawsOn: on.draws,
        drawsOff: off.draws,
        sameCalls: on.names === off.names,
        callsOn: on.n,
        callsOff: off.n,
        same3D: on.t3.length === off.t3.length && on.t3.every((t, i) => t === off.t3[i]),
        coloursOff: colours(off.px),
      });
    }
    art._runs = true;
    art.changed();
    return out;
  }, opt.names ? opt.names.split(",").map((n) => [n, true]) : null);
  for (const r of res) console.log(JSON.stringify(r));
  await browser.close();
  process.exit(0);
}
if (opt.getters) {
  // Each state read the print makes, timed just after the artwork is drawn (what the GPU process
  // still has to take in is waited for if the read goes to it) and again straight after.
  const res = await page.evaluate(() => {
    const art = globalThis.__phoneRecord.art;
    const clock = globalThis.__phoneRecord.now;
    const gl = art.p.drawingContext;
    const names = ["CURRENT_PROGRAM", "DRAW_FRAMEBUFFER_BINDING", "VIEWPORT", "VERTEX_ARRAY_BINDING", "ARRAY_BUFFER_BINDING", "UNIFORM_BUFFER_BINDING", "COLOR_WRITEMASK", "UNPACK_ALIGNMENT", "UNPACK_FLIP_Y_WEBGL", "TEXTURE_BINDING_2D", "TEXTURE_BINDING_3D", "SAMPLER_BINDING", "ACTIVE_TEXTURE", "DEPTH_WRITEMASK", "DEPTH_FUNC"];
    const out = {};
    const px = new Uint8Array(4);
    for (const n of [...names, "isEnabled(DEPTH_TEST)", "getIndexedParameter(UNIFORM_BUFFER_BINDING, 0)"]) {
      const read = n.startsWith("isEnabled") ? () => gl.isEnabled(gl.DEPTH_TEST) : n.startsWith("getIndexed") ? () => gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 0) : () => gl.getParameter(gl[n]);
      let after = 0;
      let again = 0;
      for (let i = 0; i < 30; i++) {
        art.moved();
        art.draw();
        const t0 = clock();
        read();
        const t1 = clock();
        read();
        const t2 = clock();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        after += t1 - t0;
        again += t2 - t1;
      }
      out[n] = [Math.round((after / 30) * 1000), Math.round((again / 30) * 1000)];
    }
    return out;
  });
  console.log("µs a read: just after the artwork's draw, then straight after");
  for (const [k, [a, b]] of Object.entries(res)) console.log(`  ${String(a).padStart(5)} ${String(b).padStart(5)}  ${k}`);
  await browser.close();
  process.exit(0);
}
if (opt.inspect) {
  // What the held scene's runs ask for, and what the print gets (the frame's runs).
  const info = await page.evaluate(() => {
    const art = globalThis.__phoneRecord.art;
    const runs = art.buildFrame().runs;
    const brief = (/** @type {any} */ o) =>
      o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "object" && v ? (Array.isArray(v) ? `[${v.length}]` : "{…}") : v]));
    return {
      placed: art.placed.length,
      asked: art.placed.filter((/** @type {any} */ p) => p.run).map((/** @type {any} */ p) => brief(p.run)),
      runs: runs.map((/** @type {any} */ r) => brief(r)),
    };
  });
  console.log(JSON.stringify(info, null, 1));
  // That the press's rows probe changes the print: its target's bytes with and without it.
  const differ = await page.evaluate(async () => {
    const art = globalThis.__phoneRecord.art;
    const press = art.press;
    const gl = art.p.drawingContext;
    const shot = async (/** @type {boolean} */ own) => {
      art._printOwnRows = own;
      for (let i = 0; i < 20; i++) {
        art.moved();
        art.draw();
        press.lastKey = "";
        press.print();
        await new Promise((ok) => setTimeout(ok, 15));
      }
      const w = Math.floor(press.cache.width * press.cache.density);
      const h = Math.floor(press.cache.height * press.cache.density);
      const px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, press.cache.framebuffer);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return px;
    };
    const a = await shot(true);
    const b = await shot(false);
    const a2 = await shot(true);
    art._printOwnRows = true;
    let d = 0;
    let same = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) d++;
      if (a[i] !== a2[i]) same++;
    }
    return { bytes: a.length, ownVsPress: d, ownVsOwn: same };
  });
  console.log("print bytes, own rows against the press's:", JSON.stringify(differ));
  await browser.close();
  process.exit(0);
}
if (opt.profile) {
  const frames = Number(opt.frames ?? 300);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  /** @type {Record<string, any>} */
  const res = {};
  for (const v of VARIANTS.slice(0, 3)) {
    await page.evaluate((vv) => globalThis.__printFrames(vv, 30), v);
    await cdp.send("Profiler.start");
    const ms = await page.evaluate(([vv, n]) => globalThis.__printFrames(vv, n), [v, frames]);
    const { profile } = await cdp.send("Profiler.stop");
    // Each function's own time a frame: its samples' share of the profile's time.
    const byId = new Map(profile.nodes.map((/** @type {any} */ n) => [n.id, n]));
    const hits = new Map();
    for (const s of profile.samples) hits.set(s, (hits.get(s) ?? 0) + 1);
    const span = (profile.endTime - profile.startTime) / 1000;
    /** @type {Record<string, number>} */
    const self = {};
    for (const [id, h] of hits) {
      const cf = byId.get(id).callFrame;
      const key = `${cf.functionName || "(anonymous)"} ${cf.url.split("/").pop()}:${cf.lineNumber + 1}`;
      self[key] = (self[key] ?? 0) + (h / profile.samples.length) * span;
    }
    for (const k of Object.keys(self)) self[k] /= frames;
    res[v.name] = { frameMs: ms, self };
    console.log(`${v.name} ${v.what}: ${r3(ms)} ms a frame (artwork drawn, printed, GPU waited for)`);
  }
  const base = opt.base ?? "V1";
  const keys = new Set([...Object.keys(res[base].self), ...Object.keys(res.V2.self)]);
  const diff = [...keys].map((k) => [k, (res.V2.self[k] ?? 0) - (res[base].self[k] ?? 0), res.V2.self[k] ?? 0]).sort((a, b) => Math.abs(+b[1]) - Math.abs(+a[1]));
  console.log(`own time a frame, ms: V2 − ${base} (V2)`);
  for (const [k, d, v2] of diff.slice(0, 30)) console.log(`  ${r3(+d) >= 0 ? "+" : ""}${r3(+d)} (${r3(+v2)})  ${k}`);
  if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(res));
  await browser.close();
  process.exit(0);
}

const only = opt.only ? opt.only.split(",") : null;
if (opt.serial) {
  const variants = VARIANTS.filter((v) => (only ? only.includes(v.name) : ["V0", "V1", "V2", "V6"].includes(v.name)) && !v.filter);
  const res = await page.evaluate((o) => globalThis.__printSerial(o), { variants, N: Number(opt.N ?? 20), rounds: Number(opt.rounds ?? 8) });
  console.log(`${res.version}, held at ${at} s, frames as the held measure: ${res.N} a block, ${res.rounds} rounds; ms, against ${variants[0].name} (95%)`);
  const parts = Object.keys(res.out[variants[0].name]);
  const ref = res.out[variants[0].name];
  console.log(`      ${parts.map((k) => k.padStart(19)).join("")}`);
  for (const v of variants) {
    const o = res.out[v.name];
    const cells = parts.map((k) => {
      if (v === variants[0]) return `${r3(stat(o[k]).m).toFixed(3)}`.padStart(19);
      // Round by round: block means next to each other in time.
      const B = (/** @type {number[]} */ x) => Array.from({ length: res.rounds }, (_, i) => mean(x.slice(i * res.N, (i + 1) * res.N)));
      const d = stat(B(o[k]).map((b, i) => b - B(ref[k])[i]));
      return `${d.m >= 0 ? "+" : ""}${r3(d.m).toFixed(3)}±${r3(d.ci).toFixed(3)}`.padStart(19);
    });
    console.log(`${v.name.padEnd(6)}${cells.join("")}  ${v.what}`);
  }
  if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(res));
  await browser.close();
  process.exit(0);
}
const variants = VARIANTS.filter((v) => !only || only.includes(v.name));
const res = await page.evaluate((o) => globalThis.__printBench(o), {
  variants,
  K: Number(opt.K ?? 40),
  N: Number(opt.N ?? 5),
  rounds: Number(opt.rounds ?? 8),
  sources: !!opt.sources,
});
console.log(`${res.version}, held at ${at} s${opt.query ? ` (${opt.query})` : ""}, print ${res.size.join(" × ")}, ${res.runs} runs; ${res.K} prints a sample, ${res.N} samples a block, ${res.rounds} rounds`);
const ref = res.out[variants[0].name];
for (const v of variants) {
  const o = res.out[v.name];
  const s = stat(o.samples);
  // Against the first variant, round by round (the blocks next to each other in time).
  const d = stat(o.blocks.map((/** @type {number} */ b, /** @type {number} */ i) => b - ref.blocks[i]));
  const draws = o.calls?.drawArrays ?? 0;
  const uploads = Object.entries(o.calls ?? {}).filter(([n]) => /^(bufferData|bufferSubData|texImage|texSubImage)/.test(n)).reduce((a, [, c]) => a + Number(c), 0);
  console.log(
    `${v.name.padEnd(4)} ${r3(s.m).toFixed(3)} ± ${r3(s.ci).toFixed(3)} ms  ${v === variants[0] ? "".padEnd(24) : `${d.m >= 0 ? "+" : ""}${r3(d.m).toFixed(3)} ± ${r3(d.ci).toFixed(3)} (${d.m >= 0 ? "+" : ""}${r2((100 * d.m) / stat(ref.blocks).m)}%)`.padEnd(24)}  issue ${r3(mean(o.issue)).toFixed(3)}  ${draws} draws, ${uploads} uploads, ${o.played} calls${o.byRun ? ", by run" : ""}  ${v.what}`,
  );
}
if (opt.sources) {
  fs.mkdirSync(opt.sources, { recursive: true });
  for (const v of variants)
    (res.out[v.name].sources ?? []).forEach((/** @type {any} */ s, /** @type {number} */ i) => {
      if (!s) return;
      fs.writeFileSync(path.join(opt.sources, `${v.name}-${i}.frag`), s.glsl);
      if (s.angle) fs.writeFileSync(path.join(opt.sources, `${v.name}-${i}.metal`), s.angle);
    });
}
if (opt.out) {
  for (const v of variants) delete res.out[v.name].sources;
  fs.writeFileSync(opt.out, JSON.stringify(res));
}
await browser.close();
process.exit(0);
