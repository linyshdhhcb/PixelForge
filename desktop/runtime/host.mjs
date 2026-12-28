// The parent owns stdin. Its closure (including a crash) drains both Bun processes.
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {randomBytes} from "node:crypto";
import {createRequire} from "node:module";
import {join,delimiter} from "node:path";
import {once} from "node:events";
import {setTimeout as sleep} from "node:timers/promises";
import {mkdirSync,appendFileSync} from "node:fs";
const root=process.cwd(),home=process.env.PF_HOME,host="127.0.0.1";
const logs=join(home,"logs");
mkdirSync(logs,{recursive:true});
function log(event){try{appendFileSync(join(logs,"desktop.jsonl"),JSON.stringify({at:new Date().toISOString(),event})+"\n")}catch{}}
const random=()=>randomBytes(32).toString("hex");
const token=random(),session=random();
let ticket=random(),stopping=false,handler,origin;
const children=new Set();
const server=createServer(async(req,res)=>{
 if(req.headers.host!==new URL(origin).host||(req.headers.origin&&req.headers.origin!==origin))return res.writeHead(403).end();
 res.setHeader("Referrer-Policy","no-referrer");
 if(req.url==="/__launch"){
  res.setHeader("Cache-Control","no-store");
  if(req.method==="GET"&&ticket)return res.writeHead(200,{"Content-Type":"text/html;charset=utf-8"}).end(
   '<style>body{background:#0d1526;color:white}</style><script>const key=location.hash.slice(1);history.replaceState(null,"","/__launch");fetch("/__launch",{method:"POST",headers:{"X-Launch":key}}).then(r=>{if(r.ok)location.replace("/")})</script>');
  if(req.method==="POST"&&ticket&&req.headers["x-launch"]===ticket){
   ticket=null;
   return res.writeHead(204,{"Set-Cookie":"pf_desktop="+session+"; Path=/; SameSite=Strict; HttpOnly"}).end();
  }
 }
 if(!req.headers.cookie?.split(/; */).includes("pf_desktop="+session))return res.writeHead(403).end();
 if(!handler)return res.writeHead(503).end();
 try{await handler(req,res)}catch{log("web.error");if(!res.headersSent)res.writeHead(500);res.end()}
});
async function shutdown(code=0){
 if(stopping)return;
 stopping=true;
 log("runtime.stopping");
 server.close();
 for(const c of children)if(c.connected)c.send("pixelforge:shutdown",()=>{});
 for(let i=0;children.size&&i<300;i++)await sleep(100);
 for(const c of children)c.kill();
 log("runtime.stopped");
 process.exit(code);
}
process.stdin.on("end",()=>shutdown()).on("error",()=>shutdown()).resume();
process.on("SIGTERM",()=>shutdown());
function launch(args,managed=false){
 if(stopping)throw Error();
 const child=spawn(join(root,"bun.exe"),["--no-env-file",...(managed?["--preload",join(root,"scripts/local/shutdown.mjs")]:[]),...args],{
   cwd:root,windowsHide:true,stdio:["ignore","ignore","ignore","ipc"],serialization:"json"});
 children.add(child);
 child.once("exit",code=>{
   children.delete(child);
   if(managed&&!stopping){log("service.exited");shutdown(1)}
 });
 return child;
}
async function boot(){
 const temp=createServer();
 temp.listen(0,host);await once(temp,"listening");
 const port=temp.address().port;
 temp.close();
 const api="http://"+host+":"+port;
 Object.assign(process.env,{NODE_ENV:"production",NEXT_TELEMETRY_DISABLED:"1",PORT:String(port),
   PIXELFORGE_LOCAL_ACCESS_TOKEN:token,PIXELFORGE_API_ORIGIN:api,PIXELFORGE_ROOT:root,
   PIXELFORGE_DATA_DIR:join(home,"data"),PIXELFORGE_LOG_DIR:logs,PIXELFORGE_STARTER_DATA:"1",
   PIXELFORGE_SECTION_PYTHON:join(root,"python","python.exe"),
   PATH:root+delimiter+process.env.PATH});
 log("db.migrate");
 if((await once(launch(["scripts/migrate.ts"]),"exit"))[0]!==0)throw Error("migration");
 log("services.start");
 launch(["src/server/main.ts"],true);
 const worker=launch(["src/worker/main.ts"],true);
 process.chdir(join(root,"web"));
 const next=createRequire(join(root,"web/package.json"))("next");
 const web=next({dir:join(root,"web"),dev:false,hostname:host});
 await web.prepare();
 handler=web.getRequestHandler();
 for(let attempt=0;attempt<300;attempt++){
   const state=await fetch(api+"/api/v1/health",{headers:{authorization:"Bearer "+token},signal:AbortSignal.timeout(1000)}).then(r=>r.json()).catch(()=>null);
   if(state?.ok&&state.worker?.workers?.some(w=>w.pid===worker.pid)){
     server.listen(0,host);await once(server,"listening");
     origin="http://"+host+":"+server.address().port;
     log("services.ready");
     process.stdout.write("READY "+origin+"/__launch#"+ticket+"\n");
     return;
   }
   await sleep(150);
 }
 throw Error("health");
}
boot().catch(err=>{log(["migration","health"].includes(err.message)?err.message+".failed":"boot.failed");shutdown(1)});
