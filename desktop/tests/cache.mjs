import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cleanCache, publishBuild, withBuildLock } from "../cache.mjs";

const read = file => fs.readFileSync(file, "utf8");
const workspaceLink = dir => join(dir, "node_modules", "@pixelforge", "web");

function fixture(t) {
  const temp = fs.realpathSync(tmpdir());
  const root = fs.mkdtempSync(join(temp, "pixelforge-cache-"));
  t.after(() => {
    assert.equal(dirname(fs.realpathSync(root)), temp);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const store = join(root, "bundle");
  fs.mkdirSync(store);
  function build(parent = store) {
    const dir = fs.mkdtempSync(join(parent, "app-"));
    fs.mkdirSync(join(dir, "web"));
    fs.writeFileSync(join(dir, "web", "sample"), "fixture");
    fs.mkdirSync(dirname(workspaceLink(dir)), { recursive: true });
    fs.symlinkSync(join(dir, "web"), workspaceLink(dir), "junction");
    return dir;
  }
  const lock = fn => withBuildLock(store, fn);
  const publish = dir => lock(() => publishBuild(store, dir));
  return { root, store, build, lock, publish, current: join(store, "current") };
}

test("a second writer is refused and a failed build releases its lock", t => {
  const { lock } = fixture(t);
  let entered = false;
  lock(() => assert.throws(() => lock(() => { entered = true; })));
  assert.equal(entered, false);
  assert.throws(() => lock(() => { throw Error("failed build"); }), /failed build/);
  lock(() => { entered = true; });
  assert.equal(entered, true);
});

test("each successful rotation keeps the latest two, unregistered apps and shared files", t => {
  const { root, store, build, lock, publish, current } = fixture(t);
  const unknown = build();
  const shared = join(root, "shared");
  fs.writeFileSync(shared, "original");
  const mode = fs.statSync(shared).mode;
  const history = [];
  for (let i = 0; i < 4; i++) {
    const dir = build();
    fs.linkSync(shared, join(dir, "node_modules", "shared"));
    history.push(dir);
    publish(dir);
    assert.equal(read(current).trim(), dir);
    assert.deepEqual(history.filter(path => fs.existsSync(path)), history.slice(-2));
    assert.equal(read(join(unknown, "web", "sample")), "fixture");
    assert.equal(read(shared), "original");
    assert.equal(fs.statSync(shared).mode, mode);
  }
  const before = fs.readdirSync(store).sort();
  for (const apply of [false, true, true]) {
    lock(() => cleanCache(store, apply));
    assert.deepEqual(fs.readdirSync(store).sort(), before);
    assert.equal(read(current).trim(), history.at(-1));
  }
});

test("preview and apply both refuse a current pointer outside the bundle", t => {
  const { root, store, build, lock, publish, current } = fixture(t);
  const active = build(), outside = build(root);
  publish(active);
  fs.writeFileSync(current, outside);
  for (const apply of [false, true]) {
    assert.throws(() => lock(() => cleanCache(store, apply)));
    assert.equal(read(current), outside);
    for (const dir of [active, outside]) assert.equal(read(join(dir, "web", "sample")), "fixture");
  }
});

test("an unexpected workspace junction leaves the entire expired app intact", t => {
  const { root, store, current, build, publish } = fixture(t);
  const oldest = build(), outside = build(root);
  publish(oldest);
  publish(build());
  const link = workspaceLink(oldest);
  fs.unlinkSync(link);
  fs.symlinkSync(join(outside, "web"), link, "junction");
  const next = build();
  publish(next);
  assert.equal(read(current), next);
  assert.throws(() => cleanCache(store, true), /link/);
  assert.equal(fs.realpathSync(link), join(outside, "web"));
  for (const dir of [oldest, outside, next]) assert.equal(read(join(dir, "web", "sample")), "fixture");
});

test("unexpected files prevent pruning until inspected, preview never mutates", t => {
  const { build, store, publish, lock } = fixture(t);
  const old = build();
  publish(old);
  publish(build());
  const note = join(old, "web", "notes.txt");
  fs.writeFileSync(note, "local");
  publish(build());
  const ledger = join(store, "builds.json");
  const before = read(ledger);
  assert.throws(() => cleanCache(store, true), /changed/);
  assert.equal(read(note), "local");
  fs.unlinkSync(note);
  for (const name of [".env.local", "project.sqlite-wal", "private.key"]) {
    const file = join(old, "web", name);
    fs.writeFileSync(file, "test");
    assert.throws(() => cleanCache(store, true), /private/);
    assert.equal(read(file), "test");
    fs.unlinkSync(file);
  }
  assert.equal(cleanCache(store).retired.length, 1);
  assert.equal(read(ledger), before);
  lock(() => cleanCache(store, true));
  assert.equal(fs.existsSync(old), false);
});

test("invalid arguments never select a directory, and hard-linked metadata is refused", t => {
  const { root, store, current, publish, build } = fixture(t);
  const copy = join(root, "cache.mjs");
  fs.copyFileSync(new URL("../cache.mjs", import.meta.url), copy);
  const dir = build();
  publish(dir);
  for (const args of [["--apply", ".."], ["--apply", dir], ["--all"]]) {
    const result = spawnSync(process.execPath, [copy, ...args], { windowsHide: true });
    assert.notEqual(result.status, 0);
    assert.equal(read(current), dir);
  }
  fs.linkSync(current, join(root, "other"));
  assert.throws(() => cleanCache(store, true), /metadata/);
  assert.equal(read(current), dir);
});

test("a running Windows host keeps its complete retired directory", { skip: process.platform !== "win32" }, async t => {
  const { store, build, lock, publish } = fixture(t);
  const old = build();
  const exe = join(old, "node.exe");
  fs.copyFileSync(process.execPath, exe);
  publish(old);
  publish(build());
  const host = spawn(exe, ["-e", "process.stdin.resume()"], { windowsHide: true });
  await once(host, "spawn");
  try {
    publish(build());
    assert.throws(() => cleanCache(store, true), /still using/);
    assert.equal(read(join(old, "web", "sample")), "fixture");
  } finally {
    const stopped = once(host, "exit");
    host.stdin.end();
    await stopped;
  }
  lock(() => cleanCache(store, true));
  assert.equal(fs.existsSync(old), false);
});
