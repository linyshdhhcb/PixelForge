import {openStudio} from "@/server/studio";
import {createVector,resizePanel} from "@/server/generation/engines/vector";
const [project,file,width,height]=Bun.argv.slice(2);
if(!project||!file)throw Error("bun scripts/vector.ts PROJECT geometry.json");
const s=openStudio();
try{
  const input=await Bun.file(file).json();
  const rev=await createVector(s,project,width||height?resizePanel(input,Number(width),Number(height)):input);
  console.log(rev.id,rev.files.find(f=>f.fileKey==="prop")!.id);
}finally{s.db.close()}
