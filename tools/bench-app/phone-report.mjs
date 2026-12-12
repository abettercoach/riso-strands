// Sums up a recording made with phone-record.mjs: where each frame's time went.
//   node tools/bench-app/phone-report.mjs .devdata/phone/rec-….json
import fs from "node:fs";

const q = (/** @type {number[]} */ a, /** @type {number} */ p) => {
  if (!a.length) return Number.NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const mean = (/** @type {number[]} */ a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : Number.NaN);
const f1 = (/** @type {number} */ v) => (Number.isNaN(v) ? "–" : v.toFixed(1));
const stat = (/** @type {number[]} */ a) => ({ n: a.length, mean: mean(a), median: q(a, 0.5), p90: q(a, 0.9), p99: q(a, 0.99), max: a.length ? Math.max(...a) : Number.NaN });
const line = (/** @type {string} */ name, /** @type {ReturnType<typeof stat>} */ s) =>
  `  ${name.padEnd(34)} mean ${f1(s.mean).padStart(5)}   median ${f1(s.median).padStart(5)}   p90 ${f1(s.p90).padStart(5)}   p99 ${f1(s.p99).padStart(5)}   max ${f1(s.max).padStart(6)}   (n ${s.n})`;
const share = (/** @type {number[]} */ a, /** @type {number} */ over) => (a.length ? `${((100 * a.filter((v) => v > over).length) / a.length).toFixed(1)}%` : "–");

/** @param {any} rec */
export function report(rec) {
  const F = rec.frames.map((/** @type {number[]} */ f) => {
    const [t, whole, art, print, artGpu, printGpu, endGpu, own, sync, what, artCalls, printCalls, before, ran, bakes, compiles] = f;
    const script = whole - artGpu - printGpu - own;
    return { t, script, art, print, rest: script - art - print, artGpu, printGpu, endGpu, gpu: artGpu + printGpu + endGpu, sync: !!sync, what, drawn: what > 0, artCalls, printCalls, before, ran: ran ?? -1, bakes: bakes ?? 0, compiles: compiles ?? 0, length16: f.length > 14 };
  });
  // Each animation frame's length (its start to the next one's), and whether a frame was drawn in it.
  const T = rec.ticks;
  /** @type {{ms: number, busy: boolean, sync: boolean}[]} */
  const iv = [];
  for (let i = 0; i + 1 < T.length; i++) iv.push({ ms: T[i + 1] - T[i], busy: false, sync: false });
  let k = 0;
  for (const f of F) {
    while (k + 1 < T.length && T[k + 1] <= f.t) k++;
    if (k < iv.length && T[k] <= f.t + 0.5) {
      iv[k].busy = true;
      if (f.sync) iv[k].sync = true;
    }
  }
  const all = iv.map((x) => x.ms);
  const idle = iv.filter((x) => !x.busy).map((x) => x.ms);
  const free = iv.filter((x) => x.busy && !x.sync).map((x) => x.ms);
  const waited = iv.filter((x) => x.busy && x.sync).map((x) => x.ms);
  const S = F.filter((f) => f.sync);
  const D = F.filter((f) => f.drawn);
  const out = [];
  out.push(`${rec.at}  ${rec.seconds} s  ${rec.href}`);
  out.push(`  ${rec.ua}`);
  out.push(`  window ${rec.window.join(" × ")} at ${rec.dpr}×, canvas ${rec.canvas?.slice(2).join(" × ")} px${rec.context ? ` (${rec.context.samples ? `${rec.context.samples} samples a pixel` : "not multisampled"}, ${rec.context.kept ? "kept" : "not kept"} after showing)` : ""}, engine ${rec.engine}${rec.passes === "built-in" ? " (the new passes inside)" : rec.passes ? ` with the ${rec.passes} passes` : ""}${rec.skip ? " (each skipped on a random half of the redrawn frames)" : ""}${rec.bake === "off" ? " (nothing baked)" : ""}, quality ${rec.display?.quality}, ${rec.inks} inks, GPU "${rec.gpu}"`);
  if (rec.js?.loop > 15) out.push("NOT VALID: JavaScript ran without the fast compiler (iOS 27 does this on plain http pages). Script times, frame rates and anything waiting on script are not the app's; only the GPU waits can be read, as a lower bound.");
  if (rec.js) out.push(`JavaScript speed: ${rec.js.loop} ns a step in a number loop, ${rec.js.objects} over small objects (the fast compiler on: about 0.5 to 1.5 and 1.5 to 6; off: 25 or more and 17 or more)`);
  const c = rec.syncCheck?.draws;
  if (c) {
    // The least of each case's repeats: other load only ever adds.
    const w = (/** @type {number} */ n) => Math.min(...c[n].wait) - Math.min(...c[0].wait);
    const grows = w(16) > 1.6 * w(8) && w(8) > 1.6 * w(4) && w(16) >= 8;
    const x = rec.syncCheck.times ?? 1;
    out.push(`GPU wait check (ms waited after ${[0, 4, 8, 16].map((n) => n * x).join(", ")} heavy draws; issuing them took ${[0, 4, 8, 16].map((n) => f1(q(c[n].issue, 0.5))).join(", ")}):`);
    out.push(`  ${[0, 4, 8, 16].map((n) => `${n * x}: ${c[n].wait.join("/")}`).join("   ")}   → ${grows ? "the wait grows with the work: the GPU times below are valid" : "the wait does NOT clearly grow with the work: don't trust the GPU times below"}`);
  } else out.push(`GPU wait check failed: ${JSON.stringify(rec.syncCheck)}`);
  out.push(`Animation frames: ${all.length} (${f1(all.length / rec.seconds)} a second)`);
  out.push(line("all, ms", stat(all)));
  out.push(line("nothing drawn", stat(idle)));
  out.push(line("a frame drawn, untouched", stat(free)));
  out.push(`  ${"".padEnd(34)} over 20 ms ${share(free, 20)}, over 25 ms ${share(free, 25)}, over 42 ms ${share(free, 42)}`);
  out.push(line("a frame drawn, GPU waited for", stat(waited)));
  out.push(`Frames drawn by the app: ${F.length} (${f1(F.length / rec.seconds)} a second); the artwork redrawn in ${D.length}; draw calls per frame ${f1(mean(F.map((f) => f.artCalls)))}, prints ${f1(mean(F.map((f) => f.printCalls)))}`);
  // By what the frame had to redraw. The GPU's time is the wait for the browser's GPU process and
  // the GPU itself to finish what the script issued.
  const KINDS = ["nothing redrawn (print only)", "redrawn, same scene", "the view moved", "placements changed"];
  // Newer recordings wait for the GPU at the start of a timed frame too (element 12).
  const waitsFirst = rec.frames.some((/** @type {number[]} */ f) => f.length > 12);
  for (let w = 0; w < 4; w++) {
    const A = F.filter((f) => f.what === w);
    if (!A.length) continue;
    const G = A.filter((f) => f.sync);
    out.push(`${KINDS[w]}: ${A.length} frames (${f1((100 * A.length) / F.length)}%), ms per frame`);
    out.push(line("script, whole frame", stat(A.map((f) => f.script))));
    out.push(line("  artwork draw", stat(A.map((f) => f.art))));
    out.push(line("  print", stat(A.map((f) => f.print))));
    out.push(line("  the app's own code", stat(A.map((f) => f.rest))));
    if (waitsFirst) out.push(line("GPU, left from the frame before", stat(G.map((f) => f.before))));
    out.push(line("GPU, after the artwork draw", stat(G.map((f) => f.artGpu))));
    out.push(line("GPU, after the print", stat(G.map((f) => f.printGpu))));
    out.push(line("GPU, after the rest", stat(G.map((f) => f.endGpu))));
    out.push(line("script + GPU", stat(G.map((f) => f.script + f.gpu))));
  }
  if (F.some((f) => f.ran >= 0 && f.length16)) {
    // The new print bakes its still textures over an area around the view, and again when the view
    // leaves it or crosses a zoom step: what those prints cost beside the others.
    const P = F.filter((f) => f.sync && (f.ran & 2) !== 0);
    out.push(`Prints by the new pass: ${F.filter((f) => (f.ran & 2) !== 0).length}, of which ${F.filter((f) => f.bakes > 0).length} baked its textures again and ${F.filter((f) => f.compiles > 0).length} compiled a shader. GPU after the print (waited for), ms:`);
    out.push(line("no bake", stat(P.filter((f) => !f.bakes && !f.compiles).map((f) => f.printGpu))));
    out.push(line("baked again", stat(P.filter((f) => f.bakes > 0).map((f) => f.printGpu))));
    out.push(line("compiled a shader", stat(P.filter((f) => f.compiles > 0).map((f) => f.printGpu))));
  }
  if (rec.skip) {
    // The same frames by which passes ran: a pass's cost in place is the difference between rows.
    out.push("Redrawn frames by which of the new passes ran (GPU waited for), median and mean ms:");
    out.push(`  ${"".padEnd(26)} ${"frames".padStart(6)}  ${["left before", "after artwork", "after print", "after rest", "this frame's"].map((h) => h.padStart(15)).join("")}`);
    const cell = (/** @type {number[]} */ a) => (a.length ? `${f1(q(a, 0.5))} (${f1(mean(a))})` : "–").padStart(15);
    for (const [bits, label] of /** @type {[number, string][]} */ ([[3, "artwork and print"], [1, "artwork only"], [2, "print only"], [0, "neither (only the copy)"]])) {
      const C = F.filter((f) => f.sync && f.what > 0 && f.ran === bits);
      out.push(`  ${label.padEnd(26)} ${String(C.length).padStart(6)}  ${[C.map((f) => f.before), C.map((f) => f.artGpu), C.map((f) => f.printGpu), C.map((f) => f.endGpu), C.map((f) => f.gpu)].map(cell).join("")}`);
    }
  }
  out.push("All frames, ms per frame:");
  out.push(line("script, whole frame", stat(F.map((f) => f.script))));
  out.push(line("GPU", stat(S.map((f) => f.gpu))));
  out.push(line("script + GPU", stat(S.map((f) => f.script + f.gpu))));
  const sum = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0);
  const ms = rec.seconds * 1000;
  out.push(`Share of the recording's time: script ${f1((100 * sum(F.map((f) => f.script))) / ms)}% (artwork draw ${f1((100 * sum(F.map((f) => f.art))) / ms)}%, print ${f1((100 * sum(F.map((f) => f.print))) / ms)}%, app ${f1((100 * sum(F.map((f) => f.rest))) / ms)}%)`);
  if (rec.outside.art || rec.outside.print) out.push(`Outside the sketch's draw: artwork draw ${f1(rec.outside.art)} ms, print ${f1(rec.outside.print)} ms`);
  if (rec.profile) {
    const P = rec.profile;
    out.push(`Inside the artwork draw (${P.draws} draws, ${f1(P.ms / P.draws)} ms each while counted, which is slower than uncounted): calls and own time per draw`);
    for (const [k, n, ms] of P.rows.slice(0, 40)) out.push(`  ${String(k).padEnd(44)} ${f1(n / P.draws).padStart(9)} calls ${(ms / P.draws).toFixed(2).padStart(8)} ms  ${f1((100 * ms) / P.ms).padStart(5)}%`);
  }
  if (rec.errors?.length) out.push(`Errors: ${[...new Set(rec.errors)].slice(0, 5).join("; ")}`);
  return out.join("\n");
}

if (process.argv[1] === new URL(import.meta.url).pathname) for (const f of process.argv.slice(2)) console.log(`${report(JSON.parse(fs.readFileSync(f, "utf8")))}\n`);
