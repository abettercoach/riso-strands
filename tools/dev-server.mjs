// Serves the repo for the examples at http://localhost:8000/examples/ (`just dev`).
//
// The examples load p5 and drumroll from jsDelivr, so they run as they are in the p5 editor.
// Here, a page's jsDelivr address for one of this repo's packages is served from the package's
// own build instead, and one for an installed dependency (p5) from node_modules: what you see is
// the code in this repo.

import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const root = resolve(".");
const port = Number(process.env.PORT ?? 8000);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

/** This repo's packages: npm name → folder. */
const packages = new Map(
  readdirSync("packages")
    .filter((d) => existsSync(join("packages", d, "package.json")))
    .map((d) => [JSON.parse(readFileSync(join("packages", d, "package.json"), "utf8")).name, `packages/${d}`]),
);

/** A jsDelivr npm address → the same file here, or the address unchanged. */
function local(/** @type {string} */ url) {
  const m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/((?:@[^/@]+\/)?[^/@]+)(?:@[^/]+)?\/(.+)$/);
  if (!m) return url;
  const [, name, path] = m;
  const dir = packages.get(name) ?? `node_modules/${name}`;
  return existsSync(join(dir, path)) ? `/${dir}/${path}` : url;
}

function send(/** @type {import("node:http").ServerResponse} */ res, status, body = "", type = "text/plain") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

function listing(res, dir, path) {
  const items = readdirSync(dir, { withFileTypes: true })
    .filter((e) => !e.name.startsWith("."))
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
    .sort()
    .map((n) => `<li><a href="${encodeURI(n)}">${n}</a></li>`)
    .join("");
  send(res, 200, `<!DOCTYPE html><meta charset="utf-8"><title>${path}</title><ul>${items}</ul>`, TYPES[".html"]);
}

createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname);
  let file = join(root, normalize(path));
  if (file !== root && !file.startsWith(root + "/")) return send(res, 403);
  if (!existsSync(file)) return send(res, 404, "not found");
  if (statSync(file).isDirectory()) {
    if (!path.endsWith("/")) {
      res.writeHead(301, { location: `${path}/` });
      return res.end();
    }
    if (!existsSync(join(file, "index.html"))) return listing(res, file, path);
    file = join(file, "index.html");
  }
  if (extname(file) === ".html") {
    const html = readFileSync(file, "utf8").replace(/(<script[^>]*\ssrc=")([^"]+)"/g, (_, a, url) => `${a}${local(url)}"`);
    return send(res, 200, html, TYPES[".html"]);
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`Examples at http://localhost:${port}/examples/`));
