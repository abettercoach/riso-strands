// Frames, after Zach Lieberman and Nicolas Ménard: an animated loop where every frame is a fresh
// pull: the texture and registration jump at 12 pulls a second, like printed animation frames.
// The creature is shaded in ordered dither (Somewhere's 8-bit heart), the ground in chain dots,
// and the ink is uneven, mottled and pinholed like a quick zine run. Click to slow it down.
// Who it's after, and sources: the README in examples/ideas.

let press;
let body;
let shadow;
let speed = 1;
function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({
    inks: ["yellow", "fluorescentPink", "risofederalBlue"],
    screens: ["elliptical", "bayer", "dot"],
    paper: "cream",
    effects: { mottle: 0.45, pinholes: 0.6, streaks: 0.2 },
    seed: 9,
  });
  press.boil = { rate: 12, registration: 0.35 };
  press.drum("fluorescentPink").screen.lpi = 22;
  body = press.swatch({ fluorescentPink: 1 });
  shadow = press.swatch({ risofederalBlue: 0.3 });
}
function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) speed = speed === 1 ? 0.35 : 1;
}
function draw() {
  const T = (millis() / 1000) * speed;
  const loop = (T % 4) / 4; // a 4-second loop
  const a = loop * Math.PI * 2;
  press.clear();
  press.drum("yellow").draw(() => {
    noStroke();
    fill(255);
    circle(120 + 20 * Math.cos(a), -150 + 14 * Math.sin(2 * a), 210);
    // The ground fades from a light tint to a heavier one, in chain dots: one shape with a
    // gray per corner.
    beginShape(QUADS);
    fill(70);
    vertex(-300, 190);
    fill(190);
    vertex(300, 190);
    vertex(300, 300);
    fill(70);
    vertex(-300, 300);
    endShape();
  });
  // String art between two circles turning at different rates.
  press.drum("risofederalBlue").draw(() => {
    stroke(255);
    strokeWeight(1.4);
    for (let i = 0; i < 60; i++) {
      const u = (i / 60) * Math.PI * 2;
      const x1 = -150 + 120 * Math.cos(u + a);
      const y1 = -140 + 120 * Math.sin(u + a);
      const x2 = 160 + 90 * Math.cos(3 * u - 2 * a);
      const y2 = 60 + 90 * Math.sin(3 * u - 2 * a);
      line(x1, y1, x2, y2);
    }
  });
  // A creature: a spine of circles riding a travelling wave, with legs.
  const spine = [];
  for (let i = 0; i < 14; i++) {
    const u = i / 13;
    spine.push({
      x: -230 + u * 380,
      y: 120 - 60 * Math.sin(a + u * 5) * Math.sin(Math.PI * u) - 30 * Math.sin(2 * a + u * 9),
      r: 70 * Math.sin(Math.PI * (0.15 + 0.85 * u)) + 14,
    });
  }
  shadow.draw(() => {
    for (const s of spine) ellipse(s.x + 14, 212, s.r * 1.3, 26);
  });
  body.draw(() => {
    // Lit from the upper right: each circle from a mid tint at its far side to full ink, so
    // the dither shows in the shading.
    for (const s of spine) {
      for (let k = 0; k < 6; k++) {
        fill(120 + k * 27);
        circle(s.x + k * 2, s.y - k * 2, s.r * (1 - k * 0.12));
      }
    }
    stroke(255);
    strokeWeight(7);
    for (let i = 2; i < 13; i += 3) {
      const s = spine[i];
      const kick = 26 * Math.sin(2 * a + i);
      line(s.x, s.y, s.x + kick, 200);
    }
    const head = spine[13];
    noStroke();
    fill(0);
    circle(head.x + 8, head.y - 6, 9); // a gap in the ink: the eye
  });
  press.print();
}
