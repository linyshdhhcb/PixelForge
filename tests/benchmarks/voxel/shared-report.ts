// Offline only: bun tests/benchmarks/voxel/shared-report.ts quality-v1
import { strict as assert } from "node:assert";
import { lstat, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { VOXEL_FILES, VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { boundedFile } from "../../../tools/voxel/voxel-verify-real";
import { digest, groups, manifest, names, settings, suiteDigest, suitePath } from "./shared-cases";
import { aggregate, votes, type Entry } from "./shared-review";

const root = suitePath(process.argv[2] ?? "");
assert.ok((await lstat(root)).isDirectory());
const list = new Set(await readdir(root));
const attemptIds = new Set(names.flatMap(name=>[name,name+"-r"]));
for (const key of list) if (groups.some(group=>key.startsWith(group) && /\d/.test(key)) && !attemptIds.has(key))
  throw Error("Unexpected case directory");
async function json(path:string) {
  return JSON.parse((await boundedFile(join(root,path),2*1024*1024)).toString("utf8").replace(/^\uFEFF/,""));
}
async function readVotes(path:string) {
  return list.has(path) ? votes.parse(await json(path)) : {};
}
const reviews = { one:await readVotes("reviewer-1.json"), two:await readVotes("reviewer-2.json"),
  decisions:await readVotes("adjudication.json") };
const count = z.int().nonnegative(), hash = z.string().regex(/^[0-9a-f]{64}$/);
const usage = z.object({sessions:count,reportedSessions:count,ms:count,inputTokens:count,
  outputTokens:count,cacheReadTokens:count,cacheWriteTokens:count});
const metrics = z.object({
  name:z.string(),id:z.string(),suiteDigest:hash,feedback:z.boolean(),model:z.string(),modelFingerprint:hash,
  grid:count,cellPx:count,stage:z.string(),state:z.string().optional(),engine:z.string().optional(),
  jobId:z.string().optional(),revisionId:z.string().optional(),seed:count.nullish(),triangles:count.optional(),
  bytes:count.optional(),ms:count,renderMs:count.nullable(),modelUsage:z.object({plan:usage,recipe:usage}),
  validationFailures:z.array(z.object({phase:z.string(),code:z.string(),path:z.string(),count})),
  events:z.array(z.object({name:z.string(),code:z.string().optional(),failureKind:z.string().optional(),
    outcome:z.string().optional(),submissionAttempts:count.optional()})).transform(rows=>rows.filter(row=>row.outcome==="failed")),
  colors:z.array(z.string()).optional(),failure:z.object({reason:z.string().optional(),code:z.string().optional()}).optional(),
  error:z.string().optional(),status:count.optional(),fourViewsHash:hash.optional(),
  vox:z.object({verified:z.boolean(),cells:count,usedColors:count,palette:z.array(z.string())}).optional(),
  zip:z.object({verified:z.boolean(),sha256:hash,bytes:count,files:z.array(z.object({path:z.string(),sha256:hash}))}).optional(),
});
const entries = new Map<string,Entry>();
const cards = new Map<string,{four:Buffer;eight:Buffer}>();
const models = new Set<string>(), engines = new Set<string>();

// Cast rays in the downloaded VOX's Z-up coordinate system. Do not reuse
// projected pixels from the recipe: this also checks side / rear orientation.
async function checkProjections(dir:string, png:Buffer, n:number) {
  const vox = await boundedFile(join(dir,"model.vox"), VOXEL_FILES.vox.maxBytes);
  const cells = Buffer.alloc(n**3);
  const countAt = 8+12+24+12; // file header, MAIN, SIZE, XYZI header
  const count = vox.readUInt32LE(countAt);
  assert.ok(count > 0 && count <= n**3);
  const rgba = countAt + 4 + count*4 + 12;
  assert.equal(vox.length,rgba+1024);
  for (let i=0; i<count; i++) {
    const at = countAt+4+i*4;
    cells[vox[at]!+n*(vox[at+1]!+n*vox[at+2]!)]=vox[at+3]!;
  }
  const pixels = await sharp(png,{limitInputPixels:4*n*n}).ensureAlpha().raw().toBuffer();
  const hi = n-1;
  for (let row=0;row<n;row++) for (let col=0;col<n;col++) {
    const expected = [0,0,0,0];
    for (let d=0;d<n;d++) {
      expected[0] ||= cells[col+n*(hi-row+n*(hi-d))]!;
      expected[1] ||= cells[hi-d+n*(col+n*(hi-row))]!;
      expected[2] ||= cells[col+n*(d+n*(hi-row))]!;
      expected[3] ||= cells[hi-col+n*(hi-d+n*(hi-row))]!;
    }
    for (const [index,c] of expected.entries()) {
      const actual = pixels.readUInt32BE(4*(row*4*n+index*n+col));
      assert.equal(actual,c ? vox.readUInt32BE(rgba+4*(c-1)) : 0,"VOX differs from four-view image");
    }
  }
}
for (const name of names) for (const id of [name,name+"-r"]) {
  if (!list.has(id)) continue;
  const dir = join(root,id);
  assert.ok((await lstat(dir)).isDirectory());
  const m = metrics.parse(await json(id+"/metrics.json"));
  const {grid,cellPx} = settings(name);
  assert.ok(m.name===name && m.id===id && m.feedback===id.endsWith("-r") && m.grid===grid &&
    m.cellPx===cellPx && m.suiteDigest===suiteDigest,"Mismatched attempt "+id);
  models.add(m.modelFingerprint);
  if (m.engine) engines.add(m.engine);
  const verified = m.stage==="verified" && m.state==="succeeded" && m.vox?.verified===true && m.zip?.verified===true;
  if (verified) {
    assert.deepEqual(m.vox!.palette,m.colors);
    assert.equal(digest(await boundedFile(join(dir,"asset.zip"),VOXEL_SLOT_BYTES)),m.zip!.sha256);
    assert.equal(m.zip!.files.length,6);
    for (const def of Object.values(VOXEL_FILES)) {
      const content = await boundedFile(join(dir,def.name),def.maxBytes);
      assert.equal(digest(content),m.zip!.files.find(file=>file.path===def.name)?.sha256);
    }
    const four = await boundedFile(join(dir,"four-views.png"),128*1024);
    assert.equal(digest(four),m.fourViewsHash);
    const eight = await boundedFile(join(dir,"views.png"),VOXEL_FILES.atlas.maxBytes);
    for (const [input,size,cols] of [[four,grid,4],[eight,cellPx,8]] as const) {
      const meta=await sharp(input,{limitInputPixels:cols*size**2}).metadata();
      assert.ok(meta.format==="png" && meta.width===size*cols && meta.height===size);
    }
    await checkProjections(dir,four,grid);
    cards.set(id,{four,eight});
  }
  entries.set(id,{...m,verified});
}
assert.ok(models.size<=1 && engines.size<=1,"Mixed providers or engine versions");
const result = aggregate(entries,reviews);
const header = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1736" height="40">' +
  ["ID","Top","Side","Front","Back","0°","45°","90°","135°","180°","225°","270°","315°"].map((t,i)=>
    '<text x="'+(i===0?64:128+(i-.5)*132+(i>4?16:0))+'" y="27" text-anchor="middle" font-family="Arial" font-size="18" fill="#2b3545">'+t+'</text>').join("")+'</svg>');
async function sheet(group:string,native:boolean,first:boolean) {
  const images = [{input:header,top:0,left:0}];
  const rows = result.rows.filter(row=>row.name.startsWith(group));
  for (const [j,row] of rows.entries()) {
    const id = first ? row.name : row.latest ?? row.name;
    const source = cards.get(id);
    const top = 42+144*j;
    const label = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="144"><text x="64" y="69" text-anchor="middle" font-family="Arial" font-size="17" fill="#273445">'+row.name+'</text></svg>';
    images.push({input:Buffer.from(label),top,left:0});
    if (!source) continue;
    const {grid,cellPx} = settings(row.name);
    for (const [input,size,cols,start] of [[source.four,grid,4,128],[source.eight,cellPx,8,672]] as const) {
      const side = native ? size : size*Math.floor(128/size);
      for(let i=0;i<cols;i++) {
        const frame = await sharp(input).extract({left:i*size,top:0,width:size,height:size})
          .resize(side,side,{kernel:"nearest"}).png().toBuffer();
        images.push({input:frame,top:top+(144-side)/2,left:start+132*i+(132-side)/2});
      }
    }
  }
  const path=join(root,group+(first?"-first":"")+(native?"-native":"")+".png");
  const image=await sharp({create:{width:1736,height:626,channels:3,background:"#d7dde5"}}).composite(images).png().toBuffer();
  await writeFile(path,image);
}
for (const group of groups) for (const native of [true,false]) {
  await sheet(group,native,false);
  if (result.total.repairs) await sheet(group,native,true);
}
await writeFile(join(root,"summary.json"),JSON.stringify({suiteDigest,manifest,...result,records:Object.fromEntries(entries)},null,2));
console.log(JSON.stringify({total:result.total,categories:result.categories,attempts:result.attempts,latencyMs:result.latencyMs,
  usage:result.usage,meetsReviewThreshold:result.meetsReviewThreshold},null,2));
