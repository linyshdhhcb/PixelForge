import {openStudio} from "@/server/studio";
import {previewRepair} from "@/server/generation/engines/review/repair";
import {createInterface} from "node:readline/promises";
const [project,id,file,flag]=Bun.argv.slice(2);
if (!project || !id || !file || flag!=="--allow-one-review")
  throw Error("bun scripts/repair.ts PROJECT REVISION preview.png --allow-one-review (one model call, one local trial)");
const s=openStudio();
const io=createInterface({input:process.stdin,output:process.stdout});
try {
  console.log("Budget: 1 model call, 1 local trial. Submission: 0 calls.");
  const preview=await previewRepair(s,project,id,1,AbortSignal.timeout(300000));
  await (await import("node:fs/promises")).writeFile(file,Buffer.from(preview.comparison,"base64"),{flag:"wx"});
  console.log(id,preview.source,preview.decision,preview.key);
  if ((await io.question("Inspect "+file+" and enter candidate SHA256 to submit: ")).trim()===preview.key)
    console.log((await preview.submit(preview.key)).id);
} finally {io.close();s.db.close()}
