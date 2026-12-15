// Gradients in swatches. Top: a sky where blue fades out as pink fades in, across
// the sky's box. Left: a radial yellow sun. Right: a turning linear gradient on a
// circle that knocks out the sky.
// Bottom: yellow knocking out the ground, with a paper gap (negative overlap, left) and with the
// inks overlapping (positive overlap, right).

let press, sky, sun, turn, gap, closed, ground;

function setup() {
  createCanvas(600, 400, WEBGL);
  press = riso.createPress({ inks: ["fluorescentPink", "blue", "yellow"], units: "px" });
  sky = press.swatch(
    { blue: riso.gradient(0.9, 0, { angle: 90 }), fluorescentPink: riso.gradient(0, 0.7, { angle: 90 }) },
    { over: [-300, -200, 600, 240] },
  );
  sun = press.swatch(
    { yellow: riso.gradient(1, 0.15, { radial: true }) },
    { over: [-230, -150, 160, 160], mode: "add" },
  );
  turn = press.swatch({ yellow: riso.gradient(1, 0) }, { knockout: true, over: [75, -145, 150, 150] });
  ground = press.swatch({ blue: 0.7, yellow: 0.4 });
  gap = press.swatch({ yellow: 1 }, { knockout: true, overlap: -2 });
  closed = press.swatch({ yellow: 1 }, { knockout: true, overlap: 2 });
}

function draw() {
  const t = millis() / 1000;
  press.clear();
  sky.draw(() => rect(-300, -200, 600, 240));
  sun.draw(() => circle(-150, -70, 160));
  turn.amounts.yellow = riso.gradient(1, 0, { angle: (t * 40) % 360 });
  turn.draw(() => circle(150, -70, 150));
  ground.draw(() => rect(-300, 40, 600, 160));
  gap.draw(() => circle(-120, 120, 110));
  closed.draw(() => circle(120, 120, 110));
  press.print();
}
