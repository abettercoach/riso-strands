// Swatch-first drawing: each shape is drawn once and lands on several drums.
// Left: plum circles overprint the sky. Right: a yellow star knocks out the others, with a
// little overlap so misregistration doesn't open paper gaps. Bottom: invert-mode circles XOR.

let press, sky, plum, star, xor;

function setup() {
  createCanvas(600, 400, WEBGL);
  press = riso.createPress({ inks: ["fluorescentPink", "blue", "yellow"] });
  sky = press.swatch({ blue: 0.3 });
  plum = press.swatch({ fluorescentPink: 0.8, blue: 0.5 });
  star = press.swatch({ yellow: 1 }, { knockout: true, overlap: 0.2 });
  xor = press.swatch({ fluorescentPink: 1 }, { mode: "invert" });
}

const starShape = (x, y, r) => {
  beginShape();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const k = i % 2 ? r * 0.45 : r;
    vertex(x + Math.cos(a) * k, y + Math.sin(a) * k);
  }
  endShape(CLOSE);
};

function draw() {
  const t = millis() / 1000;
  press.clear();
  sky.draw(() => rect(-300, -200, 600, 260));
  plum.amounts.blue = 0.5 + 0.4 * Math.sin(t);
  plum.draw(() => {
    circle(-170, -70, 150);
    circle(-80, -40, 110);
  });
  star.draw(() => starShape(140, -70, 110));
  xor.draw(() => circle(-60 + Math.sin(t) * 60, 130, 120));
  xor.draw(() => circle(60, 130, 120));
  press.print();
}
