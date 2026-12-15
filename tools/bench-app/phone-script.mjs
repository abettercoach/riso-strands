// Writes a script for a staged session (phone-record.page.js, ?script=<name>) from a written list
// of gestures instead of a recorded session, so no hand is needed.
//
//   node tools/bench-app/phone-script.mjs <session.mjs> [--board=<a kept script, to start from its saved board>]
//
// The session file's default export is { name, window: [w, h], target, session(s) }: target is the
// selector of the element the app takes touches on, and s places touches in that window's CSS
// pixels, 60 a second as a phone's are, from 8 s after the page begins to load:
//   s.wait(ms) · s.tap(x, y) · s.drag(points, ms, wobble?) · s.pinch(x, y, from, to, ms, angle?)
//   s.record() where the recording starts (else at the first touch), s.stop() where it ends
// wobble(u), with u from 0 to 1 along the drag, gives [dx, dy] to add. Without --board the app
// starts with nothing saved. The script goes to .devdata/phone/scripts/<name>.json.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const STEP = 1000 / 60;
const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;

/**
 * @param {{name: string, window: number[], target: string, session: (s: any) => void}} written
 * @param {Record<string, string>} [storage] What the browser has kept for the app when the page opens.
 */
export function write(written, storage = {}) {
  /** @type {any[]} */
  const events = [];
  let t = 8000;
  let id = 0;
  let from = -1;
  let to = -1;
  const put = (/** @type {string} */ type, /** @type {number} */ finger, /** @type {number} */ x, /** @type {number} */ y, prim = true) =>
    events.push({ t: r1(t), type: `pointer${type}`, sel: written.target, x: r1(x), y: r1(y), id: finger, pt: "touch", b: type === "move" ? -1 : 0, bs: type === "up" ? 0 : 1, prim, d: 0 });
  const s = {
    wait(/** @type {number} */ ms) {
      t += ms;
    },
    record() {
      from = t;
    },
    stop() {
      to = t;
    },
    tap(/** @type {number} */ x, /** @type {number} */ y) {
      const f = ++id;
      put("down", f, x, y);
      t += 60;
      put("up", f, x, y);
    },
    /** One finger along the points, at an even speed. */
    drag(/** @type {number[][]} */ points, /** @type {number} */ ms, wobble = (/** @type {number} */ _u) => [0, 0]) {
      const f = ++id;
      const lengths = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i][0], p[1] - points[i][1]));
      const whole = lengths.reduce((a, b) => a + b, 0) || 1;
      const at = (/** @type {number} */ u) => {
        let d = u * whole;
        let i = 0;
        while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
        const k = lengths[i] ? Math.min(1, d / lengths[i]) : 0;
        const w = wobble(u);
        return [points[i][0] + (points[i + 1][0] - points[i][0]) * k + w[0], points[i][1] + (points[i + 1][1] - points[i][1]) * k + w[1]];
      };
      const n = Math.max(1, Math.round(ms / STEP));
      put("down", f, ...at(0));
      let last = at(0);
      for (let i = 1; i <= n; i++) {
        t += STEP;
        last = at(i / n);
        put("move", f, last[0], last[1]);
      }
      put("up", f, last[0], last[1]);
    },
    /** Two fingers about (x, y), from one distance apart to another. */
    pinch(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ d0, /** @type {number} */ d1, /** @type {number} */ ms, angle = 0) {
      const a = ++id;
      const b = ++id;
      const ends = (/** @type {number} */ d) => [x - (d / 2) * Math.cos(angle), y - (d / 2) * Math.sin(angle), x + (d / 2) * Math.cos(angle), y + (d / 2) * Math.sin(angle)];
      let e = ends(d0);
      put("down", a, e[0], e[1]);
      t += STEP;
      put("down", b, e[2], e[3], false);
      const n = Math.max(1, Math.round(ms / STEP));
      for (let i = 1; i <= n; i++) {
        t += STEP;
        e = ends(d0 + ((d1 - d0) * i) / n);
        put("move", a, e[0], e[1]);
        put("move", b, e[2], e[3], false);
      }
      put("up", b, e[2], e[3], false);
      t += STEP;
      put("up", a, e[0], e[1]);
    },
  };
  written.session(s);
  if (from < 0) from = events[0]?.t ?? 8000;
  if (to < 0) to = t;
  return { name: written.name, written: true, at: new Date().toISOString(), window: written.window, from: r1(from), pre: 0, to: r1(to), events, storage };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const opt = Object.fromEntries(process.argv.slice(3).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
  const dir = path.join(root, ".devdata/phone/scripts");
  const written = (await import(pathToFileURL(path.resolve(process.argv[2])).href)).default;
  const script = write(written, opt.board ? JSON.parse(fs.readFileSync(path.join(dir, `${opt.board}.json`), "utf8")).storage : {});
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${script.name}.json`), JSON.stringify(script));
  console.log(`script "${script.name}": ${script.events.length} touches for a ${script.window.join(" × ")} window; it records from ${(script.from / 1000).toFixed(1)} s to ${(script.to / 1000).toFixed(1)} s after the page begins to load${opt.board ? `, starting from the saved board of "${opt.board}"` : ", starting with nothing saved"}`);
}
