// Replays an app's recorded session (the test server's recorder: `draws[].scene`, `artworks`) on one
// engine build, in this page, and times every frame with the GPU finished (a one-pixel read-back:
// gl.finish() returns early in Chromium). Two passes over the same frames: "cold" (everything made
// when first needed, as when cards first appear) and "warm" (after type and caches have settled).
// The press is the one the session printed with (press.json); the app's fonts are supplied when
// `app` points at its public folder, as the app supplies them.

const P5 = "/packages/drumroll-layout/node_modules/p5/lib/p5.min.js";

/** The scripts of an engine build: "head" is this checkout's dist/, anything else a release in
 *  .devdata/engines/<version>/ (fetched by run.mjs). */
function engineFiles(name) {
  if (name === "head") return ["/packages/drumroll-p5/dist/drumroll-p5.js", "/packages/drumroll-layout/dist/drumroll-layout.js"];
  const dir = `/.devdata/engines/${name}/riso-strands-${name}`;
  return [`${dir}/riso-strands.js`, `${dir}/riso-strands-artwork.js`];
}

const script = (src) =>
  new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error(`couldn't load ${src}`));
    document.head.append(s);
  });

/** The frames to replay: each recorded draw's placements ("same" repeats the last) and view. */
export function framesOf(rec, every = 1) {
  const out = [];
  let scene = null;
  for (const d of rec.draws) {
    if (!d.scene) continue;
    if (d.scene !== "same") scene = d.scene;
    out.push({ t: d.t, scene, view: d.view ?? null });
  }
  return out.filter((_, i) => i % every === 0);
}

/** The faces an app supplies (its own list and its stylesheets' Latin files), only the families the
 *  session's artworks name. */
export async function appFonts(app, artworks) {
  if (!app) return [];
  const named = new Set();
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") {
      if (typeof o.font === "string") named.add(o.font);
      Object.values(o).forEach(walk);
    }
  };
  walk(artworks);
  const get = (u) => fetch(app + u).then((r) => (r.ok ? r.text() : ""), () => "");
  const own = JSON.parse((await get("cards.json")) || "{}").fonts ?? [];
  const faces = own.map((f) => ({ family: f.family, weight: f.weight || 400, italic: !!f.italic, url: app + f.url }));
  for (const sheet of ["fonts-ofl/fonts.css", "fonts-ofl/library.css"]) {
    for (const [, block] of (await get(sheet)).matchAll(/@font-face\s*{([^}]*)}/g)) {
      const field = (k) => block.match(new RegExp(`${k}\\s*:\\s*([^;]+)`))?.[1].trim();
      if (!field("unicode-range")?.startsWith("U+0000-00FF")) continue;
      const url = field("src")?.match(/url\(([^)]+)\)/)?.[1].replace(/['"]/g, "");
      if (!url) continue;
      faces.push({ family: field("font-family").replace(/['"]/g, ""), weight: Number(field("font-weight")) || 400, italic: field("font-style") === "italic", url: `${app}fonts-ofl/${url}` });
    }
  }
  return faces.filter((f) => named.has(f.family));
}

/** Sets a press to the session's settings (press.json), as the app does. */
export function applyPress(press, cfg) {
  press.drums.forEach((d, i) => {
    const s = cfg.drums[i];
    d.screen.lpi = s.lpi;
    d.screen.angle = s.angle;
    d.density = s.density;
    d.offset = s.offset.map((v) => v * cfg.registration);
  });
  press.effects = { ...cfg.effects };
  const reg = (press.registrationDefault ?? 0.15) * cfg.boil.registrationScale;
  const { registrationScale, ...boil } = cfg.boil;
  press.boil = { ...boil, registration: reg };
}

const quantile = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN;
};
/** Median, 90th, 99th (ms) and the share of frames over one and two 60 Hz frames. */
export function summarize(ms) {
  const r1 = (v) => Math.round(v * 10) / 10;
  const share = (limit) => r1((100 * ms.filter((v) => v > limit).length) / ms.length);
  return { n: ms.length, median: r1(quantile(ms, 0.5)), p90: r1(quantile(ms, 0.9)), p99: r1(quantile(ms, 0.99)), over16: share(16.7), over33: share(33.4) };
}

export async function replay({ engine, rec: recUrl, app = "", every = 4, shots = [], say = () => {} }) {
  say(`loading ${engine}…`);
  await script(P5);
  for (const f of engineFiles(engine)) await script(f);
  const { riso, p5 } = globalThis;
  const cfg = await (await fetch(new URL("./press.json", import.meta.url))).json();
  const rec = await (await fetch(recUrl)).json();
  const frames = framesOf(rec, every);
  const fonts = await appFonts(app, rec.artworks);
  const board = /runs/.test(riso.VERSION);

  const [W, H] = rec.window;
  let p;
  let job = () => {};
  await new Promise((ok) => {
    new p5((pp) => {
      pp.setup = () => {
        pp.createCanvas(W, H, pp.WEBGL);
        pp.noLoop();
        p = pp;
        ok();
      };
      pp.draw = () => job();
    });
  });
  const press = riso.createPress(p, { inks: cfg.inks, paper: cfg.paper, screens: cfg.screens, seed: cfg.seed, units: "px", display: cfg.display });
  applyPress(press, cfg);
  const art = riso.artwork(press, { atlasSize: cfg.atlasSize, defaultFont: cfg.defaultFont, fonts, ...(board ? { board: true } : {}) });
  // The app loads its fonts before it shows anything. ready() waits for a settled draw, so keep drawing.
  if (fonts.length && art.ready) {
    say(`${fonts.length} faces: waiting for art.ready()`);
    let done = false;
    const ready = art.ready().then(() => (done = true));
    for (let i = 0; i < 600 && !done; i++) {
      art.draw();
      await new Promise((r) => setTimeout(r, 16));
    }
    if (!done) throw new Error("art.ready() didn't resolve in 10 s");
    await ready;
  }

  const gl = p.drawingContext;
  const px = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  const yieldToBrowser = () => new Promise((r) => setTimeout(r, 0));

  // The placements, kept in slots as the app keeps them: an artwork swapped in place, moved, reordered.
  const parsed = new Map();
  const artworkOf = (id) => {
    if (!parsed.has(id)) parsed.set(id, riso.artwork.parse(rec.artworks[id]).artwork);
    return parsed.get(id);
  };
  const slots = [];
  const place = (f) => {
    const list = f.scene;
    for (let j = 0; j < list.length; j++) {
      const [id, x, y, scale, rotate, pinned, frame] = list[j];
      const at = { x, y, scale, rotate, pinned: !!pinned, frame: !!frame };
      if (!slots[j]) slots[j] = { id, pl: art.place(artworkOf(id), at) };
      else {
        if (slots[j].id !== id) {
          slots[j].pl.set(artworkOf(id));
          slots[j].id = id;
        }
        slots[j].pl.move(at);
      }
    }
    while (slots.length > list.length) slots.pop().pl.remove();
    art.order(slots.map((s) => s.pl));
    if (f.view) Object.assign(press.view, f.view);
    press.time = f.t / 1000;
  };

  const images = {};
  const pass = async (label) => {
    const ms = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i];
      job = () => {
        place(f);
        art.draw();
        press.print();
      };
      sync();
      const t = performance.now();
      await p.redraw();
      sync();
      ms.push(performance.now() - t);
      if (label === "warm" && shots.includes(i)) images[i] = p.canvas.toDataURL("image/png");
      if (i % 20 === 0) say(`${engine} ${label} ${i}/${frames.length}`);
      await yieldToBrowser();
    }
    return ms;
  };

  const cold = await pass("cold");
  for (let i = 0; i < 300 && art.stats?.pending; i++) {
    job = () => art.draw();
    await p.redraw();
    await yieldToBrowser();
  }
  const warm = await pass("warm");
  const result = {
    engine,
    version: riso.VERSION,
    board,
    fonts: fonts.length,
    window: rec.window,
    dpr: devicePixelRatio,
    frames: frames.length,
    cold,
    warm,
    shots: images,
    ua: navigator.userAgent,
  };
  const c = summarize(cold), w = summarize(warm);
  result.summary = `${engine} (${riso.VERSION}${board ? ", board" : ""}), ${frames.length} frames, ms\ncold ${JSON.stringify(c)}\nwarm ${JSON.stringify(w)}`;
  return result;
}
