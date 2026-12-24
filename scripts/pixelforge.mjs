import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { checkPort, probe, runLocalServices } from "./local/services.mjs";

const directory = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const runtime = path.join(directory, ".pixelforge");
const windows = process.platform === "win32";
const workspace = createHash("sha256").update(windows ? directory.toLowerCase() : directory).digest();
const controlUrl = `http://127.0.0.1:${49152 + (workspace.readUInt16BE() % 16384)}`;
const launcherLog = path.join(runtime, "launcher.log");
const keyFile = path.join(runtime, "control.key");
const context = { directory, runtime, windows };
const startupTimeout = 6 * 60_000;
const [action = "help", option, ...extra] = process.argv.slice(2);
const force = option === "--force";

function controlKey(create = false) {
  if (create && !existsSync(keyFile)) {
    mkdirSync(runtime, { recursive: true, mode: 0o700 });
    const temporary = path.join(runtime, randomBytes(16).toString("hex") + ".key.tmp");
    writeFileSync(temporary, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
    try {
      linkSync(temporary, keyFile);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    } finally {
      rmSync(temporary);
    }
  }
  if (!existsSync(keyFile)) return undefined;
  const key = readFileSync(keyFile, "utf8");
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("本地服务管理凭据无效，请检查 .pixelforge/control.key。");
  return key;
}

async function control(endpoint = "/status", method = "GET", confirmingStop = false) {
  const key = controlKey();
  if (!key) return undefined;
  let response;
  try {
    response = await fetch(controlUrl + endpoint, {
      method, headers: { authorization: `Bearer ${key}`, ...(confirmingStop && { connection: "close" }) }, signal: AbortSignal.timeout(3_000),
    });
  } catch (error) {
    if (error.cause?.code === "ECONNREFUSED") return undefined;
    // The last keep-alive connection may close between polls on Windows.
    // Confirm on a new GET. Never replay a stop request or infer success from a reset.
    if (confirmingStop && (["ECONNRESET", "UND_ERR_SOCKET", "EPIPE"].includes(error.cause?.code) || error.name === "TimeoutError")) {
      await sleep(150);
      return control();
    }
    throw new Error("本地服务管理进程没有响应。", { cause: error });
  }
  if (!response.ok) throw new Error(`本地服务管理端口 ${new URL(controlUrl).port} 不可用。`);
  return await response.json();
}

function printStatus(status) {
  console.log(status.detail);
  if (status.phase === "ready" || status.phase === "degraded") {
    console.log(`Web    ${status.urls.web}`);
    console.log(`API    ${status.urls.health}`);
    for (const line of status.optional ?? []) console.log("可选    "+line);
  }
}

async function start(setup) {
  const current = await control();
  if (current?.phase === "ready") return printStatus(current);
  if (current?.phase === "degraded") throw new Error("服务部分失效，请运行 restart 恢复。");
  if (current?.phase === "failed" || current?.phase === "stopping") {
    throw new Error(`${current.detail} 请等待服务退出后再次启动。`);
  }
  let child;
  if (!current) {
    probe(context);
    controlKey(true);
    const log = openSync(launcherLog, "a", 0o600);
    try {
      child = spawn(process.execPath, [fileURLToPath(import.meta.url), "__serve", setup ? "setup" : "start"], {
        cwd: directory, detached: true, windowsHide: true, stdio: ["ignore", log, log],
      });
      child.on("error", () => {});
      child.unref();
    } finally {
      closeSync(log);
    }
  }

  let detail;
  const deadline = Date.now() + startupTimeout;
  const connectBy = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const status = await control();
    if (!status) {
      if (detail || Date.now() >= connectBy) throw new Error(`启动进程已退出，请查看 ${launcherLog}。`);
    } else {
      if (status.phase === "ready") return printStatus(status);
      if (status.phase === "failed" || status.phase === "stopping") throw new Error(status.detail);
      if (detail !== status.detail) console.log(detail = status.detail);
    }
    await sleep(350);
  }
  throw new Error(`启动等待已超时，请运行 status 并查看 ${launcherLog}。`);
}

async function stop(forceStop) {
  const status = await control(forceStop ? "/stop/force" : "/stop", "POST");
  if (!status) {
    console.log("本仓库的服务已停止。");
    return;
  }
  console.log(status.detail);
  const deadline = Date.now() + (forceStop ? 12_000 : 30_000);
  while (Date.now() < deadline) {
    await sleep(300);
    if (!(await control("/status", "GET", true))) {
      console.log("Web、API 和 Worker 已停止。");
      return;
    }
  }
  throw new Error("Worker 仍在等待当前任务结束。可查看 status，必要时用 stop --force 中断。");
}

function version(command, args) {
  const result = spawnSync(command, args, { cwd: directory, encoding: "utf8", timeout: 8_000, windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : "未探测到";
}

async function main() {
  if (action === "help" || action === "--help") {
    console.log("用法：node scripts/pixelforge.mjs <setup|start|status|stop|restart|doctor> [--force]");
    return;
  }
  if (action === "__serve" && (option === "setup" || option === "start")) {
    await runLocalServices(context, { controlUrl, key: controlKey(), setup: option === "setup" });
    return;
  }
  if (!["doctor", "setup", "start", "stop", "restart", "status"].includes(action) ||
      extra.length || (option && !(force && ["stop", "restart"].includes(action)))) {
    throw new Error("命令或参数无效，请运行 node scripts/pixelforge.mjs --help。");
  }
  if (action === "doctor" || action === "setup") {
    console.log(`Node.js  ${process.versions.node}`);
    console.log(`npm      ${windows ? version("cmd.exe", ["/d", "/c", "npm --version"]) : version("npm", ["--version"])}（可选）`);
    console.log(`Git      ${version("git", ["--version"])}（用于获取和更新源码）`);
  }
  if (action === "doctor") {
    const config = probe(context);
    console.log(`Bun      ${config.bunVersion}`);
    for (const line of config.optional) console.log("可选    "+line);
    console.log(`SQLite   ${config.sqlite}`);
    console.log(`端口     API ${config.apiPort}，Web ${config.webPort}（启动时检查占用）`);
    console.log(`可用磁盘 ${Math.floor(config.freeBytes / (1024 * 1024))} MiB`);
    return;
  }
  if (action === "status") {
    const status = await control();
    if (status) printStatus(status);
    else console.log("本仓库的服务已停止。");
    if (status?.phase === "failed" || status?.phase === "degraded") process.exitCode = 1;
    return;
  }
  if (action === "stop") return stop(force);
  if (action === "restart") {
    const config = probe(context);
    const current = await control();
    const currentPorts = Object.values(current?.urls ?? {}).map((url) => Number(new URL(url).port) || 80);
    for (const [name, port] of [["API", config.apiPort], ["Web", config.webPort]]) {
      if (!currentPorts.includes(port)) await checkPort(port, name);
    }
    await stop(force);
  }
  await start(action === "setup");
}

main().catch((error) => {
  console.error(error.message);
  console.error("修复配置后运行 node scripts/pixelforge.mjs doctor，再运行 node scripts/pixelforge.mjs start。");
  process.exitCode = 1;
});
