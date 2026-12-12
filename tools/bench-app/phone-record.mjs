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
// Recordings go to .devdata/phone/ with a summary beside each (phone-report.mjs).
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { report } from "./phone-report.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const opt = Object.fromEntries(process.argv.slice(2).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
const FROM = Number(opt.from ?? 8009);
const PORT = Number(opt.port ?? 8091);
const outDir = path.join(root, ".devdata/phone");
fs.mkdirSync(outDir, { recursive: true });
const recorder = () => fs.readFileSync(new URL("./phone-record.page.js", import.meta.url), "utf8");
const ENGINE = opt.engine ? path.resolve(opt.engine) : "";
const OWN = opt.own ? path.resolve(opt.own) : "";
const PASSES = opt.passes === "new";
/** new-passes.js and what it imports, as one script (built per request, so edits show). */
const newPasses = () =>
  buildSync({ entryPoints: [fileURLToPath(new URL("./new-passes.js", import.meta.url))], bundle: true, format: "iife", write: false }).outputFiles[0].text;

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
        fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(rec));
        const text = report(rec);
        fs.writeFileSync(path.join(outDir, `${name}.txt`), `${text}\n`);
        console.log(`\n${text}\n`);
        res.end(`${rec.seconds} s`);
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
