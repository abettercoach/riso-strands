// Layers, after Sol LeWitt and Risotto Studio: four inks, each a line screen in its own direction
// (gray vertical, yellow horizontal, red and blue on the diagonals), in every combination:
// sixteen squares, one blank. The print order turns every three seconds, and the overlaps change
// with it, as translucent inks do. Mouse x sets how coarse the lines are; click for the next
// order.
// Who it's after, and sources: the README in examples/ideas.

const INKS = ["gray", "yellow", "red", "blue"];
const ANGLES = [90, 0, 45, -45];
const ORDERS = [
  [0, 1, 2, 3],
  [3, 2, 1, 0],
  [1, 3, 0, 2],
  [2, 0, 3, 1],
];

let press;
let order = 0;
let turned = 0;

function setup() {
  createCanvas(600, 600, WEBGL);
  press = riso.createPress({ inks: INKS, screens: "line", paper: "brightWhite", seed: 6 });
  press.boil = { rate: 4 };
  INKS.forEach((ink, i) => {
    const d = press.drum(ink);
    d.screen.angle = ANGLES[i];
    d.draw(() => {
      noStroke();
      // 75%, so the lines stay lines and the paper shows between them.
      fill(190);
      for (let k = 1; k < 16; k++) {
        if (!(k & (1 << i))) continue;
        const x = -270 + (k % 4) * 138;
        const y = -270 + Math.floor(k / 4) * 138;
        rect(x, y, 126, 126);
      }
    });
  });
}

function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) {
    order++;
    turned = millis();
  }
}

function draw() {
  if (millis() - turned > 3000) {
    order++;
    turned = millis();
  }
  press.order = ORDERS[order % ORDERS.length];
  const inside = mouseX > 0 && mouseX < width && mouseY > 0 && mouseY < height;
  const lpi = inside ? 5 + 15 * (mouseX / width) : 9;
  for (const d of press.drums) d.screen.lpi = lpi;
  press.print();
}
