import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { PlanBriefFields } from "../contracts/asset-plan";
import { commands, PixelForgeClient, PixelForgeClientError, type PixelForgeCommand } from "./index";

const projectId = process.env.PIXELFORGE_MCP_PROJECT_ID;
if (!projectId) throw new Error("Set PIXELFORGE_MCP_PROJECT_ID to the authorized project ID.");
const client = new PixelForgeClient(projectId, process.env.PIXELFORGE_API_ORIGIN);
const server = new McpServer({ name: "pixelforge", version: "0.3.0" });

for (const name of Object.keys(commands) as PixelForgeCommand[]) {
  const { description } = commands[name];
  const schema = name === "asset.plan" ? PlanBriefFields : commands[name].schema;
  server.registerTool(name, { description, inputSchema: z.strictObject(schema.shape as z.ZodRawShape) }, async (input, extra): Promise<CallToolResult> => {
    try {
      const result = await client.invokeCommand(name, input, extra.signal);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      const fault = error instanceof PixelForgeClientError
        ? { code: error.code, message: error.message, details: error.details }
        : { code: "tool_failed", message: error instanceof Error ? error.message : String(error) };
      return { isError: true, content: [{ type: "text", text: JSON.stringify(fault) }] };
    }
  });
}

await server.connect(new StdioServerTransport());
