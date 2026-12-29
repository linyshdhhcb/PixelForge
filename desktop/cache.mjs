// Only successful prepare runs can enroll a directory. Never infer ownership from age.
import {
  lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";

const appName = /^app-[0-9a-zA-Z]{6}$/;
const ledger = "builds.json";
const keep = 2;

function directory(path) {
  const stat = lstatSync(path, { bigint: true });
  if (!stat.isDirectory() || realpathSync.native(path) !== path) throw Error("Unsafe build directory");
  return stat;
}

// Synchronous prepare, pack and explicit pruning use the same exclusive lock.
export function withBuildLock(store, action) {
  directory(store);
  const lock = join(store, ".build.lock");
  mkdirSync(lock);
  try { return action(); } finally { rmdirSync(lock); }
}

function read(file) {
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 65536) throw Error("Invalid build metadata");
  return readFileSync(file, "utf8").trim();
}

function replace(file, value) {
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, value, { flag: "wx" });
  renameSync(tmp, file);
}

function identify(store, dir) {
  const name = basename(dir);
  if (!appName.test(name) || join(store, name) !== dir) throw Error("Invalid build path");
  const stat = directory(dir);
  return { name, id: [stat.dev, stat.ino, stat.birthtimeNs].join("-") };
}

function state(store) {
  directory(store);
  const current = read(join(store, "current"));
  if (current !== null) identify(store, current);
  const builds = JSON.parse(read(join(store, ledger)) ?? "[]");
  if (!Array.isArray(builds) || new Set(builds.map(b => b.name)).size !== builds.length ||
      (builds.length && current !== join(store, builds[0].name))) throw Error("Inconsistent build history");
  for (const { name, id } of builds) {
    if (typeof name !== "string" || !appName.test(name) || identify(store, join(store, name)).id !== id) {
      throw Error("Build identity changed");
    }
  }
  return { current, builds };
}

export function currentBuild(store) {
  const { current } = state(store);
  if (!current) throw Error("Run desktop/prepare.mjs first");
  return current;
}

// Preflight the entire tree before touching it. Bun creates a single workspace
// junction. Unlink it directly, never chmod files shared with the Bun cache.
function snapshot(dir) {
  const hash = createHash("sha256");
  const list = [];
  const workspace = join(dir, "node_modules", "@pixelforge", "web");
  const web = join(dir, "web");
  function visit(folder) {
    directory(folder);
    const entries = readdirSync(folder, { withFileTypes: true });
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (/^(?:\.env(?:\.|$)|\.pixelforge$|\.git$)|\.(?:key|pem|pfx|sqlite3?(?:-wal|-shm)?)$/i.test(entry.name)
          || (folder === dir && /^(data|logs)$/i.test(entry.name))) {
        throw Error("Unexpected private content in build");
      }
      hash.update(JSON.stringify([path.slice(dir.length), entry.isDirectory()]));
      if (entry.isSymbolicLink()) {
        if (path !== workspace || realpathSync.native(path) !== web) throw Error("Unsafe build link");
        directory(web);
      } else if (entry.isDirectory()) {
        visit(path);
        continue;
      } else {
        if (!entry.isFile()) throw Error("Unknown build entry");
        const stat = lstatSync(path);
        hash.update(String(stat.size));
        // Pack and the native debug launcher refresh these four runtime files.
        if (folder !== dir || !["host.mjs", "data.mjs", "update.mjs", "windows.pub"].includes(entry.name)) {
          hash.update(String(stat.mtimeMs));
        }
      }
      list.push({ path, folder: false });
    }
    list.push({ path: folder, folder: true });
  }
  visit(dir);
  return { list, fingerprint: hash.digest("hex") };
}

function checkIdle(retired) {
  if (!retired.length || process.platform !== "win32") return;
  // The debug launcher and standalone runtime tests can outlive two prepare runs.
  const command = [
    "[Console]::OutputEncoding=[Text.Encoding]::UTF8",
    "$paths=Get-Process -Name node,bun,python -ErrorAction SilentlyContinue | ForEach-Object { if (!$_.Path) {exit 2}; $_.Path }",
    "ConvertTo-Json -Compress -InputObject @($paths)",
  ].join("; ");
  const ps = join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const output = execFileSync(ps, ["-NoProfile", "-NonInteractive", "-Command", command],
    { encoding: "utf8", windowsHide: true, timeout: 15000, stdio: ["ignore", "pipe", "ignore"] });
  const active = JSON.parse(output.replace(/^\uFEFF/, ""));
  if (retired.some(dir => active.some(p => p.toLowerCase().startsWith(dir.toLowerCase() + "\\")))) {
    throw Error("A desktop runtime is still using a retired build");
  }
}

export function cleanCache(store, apply = false) {
  const { current, builds } = state(store);
  const retired = builds.slice(keep);
  const pending = retired.map(b => {
    const { list, fingerprint } = snapshot(join(store, b.name));
    if (fingerprint !== b.fingerprint) throw Error("Retired build has changed. Keep for manual inspection.");
    return list;
  });
  const unmanaged = readdirSync(store).filter(name => appName.test(name) && !builds.some(b => b.name === name));
  if (apply === true && retired.length) {
    checkIdle(retired.map(b => join(store, b.name)));
    // Withdraw ownership first. If interrupted, partially removed builds are
    // treated as unmanaged until the maintainer inspects them.
    if (currentBuild(store) !== current) throw Error("Build changed during cleanup");
    replace(join(store, ledger), JSON.stringify(builds.slice(0, keep)));
    for (const entries of pending) {
      for (const entry of entries) {
        if (entry.folder) rmdirSync(entry.path);
        else unlinkSync(entry.path);
      }
    }
  }
  return { current: current && basename(current), unmanaged, retired: retired.map(b => b.name) };
}

export function publishBuild(store, dir) {
  const { builds, current } = state(store);
  const next = identify(store, dir);
  if (current === dir || builds.some(b => b.name === next.name)) throw Error("Build is already registered");
  next.fingerprint = snapshot(dir).fingerprint;
  const file = join(store, ledger);
  replace(file, JSON.stringify([next, ...builds]));
  try {
    replace(join(store, "current"), dir);
  } catch (error) {
    replace(file, JSON.stringify(builds));
    throw error;
  }
  try { cleanCache(store, true); }
  catch { console.warn("构建成功，旧缓存未完全清理。请检查目录和链接后运行 bun run clean:preview。"); }
}

function main(args) {
  if (args.length > 1 || (args.length && !["--preview", "--apply"].includes(args[0]))) {
    throw Error("Expected --preview or --apply without paths");
  }
  const store = fileURLToPath(new URL("./bundle", import.meta.url));
  const apply = args[0] === "--apply";
  if (!lstatSync(store, { throwIfNoEntry: false })) return console.log("没有桌面构建缓存。");
  const run = () => cleanCache(store, apply);
  const result = apply ? withBuildLock(store, run) : run();
  console.log("当前构建", result.current ?? "无", "· 保留未登记目录", result.unmanaged.length);
  console.log(apply ? "已清理" : "可清理", result.retired.length, ...result.retired);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
