// Artwork as data: a card described in plain JSON (shapes, a pattern, type), placed on the sheet
// six times, each as its own card. It prints with two inks; each card turns a little.
// Click a card to bring it to the front.

let press, art;
const cards = [];

const card = {
  schema: "riso-artwork",
  version: 1,
  units: "px",
  // Swatches name ink amounts by drum: 0 is the first ink, 1 the second.
  swatches: { ink: { inks: { 0: 1 } }, tint: { inks: { 1: 0.35 } }, full: { inks: { 1: 1 } } },
  items: [
    {
      type: "frame",
      w: 240,
      h: 320,
      corner: 12,
      border: { width: 3, swatch: "ink" },
      items: [
        // The card's paper: no ink, and knockout clears whatever is printed under it.
        { type: "rect", x: 0, y: 0, w: 240, h: 320, corner: 12, swatch: "paper", knockout: true },
        { type: "rect", x: 0, y: 0, w: 240, h: 320, corner: 12, swatch: "tint" },
        {
          type: "ellipse",
          x: 30,
          y: 40,
          w: 180,
          h: 180,
          swatch: "full",
          pattern: { kind: "lines", spacing: 9, weight: 0.5 },
        },
        { type: "rect", x: 20, y: 240, w: 200, h: 60, corner: 8, swatch: "ink" },
        {
          type: "text",
          x: 20,
          y: 240,
          w: 200,
          h: 60,
          text: "hello",
          size: 36,
          weight: 700,
          align: "center",
          verticalAlign: "middle",
          swatch: "paper",
          knockout: true,
        },
      ],
    },
  ],
};

function setup() {
  createCanvas(800, 500, WEBGL);
  press = riso.createPress({ inks: ["blue", "fluorescentPink"], units: "px", paper: "natural" });
  art = riso.artwork(press, { defaultFont: "Georgia" });
  for (let i = 0; i < 6; i++) {
    // run: each card prints as its own run, as if printed separately and laid on the others.
    cards.push(art.place(card, { x: 20 + i * 105, y: 60 + (i % 2) * 80, rotate: (i - 2.5) * 3, run: {} }));
  }
}

function draw() {
  const t = millis() / 1000;
  for (let i = 0; i < cards.length; i++) cards[i].move({ rotate: (i - 2.5) * 3 + sin(t + i) * 4 });
  art.draw();
  press.print();
}

function mousePressed() {
  // The canvas's top-left is (0, 0) here, as the artwork's units are pixels.
  const hit = art.placedAt(mouseX, mouseY);
  if (hit) art.order([...cards.filter((c) => c !== hit), hit]);
}
