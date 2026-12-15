// Every screen, one per drum, each printing a ramp from 0 to 100% and a circle. Keys: up/down
// change every drum's lpi (the bayer dither's size follows it; grain is fixed at 1/120 inch).
const SCREENS = ["dot", "square", "elliptical", "line", "grain", "bayer"];
const INKS = ["black", "fluorescentPink", "blue", "teal", "fluorescentOrange", "purple"];

let press;
let lpi = 13;

function setup() {
  createCanvas(720, 540, WEBGL).parent("sketch");
  press = riso.createPress({ inks: INKS, screens: SCREENS, paper: "natural", seed: 2 });
  press.boil = { rate: 0 };
  SCREENS.forEach((_, i) => {
    const d = press.drum(i);
    d.offset = [0, 0];
    d.draw(() => {
      noStroke();
      const y = -270 + i * 90;
      for (let x = 0; x < 540; x++) {
        fill((x / 539) * 255);
        rect(-360 + x, y + 12, 1, 66);
      }
      fill(255);
      circle(250, y + 45, 66);
      fill(128);
      circle(320, y + 45, 66);
    });
  });
}

function keyPressed() {
  if (keyCode === UP_ARROW) lpi = Math.min(60, lpi + 2);
  if (keyCode === DOWN_ARROW) lpi = Math.max(3, lpi - 2);
}

function draw() {
  for (const d of press.drums) d.screen.lpi = lpi;
  press.print();
}
