import { spawn, spawnSync } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  closeSync, constants, copyFileSync, existsSync, unlinkSync, mkdirSync, openSync, readFileSync, statfsSync, writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createServer as tcpServer } from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const host = "127.0.0.1";
const shutdown = "pixelforge:shutdown";
const preload = new URL("./shutdown.mjs", import.meta.url);
const readConfiguration = `
  import { loadConfig } from "./src/server/config.ts";
  import { Db } from "./src/server/db/connection.ts";
  const config = loadConfig();
  const db = new Db(":memory:");
  try {
    console.log(JSON.stringify({
      optional: [
        !process.env.OPENAI_API_KEY && "内置模型未设环境密钥（已保存设置与本地 Agent 可单独使用）",
        !(Bun.which(process.env.PIXELFORGE_ASEPRITE_PATH || "aseprite")) && "未发现 Aseprite，原生绘制不可用",
        !(Bun.which(process.env.PIXELFORGE_GODOT_PATH || "godot")) && "未发现 Godot，下载示例后请使用 Godot 4.3 打开",
      ].filter(Boolean),
      sqlite: db.sqliteVersion(), data: config.paths.dataDir, logs: config.logDirectory,
      minFreeBytes: config.minFreeBytes, apiPort: process.env.PORT ?? "3000",
      webPort: process.env.PIXELFORGE_WEB_PORT ?? "3001", apiOrigin: process.env.PIXELFORGE_API_ORIGIN,
      webOrigin: process.env.PIXELFORGE_WEB_ORIGIN, accessToken: process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN,
    }));
  } finally {
    db.close();
  }
`;

function versionAtLeast(version, minimum) {
  const components = version.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);
  if (!components) return false;
  for (const [index, value] of minimum.entries()) {
    if (components[index] !== value) return components[index] > value;
  }
  return true;
}

function readPort(value, name) {
  const port = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} 必须是 1–65535 的端口号。`);
  }
  return port;
}

export function probe({ directory, windows }) {
  if (!versionAtLeast(process.versions.node, [20, 9, 0])) {
    throw new Error("请安装 Node.js 20.9 或更高版本并重新打开终端。");
  }
  const manifest = JSON.parse(readFileSync(path.join(directory, "package.json"), "utf8"));
  const pinned = manifest.packageManager.replace(/^bun@/, "");
  const userBun = path.join(homedir(), ".bun", "bin", windows ? "bun.exe" : "bun");
  const candidates = process.env.PIXELFORGE_BUN ? [path.resolve(process.env.PIXELFORGE_BUN)] :
    [windows ? "bun.exe" : "bun", userBun];
  const options = { cwd: directory, encoding: "utf8", windowsHide: true, timeout: 10_000 };
  let found;
  for (const bun of candidates) {
    const result = spawnSync(bun, ["--version"], options);
    if (result.status !== 0) continue;
    const bunVersion = result.stdout.trim();
    if (versionAtLeast(bunVersion, pinned.split(".").map(Number))) {
      found = { bun, bunVersion };
      break;
    }
  }
  if (!found) {
    throw new Error(`需要 Bun ${pinned} 或更高版本。可运行 npm install -g bun@${pinned}，或将 PIXELFORGE_BUN 指向已安装的 Bun。`);
  }
  const result = spawnSync(found.bun, ["-e", readConfiguration], options);
  if (result.status !== 0) {
    const reason = result.stderr?.match(/(?:RangeError|Error): ((?:Invalid PIXELFORGE_[A-Z_]+|PIXELFORGE_[A-Z_]+ must be between 1 and 16|SQLite [0-9.]+)[^\r\n]*)/);
    throw new Error(reason?.[1] ?? "Bun 无法读取项目配置或打开 SQLite，请检查 .env 和 Bun 安装。");
  }
  let config;
  try {
    config = JSON.parse(result.stdout);
  } catch {
    throw new Error("Bun 返回的运行配置无法读取。");
  }
  const apiPort = readPort(config.apiPort, "PORT");
  const webPort = readPort(config.webPort, "PIXELFORGE_WEB_PORT");
  if (apiPort === webPort) throw new Error("API 和 Web 必须使用不同端口。");
  if (config.webOrigin) throw new Error("本地启动要求 PIXELFORGE_WEB_ORIGIN 留空。");
  if (config.accessToken !== undefined && !/^[A-Za-z0-9_-]{32,128}$/.test(config.accessToken)) {
    throw new Error("PIXELFORGE_LOCAL_ACCESS_TOKEN 必须由 32–128 个字母、数字、下划线或短横线组成。");
  }
  const apiOrigin = `http://${host}:${apiPort}`;
  if (config.apiOrigin) {
    const origin = config.apiOrigin.replace(/\/$/, "");
    if (origin !== apiOrigin && origin !== `http://localhost:${apiPort}`) {
      throw new Error("PIXELFORGE_API_ORIGIN 必须指向同一个本地 API 端口，或留空由脚本设置。");
    }
  }
  let storage = config.data;
  while (!existsSync(storage) && storage !== path.dirname(storage)) storage = path.dirname(storage);
  const fs = statfsSync(storage);
  const freeBytes = fs.bavail * fs.bsize;
  if (!Number.isSafeInteger(config.minFreeBytes) || config.minFreeBytes < 0) {
    throw new Error("PIXELFORGE_MIN_FREE_BYTES 必须为非负整数。");
  }
  if (freeBytes < config.minFreeBytes) throw new Error("数据目录所在磁盘的可用空间低于配置下限。");
  return { ...config, ...found, apiOrigin, apiPort, webPort, freeBytes, web: `http://${host}:${webPort}/` };
}

export async function checkPort(port, name) {
  const socket = tcpServer();
  await new Promise((resolve, reject) => {
    socket.once("error", (error) => reject(new Error(
      `${name} 端口 ${port} 无法监听（${error.code}）。请停止占用它的程序，或调整 .env 中的端口。`,
    )));
    socket.listen({ host, port, exclusive: true }, () => socket.close(resolve));
  });
}

function day() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

async function jsonHealth(url, token) {
  try {
    const response = await fetch(url, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(2_000),
    });
    if (response.ok) return await response.json();
    await response.body?.cancel();
  } catch {}
  return undefined;
}

function matchingWorker(health, pid) {
  return health?.ok === true && health.worker?.workers?.some((worker) => worker.pid === pid);
}

export async function runLocalServices(context, { controlUrl, key, setup }) {
  if (!key) throw new Error("缺少本地服务管理凭据。");
  const { directory, runtime, windows } = context;
  const children = new Map();
  const aborted = new AbortController();
  const state = { phase: "starting", detail: "正在检查运行环境。" };
  let config;
  let logDirectory;
  let stopping;
  let forceRequested = false;

  function announce(detail) {
    state.detail = detail;
    console.log(`[${new Date().toISOString()}] ${detail}`);
  }

  function launch(name, command, args, { managed = false, cwd = directory, env = process.env } = {}) {
    aborted.signal.throwIfAborted();
    const logFile = path.join(logDirectory, `local-${name}.log`);
    const log = openSync(logFile, "a", 0o600);
    let child;
    try {
      child = spawn(command, args, {
        cwd, env, windowsHide: true, detached: !windows,
        stdio: managed ? ["ignore", log, log, "ipc"] : ["ignore", log, log],
        serialization: "json",
      });
    } finally {
      closeSync(log);
    }
    const entry = { child, logFile, exited: false };
    entry.done = new Promise((resolve) => {
      const finish = (result) => {
        entry.exited = true;
        resolve(result);
      };
      child.once("error", (error) => finish(error.code ?? "spawn_error"));
      child.once("exit", (code, signal) => finish(code ?? signal));
    });
    children.set(name, entry);
    return entry;
  }

  function terminate(entry) {
    if (entry.exited || !entry.child.pid) return;
    if (windows) {
      const result = spawnSync("taskkill.exe", ["/pid", String(entry.child.pid), "/t", "/f"],
        { windowsHide: true, stdio: "ignore", timeout: 5_000 });
      if (result.status !== 0) entry.child.kill();
    } else {
      try {
        process.kill(-entry.child.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
  }

  async function drainChildren() {
    const entries = [...children.values()].filter((entry) => !entry.exited);
    for (const entry of entries) {
      if (entry.child.connected) entry.child.send(shutdown, () => {});
      else terminate(entry);
    }
    const killDeadline = Date.now() + 2_000;
    while (entries.some((entry) => !entry.exited)) {
      if (forceRequested && Date.now() >= killDeadline) {
        for (const entry of entries) terminate(entry);
        forceRequested = false;
      }
      await sleep(150);
    }
  }

  function requestStop(force) {
    forceRequested ||= force;
    if (!stopping) {
      state.phase = "stopping";
      announce(force ? "正在停止服务，必要时中断后台任务。" : "正在停止服务，等待 Worker 完成当前任务。");
      aborted.abort();
      stopping = drainChildren().then(() => server.close()).catch((error) => {
        state.phase = "failed";
        announce(`停止服务失败（${error.code ?? "unknown"}）。`);
        stopping = undefined;
      });
    }
    return state;
  }

  const expected = Buffer.from(`Bearer ${key}`);
  const server = createServer(async (request, response) => {
    const given = Buffer.from(request.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === "POST" && ["/stop", "/stop/force"].includes(request.url)) {
      requestStop(request.url === "/stop/force");
    } else if (request.method !== "GET" || request.url !== "/status") {
      response.writeHead(404).end();
      return;
    }
    let snapshot = state;
    if (state.phase === "ready") {
      const [health, webHealth] = await Promise.all([
        jsonHealth(state.urls.health, config.accessToken),
        jsonHealth(new URL("/api/v1/health", config.web)),
      ]);
      const worker = children.get("worker");
      const workerPid = worker?.child.pid;
      if ([...children.values()].some((entry) => entry.exited) ||
          !matchingWorker(health, workerPid) || !matchingWorker(webHealth, workerPid)) {
        snapshot = { ...state, phase: "degraded", detail: `服务部分失效。请查看 ${logDirectory}。` };
      }
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(snapshot));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host, port: Number(new URL(controlUrl).port), exclusive: true }, resolve);
  });
  process.once("SIGINT", () => requestStop(false));
  process.once("SIGTERM", () => requestStop(false));

  async function runStep(label, args, timeout = 60_000) {
    announce(label);
    const entry = launch("setup", config.bun, args);
    const deadline = new AbortController();
    let result;
    try {
      result = await Promise.race([
        entry.done,
        sleep(timeout, "timeout", { signal: deadline.signal, ref: false }),
      ]);
    } finally {
      deadline.abort();
    }
    aborted.signal.throwIfAborted();
    if (result === "timeout") throw new Error(`执行超时，请查看 ${entry.logFile}。`);
    children.delete("setup");
    if (result !== 0) throw new Error(`执行失败（${result}），请查看 ${entry.logFile}。`);
  }

  async function ready(names, predicate, timeout) {
    const stopAt = Date.now() + timeout;
    while (Date.now() < stopAt) {
      aborted.signal.throwIfAborted();
      for (const name of names) {
        const entry = children.get(name);
        if (entry.exited) throw new Error(`${name} 已退出，请查看 ${entry.logFile}。`);
      }
      if (await predicate()) return;
      await sleep(300, undefined, { signal: aborted.signal });
    }
    throw new Error(`${names.join("、")} 就绪检查超时，请查看 ${logDirectory}。`);
  }

  try {
    const envFile = path.join(directory, ".env");
    if (!existsSync(envFile)) {
      try {
        copyFileSync(path.join(directory, ".env.example"), envFile, constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
    config = probe(context);
    const healthPath = "/api/v1/health";
    state.urls = { web: config.web, health: config.apiOrigin + healthPath };
    await Promise.all([checkPort(config.apiPort, "API"), checkPort(config.webPort, "Web")]);
    logDirectory = path.join(config.logs, day());
    for (const dir of [config.data,logDirectory]) {
      mkdirSync(dir,{recursive:true});
      const temp=path.join(dir,".write-probe-"+process.pid+"-"+Date.now());
      try { writeFileSync(temp,"",{flag:"wx",mode:0o600}); unlinkSync(temp); }
      catch { throw new Error("数据或日志目录不可写，请检查目录权限或调整环境配置。"); }
    }
    state.optional = config.optional;
    const lockInputs = ["bun.lock", "package.json", "web/package.json"];
    const dependencyHash = createHash("sha256");
    for (const file of lockInputs) dependencyHash.update(readFileSync(path.join(directory, file)));
    const fingerprint = dependencyHash.digest("hex");
    const installMarker = path.join(runtime, "dependencies.sha256");
    const next = createRequire(path.join(directory, "web", "package.json"));
    if (setup || !existsSync(installMarker) || readFileSync(installMarker, "utf8") !== fingerprint ||
        !existsSync(path.join(directory, "node_modules", "sharp")) ||
        !next.resolve.paths("next")?.some((location) => existsSync(path.join(location, "next", "package.json")))) {
      await runStep("正在按照 bun.lock 安装依赖。", ["install", "--frozen-lockfile"], 240_000);
      writeFileSync(installMarker, fingerprint, { mode: 0o600 });
    }
    const nextCli = next.resolve("next/dist/bin/next");
    await runStep("正在检查图像依赖。", ["-e", 'import sharp from "sharp"; await sharp({create:{width:1,height:1,channels:4,background:"#00000000"}}).png().toBuffer()']);
    await runStep("正在初始化或升级 SQLite。", ["run", "db:migrate"]);

    announce("正在启动 API。");
    const bunEntry = ["--preload", fileURLToPath(preload)];
    launch("api", config.bun, [...bunEntry, "src/server/main.ts"], { managed: true });
    const apiHealth = () => jsonHealth(state.urls.health, config.accessToken);
    await ready(["api"], async () => Boolean((await apiHealth())?.sqlite), 30_000);

    announce("正在启动 Web 并检查 API 转发。");
    const webEnv = { ...process.env, PIXELFORGE_API_ORIGIN: config.apiOrigin };
    if (config.accessToken) webEnv.PIXELFORGE_LOCAL_ACCESS_TOKEN = config.accessToken;
    launch("web", process.execPath,
      ["--import", preload.href, nextCli, "dev", "--hostname", host, "--port", String(config.webPort)],
      { managed: true, cwd: path.join(directory, "web"), env: webEnv });
    const webHealth = () => jsonHealth(new URL(healthPath, config.web));
    await ready(["web", "api"], async () => Boolean((await webHealth())?.sqlite), 90_000);
    await ready(["web", "api"], async () => {
      const homepage = await fetch(config.web, { signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
      if (!homepage) return false;
      await homepage.body?.cancel();
      return homepage.ok;
    }, 90_000);

    announce("正在启动 Worker 并确认心跳。");
    const worker = launch("worker", config.bun, [...bunEntry, "src/worker/main.ts"], { managed: true });
    await ready(["worker", "api", "web"], async () => matchingWorker(await webHealth(), worker.child.pid), 30_000);
    state.phase = "ready";
    announce("Web、API 和 Worker 已就绪。");
  } catch (error) {
    if (aborted.signal.aborted) return;
    forceRequested = true;
    await drainChildren();
    state.phase = "failed";
    announce(`启动失败。${error.message}`);
    setTimeout(() => server.close(), 2_500).unref();
  }
}
