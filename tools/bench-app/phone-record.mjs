// Serves an app that runs on its own server to a phone on the same network, unchanged except for a
// recorder (phone-record.page.js, added to the end of the app's artwork script): a Record button on
// the page, and a recording of where each frame's time goes, posted back here.
//
//   node tools/bench-app/phone-record.mjs [--from=8009] [--port=8091] [--engine=<a release's folder>]
//     [--own=<a release's folder>] [--passes=new]
//
// With --engine, the app's side-release scripts (riso-strands-runs/riso-strands*.js) come from that
// folder instead of the app's own copy, to try another release without changing the app.
// With --own, the app's own engine scripts (riso-strands*.js beside the page, which the app loads
// with ?engine=beta) come from that folder.
// With --passes=new, the app's own engine (riso-strands-artwork.js) draws the artwork and prints
// with drumroll's passes (new-passes.js); its other release is left alone.
//
// A phone left on /__phone-standby (and on the page a plan ends with) takes the plans named in
// .devdata/phone/queue.json, a list of plan names, one after the other: runs without anyone at
// the phone. What it last said (when, how fast its JavaScript runs) is in .devdata/phone/standby.json.
//
// Recordings go to .devdata/phone/ with a summary beside each (phone-report.mjs). Each recording's
// session is kept as a script in .devdata/phone/scripts/, to play again with ?script=<name> (see
// phone-record.page.js); phone-script.mjs writes a script without a recording.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { report, runStats, seriesReport } from "./phone-report.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const opt = Object.fromEntries(process.argv.slice(2).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
const FROM = Number(opt.from ?? 8009);
const PORT = Number(opt.port ?? 8091);
const outDir = opt.out ? path.resolve(opt.out) : path.join(root, ".devdata/phone");
fs.mkdirSync(outDir, { recursive: true });
const recorder = () => fs.readFileSync(new URL("./phone-record.page.js", import.meta.url), "utf8");
const scriptFile = (/** @type {string} */ name) => path.join(outDir, "scripts", `${name}.json`);
const ENGINE = opt.engine ? path.resolve(opt.engine) : "";
const OWN = opt.own ? path.resolve(opt.own) : "";
const PASSES = opt.passes === "new";
/** new-passes.js and what it imports, as one script (built per request, so edits show). */
const newPasses = () =>
  buildSync({ entryPoints: [fileURLToPath(new URL("./new-passes.js", import.meta.url))], bundle: true, format: "iife", write: false }).outputFiles[0].text;

// A plan's steps come from the server's two names in turn (its address on the network and its
// Bonjour name; localhost and 127.0.0.1 on this machine): a page from another site loads in a new
// browser process. On an iPhone, the app's page falls into a slow state after about six loads in
// one process (JavaScript at half speed or less, while a small page in the same process still reads
// as usual): a new process starts fresh. Used for a phone only once its standby page has reached
// the other name.
const LAN = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address ?? "";
let BONJOUR = "";
try {
  BONJOUR = `${execSync("scutil --get LocalHostName", { encoding: "utf8" }).trim().toLowerCase()}.local`;
} catch {}
let altOk = false;
const otherName = (/** @type {string} */ host) =>
  host === "localhost" ? "127.0.0.1" : host === "127.0.0.1" ? "localhost" : !BONJOUR || !LAN ? host : host === LAN ? BONJOUR : host === BONJOUR ? LAN : host;
const hostOf = (/** @type {http.IncomingMessage} */ req) => (req.headers.host ?? "localhost").replace(/:\d+$/, "").toLowerCase();
/** Seconds a phone rests on the standby page before it's handed a queued plan. */
const REST = Number(opt.rest ?? 45);
// A browser process on an iPhone can start in an odd state (the page's JavaScript reading at about
// half, the frame's script 1.6 times slower): timings from it are thrown out. A plan with such a
// run goes to the end of the queue when it ends, twice at most; the next gets a new process.
const GOOD = String(opt.good ?? "1.5-2.1").split("-").map(Number);
/** @type {Set<string>} */
const spoiled = new Set();
/** @type {Map<string, number>} */
const again = new Map();
/** The standby page, saying what was just done. */
const standby = (/** @type {http.IncomingMessage} */ req, /** @type {http.ServerResponse} */ res, /** @type {string} */ done) => {
  const other = otherName(hostOf(req));
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(
    fs
      .readFileSync(new URL("./phone-standby.html", import.meta.url), "utf8")
      .replace('"__DONE__"', JSON.stringify(done))
      .replace('"__OTHER__"', JSON.stringify(other === hostOf(req) ? "" : `http://${other}:${PORT}`)),
  );
};

const server = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (req.method === "POST" && url === "/__phone-record") {
    /** @type {Buffer[]} */
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      try {
        const rec = JSON.parse(Buffer.concat(parts).toString("utf8"));
        const name = `rec-${rec.at.replace(/[:.]/g, "-")}`;
        // A recording carries its page's session from the moment it began to load: kept as a script
        // that plays it again (?script=<name>), under the name it was captured as or one made from
        // its time, and as "last".
        const s = rec.session;
        delete rec.session;
        let lines = "";
        if (s?.full) lines = "\nNo script of this session: the page had been open too long.";
        else if (s) {
          rec.script = /^[a-z0-9-]{1,40}$/.test(s.name) && s.name !== "last" ? s.name : `r${rec.at.slice(8, 10)}-${rec.at.slice(11, 19).replace(/:/g, "")}`;
          const script = { name: rec.script, at: rec.at, recording: name, href: rec.href, ua: rec.ua, device: s.device, window: rec.window, dpr: rec.dpr, engine: rec.engine, from: s.from, pre: s.pre, to: s.to, late: s.late, hand: { ...runStats(rec), file: name }, events: s.events, draws: s.draws, marks: s.marks, storage: s.storage };
          const file = scriptFile(rec.script);
          fs.mkdirSync(path.dirname(file), { recursive: true });
          // An earlier script of the same name is kept beside it.
          if (fs.existsSync(file)) fs.renameSync(file, file.replace(/\.json$/, `.${fs.statSync(file).mtime.toISOString().replace(/[:.]/g, "-")}.json`));
          fs.writeFileSync(file, JSON.stringify(script));
          fs.writeFileSync(scriptFile("last"), JSON.stringify(script));
          const first = s.events[0]?.t ?? s.from;
          lines = `\nKept as the script "${rec.script}" (and "last"): ${s.events.length} touches and keys; played again, it takes ${Math.max(0, (s.from - Math.min(first, s.from)) / 1000).toFixed(0)} s of what came before the recording, then the recorded ${((s.to - s.from) / 1000).toFixed(0)} s (which begin ${(s.from / 1000).toFixed(0)} s after the page began to load).`;
        }
        fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(rec));
        const ofPlan = /[?&]plan=([a-z0-9-]{1,40})(&|$)/.exec(rec.href ?? "")?.[1];
        if (ofPlan && /iPhone/.test(rec.ua ?? "") && !(rec.js?.loop >= GOOD[0] && rec.js?.loop <= GOOD[1])) spoiled.add(ofPlan);
        const text = `${report(rec)}${lines}`;
        fs.writeFileSync(path.join(outDir, `${name}.txt`), `${text}\n`);
        console.log(`\n${text}\n`);
        // A played session: the first run of a script that has no session of its own to compare
        // with (a written one) becomes what later runs on that device are compared with; and the
        // runs of a series (which may come to recorders on two ports) are put beside each other.
        const g = rec.staged;
        if (g?.mode === "script" && /^[A-Za-z0-9-]{1,40}$/.test(g.name) && /^[a-z0-9]{1,16}$/.test(g.series)) {
          const script = fs.existsSync(scriptFile(g.name)) ? JSON.parse(fs.readFileSync(scriptFile(g.name), "utf8")) : {};
          const device = /iPhone|iPad|Android/.exec(rec.ua)?.[0] ?? "desktop";
          if (script.events && !script.marks?.length && !script.ref?.[device]) {
            script.ref = { ...script.ref, [device]: g.marks };
            fs.writeFileSync(scriptFile(g.name), JSON.stringify(script));
          }
          const file = path.join(outDir, `series-${g.series}.json`);
          const series = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { name: g.name, alt: g.alt, hand: script.hand, runs: {} };
          series.runs[g.run] = { ...runStats(rec), file: name };
          fs.writeFileSync(file, JSON.stringify(series));
          const all = seriesReport(series);
          fs.writeFileSync(file.replace(/\.json$/, ".txt"), `${all}\n`);
          console.log(`${all}\n`);
        }
        res.end(`${rec.seconds} s${rec.script ? ` · script "${rec.script}"` : ""}`);
      } catch (e) {
        console.error(e);
        res.writeHead(500).end(String(e));
      }
    });
    return;
  }
  // A note from the page (a load's timeline, a frame's parts): saved, and its text printed.
  if (req.method === "POST" && url === "/__phone-note") {
    /** @type {Buffer[]} */
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      try {
        const o = JSON.parse(Buffer.concat(parts).toString("utf8"));
        const name = `${String(o.kind).replace(/[^a-z]/g, "")}-${o.at.replace(/[:.]/g, "-")}`;
        fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(o));
        fs.writeFileSync(path.join(outDir, `${name}.txt`), `${o.text}\n`);
        console.log(`\n${o.text}\n`);
        res.end("ok");
      } catch (e) {
        console.error(e);
        res.writeHead(500).end(String(e));
      }
    });
    return;
  }
  if (req.method === "POST" && url === "/__phone-error") {
    /** @type {Buffer[]} */
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const text = Buffer.concat(parts).toString("utf8");
      fs.appendFileSync(path.join(outDir, "errors.log"), `${text}\n`);
      try {
        const e = JSON.parse(text);
        console.log(`\nERROR on the page (${e.recording ? "recording" : "not recording"}) ${e.href}\n${e.text}\n`);
      } catch {}
      res.end("ok");
    });
    return;
  }
  // The JavaScript speed check: the same page as over https, to compare (speed-check.html).
  if (req.method === "GET" && url.split("?")[0] === "/__speed") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(fs.readFileSync(new URL("./speed-check.html", import.meta.url)));
    return;
  }
  if (req.method === "POST" && url === "/__phone-speed") {
    /** @type {Buffer[]} */
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", () => {
      const text = Buffer.concat(parts).toString("utf8");
      fs.appendFileSync(path.join(outDir, "speed.log"), `${text}\n`);
      try {
        const e = JSON.parse(text);
        console.log(`SPEED ${/iPhone|iPad|Android/.exec(e.ua)?.[0] ?? "desktop"} ${e.href}: number loop ${e.runs.map((/** @type {number} */ v) => v.toFixed(1)).join(", ")} ns a step; objects ${e.objects.toFixed(1)}; secure ${e.secure}; wasm ${e.wasm}`);
      } catch {}
      res.end("ok");
    });
    return;
  }
  // A script (a session to play again: one a recording carried, or a written one), served to the page.
  const script = req.method === "GET" ? /^\/__phone-script\/([A-Za-z0-9-]{1,40})$/.exec(url.split("?")[0]) : null;
  if (script) {
    if (!fs.existsSync(scriptFile(script[1]))) {
      res.writeHead(404).end("no such script");
      return;
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(fs.readFileSync(scriptFile(script[1])));
    return;
  }
  // Standing by: the page a phone waits on, and what it asks every few seconds. A queued plan is
  // handed out once the phone has rested (REST seconds on the page: a plan warms it).
  if (req.method === "GET" && url.split("?")[0] === "/__phone-standby") {
    standby(req, res, "");
    return;
  }
  if (req.method === "GET" && url.split("?")[0] === "/__phone-ping") {
    res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store", "access-control-allow-origin": "*" });
    res.end("ok");
    return;
  }
  if (req.method === "GET" && url.split("?")[0] === "/__phone-queue") {
    const q = new URL(url, "http://x").searchParams;
    const idle = Number(q.get("idle")) || 0;
    const file = path.join(outDir, "queue.json");
    /** @type {string[]} */
    let queue = [];
    try {
      queue = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {}
    const next = queue.find((name) => /^[a-z0-9-]{1,40}$/.test(name) && fs.existsSync(path.join(outDir, "plans", `${name}.json`)));
    const go = next && idle >= REST ? next : null;
    const why = !queue.length ? "nothing queued" : !next ? `no plan called "${queue[0]}"` : go ? `starting "${go}"` : `"${next}" starts after ${REST - idle} s of rest`;
    if (q.has("alt")) altOk = q.get("alt") === "1";
    const here = { at: new Date().toISOString(), port: PORT, host: hostOf(req), alt: altOk, js: Number(q.get("js")), idle, device: /iPhone|iPad|Android/.exec(req.headers["user-agent"] ?? "")?.[0] ?? "a desktop", queue, why };
    fs.writeFileSync(path.join(outDir, "standby.json"), JSON.stringify(here));
    if (go) {
      fs.writeFileSync(file, JSON.stringify(queue.slice(queue.indexOf(go) + 1)));
      fs.appendFileSync(path.join(outDir, "queue.log"), `${here.at} ${go} started on ${here.device} (port ${PORT}, JavaScript ${here.js} ns, rested ${idle} s)\n`);
      console.log(`${here.at.slice(11, 19)} the plan "${go}" starts on ${here.device}`);
    }
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ plan: go, why }));
    return;
  }
  // A plan: several series from one link, each starting when the one before is saved. The plan
  // (.devdata/phone/plans/<name>.json) is a list of addresses on this server; /__phone-plan/<name>/<i>
  // sends the page on to the i-th, which comes back here for the next.
  const plan = req.method === "GET" ? /^\/__phone-plan\/([a-z0-9-]{1,40})\/(\d+)$/.exec(url.split("?")[0]) : null;
  if (plan) {
    const file = path.join(outDir, "plans", `${plan[1]}.json`);
    if (!fs.existsSync(file)) {
      res.writeHead(404).end("no such plan");
      return;
    }
    /** @type {string[]} */
    const steps = JSON.parse(fs.readFileSync(file, "utf8"));
    const i = Number(plan[2]);
    if (i >= steps.length) {
      const tries = again.get(plan[1]) ?? 0;
      const back = spoiled.delete(plan[1]) && tries < 2;
      if (back) {
        again.set(plan[1], tries + 1);
        const queued = path.join(outDir, "queue.json");
        /** @type {string[]} */
        let queue = [];
        try {
          queue = JSON.parse(fs.readFileSync(queued, "utf8"));
        } catch {}
        fs.writeFileSync(queued, JSON.stringify([...queue, plan[1]]));
        fs.appendFileSync(path.join(outDir, "queue.log"), `${new Date().toISOString()} ${plan[1]} queued again (a run's JavaScript read outside ${GOOD[0]}–${GOOD[1]} ns)\n`);
      }
      standby(req, res, `All ${steps.length} series of "${plan[1]}" are saved${back ? ", and it runs again: a run was in the odd state" : ""}.`);
      return;
    }
    const host = hostOf(req);
    const local = host === "localhost" || host === "127.0.0.1";
    const u = new URL(steps[i], `http://${local || altOk ? otherName(host) : host}:${PORT}`);
    u.searchParams.set("plan", plan[1]);
    u.searchParams.set("step", String(i));
    u.searchParams.set("of", String(steps.length));
    u.searchParams.set("planhome", String(PORT));
    res.writeHead(302, { location: u.href, "cache-control": "no-store" });
    res.end();
    return;
  }
  // Another release's scripts in place of the app's side-release copy, or of its own engine.
  /** @type {[string, RegExp][]} */
  const places = [
    [ENGINE, /\/riso-strands-runs\/(riso-strands(-artwork)?\.js)(\?|$)/],
    [OWN, /^\/(riso-strands(-artwork)?\.js)(\?|$)/],
  ];
  for (const [dir, re] of places) {
    const m = dir && req.method === "GET" ? re.exec(url) : null;
    if (!m) continue;
    const body = fs.readFileSync(path.join(dir, m[1]), "utf8");
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
    res.end(m[2] ? `${body}\n;${recorder()}` : body);
    return;
  }
  // The artwork script gets the recorder; everything else passes through as it is.
  const patch = req.method === "GET" && /\/riso-strands-artwork\.js$/.test(url.split("?")[0]);
  const headers = { ...req.headers, host: `localhost:${FROM}` };
  if (patch) for (const h of ["accept-encoding", "if-none-match", "if-modified-since"]) delete headers[h];
  const up = http.request({ host: "127.0.0.1", port: FROM, path: url, method: req.method, headers }, (r) => {
    if (/text\/html/.test(r.headers["content-type"] ?? "")) console.log(`${new Date().toISOString().slice(11, 19)} page ${url} opened by ${/iPhone|iPad|Android/.exec(req.headers["user-agent"] ?? "")?.[0] ?? "a desktop browser"}`);
    if (!patch || r.statusCode !== 200) {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
      return;
    }
    /** @type {Buffer[]} */
    const parts = [];
    r.on("data", (d) => parts.push(d));
    r.on("end", () => {
      const body = `${Buffer.concat(parts).toString("utf8")}\n;${PASSES ? `${newPasses()}\n;` : ""}${recorder()}`;
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      res.end(body);
    });
  });
  up.on("error", (e) => res.writeHead(502).end(String(e)));
  req.pipe(up);
});
// The app's WebSocket, passed through.
server.on("upgrade", (req, socket, head) => {
  const up = net.connect(FROM, "127.0.0.1", () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(`${lines.join("\r\n")}\r\n\r\n`);
    if (head.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  up.on("error", () => socket.destroy());
  socket.on("error", () => up.destroy());
});
server.listen(PORT, "0.0.0.0", () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === "IPv4" && !a.internal)?.address;
  console.log(`the app at localhost:${FROM}, with the recorder${ENGINE ? ` and the engine in ${ENGINE}` : ""}${OWN ? ` and, with ?engine=beta, the engine in ${OWN}` : ""}${PASSES ? " and the new passes (open with ?engine=beta)" : ""}: http://${lan ?? "localhost"}:${PORT}/`);
});
