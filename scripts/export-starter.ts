// This command never reads PIXELFORGE_DATA_DIR, publishes a release, or overwrites starter/.
import { resolve } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
const root = resolve("artifacts/qa/asset-quality/11");
mkdirSync(root, { recursive: true });
if (!existsSync(resolve(root, "legacy/initialize.sql")) || !existsSync(resolve(root, "../10/final1/autumn.zip"))) {
  throw Error("请按 docs/qa/asset-quality/11.md 准备核准的旧示例包和批次 10 隔离副本。不能从工作库导出。");
}
const build = Bun.spawn([process.execPath, "scripts/quality-starter/build.mjs"], {
  stdout: "inherit",
  stderr: "inherit",
});
process.exitCode = await build.exited;
