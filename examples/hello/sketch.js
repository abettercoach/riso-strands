// The smallest drumroll sketch: three inks, one drum drawn straight, and a swatch.

let press, plum;

function setup() {
  createCanvas(600, 400, WEBGL); // drumroll prints onto a WEBGL canvas
  press = riso.createPress({ inks: ["fluorescentPink", "blue", "yellow"], paper: "natural" });
  plum = press.swatch({ fluorescentPink: 0.8, blue: 0.5 }); // a color made of ink amounts
}

function draw() {
  press.clear();

  // Draw straight onto one drum: white is full ink, grays are lighter tints.
  press.drum("yellow").draw(() => {
    noStroke();
    fill(255);
    rect(-260, -180, 520, 90);
  });

  // A swatch draws into every drum it names: here, pink and blue.
  plum.draw(() => circle(sin(millis() / 1000) * 150, 40, 200));

  press.print();
}
