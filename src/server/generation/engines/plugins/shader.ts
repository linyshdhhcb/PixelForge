import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DomainFailure } from "../../../errors";
import { measure } from "../../../observability";

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const folder = (root: string) => join(root, "shader-v1");
const pointer = (root: string, project: string) => join(folder(root), sha(project) + ".active");
const valid = /^[0-9a-f]{64}$/;
const failure = (reason: string) => new DomainFailure("validation_failed", "Pixel shader validation failed", { reason });
export const moduleLimit = 65536;

export function runShader(module: Uint8Array, rgba: Uint8Array, width: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (!module.length || module.length > moduleLimit || !Number.isInteger(width) || width < 1 ||
      rgba.length > 64 * 64 * 4 || rgba.length % (4 * width)) throw failure("shader_input");
  const node = Bun.which("node");
  if (!node) throw failure("shader_host_missing");
  const host = fileURLToPath(new URL("./shader-host.mjs", import.meta.url));
  return measure("shader.execute", () => new Promise<Uint8Array>((resolve, reject) => {
    const child = spawn(node, ["--max-old-space-size=32", host], {
      windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
      env: process.platform === "win32" ? { SystemRoot: process.env.SystemRoot } : {},
    });
    const chunks: Buffer[] = [];
    let timedOut = false;
    const stop = () => { child.kill("SIGKILL"); };
    const timer = setTimeout(() => { timedOut = true; stop(); }, 2500);
    signal?.addEventListener("abort", stop, { once: true });
    child.on("error", () => reject(failure("shader_host_failed")));
    child.stdout.on("data", chunk => chunks.push(chunk));
    child.on("close", code => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stop);
      const result = Buffer.concat(chunks);
      if (signal?.aborted) reject(signal.reason);
      else if (timedOut) reject(failure("shader_timeout"));
      else if (code !== 0 || result.length !== rgba.length) reject(failure("shader_invalid"));
      else resolve(result);
    });
    child.stdin.on("error", stop);
    child.stdin.end(JSON.stringify({ module: Buffer.from(module).toString("base64"),
      rgba: Buffer.from(rgba).toString("base64"), width }));
  }), "worker", { sha256: sha(module) });
}

export async function shaderBytes(root: string, hash: string) {
  if (!valid.test(hash)) throw failure("shader_digest");
  const file = Bun.file(join(folder(root), hash + ".wasm"));
  if (!(await file.exists()) || file.size > moduleLimit) throw failure("shader_missing");
  const bytes = await file.bytes();
  if (sha(bytes) !== hash) throw failure("shader_digest");
  return bytes;
}

async function replace(root: string, target: string, data: string | Uint8Array) {
  await mkdir(folder(root), { recursive: true });
  const temp = join(folder(root), randomUUID() + ".tmp");
  await writeFile(temp, data, { flag: "wx" });
  try { await rename(temp, target); } finally { await unlink(temp).catch(() => {}); }
}

export async function installShader(root: string, bytes: Uint8Array) {
  await runShader(bytes, Uint8Array.of(10,20,30,255), 1);
  const hash = sha(bytes);
  await replace(root, join(folder(root), hash + ".wasm"), bytes);
  return hash;
}

export async function listShaders(root: string) {
  const names = await readdir(folder(root)).catch(error => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  return names.filter(name => name.endsWith(".wasm") && valid.test(name.slice(0,-5))).sort().map(name => name.slice(0,-5));
}

export async function selectShader(root: string, project: string, hash: string | null) {
  if (!project.trim()) throw failure("shader_project");
  if (hash === null) {
    await unlink(pointer(root, project)).catch(error => { if (error.code !== "ENOENT") throw error; });
    return;
  }
  await shaderBytes(root, hash);
  await replace(root, pointer(root, project), hash);
}

export async function activeShader(root: string, project: string) {
  const hash = await readFile(pointer(root, project), "utf8").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
  if (hash !== null && !valid.test(hash)) throw failure("shader_digest");
  return hash;
}
