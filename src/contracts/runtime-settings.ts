import { z } from "zod";

export const Provider = z.strictObject({
  provider: z.string().trim().min(1).max(80),
  baseUrl: z.string().trim().max(1024).url(),
  modelId: z.string().trim().max(180),
  imageInput: z.boolean().optional(),
  apiKey: z.string().trim().min(1).max(4096).nullable().optional(),
});
export type Provider = z.infer<typeof Provider>;
export const AgentCommand = z.strictObject({
  name: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(1024).refine(value => !value.includes("\0")),
  args: z.array(z.string().max(2048).refine(value => !value.includes("\0"))).max(32),
});
export type AgentCommand = z.infer<typeof AgentCommand>;
export const AgentSelection = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("builtin") }),
  z.strictObject({ mode: z.literal("local"), command: AgentCommand }),
]);
export type AgentSelection = z.infer<typeof AgentSelection>;

export const RuntimeSettingsInput = z.strictObject({
  revision: z.string().nullable(),
  chat: Provider.nullable().optional(),
  image: Provider.nullable().optional(),
  agent: AgentSelection.optional(),
});
export type RuntimeSettingsInput = z.infer<typeof RuntimeSettingsInput>;
export type ProviderView = Omit<Provider, "apiKey"> & { hasKey: boolean; source: "environment" | "saved" };
export type RuntimeSettingsView = {
  characterReviewAvailable?: boolean;
  visualCheck?: { engines: string[]; reviewer: "codex" | "none"; requiresImageProof: boolean }; revision: string | null; chat: ProviderView | null; image: ProviderView | null; agent: AgentSelection };
export type AgentCatalogEntry = { id: string; name: string; version?: string; description?: string; supported: boolean; command?: AgentCommand };
