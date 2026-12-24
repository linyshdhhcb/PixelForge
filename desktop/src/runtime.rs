use std::{io::{BufRead,BufReader},os::windows::process::CommandExt,path::PathBuf,process::{Child,Command,Stdio},sync::Mutex};
use tauri::{AppHandle,Manager,Url};

#[derive(Default)]
pub struct Services{pub operation:Mutex<String>,child:Mutex<Option<Child>>}
pub fn home(app:&AppHandle)->PathBuf{
 #[cfg(debug_assertions)]
 if let Some(p)=std::env::var_os("PF_TEST_DIR"){return PathBuf::from(p)}
 app.path().app_local_data_dir().expect("Application data path")
}
#[cfg(debug_assertions)]
fn root(_: &AppHandle)->Result<PathBuf,String>{
 let dir=PathBuf::from(env!("CARGO_MANIFEST_DIR"));
 let path=std::fs::read_to_string(dir.join("bundle/current")).map_err(|_|"Runtime missing")?;
 let root=PathBuf::from(path.trim());
 std::fs::copy(dir.join("runtime/host.mjs"),root.join("host.mjs")).map_err(|_|"Host missing")?;
 std::fs::copy(dir.join("runtime/data.mjs"),root.join("data.mjs")).map_err(|_|"Data helper missing")?;
 Ok(root)
}
#[cfg(not(debug_assertions))]
fn root(app:&AppHandle)->Result<PathBuf,String>{
 Ok(app.path().resource_dir().map_err(|_|"Runtime missing")?.join("runtime"))
}
impl Services{
 pub fn start(&self,app:&AppHandle)->Result<Url,String>{
  let dir=root(app)?;
  let mut cmd=Command::new(dir.join("node.exe"));
  cmd.creation_flags(0x08000000).current_dir(&dir).arg("host.mjs").env("PF_HOME",home(app))
    .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
  for (k,_) in std::env::vars_os(){
    let name=k.to_string_lossy().to_ascii_uppercase();
    if name.starts_with("PIXELFORGE_")||name.starts_with("OPENAI_")||["NODE_OPTIONS","NODE_PATH","NEXT_PUBLIC_PAGES_BASE"].contains(&name.as_str()){cmd.env_remove(k);}
  }
  crate::tools::configure(&mut cmd);
  let mut child=cmd.spawn().map_err(|_|"Runtime launch failed")?;
  let out=child.stdout.take().unwrap();
  self.child.lock().unwrap().replace(child);
  for line in BufReader::new(out).lines().map_while(Result::ok){
   if let Some(address)=line.strip_prefix("READY "){
     let url:Url=address.parse().map_err(|_|"Invalid local address")?;
     if url.scheme()=="http"&&url.host_str()==Some("127.0.0.1")&&url.port().is_some()&&url.path()=="/__launch"{
      return Ok(url);
     }
   }
  }
  Err("Local startup failed".into())
 }
 pub fn running(&self)->bool{self.child.lock().unwrap().as_mut().is_some_and(|c|matches!(c.try_wait(),Ok(None)))}
 pub fn finish(&self,app:&AppHandle){
 self.stop();
 let op=self.operation.lock().unwrap();
 if op.is_empty(){return}
 let ok=root(app).is_ok_and(|dir|Command::new(dir.join("node.exe")).current_dir(dir).args(["--no-warnings","data.mjs"]).arg(home(app)).arg(&*op).env_remove("NODE_OPTIONS").creation_flags(0x08000000).status().is_ok_and(|s|s.success()));
 crate::menu::message(if ok{"操作完成，请重新打开 PixelForge。"}else{"操作失败，请检查数据目录、可用空间、备份完整性与数据库版本。"},0);
 }
 pub fn stop(&self){
  if let Some(mut child)=self.child.lock().unwrap().take(){
    drop(child.stdin.take());
    let _=child.wait();
  }
 }
}
