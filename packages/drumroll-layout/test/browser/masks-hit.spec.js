// Masks clip a group to their union; hit testing and bounds follow what prints.
import { expect, test } from "@playwright/test";
import { SETUP, sketch } from "./helpers.js";

test("a group's mask shapes clip its items to their union, and don't print", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "group", mask: [
         { type: "ellipse", x: 4, y: 4, w: 40, h: 40 },
         { type: "rect", x: 80, y: 10, w: 30, h: 30, rotate: 45 },
         { type: "triangle", x: 50, y: 40, w: 20, h: 20 } ],
       items: [{ type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1 } }] },
       { type: "rect", x: 0, y: 60, w: 128, h: 4, inks: { 0: 1 } }]));
     art.draw();
     return { ell: drumAt(0, 24, 24), ellCorner: drumAt(0, 6, 6), between: drumAt(0, 64, 20),
              diamondTip: drumAt(0, 95, 6), diamondCorner: drumAt(0, 82, 12), tri: drumAt(0, 60, 55),
              outside: drumAt(0, 60, 62) };`,
  );
  expect(r.ell).toBe(255);
  expect(r.ellCorner).toBe(0);
  expect(r.between).toBe(0);
  // The square turned 45° is a diamond: its tip sticks out above the unturned square.
  expect(r.diamondTip).toBe(255);
  expect(r.diamondCorner).toBe(0);
  expect(r.tri).toBe(255);
  expect(r.outside).toBe(255);
});

test("hit testing: topmost object, through turns, clips, masks and locks; bounds", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const a = doc([{ type: "frame", w: 100, h: 100, items: [
       { type: "rect", x: 0, y: 0, w: 100, h: 100, inks: { 0: 0.2 }, name: "back" },
       { type: "ellipse", x: 20, y: 20, w: 60, h: 60, inks: { 0: 1 }, name: "disc" },
       { type: "rect", x: 80, y: 0, w: 40, h: 20, inks: { 0: 1 }, name: "clipped" },
       { type: "group", name: "g", mask: [{ type: "rect", x: 0, y: 80, w: 20, h: 20 }],
         items: [{ type: "rect", x: 0, y: 70, w: 100, h: 30, inks: { 0: 1 }, name: "masked" }] },
       { type: "rect", x: 40, y: 0, w: 20, h: 10, inks: { 0: 1 }, name: "locked", locked: true },
     ] }]);
     const pl = art.place(a, { x: 200, y: 100, scale: 2, rotate: 90 });
     const name = (x, y, o) => art.hit(pl, x, y, o)?.object.name ?? null;
     // Scaled 2 and turned 90° about the card's center, which lands at (300, 200).
     const at = (u, v) => { const c = [50, 50]; const dx = (u - c[0]) * 2, dy = (v - c[1]) * 2; return [300 - dy, 200 + dx]; };
     const hit = art.hit(pl, ...at(50, 90));
     return {
       disc: name(...at(50, 50)), back: name(...at(5, 50)), clipped: name(...at(95, 10)), clippedOff: name(...at(110, 10)),
       masked: name(...at(10, 90)), maskedOut: name(...at(50, 90)), group: hit?.groups.map((g) => g.name),
       locked: name(...at(50, 5)), lockedOn: name(...at(50, 5), { locked: true }), outside: name(...at(150, 50)),
       bounds: art.bounds(pl, art.hit(pl, ...at(50, 50)).path),
       placed: art.placedAt(...at(50, 50)) === pl, nothere: art.placedAt(0, 0),
     };`,
  );
  expect(r.disc).toBe("disc");
  expect(r.back).toBe("back");
  // The part of "clipped" past the frame's edge isn't there.
  expect(r.clipped).toBe("clipped");
  expect(r.clippedOff).toBe(null);
  expect(r.masked).toBe("masked");
  expect(r.maskedOut).toBe("back");
  expect(r.locked).toBe("back");
  expect(r.lockedOn).toBe("locked");
  expect(r.outside).toBe(null);
  expect(r.bounds.box).toEqual({ x: 20, y: 20, w: 60, h: 60 });
  // The disc's top-left corner (20, 20) prints at at(20, 20) = (360, 140).
  expect(r.bounds.corners[0][0]).toBeCloseTo(360, 6);
  expect(r.bounds.corners[0][1]).toBeCloseTo(140, 6);
  expect(r.placed).toBe(true);
  expect(r.nothere).toBe(null);
});
