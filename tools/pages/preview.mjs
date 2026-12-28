import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import assert from "node:assert/strict";
const base = "/" + (process.env.GITHUB_REPOSITORY || "linyshdhhcb/PixelForge").split("/")[1] + "/";
const types = {
  ".mp4": "video/mp4",
  ".zip": "application/zip",
  ".xml": "application/xml",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
};
export const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    assert(path.startsWith(base));
    const file = resolve("pages-dist", path.slice(base.length) + (path.endsWith("/") ? "index.html" : ""));
    assert(file.startsWith(resolve("pages-dist") + sep));
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(process.argv.includes("--preview") ? 3218 : 0, "127.0.0.1", resolve));
export const url = "http://127.0.0.1:" + server.address().port + base;
if (process.argv.includes("--preview")) console.log(url);
