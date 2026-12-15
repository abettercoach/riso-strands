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
/**
 * Which of the app's run features were on (the recorder's appRuns), and per drawn frame how many
 * placements had a run: on their own sheet, fading (tint under 1), and how many ink sets and screen
 * combinations their runs named.
 * @param {any} rec
 */
function runFeatures(rec) {
  const a = rec.appRuns;
  const said = !a
    ? "the app's run features: not recorded (a recording from before appRuns)"
    : `the app's run features: ${a.on ? (a.forced ? "on (forced by appruns=1)" : "on") : "off"}, board ${JSON.stringify(a.board)}${a.boardTakenOut ? " (taken out by the recorder: the engine rejects it)" : ""}, display.texture ${rec.display?.texture ?? "(none)"}`;
  /** @type {any[] | null} */
  let scene = null;
  const per = { frames: 0, run: 0, own: 0, fading: 0, inks: 0, screens: 0 };
  for (const d of rec.draws ?? []) {
    if (Array.isArray(d.scene)) scene = d.scene;
    if (!d.drawn || !scene) continue;
    const runs = scene.map((x) => x[7]).filter(Boolean);
    per.frames++;
    per.run += runs.length;
    per.own += runs.filter((r) => r.ownSheet).length;
    per.fading += runs.filter((r) => (r.tint ?? 1) < 1).length;
    per.inks += new Set(runs.filter((r) => r.inks).map((r) => JSON.stringify(r.inks))).size;
    per.screens += new Set(runs.filter((r) => r.screens).map((r) => JSON.stringify(r.screens))).size;
  }
  if (!per.frames) return `  ${said}`;
  const m = (/** @type {number} */ v) => Math.round((v / per.frames) * 10) / 10;
  return `  ${said}; a drawn frame on average: ${m(per.run)} placements with a run (${m(per.own)} on their own sheet, ${m(per.fading)} fading), ${m(per.inks)} ink sets and ${m(per.screens)} screen combinations of their own`;
}

/**
 * The frames and animation-frame starts outside ?hold's holds (the held frames are reported apart).
 * @param {any} rec
 */
function unheld(rec) {
  /** @type {number[][]} */
  const spans = [];
  for (const f of rec.frames) {
    const k = f[17];
    if (!(k >= 0)) continue;
    const s = (spans[k] ??= [f[0], f[0]]);
    s[1] = Math.max(s[1], f[0] + 50);
  }
  if (!spans.length) return { frames: rec.frames, ticks: rec.ticks, seconds: rec.seconds };
  const out = (/** @type {number} */ t) => !spans.some((s) => s && t >= s[0] && t <= s[1]);
  const held = spans.reduce((a, s) => a + (s ? s[1] - s[0] : 0), 0) / 1000;
  return { frames: rec.frames.filter((/** @type {number[]} */ f) => !(f[17] >= 0)), ticks: rec.ticks.filter(out), seconds: rec.seconds - held };
}

export function report(rec) {
  const kept = unheld(rec);
  const F = kept.frames.map((/** @type {number[]} */ f) => {
    const [t, whole, art, print, artGpu, printGpu, endGpu, own, sync, what, artCalls, printCalls, before, ran, bakes, compiles] = f;
    const script = whole - artGpu - printGpu - own;
    return { t, script, art, print, rest: script - art - print, artGpu, printGpu, endGpu, gpu: artGpu + printGpu + endGpu, sync: !!sync, what, drawn: what > 0, artCalls, printCalls, before, ran: ran ?? -1, bakes: bakes ?? 0, compiles: compiles ?? 0, length16: f.length > 14 };
  });
  // Each animation frame's length (its start to the next one's), and whether a frame was drawn in it.
  const T = kept.ticks;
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
  out.push(`  window ${rec.window.join(" × ")} at ${rec.dpr}×, canvas ${rec.canvas?.slice(2).join(" × ")} px${rec.context ? ` (${rec.context.samples ? `${rec.context.samples} samples a pixel` : "not multisampled"}, ${rec.context.kept ? "kept" : "not kept"} after showing${rec.context.drawBuffers ? `, ${rec.context.drawBuffers} draw buffers, ${rec.context.attachments} color attachments, ${rec.context.textureUnits} texture units` : ""})` : ""}, engine ${rec.engine}${rec.deck ? ` (deck ${rec.deck})` : ""}${rec.printSwitch ? ` (${rec.printSwitch.texture} prints from the runs texture${rec.printSwitch.byRun != null ? `, ${rec.printSwitch.byRun} drawn by run` : ""})` : ""}${rec.passes === "built-in" ? " (the new passes inside)" : rec.passes ? ` with the ${rec.passes} passes` : ""}${rec.skip ? " (each skipped on a random half of the redrawn frames)" : ""}${rec.bake === "off" ? " (nothing baked)" : ""}, quality ${rec.display?.quality}, ${rec.inks} inks, GPU "${rec.gpu}"`);
  out.push(runFeatures(rec));
  if (rec.staged) {
    const g = rec.staged;
    const f = g.follows;
    const late = g.late ? "; the page was late to be ready, so it started late" : "";
    if (g.mode === "capture") out.push(`  a staged session, captured as "${g.name}": ${g.touches} touches over ${g.seconds} s${late}`);
    else {
      const dice = g.wantDraws >= 0 ? `the app drew ${g.draws} random numbers (the script's session: ${g.wantDraws}${g.seeded ? `; ${g.seeded} past the script's` : ""})` : `the app drew ${g.draws} random numbers, from a fixed seed`;
      const where = f ? `everything was where ${f.against} had it (within 40) at ${f.same} of ${f.seconds} checks, a second apart, the largest gap ${f.worst}${f.other ? `; at ${f.other} the placements weren't the same in number` : ""}` : "nothing to compare with yet: later runs on this device are compared with this one";
      out.push(`  a staged session: "${g.name}" played back${g.runs > 1 ? `, run ${g.run + 1} of ${g.runs}${g.alt ? ` (in turn with ${g.alt})` : ""}` : ""}: ${g.touches} of ${g.of} touches and keys${g.missed ? `, ${g.missed} with nothing to land on` : ""}${late}; ${where}; ${dice}`);
    }
  }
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
  out.push(`Animation frames: ${all.length} (${f1(all.length / kept.seconds)} a second)`);
  out.push(line("all, ms", stat(all)));
  out.push(line("nothing drawn", stat(idle)));
  out.push(line("a frame drawn, untouched", stat(free)));
  out.push(`  ${"".padEnd(34)} over 20 ms ${share(free, 20)}, over 25 ms ${share(free, 25)}, over 42 ms ${share(free, 42)}`);
  out.push(line("a frame drawn, GPU waited for", stat(waited)));
  out.push(`Frames drawn by the app: ${F.length} (${f1(F.length / kept.seconds)} a second); the artwork redrawn in ${D.length}; draw calls per frame ${f1(mean(F.map((f) => f.artCalls)))}, prints ${f1(mean(F.map((f) => f.printCalls)))}`);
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
  const ms = kept.seconds * 1000;
  out.push(`Share of the recording's time: script ${f1((100 * sum(F.map((f) => f.script))) / ms)}% (artwork draw ${f1((100 * sum(F.map((f) => f.art))) / ms)}%, print ${f1((100 * sum(F.map((f) => f.print))) / ms)}%, app ${f1((100 * sum(F.map((f) => f.rest))) / ms)}%)`);
  if (rec.outside.art || rec.outside.print) out.push(`Outside the sketch's draw: artwork draw ${f1(rec.outside.art)} ms, print ${f1(rec.outside.print)} ms`);
  if (rec.profile) {
    const P = rec.profile;
    out.push(`Inside the artwork draw (${P.draws} draws, ${f1(P.ms / P.draws)} ms each while counted, which is slower than uncounted): calls and own time per draw`);
    for (const [k, n, ms] of P.rows.slice(0, 40)) out.push(`  ${String(k).padEnd(44)} ${f1(n / P.draws).padStart(9)} calls ${(ms / P.draws).toFixed(2).padStart(8)} ms  ${f1((100 * ms) / P.ms).padStart(5)}%`);
  }
  if (rec.errors?.length) out.push(`Errors: ${[...new Set(rec.errors)].slice(0, 5).join("; ")}`);
  if (rec.holds?.length) {
    out.push(`Held (?hold; its frames are left out of everything above): the same scene drawn again every frame, the GPU waited for in each, art._${rec.ab?.name ?? new URL(rec.href).searchParams.get("ab")} set per block of 8 frames, on off off on; a frame's work is the script and every GPU wait one after the other:`);
    for (const h of rec.holds)
      out.push(`  at ${h.at} s (zoom ${h.zoom}): ${h.frames} frames, ${h.total.n} pairs; work ${h.on} ms on, ${h.off} off; on − off ${h.total.mean} ± ${h.total.ci} (95%); GPU after the print ${h.print.mean} ± ${h.print.ci}, after the artwork ${h.art.mean} ± ${h.art.ci}, script ${h.script.mean} ± ${h.script.ci}`);
  }
  return out.join("\n");
}

/**
 * One recording in short: the frames that moved cards (the GPU not waited for), all together and
 * second by second, with the setting of a switch flipped every second (?ab).
 * @param {any} rec
 */
export function runStats(rec) {
  const F = unheld(rec).frames;
  const g = rec.staged ?? {};
  const n = Math.max(1, Math.ceil(g.seconds ?? rec.seconds));
  /** @type {number[][]} */
  const seconds = Array.from({ length: n }, () => []);
  /** @type {number[]} */
  const on = new Array(n).fill(-1);
  const art = [];
  const print = [];
  let last = -1;
  let since = 0;
  for (let i = 0; i + 1 < F.length; i++) {
    const f = F[i];
    const ab = f[16] ?? -1;
    if (ab !== last) since = 0;
    last = ab;
    // The first frames after a flip still carry the other setting's work on the GPU.
    if ((ab >= 0 && since++ < 4) || f[9] !== 3) continue;
    if (f[8]) {
      art.push(f[4]);
      print.push(f[5]);
      continue;
    }
    const ms = F[i + 1][0] - f[0];
    const k = Math.floor(f[0] / 1000);
    if (ms > 200 || F[i + 1][8] || k >= n) continue;
    seconds[k].push(ms);
    on[k] = ab;
  }
  const all = seconds.flat();
  return {
    run: g.run ?? 0,
    port: new URL(rec.href).port,
    engine: rec.engine,
    context: rec.context,
    js: rec.js?.loop,
    late: !!g.late,
    follows: g.follows ?? null,
    frames: all.length,
    ms: mean(all),
    within: all.length ? (100 * all.filter((v) => v <= 17.5).length) / all.length : Number.NaN,
    art: mean(art),
    print: mean(print),
    seconds: seconds.map((a, k) => [a.length, a.length ? +mean(a).toFixed(2) : 0, on[k]]),
  };
}

/**
 * A staged series: the session as it was recorded by hand (if it was), its played runs, and each pair of runs
 * (the first as the address says, the second with the alternative) compared second by second of
 * the session. With a switch flipped every second, in the other order on the second run of a pair
 * (alt abflip), the comparison is of the switch instead: the same second with it on and with it off.
 * @param {{name: string, alt: string, hand?: ReturnType<typeof runStats>, runs: Record<string, ReturnType<typeof runStats>>}} series
 */
export function seriesReport(series) {
  const runs = Object.values(series.runs).sort((a, b) => a.run - b.run);
  const flip = /^abflip/.test(series.alt);
  const row = (/** @type {ReturnType<typeof runStats>} */ r) =>
    `${f1(1000 / r.ms)} a second (${r.frames} frames), ${f1(r.within)}% within 17.5 ms; GPU after the artwork ${f1(r.art)}, after the print ${f1(r.print)}${r.js > 15 ? "; NOT VALID: no fast compiler" : ""}${r.late ? "; started late" : ""}`;
  const out = [`staged series "${series.name}"${series.alt ? (flip ? "; a switch flipped every second, in the other order on every second run" : `; A as the address says, B with ${series.alt}`) : ""}; frames that moved cards`];
  if (series.hand) out.push(`  by hand, when it was recorded: ${row(series.hand)}`);
  for (const r of runs) {
    const f = r.follows;
    out.push(`  run ${r.run + 1}${series.alt && !flip ? (r.run % 2 ? " B" : " A") : ""}: ${row(r)}; ${f ? `as in the script at ${f.same} of ${f.seconds} checks (largest gap ${f.worst})` : "nothing to compare with yet"}; port ${r.port}${r.context ? `, canvas ${r.context.samples ? `${r.context.samples} samples` : "not multisampled"}, ${r.context.kept ? "kept" : "not kept"}` : ""}, engine ${r.engine}`);
  }
  /** @type {number[]} */
  const every = [];
  const what = flip ? "with the switch on" : "in the second of them";
  for (const a of runs) {
    const b = series.runs[a.run + 1];
    if (a.run % 2 || !b) continue;
    const saved = [];
    for (let k = 0; k < a.seconds.length; k++) {
      const [na, ma, ona] = a.seconds[k];
      const [nb, mb, onb] = b.seconds[k] ?? [0, 0, -1];
      if (na < 12 || nb < 12) continue;
      if (!flip) saved.push(+(ma - mb).toFixed(2));
      else if (ona >= 0 && onb >= 0 && ona !== onb) saved.push(+(ona ? mb - ma : ma - mb).toFixed(2));
    }
    every.push(...saved);
    saved.sort((x, y) => x - y);
    out.push(`  runs ${a.run + 1} and ${a.run + 2}: ms a frame less ${what}, second by second of the session (${saved.length} seconds with 12 such frames in both): ${saved.join(" ")}; median ${saved.length ? q(saved, 0.5).toFixed(2) : "–"}; less in ${saved.filter((v) => v > 0).length} of ${saved.length}`);
  }
  if (every.length) out.push(`  all pairs together: median ${q(every, 0.5).toFixed(2)} ms a frame less ${flip ? what : "in the second run of a pair"}; less in ${every.filter((v) => v > 0).length} of ${every.length} seconds`);
  return out.join("\n");
}

if (process.argv[1] === new URL(import.meta.url).pathname) for (const f of process.argv.slice(2)) console.log(`${report(JSON.parse(fs.readFileSync(f, "utf8")))}\n`);
