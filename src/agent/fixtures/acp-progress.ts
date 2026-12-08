// Protocol timing fixture. The independent ACP probe suite exercises the full stdio MCP transport.
import { createInterface } from "node:readline";
const send = (message: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
let prompts = 0;
let endpoint: string, token: string;
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (request.method === "initialize") send({ id: request.id, result: { protocolVersion: 1 } });
  if (request.method === "session/new") {
    [endpoint, token] = request.params.mcpServers[0].args.slice(-2);
    send({ id: request.id, result: { sessionId: "active" } });
  }
  if (request.method !== "session/prompt") continue;
  if (process.argv.includes("--retry-with-feedback")) {
    prompts++;
    const prompt = request.params.prompt[0].text;
    const tokenValue = prompts === 1 ? "still" : prompt.includes("Return an animation instead of a static proposal.") ? "clip" : "still";
    const result = await fetch(endpoint!, { method: "POST", headers: { authorization: "Bearer " + token!, "content-type": "application/json" },
      body: JSON.stringify({ name: "submit_probe", arguments: { token: tokenValue } }) });
    if (result.ok) send({ id: request.id, result: { stopReason: "end_turn" } });
    continue;
  }
  if (process.argv.includes("--quota")) {
    send({ id: request.id, error: { code: -32603, message: "Internal error", data: {
      message: "You've hit your usage limit", type: "usageLimitExceeded", diagnostic: "private quota diagnostic",
    } } });
    continue;
  }
  const sessionId = process.argv.includes("--progress-other-session") ? "unrelated" : "active";
  const pulse = setInterval(() => send({ method: "session/update", params: {
    sessionId, update: { sessionUpdate: "tool_call_update", status: "in_progress" },
  } }), 80);
  try {
    await Bun.sleep(1600);
    const result = await fetch(endpoint!, { method: "POST", headers: { authorization: "Bearer " + token!, "content-type": "application/json" },
      body: JSON.stringify({ name: "submit_probe", arguments: { token: "probe" } }) });
    if (result.ok) send({ id: request.id, result: { stopReason: "end_turn" } });
  } finally { clearInterval(pulse); }
}
