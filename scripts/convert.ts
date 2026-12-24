import {openStudio} from "@/server/studio";
import {convert} from "@/server/generation/engines/converter";
const [p,id,w,h,flag]=Bun.argv.slice(2);
if(!p||!id||!w||!h||(flag&&flag!=="--dither"))throw Error("bun scripts/convert.ts PROJECT REVISION WIDTH HEIGHT [--dither]");
const s=openStudio();
try{console.log((await convert(s,p,id,Number(w),Number(h),!!flag)).id)}finally{s.db.close()}
