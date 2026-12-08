import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, CallToolResultSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const [endpoint, token] = process.argv.slice(2);
if (!endpoint || !token) throw new Error("Missing isolated task endpoint");
const headers = { authorization: "Bearer " + token, "content-type": "application/json" };
const server = new Server({ name: "pixelforge", version: "1.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const response = await fetch(endpoint, { headers, redirect: "error" });
  if (!response.ok) throw new Error("Task expired");
  return await response.json() as { tools: [] };
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(params), redirect: "error" });
  if (response.ok && response.headers.get("content-type")?.includes("application/json")) return CallToolResultSchema.parse(await response.json());
  return { content: [{ type: "text", text: await response.text() }], isError: !response.ok };
});
await server.connect(new StdioServerTransport());
