import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, linkSync, unlinkSync, readdirSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Studio } from "../studio";
import { iso } from "../util";

type Identity = { projectId:string; jobId:string; attemptId:string; slotId:string };
const lifetime = 10 * 60_000;
const enabled = () => process.env.PIXELFORGE_CANVAS_PREVIEWS === "1";
const hash = (bytes:Uint8Array|string) => createHash("sha256").update(bytes).digest("hex");
const key = (id:Identity) => hash(JSON.stringify([id.projectId,id.jobId,id.attemptId,id.slotId]));
const folder = (root:string) => join(root,"canvas-previews");
const maxBytes = 512 * 1024;

function cleanup(dir:string) {
  for (const name of readdirSync(dir)) {
    if (!/^(?:[a-f0-9]{64}\.png|[a-f0-9-]{36}\.tmp)$/.test(name)) continue;
    const path = join(dir,name);
    try {
      const stat = lstatSync(path);
      if (stat.isFile() && stat.mtimeMs + lifetime <= Date.now()) unlinkSync(path);
    } catch { /* another worker may have removed it */ }
  }
}

// Only the first validated frame per attempt. Never change the agent's feedback or selection.
export function publishPreview(root:string, id:Identity, data:Uint8Array) {
  if (!enabled() || data.length > maxBytes || data.length < 24) return;
  try {
    const bytes = Buffer.from(data);
    if (bytes.subarray(0,8).toString("hex") !== "89504e470d0a1a0a" ||
        ![16,20].every(offset=>bytes.readUInt32BE(offset)>0 && bytes.readUInt32BE(offset)<=1024)) return;
    const dir = folder(root);
    mkdirSync(dir,{recursive:true,mode:0o700});
    cleanup(dir);
    const tmp = join(dir,randomUUID()+".tmp");
    writeFileSync(tmp,bytes,{flag:"wx",mode:0o600});
    try {
      const target=join(dir,key(id)+".png");
      linkSync(tmp,target);
      setTimeout(()=>{
        try {
          if(lstatSync(target).mtimeMs+lifetime<=Date.now())unlinkSync(target);
        } catch { /* already expired */ }
      },lifetime+1000).unref();
    }
    finally { unlinkSync(tmp); }
  } catch { /* optional cache, including an already published frame */ }
}

export function activePreview(studio:Studio, projectId:string, accept:(id:Identity, token:string)=>boolean) {
  if (!enabled()) return;
  try {
    const rows = studio.db.all<Identity>(`SELECT j.project_id AS projectId, j.id AS jobId,
      a.id AS attemptId, p.part_key AS slotId FROM jobs j
      JOIN job_attempts a ON a.id=j.current_attempt_id JOIN job_parts p ON p.job_id=j.id
      WHERE j.project_id=:projectId AND j.state='running' AND j.cancel_requested_at IS NULL
      AND a.finished_at IS NULL AND a.lease_expires_at>:now AND p.remote_state='sending'
      AND p.execution_stage='prepare' ORDER BY j.id, p.part_key`,{projectId,now:iso(studio.clock.now())});
    for (const id of rows) {
      const previewId=key(id);
      if (!accept(id,previewId)) continue;
      const file=join(folder(studio.config.paths.dataDir),previewId+".png");
      try {
        const stat=lstatSync(file);
        if (!stat.isFile() || stat.size>maxBytes || stat.mtimeMs+lifetime<=Date.now()) continue;
        const bytes=readFileSync(file);
        return {bytes,ref:{previewId,jobId:id.jobId,slotId:id.slotId,sha256:hash(bytes),
          expiresAt:new Date(stat.mtimeMs+lifetime).toISOString()}};
      } catch { /* no frame for this slot */ }
    }
  } catch { /* summary and generation do not depend on preview storage */ }
}
