/**
 * Standalone ACP adapter for protocol tests. The fixture launches the same
 * stdio MCP tool that a real ACP Agent receives from the client.
 */
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

type Server = { name: string; command: string; args: string[]; env: { name: string; value: string }[] };
let server: Server | undefined;
let permission: unknown;
const reviewFile = process.argv.indexOf("--review-fixture");
const imageInput = process.argv.includes("--image-input");
let inspected = false;
const reply = (value: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n");
for await (const line of createInterface({ input: process.stdin })) {
  const rpc = JSON.parse(line);
  if (rpc.method === "initialize") {
    if (process.env.OPENAI_API_KEY || rpc.params.clientCapabilities.fs || rpc.params.clientCapabilities.terminal) throw Error("Unexpected task access");
    reply({ id: rpc.id, result: { protocolVersion: 1, agentInfo: { name: "Manual regression adapter" },
      agentCapabilities: { promptCapabilities: { image: imageInput } } } });
  } else if (rpc.method === "session/new") {
    server = rpc.params.mcpServers[0];
    reply({ id: 307, method: "session/request_permission", params: { sessionId: "local-test", toolCall: {}, options: [] } });
    reply({ id: rpc.id, result: { sessionId: "local-test" } });
  } else if (rpc.id === 307) {
    permission = rpc.result?.outcome?.outcome;
  } else if (rpc.method === "session/prompt") {
    if (!server || permission !== "cancelled") throw Error("Permission request was not denied");
    const transport = new StdioClientTransport({ command: server.command, args: server.args,
      env: Object.fromEntries(server.env.map(entry => [entry.name, entry.value])) });
    const client = new Client({ name: "manual-protocol-fixture", version: "1.0.0" });
    await client.connect(transport);
    try {
      const body = rpc.params.prompt[0].text;
      if (reviewFile >= 0) {
        const fixture = await Bun.file(process.argv[reviewFile + 1]!).json();
        const seeded = body.includes('"firstSubmission"');
        if (seeded) {
          const png = rpc.params.prompt.find((block: { type: string }) => block.type === "image");
          if (!body.includes("visible/painted") || (imageInput ? png?.data !== fixture.png : !!png)) throw Error("Missing initial preview");
        }
        const result = await client.callTool({ name: "submit_pixel_art", arguments: inspected || seeded ? fixture.revision : fixture.draft });
        if (result.isError) throw Error("Review tool failed");
        if (!inspected && !seeded) {
          const blocks = result.content as { type: string; text?: string; data?: string }[];
          const png = blocks.find(block => block.type === "image");
          if (!blocks[0]?.text?.includes("visible/painted") || (imageInput ? png?.data !== fixture.png : !!png)) {
            throw Error("Missing review evidence");
          }
        }
        inspected = true;
        reply({ id: rpc.id, result: { stopReason: "end_turn" } });
        continue;
      }
      const token = JSON.parse(body.slice(body.lastIndexOf("\n") + 1)).token;
      const { tools } = await client.listTools();
      if (tools.length !== 1) throw Error("Expected a single tool");
      const emit = (sessionId: string, sessionUpdate: string, text: string) => reply({
        method: "session/update", params: { sessionId, update: { sessionUpdate, content: { type: "text", text } } },
      });
      const stream = process.argv.includes("--stream-replies");
      if (stream) {
        emit("local-test", "agent_thought_chunk", "PRIVATE-THOUGHT");
        emit("different", "agent_message_chunk", "OTHER-SESSION");
        emit("local-test", "agent_message_chunk", "I will ");
        emit("local-test", "agent_message_chunk", "design a lantern.");
      }
      const answer = await client.callTool({ name: tools[0]!.name, arguments: stream ? {
        summary: "A lantern", assets: [{ key: "lantern", name: "Lantern", profile: "prop", description: "A small lantern" }],
      } : { token } });
      if (answer.isError) throw Error("Probe failed");
    } finally { await client.close(); }
    if (!process.argv.includes("--hang-after-result")) reply({ id: rpc.id, result: { stopReason: "end_turn" } });
  }
}
