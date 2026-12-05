import { z } from "zod";
import type { FastifyInstance } from "fastify";
import { executable, probeAcp } from "@/agent/acp-session";
import { measure } from "../../observability";
import { runPlanner } from "@/agent/pi-session";
import { AgentCommand, Provider, RuntimeSettingsInput } from "@/contracts/runtime-settings";
import { installRegistryAgent, installedAgents, listRegistry } from "../../acp-registry";
import { DomainFailure } from "../../errors";
import { readJson } from "../../http";
import { generateProviderImage, listProviderModels } from "../../model-providers";
import { draftProvider, localSettingsOnly, providerEndpoint, readSettings, saveSettings } from "../../runtime-settings";
import type { Studio } from "../../studio";

const providerInput = z.strictObject({ provider: Provider.optional() });
const registryInput = z.strictObject({ id: z.string().max(80), version: z.string().max(40) });

export function registerRuntimeSettingsRoutes(app: FastifyInstance, studio: Studio) {
  const base = "/api/v1/settings";
  const dataDir = studio.config.paths.dataDir;
  app.register(async settings => {
    settings.addHook("onRequest", async (req, reply) => {
      reply.header("cache-control", "no-store");
      localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
    });
    settings.get(base, () => readSettings(studio));
    settings.put(base, async req => {
      const input = readJson(req, RuntimeSettingsInput);
      if (input.agent?.mode === "local") {
        const resolved = await executable(input.agent.command.command);
        if (!resolved) throw new DomainFailure("capability_missing", "ACP executable is unavailable. Use an executable path or a command on PATH.");
        input.agent.command.command = resolved;
      }
      return saveSettings(studio, input);
    });
    for (const kind of ["chat", "image"] as const) {
      settings.post(`${base}/${kind}/models`, async req => {
        const provider = draftProvider(studio, kind, readJson(req, providerInput).provider);
        if (!provider) throw new DomainFailure("capability_missing", "Enter a provider URL to load models.");
        return { models: await listProviderModels(provider) };
      });
      settings.post(`${base}/${kind}/test`, async req => {
        const provider = draftProvider(studio, kind, readJson(req, providerInput).provider);
        if (!provider?.modelId) throw new DomainFailure("capability_missing", "Enter a model ID before testing.");
        providerEndpoint(provider.baseUrl);
        if (kind === "chat") {
          await runPlanner({ dataDir, execution: { agent: { mode: "builtin" }, production: "agent", chat: provider },
            instruction: "Call submit_connection_probe with the supplied value. Finish after the call.",
            toolName: "submit_connection_probe", description: "Submit the requested value verbatim.",
            context: { token: "pixelforge" }, schema: z.strictObject({ token: z.literal("pixelforge") }) });
        } else {
          try {
            const image = await generateProviderImage(provider, "A small, two-color pixel-art star on a dark background for a connection test.");
            await image.resize(16, 16).raw().toBuffer();
          } catch (error) {
            if (error instanceof DomainFailure) throw error;
            throw new DomainFailure("validation_failed", "The provider's test image could not be decoded.");
          }
        }
        return { ok: true, modelId: provider.modelId };
      });
    }
    settings.get(base + "/agents/installed", async () => ({ agents: await installedAgents(dataDir) }));
    settings.get(base + "/agents/registry", async () => ({ agents: await listRegistry() }));
    settings.post(base + "/agents/registry", async req => {
      const { id, version } = readJson(req, registryInput);
      return { command: await installRegistryAgent(dataDir, id, version) };
    });
    settings.post(base + "/agents/test", req => measure("agent.probe", () => probeAcp(readJson(req, AgentCommand)), "agent", { executor: "acp" }));
  });
}
