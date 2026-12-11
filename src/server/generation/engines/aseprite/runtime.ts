import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { HeadlessClient } from "@pebbly/aseprite-ai-artist/dist/bridge/headless.js";
import { DomainFailure } from "../../../errors";
import { measure, observe } from "../../../observability";

export function asepriteExecutable() {
  return Bun.which(process.env.PIXELFORGE_ASEPRITE_PATH?.trim() || "aseprite");
}

export function asepriteAvailability(executable = asepriteExecutable()) {
  return { available: executable !== null, reason: executable ? null : "aseprite_executable_missing" } as const;
}

type NativeSession = Pick<HeadlessClient, "call" | "hello">;

export async function withAseprite<T>(directory: string, signal: AbortSignal,
  operation: (session: NativeSession, work: string) => Promise<T>, executable = asepriteExecutable()) {
  if (!executable) throw new DomainFailure("capability_missing", "Configure PIXELFORGE_ASEPRITE_PATH on the Worker.",
    { reason: "aseprite_executable_missing" });
  signal.throwIfAborted();
  // Native tools on Windows can still enforce MAX_PATH even when Bun supports longer paths.
  const parent = process.platform === "win32" && directory.length > 190 ? os.tmpdir() : directory;
  const work = await mkdtemp(path.join(parent, "aseprite-"));
  const client = new HeadlessClient({
    asepritePath: executable, cwd: work, userFolder: path.join(work, "preferences"),
    timeoutMs: 15_000, startupTimeoutMs: 12_000, allowLua: false,
  });
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    client.close();
  };
  try {
    signal.addEventListener("abort", stop, { once: true });
    signal.throwIfAborted();
    await client.call("session.site");
    return await operation(client, work);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DomainFailure) throw error;
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const reason = code === "timeout" ? "aseprite_timeout" : code === "headless_unavailable" ? "aseprite_unavailable"
      : code === "headless_exited" ? "aseprite_process_exited" : "aseprite_operation_failed";
    throw new DomainFailure(reason === "aseprite_unavailable" ? "capability_missing" : "validation_failed",
      "Aseprite could not complete the native artwork operation.", { reason });
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    // Pebbly closes stdin and gives its process two seconds to exit before killing it.
    // Wait for exit so Aseprite can finish writing preferences before we remove its directory.
    const deadline = performance.now() + 3_000;
    while (client.bridgeConnected && performance.now() < deadline) await Bun.sleep(50);
    await rm(work, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }).catch(() => {
      observe("aseprite.cleanup_failed", { reason: "aseprite_temp_cleanup_failed" }, { level: "warn" });
    });
  }
}

export async function probeAseprite(directory: string, signal: AbortSignal, executable = asepriteExecutable()) {
  return withAseprite(directory, signal, async (session, work) => {
    const file = path.join(work, "probe.aseprite");
    await session.call("sprite.manage", { op: "new", width: 8, height: 8 });
    await session.call("sprite.manage", { op: "save_as", path: file });
    const source = await readFile(file);
    if (source.length < 128 || source.readUInt16LE(4) !== 0xa5e0) {
      throw new DomainFailure("capability_missing", "Aseprite cannot save editable source files.", { reason: "aseprite_save_unavailable" });
    }
    return session.hello?.asepriteVersion ?? "unknown";
  }, executable);
}

type Availability = { available: boolean; reason: string | null; version?: string };
type Probe = { key: string; expiresAt: number; result: Promise<Availability> };
const successfulProbeTtlMs = 5 * 60_000;
const failedProbeTtlMs = 30_000;
let lastProbe: Probe | undefined;

export async function checkAseprite(directory: string): Promise<Availability> {
  const executable = asepriteExecutable();
  if (!executable) return asepriteAvailability(null);
  const binary = await stat(executable).catch(() => null);
  if (!binary?.isFile()) return asepriteAvailability(null);

  const key = JSON.stringify([directory, executable, binary.size, binary.mtimeMs, binary.ctimeMs]);
  if (lastProbe?.key === key && lastProbe.expiresAt > performance.now()) return lastProbe.result;

  const result = measure("aseprite.probe", async () => {
    await mkdir(directory, { recursive: true });
    return probeAseprite(directory, AbortSignal.timeout(16_000), executable);
  }).then<Availability, Availability>(
    version => ({ available: true, reason: null, version }),
    () => ({ available: false, reason: "aseprite_probe_failed" }),
  );
  const probe: Probe = { key, expiresAt: Infinity, result };
  lastProbe = probe;
  const availability = await result;
  probe.expiresAt = performance.now() + (availability.available ? successfulProbeTtlMs : failedProbeTtlMs);
  return availability;
}
