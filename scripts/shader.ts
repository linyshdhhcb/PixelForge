import { loadConfig } from "@/server/config";
import { activeShader, installShader, listShaders, moduleLimit, selectShader } from "@/server/generation/engines/plugins/shader";
import { Database } from "bun:sqlite";

const { dataDir, database } = loadConfig().paths;
const [action, target, hash, ...extra] = Bun.argv.slice(2);
try {
  if (extra.length) throw Error("Unexpected arguments");
  if (action === "install" && target && !hash) {
    const file = Bun.file(target);
    if (!await file.exists() || file.size > moduleLimit) throw Error("Expected a local module up to 64 KiB");
    console.log(await installShader(dataDir, await file.bytes()));
  } else if (action === "list" && !target) {
    console.log(JSON.stringify(await listShaders(dataDir)));
  } else if (target && (action === "enable" && hash || (action === "disable" || action === "status") && !hash)) {
    const db = new Database(database, { readonly: true });
    try {
      if (!db.query("SELECT id FROM projects WHERE id = ?").get(target)) throw Error("Unknown project");
    } finally { db.close(); }
    if (action !== "status") await selectShader(dataDir, target, hash ?? null);
    console.log(JSON.stringify({ project: target, shader: await activeShader(dataDir, target) }));
  } else throw Error("Usage: bun run shader install file.wasm | list | enable PROJECT SHA256 | disable PROJECT | status PROJECT");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Shader operation failed");
  process.exitCode = 1;
}
