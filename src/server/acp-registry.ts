import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { agentEnvironment, executable } from "@/agent/acp-session";
import { AgentCommand, type AgentCatalogEntry } from "@/contracts/runtime-settings";
import { DomainFailure } from "./errors";
import { limitedBody } from "./model-providers";

const registryUrl = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
const argumentsSchema = AgentCommand.shape.args;
const pinnedPackage = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*@[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$/;
const entrySchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/), name: z.string().trim().min(1).max(80), version: z.string().max(40),
  description: z.string().max(2000).optional(),
  distribution: z.object({ npx: z.object({ package: z.string().regex(pinnedPackage),
    args: argumentsSchema.optional(), env: z.record(z.string(), z.string()).optional() }).optional() }).optional(),
});
type Entry = z.infer<typeof entrySchema>;
let cached: { expires: number; entries: Entry[] } | undefined;

async function entries() {
  if (cached && cached.expires > Date.now()) return cached.entries;
  const fetchCatalog = async () => {
    const response = await fetch(registryUrl, { signal: AbortSignal.timeout(8000), redirect: "error" });
    if (!response.ok) throw new Error();
    const origin = z.object({ agents: z.array(z.unknown()).max(500) }).parse(JSON.parse((await limitedBody(response, 2 * 1024 * 1024)).toString()));
    const result = origin.agents.flatMap(value => {
      const entry = entrySchema.safeParse(value);
      return entry.success ? [entry.data] : [];
    });
    cached = { entries: result, expires: Date.now() + 5 * 60_000 };
    return result;
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try { return await fetchCatalog(); } catch {}
  }
  if (cached) return cached.entries;
  throw new DomainFailure("provider_unavailable", "Could not load the official ACP Registry.");
}

function supports(entry: Entry, node?: string) {
  const distribution = entry.distribution?.npx;
  return Boolean(node && ["win32", "linux", "darwin"].includes(process.platform) &&
    ["x64", "arm64"].includes(process.arch) && distribution && !Object.keys(distribution.env ?? {}).length);
}

export async function listRegistry(): Promise<AgentCatalogEntry[]> {
  const [all, node] = await Promise.all([entries(), executable("node")]);
  return all.map(entry => ({ id: entry.id, name: entry.name, version: entry.version, description: entry.description, supported: supports(entry, node) }));
}

type Launch = { id: string; name: string; executable: string; args?: string[] };
const known: Launch[] = [
  { id: "codex-acp", name: "Codex ACP", executable: "codex-acp" },
  { id: "claude-acp", name: "Claude Agent ACP", executable: "claude-agent-acp" },
  { id: "gemini", name: "Gemini CLI", executable: "gemini", args: ["--acp"] },
  { id: "opencode", name: "OpenCode", executable: "opencode", args: ["acp"] },
  { id: "kiro", name: "Kiro CLI", executable: "kiro-cli", args: ["acp"] },
];

export async function installedAgents(dataDir: string): Promise<AgentCatalogEntry[]> {
  const node = process.platform === "win32" ? await executable("node") : undefined;
  const [paths, saved] = await Promise.all([
    Promise.all(known.map(async agent => {
      const binary = await executable(agent.executable);
      if (binary) return { id: agent.id, name: agent.name, supported: true,
        command: { name: agent.name, command: binary, args: agent.args ?? [] } };
      if (agent.id === "opencode" && node) {
        const npmBinary = await executable(path.join(path.dirname(node), "node_modules", "opencode-ai", "bin", "opencode.exe"));
        if (npmBinary) return { id: agent.id, name: agent.name, supported: true,
          command: { name: agent.name, command: npmBinary, args: ["acp"] } };
      }
      return null;
    })),
    readdir(path.join(dataDir, "acp-registry")).catch((): string[] => []),
  ]);
  const registered = await Promise.all(saved.filter(name => /^[a-z0-9-]+\.[a-f0-9]{16}$/.test(name)).map(async directory => {
    try {
      const command = AgentCommand.parse(JSON.parse(await readFile(path.join(dataDir, "acp-registry", directory, "launch.json"), "utf8")));
      if (!await executable(command.command)) return null;
      return { id: directory, name: command.name, supported: true, command };
    } catch { return null; }
  }));
  return [...paths, ...registered].filter(entry => entry !== null);
}

const installing = new Map<string, Promise<AgentCommand>>();
export async function installRegistryAgent(dataDir: string, id: string, version: string): Promise<AgentCommand> {
  const [catalog, node] = await Promise.all([entries(), executable("node")]);
  const entry = catalog.find(item => item.id === id && item.version === version);
  if (!entry || !node || !supports(entry, node)) throw new DomainFailure("capability_missing", "This Registry entry is unavailable for your platform or version.");
  const distribution = entry.distribution!.npx!;
  const at = distribution.package.lastIndexOf("@");
  const pkg = distribution.package.slice(0, at);
  const pin = distribution.package.slice(at + 1);
  const digest = new Bun.CryptoHasher("sha256").update(distribution.package).digest("hex").slice(0, 16);
  const folder = path.join(dataDir, "acp-registry");
  const directory = path.join(folder, id + "." + digest);

  async function install() {
    const manifest = (root: string) => path.join(root, "node_modules", pkg, "package.json");
    async function launcher(root: string) {
      const metadata = z.object({ bin: z.union([z.string(), z.record(z.string(), z.string())]), os: z.array(z.string()).optional(),
        cpu: z.array(z.string()).optional() }).parse(JSON.parse(await readFile(manifest(root), "utf8")));
      const compatible = (list: string[] | undefined, value: string) =>
        !list || (!list.includes("!" + value) && (list.every(target => target.startsWith("!")) || list.includes(value)));
      if (!compatible(metadata.os, process.platform) || !compatible(metadata.cpu, process.arch)) throw new Error();
      const binary = typeof metadata.bin === "string" ? metadata.bin :
        metadata.bin[pkg.split("/").at(-1)!] ?? (Object.keys(metadata.bin).length === 1 ? Object.values(metadata.bin)[0] : undefined);
      if (!binary) throw new Error();
      const module = path.dirname(manifest(root));
      const resolved = path.resolve(module, binary);
      const relative = path.relative(module, resolved);
      if (!relative || relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative)) throw new Error();
      if (!(await Bun.file(resolved).exists())) throw new Error();
      return AgentCommand.parse({ name: entry!.name, command: node,
        args: [path.join(path.dirname(manifest(directory)), relative), ...(distribution.args ?? [])] });
    }
    try { return await launcher(directory); } catch {}
    await mkdir(folder, { recursive: true });
    const staging = await mkdtemp(path.join(folder, "install-"));
    try {
      await writeFile(path.join(staging, "package.json"), JSON.stringify({ name: "pixelforge-acp-adapter", private: true, dependencies: { [pkg]: pin } }));
      const child = Bun.spawn([process.execPath, "--no-env-file", "install", "--ignore-scripts", "--no-progress"], {
        cwd: staging, env: agentEnvironment(), stdin: "ignore", stdout: "ignore", stderr: "ignore", signal: AbortSignal.timeout(90_000),
      });
      if (await child.exited !== 0) throw new Error();
      const command = await launcher(staging);
      await writeFile(path.join(staging, "launch.json"), JSON.stringify(command), { flag: "wx" });
      try { await rename(staging, directory); }
      catch { return await launcher(directory); }
      return command;
    } catch {
      throw new DomainFailure("provider_unavailable", "Could not install this ACP package. Check platform support and network access.");
    } finally { await rm(staging, { recursive: true, force: true }).catch(() => {}); }
  }
  const existing = installing.get(directory);
  if (existing) return existing;
  const pending = install().finally(() => installing.delete(directory));
  installing.set(directory, pending);
  return pending;
}
