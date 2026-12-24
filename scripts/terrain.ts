import {openStudio} from "@/server/studio";
import {createTerrain} from "@/server/generation/engines/map/terrain";
const [project,file]=Bun.argv.slice(2);
if(!project||!file)throw Error("bun scripts/terrain.ts PROJECT parameters.json");
const s=openStudio();
try{console.log((await createTerrain(s,project,await Bun.file(file).json())).id)}finally{s.db.close()}
