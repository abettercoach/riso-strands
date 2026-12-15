// Turning geometry, after Manfred Mohr and Julia Schimautz: a hypercube turning in four
// dimensions. Black edges on one drum; a few of its faces, picked anew every two seconds. The
// pink faces print solid in invert mode, each on its own, so where two cross they cancel: a
// binary sign. The yellow ones add, hatched in a coarse line screen. Click for a different set of
// heavy edges and faces.
// Who it's after, and sources: the README in examples/ideas.

function rng(seed) {
  // mulberry32: a small seeded random, so shapes repeat per seed without touching p5's random().
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let press;
let pink;
let yellow;
let seed = 3;
const V = [];
for (let i = 0; i < 16; i++) V.push([0, 1, 2, 3].map((b) => ((i >> b) & 1 ? 1 : -1)));
const E = [];
for (let i = 0; i < 16; i++) for (let b = 0; b < 4; b++) if (!((i >> b) & 1)) E.push([i, i | (1 << b)]);
const F = [];
for (let i = 0; i < 16; i++) {
  for (let b1 = 0; b1 < 4; b1++) {
    for (let b2 = b1 + 1; b2 < 4; b2++) {
      if ((i >> b1) & 1 || (i >> b2) & 1) continue;
      F.push([i, i | (1 << b1), i | (1 << b1) | (1 << b2), i | (1 << b2)]);
    }
  }
}
function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({
    inks: ["black", "fluorescentPink", "fluorescentYellow"],
    screens: ["solid", "solid", "line"],
    paper: "brightWhite",
    seed: 4,
  });
  press.drum("fluorescentYellow").screen = { angle: -30, lpi: 14 };
  press.boil = { rate: 8 };
  pink = press.swatch({ fluorescentPink: 1 }, { mode: "invert" });
  yellow = press.swatch({ fluorescentYellow: 0.7 }, { mode: "add" });
}
function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) seed++;
}
const rot = (v, i, j, a) => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const w = v.slice();
  w[i] = c * v[i] - s * v[j];
  w[j] = s * v[i] + c * v[j];
  return w;
};
function draw() {
  const t = millis() / 1000;
  const pts = V.map((v0) => {
    let v = rot(v0, 0, 3, t * 0.45);
    v = rot(v, 1, 2, t * 0.31);
    v = rot(v, 2, 3, t * 0.19);
    const k4 = 2.2 / (3.2 - v[3]);
    const k3 = 3.4 / (4.4 - v[2] * k4);
    return [v[0] * k4 * k3 * 165, v[1] * k4 * k3 * 165];
  });
  const pick = rng(seed * 131 + Math.floor(t / 2));
  const faces = [...F.keys()].sort(() => pick() - 0.5);
  const drawFace = (f) => {
    beginShape();
    for (const i of F[f]) vertex(pts[i][0], pts[i][1]);
    endShape(CLOSE);
  };
  press.clear();
  for (const f of faces.slice(0, 3)) pink.draw(() => drawFace(f));
  yellow.draw(() => {
    for (const f of faces.slice(3, 6)) drawFace(f);
  });
  press.drum("black").draw(() => {
    stroke(255);
    for (const [i, j] of E) {
      // Mohr-like: some edges heavy, the rest hairlines.
      strokeWeight((i * 7 + j * 3 + seed) % 5 === 0 ? 6 : 1.6);
      line(pts[i][0], pts[i][1], pts[j][0], pts[j][1]);
    }
  });
  press.print();
}
