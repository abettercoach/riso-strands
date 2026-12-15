// Disorder, after Vera Molnár and Knust/Extrapool: a grid of concentric squares with a little
// disorder, on two stencil drums. Mouse x sets the disorder of the drawing (1% at the left),
// mouse y the disorder of the press: how far the red drum slips and turns out of register. Left
// alone, both breathe. The red cells overprint the black lines. Click for a new grid.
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
let redCells; // not `red`: that's a p5 function
let seed = 7;
let last = "";
function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({
    inks: ["black", "fluorescentRed"],
    screens: ["solid", "square"],
    paper: "newsprint",
    effects: { streaks: 0.35 },
    seed: 3,
  });
  press.boil = { rate: 3 };
  press.drum("fluorescentRed").screen.lpi = 9;
  redCells = press.swatch({ fluorescentRed: 0.55 });
}
function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) seed++;
}
function draw() {
  const t = millis() / 1000;
  const inside = mouseX > 0 && mouseX < width && mouseY > 0 && mouseY < height;
  const breathe = 0.5 - 0.5 * Math.cos(t * 0.3);
  const dis = inside ? 0.01 + 0.25 * (mouseX / width) : 0.01 + 0.12 * breathe;
  const slip = inside ? mouseY / height : 0.15 + 0.3 * (0.5 - 0.5 * Math.cos(t * 0.21));
  const tick = Math.floor(t * 2);
  // Redraw only when the disorder moves visibly; the press redraws the paper every frame.
  const key = `${seed}|${tick}|${dis.toFixed(2)}`;
  if (key !== last) {
    last = key;
    const N = 7;
    const cell = 74;
    const fixed = rng(seed);
    const cells = [];
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const gone = fixed() < 0.1;
        const isRed = fixed() < 0.12;
        cells.push({ x: (i - (N - 1) / 2) * cell, y: (j - (N - 1) / 2) * cell, gone, red: isRed });
      }
    }
    const jitter = rng(seed * 977 + tick);
    const drawSquare = (c, r) => {
      const j = () => (jitter() - 0.5) * 2 * dis * cell;
      beginShape();
      vertex(c.x - r + j(), c.y - r + j());
      vertex(c.x + r + j(), c.y - r + j());
      vertex(c.x + r + j(), c.y + r + j());
      vertex(c.x - r + j(), c.y + r + j());
      endShape(CLOSE);
    };
    press.drum("black").draw(() => {
      noFill();
      stroke(255);
      strokeWeight(2);
      for (const c of cells) {
        if (c.gone) continue;
        for (let k = 1; k <= 5; k++) drawSquare(c, (cell * 0.46 * k) / 5);
      }
    });
    press.drum("fluorescentRed").clear();
    redCells.draw(() => {
      for (const c of cells) if (c.red && !c.gone) drawSquare(c, cell * 0.42);
    });
  }
  // Misregistration in mm: the red drum slips and turns about the page center.
  const d = press.drum("fluorescentRed");
  d.offset = [1.2 * slip * Math.sin(t * 0.4), 0.9 * slip * Math.cos(t * 0.3)];
  d.rotation = 1.5 * slip * Math.sin(t * 0.17);
  press.print();
}
