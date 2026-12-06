// Replays traces of what the type wanted in its atlas, frame by frame, through each packer.
// node spikes/12-atlas-packing/bench.mjs [trace.json …]
//
// A trace: { A, frames: [{ t, s: [id, w, h, id, w, h, …] }] }, sizes in atlas pixels with their
// 1-px border. Per frame, each wanted stamp that isn't in the atlas is placed; packers that free one
// item at a time make room by evicting the stamp used longest ago (never one used this frame).

import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { guillotine, pages, shelvesMerging, shelvesToday } from "./packers.mjs";

const files = process.argv.slice(2);
const packers = [
  [(A) => shelvesToday(A), "own"],
  [(A) => shelvesMerging(A, 1), "lru"],
  [(A) => shelvesMerging(A, 2), "lru"],
  [(A) => guillotine(A), "lru"],
  [(A) => shelvesMerging(A, 1), "targeted"],
  [(A) => shelvesMerging(A, 2), "targeted"],
  [(A) => shelvesMerging(A, 4), "targeted"],
  [(A) => shelvesMerging(A, 4), "lru"],
  [(A) => pages(A, 512), "lru"],
];

/** @param {any} trace @param {(A: number) => any} make @param {(w: number, h: number) => [number, number]} size */
function replay(trace, make, size, policy) {
  const A = trace.A;
  const p = make(A);
  if (policy !== "own") p.name += `, ${policy === "lru" ? "evict oldest" : "evict to fit"}`;
  /** @type {Map<number, number>} id → last frame used */
  const resident = new Map();
  const m = { name: p.name, fails: 0, failFrames: 0, adds: 0, evictions: 0, wantedPeak: 0, over: 0, ms: 0, worstMs: 0 };
  trace.frames.forEach((fr, f) => {
    const t0 = performance.now();
    const frame = f + 1;
    const seen = new Set();
    let failed = false;
    let wanted = 0;
    for (let i = 0; i < fr.s.length; i += 3) {
      const id = fr.s[i];
      if (seen.has(id)) continue;
      seen.add(id);
      const [w, h] = size(fr.s[i + 1], fr.s[i + 2]);
      wanted += w * h;
      if (resident.has(id)) {
        resident.set(id, frame);
        p.touch(id, frame);
        continue;
      }
      let ok = p.place(id, w, h, frame);
      // The fewest pixels of stamps not used this frame whose removal makes room.
      if (!ok && policy === "targeted") {
        const ids = p.makeRoom(w, h, frame, (k) => resident.get(k) ?? -1);
        if (ids) {
          for (const k of ids) {
            resident.delete(k);
            p.free(k);
            m.evictions++;
          }
          ok = p.place(id, w, h, frame);
        }
      }
      // Or evict the stamp used longest ago (not this frame) until it fits.
      while (!ok && policy === "lru") {
        let old = -1;
        let ol = Infinity;
        for (const [k, l] of resident) if (l < frame && l < ol) ((ol = l), (old = k));
        if (old < 0) break;
        resident.delete(old);
        p.free(old);
        m.evictions++;
        ok = p.place(id, w, h, frame);
      }
      for (const e of p.evicted.splice(0)) {
        resident.delete(e);
        m.evictions++;
      }
      if (ok) {
        resident.set(id, frame);
        m.adds++;
      } else {
        m.fails++;
        failed = true;
      }
    }
    const dt = performance.now() - t0;
    m.ms += dt;
    m.worstMs = Math.max(m.worstMs, dt);
    if (failed) m.failFrames++;
    if (wanted > A * A) m.over++;
    m.wantedPeak = Math.max(m.wantedPeak, wanted / (A * A));
  });
  return m;
}

const same = (/** @type {number} */ w, /** @type {number} */ h) => [w, h];
/** Every stamp above 512 px either way cut into tiles of at most 512 (with their border). */
function tiledAbove512(trace) {
  return {
    A: trace.A,
    frames: trace.frames.map((fr) => {
      const s = [];
      for (let i = 0; i < fr.s.length; i += 3) {
        const [id, w, h] = [fr.s[i], fr.s[i + 1], fr.s[i + 2]];
        const W = w === 522 ? 512 : w;
        const H = h === 522 ? 512 : h;
        if (W <= 512 && H <= 512) {
          s.push(id * 64, W, H);
          continue;
        }
        const nx = Math.ceil((W - 2) / 510);
        const ny = Math.ceil((H - 2) / 510);
        for (let j = 0; j < ny; j++)
          for (let k = 0; k < nx; k++)
            s.push(id * 64 + 1 + j * 8 + k, Math.min(512, W - k * 510), Math.min(512, H - j * 510));
      }
      return { t: fr.t, s };
    }),
  };
}
const variants = {
  "as recorded": [(t) => t, same],
  // Tiles sized 512 with their margin and border, as they'd be with exact packing.
  "tiles 512": [(t) => t, (w, h) => [w === 522 ? 512 : w, h === 522 ? 512 : h]],
  "tiled above 512": [tiledAbove512, same],
};

for (const file of files) {
  const trace = JSON.parse(readFileSync(file, "utf8"));
  const n = trace.frames.reduce((a, f) => a + f.s.length / 3, 0);
  const r0 = replay(trace, packers[0][0], (w, h) => [w, h], "own");
  console.log(`\n${basename(file)}: ${trace.frames.length} frames, ${n} wants, atlas ${trace.A}; peak frame wants ${(r0.wantedPeak * 100).toFixed(0)}% of it, ${r0.over} frames more than all of it`);
  for (const [vn, [shape, size]] of Object.entries(variants)) {
    const tr = shape(trace);
    console.log(`  ${vn}`);
    console.log(`    ${"packer".padEnd(46)} ${"fails".padStart(6)} ${"frames".padStart(7)} ${"adds".padStart(6)} ${"evicted".padStart(8)}  ms/frame  worst ms`);
    for (const [make, policy] of packers) {
      const r = replay(tr, make, size, policy);
      console.log(
        `    ${r.name.padEnd(46)} ${String(r.fails).padStart(6)} ${String(r.failFrames).padStart(7)} ${String(r.adds).padStart(6)} ${String(r.evictions).padStart(8)}  ${(r.ms / tr.frames.length).toFixed(3).padStart(8)}  ${r.worstMs.toFixed(2).padStart(8)}`,
      );
    }
  }
}
