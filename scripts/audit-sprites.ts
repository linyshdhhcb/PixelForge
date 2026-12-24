import { parseArgs } from "node:util";
import { auditPng } from "@/lib/media/raster-audit";
const { values, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true,
  options: { colors: { type: "string" }, binary: { type: "boolean" }, seamless: { type: "boolean" } } });
const maxColors = values.colors === undefined ? undefined : Number(values.colors);
if (!positionals.length || (maxColors !== undefined && (!Number.isSafeInteger(maxColors) || maxColors < 1)))
  throw new Error("Usage: bun scripts/audit-sprites.ts [--colors N] [--binary] [--seamless] file.png ...");
for (const path of positionals) {
  let result;
  try {
    const bytes = await Bun.file(path).bytes();
    result = { sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
      ...await auditPng(bytes, { maxColors, binaryAlpha: values.binary, seamless: values.seamless }) };
  } catch (error) {
    result = { issues: [(error as NodeJS.ErrnoException).code === "ENOENT" ? "missing_file" : "unreadable_png"] };
  }
  console.log(JSON.stringify({ file: path, ...result }));
  if (result.issues.length) process.exitCode = 1;
}
