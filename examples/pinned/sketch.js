// Pinned and sheet drawing in one print, and a card with inverted type at sizes from
// 40 to 300 px wide.

const W = 1200;
const H = 720;
const url = new URLSearchParams(location.search);
let press;
let lowText = url.get("text") === "low";
const sw = {};
const textCache = new Map();

function setup() {
  const cnv = createCanvas(W, H, WEBGL);
  cnv.parent(document.querySelector("main"));
  cnv.elt.style.display = "block";
  press = riso.createPress({
    inks: ["black"],
    units: "px",
    seed: 4,
    display: { quality: url.get("quality") ?? "normal" },
  });
  press.view.zoom = Number(url.get("zoom") ?? 1);
  press.view.x = Number(url.get("x") ?? 0);
  press.view.y = Number(url.get("y") ?? 0);
  if (url.get("effects") === "0") setEffects(false);
  for (const pinned of [false, true]) {
    const k = pinned ? "p" : "s";
    sw[k] = {
      ink: press.swatch({ black: 1 }, { pinned }),
      paper: press.swatch({ black: 0 }, { pinned }),
      flip: press.swatch({ black: 1 }, { mode: "invert", pinned }),
    };
  }
  panZoom(cnv.elt, { inside: (x, y) => x < 860 && y < H });
}

function setEffects(on) {
  press.effects = on
    ? {}
    : Object.fromEntries(
        ["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]),
      );
}

// The type as an image: white on transparent, drawn by the browser's 2D canvas at `px` pixels
// wide (rounded up to a power of two, so zooming re-renders it a few times, not every frame).
function typeImage(px) {
  const w = lowText ? 64 : 2 ** Math.ceil(Math.log2(Math.max(16, Math.min(px, 2048))));
  let g = textCache.get(w);
  if (!g) {
    g = createGraphics(w, Math.round(w * 0.3));
    g.pixelDensity(1);
    g.clear();
    g.fill(255);
    g.noStroke();
    g.textFont("Georgia");
    g.textStyle(BOLD);
    g.textAlign(CENTER, CENTER);
    g.textSize(w * 0.12);
    g.text("being the best", w / 2, g.height / 2);
    textCache.set(w, g);
  }
  return g;
}

// The card: black, paper dots, paper rays, and the type inverted over all of it.
// (x, y) is the card's top-left in the drawing's coordinates (WEBGL: origin at the canvas
// center), `w` its width there, `screen` its width on screen in device pixels.
function card(s, x, y, w, screen) {
  const u = w / 100;
  s.ink.draw(() => rect(x, y, w, w, 6 * u));
  s.paper.draw(() => {
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        if ((r + c) % 2 || r === 2 || (r === 1 && c % 2 === 1)) continue;
        circle(x + (10 + c * 20) * u, y + (10 + r * 20) * u, 11 * u);
      }
    }
  });
  s.paper.draw(() => {
    const cx = x + 50 * u;
    const cy = y + 62 * u;
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      const b = a + 0.07;
      triangle(
        cx,
        cy,
        cx + Math.cos(a) * 26 * u,
        cy + Math.sin(a) * 26 * u,
        cx + Math.cos(b) * 26 * u,
        cy + Math.sin(b) * 26 * u,
      );
    }
  });
  s.flip.draw(() => {
    push();
    translate(x + 50 * u, y + 64 * u);
    rotate(-0.16);
    image(typeImage(screen * pixelDensity()), -42 * u, -12.6 * u, 84 * u, 25.2 * u);
    pop();
  });
}

function draw() {
  press.clear();
  // The board, in sheet coordinates (the sheet's top-left is at -W/2, -H/2 at the default view).
  const z = press.view.zoom;
  const x0 = -W / 2;
  const y0 = -H / 2;
  card(sw.s, x0 + 60, y0 + 60, 300, 300 * z);
  [40, 80, 150, 300].forEach((w, i) => {
    card(sw.s, x0 + 400 + [0, 60, 160, 330][i], y0 + 420, w, w * z);
  });
  // Pinned, in canvas pixels, drawn after the board so it sits on top.
  card(sw.p, x0 + 870, y0 + 40, 300, 300);
  [40, 80, 150].forEach((w, i) => {
    card(sw.p, x0 + 870 + [0, 60, 160][i], y0 + 400, w, w);
  });
  press.print();
}

function keyPressed() {
  if (key === "t") lowText = !lowText;
  if (key === "e") setEffects(press.effects.streaks === false);
  if (key === "0") Object.assign(press.view, { x: 0, y: 0, zoom: 1 });
}

// Pan and zoom the view on the board (where `inside` says): drag to pan; pinch, the mouse wheel or
// a trackpad pinch to zoom. An app wires its own gestures to press.view the same way.
function panZoom(el, { inside, minZoom = 0.05, maxZoom = 8 }) {
  el.style.touchAction = "none";
  const pts = new Map();
  let last = null;
  const at = (e) => {
    const r = el.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  // Zoom by k about the canvas point (x, y), keeping the sheet under it in place.
  const zoomAbout = (k, x, y) => {
    const v = press.view;
    const z = Math.min(maxZoom, Math.max(minZoom, v.zoom * k));
    v.x += x / v.zoom - x / z;
    v.y += y / v.zoom - y / z;
    v.zoom = z;
  };
  // The middle of the pointers down, and how far apart the first two are.
  const shape = () => {
    const a = [...pts.values()];
    const cx = a.reduce((s, q) => s + q[0], 0) / a.length;
    const cy = a.reduce((s, q) => s + q[1], 0) / a.length;
    return { cx, cy, d: a.length > 1 ? Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]) : 0 };
  };
  el.addEventListener("pointerdown", (e) => {
    const q = at(e);
    if (!pts.size && !inside(q[0], q[1])) return;
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, q);
    last = shape();
  });
  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, at(e));
    const now = shape();
    press.view.x -= (now.cx - last.cx) / press.view.zoom;
    press.view.y -= (now.cy - last.cy) / press.view.zoom;
    if (last.d > 0 && now.d > 0) zoomAbout(now.d / last.d, now.cx, now.cy);
    last = now;
  });
  const up = (e) => {
    pts.delete(e.pointerId);
    last = pts.size ? shape() : null;
  };
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  // A trackpad pinch arrives as the wheel with ctrl held, in finer steps than a mouse wheel.
  el.addEventListener(
    "wheel",
    (e) => {
      const [x, y] = at(e);
      if (!inside(x, y)) return;
      e.preventDefault();
      zoomAbout(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), x, y);
    },
    { passive: false },
  );
  // Safari on a Mac sends a trackpad pinch as gesture events.
  let scale = 1;
  el.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    scale = 1;
  });
  el.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    const [x, y] = at(e);
    zoomAbout(e.scale / scale, x, y);
    scale = e.scale;
  });
}
