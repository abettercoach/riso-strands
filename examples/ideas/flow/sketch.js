// Flow, after Tyler Hobbs and Michiel Schuurman: ribbons that follow a flow field, drawn with no
// outlines, only gradients, through a grain screen. Click for a new field.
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
let swatches;
let seed = 11;
let dirty = true;
function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({
    inks: ["fluorescentOrange", "violet", "mint"],
    screens: "grain",
    paper: "natural",
    seed: 5,
  });
  press.boil = { rate: 6 };
  swatches = [
    press.swatch({ fluorescentOrange: 1, violet: 0.3 }),
    press.swatch({ violet: 0.85, mint: 0.35 }),
    press.swatch({ mint: 0.9, fluorescentOrange: 0.2 }),
  ];
}
function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) {
    seed++;
    dirty = true;
  }
}
function draw() {
  if (dirty) {
    dirty = false;
    const r = rng(seed);
    noiseSeed(seed);
    const angle = (x, y) => noise(x * 0.0028 + 10, y * 0.0028 + 10) * Math.PI * 3.2;
    press.clear();
    swatches.forEach((sw, s) => {
      sw.draw(() => {
        noStroke();
        for (let n = 0; n < 16; n++) {
          let x = (r() - 0.5) * 640;
          let y = (r() - 0.5) * 640;
          const breadth = 14 + r() * 46;
          const steps = 70 + Math.floor(r() * 60);
          const flip = r() < 0.5;
          for (let k = 0; k < steps; k++) {
            const u = k / (steps - 1);
            const w = breadth * Math.sin(Math.PI * u) ** 0.5;
            // The gradient runs along the ribbon: a tint that rises into full ink.
            const g = flip ? 1 - u : u;
            fill(40 + 215 * g * g);
            circle(x, y, w);
            const a = angle(x, y) + s * 0.25;
            x += Math.cos(a) * 3.2;
            y += Math.sin(a) * 3.2;
          }
        }
      });
    });
  }
  press.print();
}
