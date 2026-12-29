import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { runtimeFiles, trackedRuntimeFiles, sections } from "../inputs.mjs";

const scripts = ["scripts/local/shutdown.mjs", "scripts/migrate.ts", "scripts/starter-data.ts"];
const required = [...scripts, sections];
const valid = [...required, "web/app/page.tsx", "src/server/main.ts", "starter/media.zip"];
assert.deepEqual(runtimeFiles([...valid,
  "scripts/verify.ts", "scripts/pixelforge.mjs", "scripts/local/services.mjs",
  "tests/acceptance/input.ts", "tools/voxel/run.ts", "data/studio.sqlite",
  "src/server/main.test.ts", "src/server/a.spec.tsx", "src/tests/failed.ts", "src/.env.local",
  "resources/private.key", "src/../.env", "src/../scripts/verify.ts", "src/other.py",
]), valid);
for (const requiredFile of required) {
  assert.throws(() => runtimeFiles(valid.filter(file => file !== requiredFile)), /Missing desktop input/);
}
const actual = trackedRuntimeFiles(fileURLToPath(new URL("../..", import.meta.url)));
assert.deepEqual(actual.filter(file => file.startsWith("scripts/")).sort(), scripts);
console.log("Verified desktop inputs", actual.length, "files,", scripts.length, "runtime scripts");
