// A static server for the benches: the repo at /, an app's public folder at /app/ (its fonts).
// Local tools only; `host` 0.0.0.0 lets a phone on the same network load the pages.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".css": "text/css",
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".wasm": "application/wasm",
};

/**
 * @param {{root: string, app?: string, host?: string, port?: number}} o
 * @returns {Promise<{base: string, close: () => void}>}
 */
export async function serve({ root, app = "", host = "127.0.0.1", port = 0 }) {
  const appRoot = app ? path.resolve(app) : "";
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const [base, rel] = url.startsWith("/app/") && appRoot ? [appRoot, url.slice(5)] : [root, url];
    const file = path.join(base, rel);
    if (!file.startsWith(base)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(data);
    });
  });
  await new Promise((ok) => server.listen(port, host, () => ok(undefined)));
  const addr = /** @type {import("node:net").AddressInfo} */ (server.address());
  return { base: `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${addr.port}`, close: () => server.close() };
}
