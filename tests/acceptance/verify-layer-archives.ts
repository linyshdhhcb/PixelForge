import {readZip} from "@/lib/zip";
import sharp from "sharp";
import {readdirSync} from "node:fs";
import assert from "node:assert/strict";
const dir=Bun.argv[2]!;
const files=readdirSync(dir).filter(name=>name.endsWith(".zip"));
assert(files.length>0);
for(const file of files){
 const archive=readZip(await Bun.file(dir+"/"+file).bytes());
 const manifest=JSON.parse(new TextDecoder().decode(archive.read("manifest.json")));
 const original=await Bun.file(dir+"/"+file.replace(/\.zip$/,".png")).bytes();
 assert.equal(new Bun.CryptoHasher("sha256").update(original).digest("hex"),manifest.sha256);
 assert.equal(manifest.order,"back-to-front");
 const raw=await sharp(original).ensureAlpha().raw().toBuffer({resolveWithObject:true});
 const {width,height}=raw.info;
 const merged=await sharp({create:{width,height,channels:4,background:"#00000000"}})
   .composite(manifest.layers.map((layer:{path:string})=>({input:Buffer.from(archive.read(layer.path))}))).raw().toBuffer();
 assert(merged.equals(raw.data));
 console.log(file,manifest.layers.length,manifest.frames.length,"identical");
}
