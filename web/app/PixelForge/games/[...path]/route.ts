import { readFile } from "node:fs/promises";
import { join } from "node:path";

const directories = new Map([
  ["yimu-xiantian", "yimu-xiantian"],
  ["gangtie-yujin", "gangtie-yujin"],
  ["shenyuan-mojian", "demo-03"],
]);

export async function GET(_request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path: [slug, ...parts] } = await context.params;
  const directory = directories.get(slug ?? "");
  const file = parts.join("/") || "index.html";
  const missing = () => new Response("Not found", { status: 404 });
  if (!directory || parts.some(part => !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))) return missing();

  const html = file === "index.html";
  const script = file.startsWith("src/") && file.endsWith(".js");
  const image = file.startsWith("assets/") && file.endsWith(".png");
  if (!html && ((directory === "yimu-xiantian" && file !== "assets/turns-v7.png") || (!script && !image))) return missing();

  try {
    const data = await readFile(join(process.cwd(), "..", "demos", directory, file));
    // Next strips the trailing slash. Keep relative scripts and sprites under the game URL.
    const body = html
      ? data.toString("utf8").replace(/<html[^>]*>/i, `$&<base href="/PixelForge/games/${slug}/">`)
      : new Uint8Array(data);
    return new Response(body, { headers: {
      "Content-Type": html ? "text/html; charset=utf-8" : script ? "text/javascript" : "image/png",
      "Cache-Control": "no-cache",
    } });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return missing();
    throw error;
  }
}
