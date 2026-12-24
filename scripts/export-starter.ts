export {};

// Only explicitly selected game projects and approved generated revisions are included.
// Write a candidate to artifacts/qa. Publishing the pack and updating the pin are separate steps.
if (!process.argv[2]) throw Error("Usage: bun scripts/export-starter.ts <source-data-directory>");
const child = Bun.spawn([process.execPath, "tests/integration/starter/build.mjs", process.argv[2]], {
  stdout: "inherit",
  stderr: "inherit",
});
process.exitCode = await child.exited;
