import {currentBuild,withBuildLock} from "./cache.mjs";
import {cpSync,mkdirSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
const here=fileURLToPath(new URL(".",import.meta.url));
const store=join(here,"bundle");
withBuildLock(store, () => {
  const dir=currentBuild(store);
  mkdirSync(join(here,"out"),{recursive:true});
  cpSync(join(here,"runtime"),dir,{recursive:true});
  execFileSync("tar.exe",["-acf",join(here,"out/runtime.zip"),"--exclude=./web/.next/cache","--exclude=*.map","--exclude=.env*","--exclude=.bin","--exclude=*.key","--exclude=./node_modules/web","--exclude=./node_modules/@pixelforge/web","-C",dir,"."],{stdio:"inherit"});
});
