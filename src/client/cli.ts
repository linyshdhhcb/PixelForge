import { commands, PixelForgeClient, PixelForgeClientError, type PixelForgeCommand } from "./index";
import { writeFile } from "node:fs/promises";

const [projectId, command, input = "{}", outputFlag, outputFile, ...extra] = process.argv.slice(2);
try {
  if (!projectId || !command || !Object.hasOwn(commands, command)) {
    throw new Error(`Usage: bun run cli <projectId> <command> [JSON]\n${Object.keys(commands).join(", ")}`);
  }
  const client = new PixelForgeClient(projectId, process.env.PIXELFORGE_API_ORIGIN);
  if (outputFlag !== undefined) {
    if (command !== "asset.download" || outputFlag !== "--output" || !outputFile || extra.length) {
      throw new Error("--output is only supported for asset.download and requires a new file path");
    }
    const response = await client.image(JSON.parse(input));
    await writeFile(outputFile, new Uint8Array(await response.arrayBuffer()), { flag: "wx" });
    console.log(JSON.stringify({ file: outputFile, mime: response.headers.get("content-type") }));
  } else {
    const result = await client.invoke(command as PixelForgeCommand, JSON.parse(input));
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ message, ...(error instanceof PixelForgeClientError && { code: error.code, details: error.details }) }));
  process.exitCode = 1;
}
