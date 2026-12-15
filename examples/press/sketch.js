// Three inks on natural paper. Each drum gets its own drawing: white is full ink, grays are tints.
// Move the mouse to push the blue drum out of register.
// Keys: 1, 2 or 3 shows that drum's master (what the printer would get), 0 shows the print,
// i inverts the yellow drum, e turns the paper and ink texture off and on, b stops the boil.

let press;

function setup() {
  createCanvas(600, 400, WEBGL); // the press prints onto a WEBGL canvas
  press = riso.createPress({
    inks: ["fluorescentPink", "blue", "yellow"],
    paper: "natural",
  });
}

function draw() {
  const t = millis() / 1000;

  press.drum("fluorescentPink").draw(() => {
    noStroke();
    fill(255);
    circle(sin(t) * 150, 0, 220);
  });

  press.drum("blue").draw(() => {
    noStroke();
    for (let i = 0; i < 10; i++) {
      fill(25 + i * 25); // from a light tint to full ink
      rect(-300 + i * 60, 80, 60, 120);
    }
  });

  press.drum("yellow").draw(() => {
    noStroke();
    fill(255);
    rect(-260, -180, 520, 90);
  });

  // Misregistration: how far the blue drum's print lands from where it should, in millimetres.
  // The mouse pushes it up to 2 mm each way; with the mouse away, it drifts a little on its own.
  const inside = mouseX > 0 && mouseX < width && mouseY > 0 && mouseY < height;
  press.drum("blue").offset = inside
    ? [map(mouseX, 0, width, -2, 2), map(mouseY, 0, height, -2, 2)]
    : [sin(t * 0.7) * 0.6, 0];

  press.print();
}

function keyPressed() {
  if (key >= "1" && key <= "3") press.display.show = Number(key) - 1;
  if (key === "0") press.display.show = "print";
  if (key === "i") press.drum("yellow").invert = !press.drum("yellow").invert;
  if (key === "e") {
    const off = {
      edges: false,
      tooth: false,
      paperTexture: false,
      pinholes: false,
      streaks: false,
      drift: false,
      mottle: false,
    };
    press.effects = press.effects.streaks === false ? {} : off;
  }
  if (key === "b") press.boil = { rate: press.boil.rate === 0 ? 12 : 0 };
}
