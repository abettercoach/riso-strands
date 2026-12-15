// Colors made of ink amounts (swatches), and a different screen on each drum.
// Move the mouse: left and right sets the screen ruling (lines per inch), up and down turns the
// screens. The grain screen keeps its size, as on the machine.

let press, plum, orange, sky;

function setup() {
  createCanvas(600, 400, WEBGL);
  press = riso.createPress({
    inks: ["fluorescentPink", "blue", "yellow"],
    screens: ["dot", "line", "grain"], // one per drum, in the same order as the inks
    paper: "natural",
  });
  plum = press.swatch({ fluorescentPink: 0.8, blue: 0.5 });
  orange = press.swatch({ fluorescentPink: 0.5, yellow: 0.9 });
  // A gradient: blue from 0.9 at the top to none at the bottom.
  sky = press.swatch({ blue: riso.gradient(0.9, 0, { angle: 90 }) });
}

function draw() {
  for (const drum of [0, 1, 2]) {
    press.drum(drum).screen.lpi = map(mouseX, 0, width, 8, 40);
    press.drum(drum).screen.angle = map(mouseY, 0, height, 0, 90);
  }

  press.clear();
  sky.draw(() => {
    noStroke();
    rect(-300, -200, 600, 400);
  });
  plum.draw(() => {
    noStroke();
    circle(-120, 20, 220);
  });
  orange.draw(() => {
    noStroke();
    circle(120, 20, 220);
  });
  press.print();
}
