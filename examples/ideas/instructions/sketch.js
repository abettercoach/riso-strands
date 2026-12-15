// Instructions, after Casey Reas and Hato Press / Hato Labo: a Process-style instruction run on a
// press. Circles drift; where two overlap, a faint line joins their centers. Nothing is cleared,
// so ink builds up pull after pull. Click to start a new run.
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
let things = [];
let seed = 21;
let start = 0;
const reset = () => {
  const r = rng(seed);
  things = Array.from({ length: 56 }, () => {
    const a = r() * Math.PI * 2;
    const v = 0.35 + r() * 0.5;
    return {
      x: (r() - 0.5) * 600,
      y: (r() - 0.5) * 600,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      r: 30 + r() * 50,
      kind: r() < 0.5 ? 0 : 1,
    };
  });
  press.clear();
  start = millis();
};
function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({
    inks: ["risofederalBlue", "fluorescentOrange"],
    screens: "grain",
    paper: "brightWhite",
    seed: 8,
  });
  press.boil = { rate: 3 };
  reset();
}
function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) {
    seed++;
    reset();
  }
}
function draw() {
  if (millis() - start > 45000) {
    seed++;
    reset();
  }
  for (const t of things) {
    t.x += t.vx;
    t.y += t.vy;
    if (t.x < -330) t.x += 660;
    if (t.x > 330) t.x -= 660;
    if (t.y < -330) t.y += 660;
    if (t.y > 330) t.y -= 660;
  }
  const lines = [[], []];
  for (let i = 0; i < things.length; i++) {
    for (let j = i + 1; j < things.length; j++) {
      const a = things[i];
      const b = things[j];
      if (Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) / 2)
        lines[a.kind === b.kind ? a.kind : 1].push([a, b]);
    }
  }
  ["risofederalBlue", "fluorescentOrange"].forEach((ink, k) => {
    press.drum(ink).draw(
      () => {
        stroke(255, 10);
        strokeWeight(1.2);
        for (const [a, b] of lines[k]) line(a.x, a.y, b.x, b.y);
      },
      { clear: false },
    );
  });
  press.print();
}
