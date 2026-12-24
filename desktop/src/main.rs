#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{Manager, WebviewWindowBuilder,WebviewUrl,Url,webview::NewWindowResponse};
fn in_workspace(url:&Url,origin:&Url)->bool{
 url.origin()==origin.origin() && url.username().is_empty() && url.password().is_none()
}
fn browser(url:&Url){
 if url.scheme()=="https" && url.host_str().is_some() && url.username().is_empty() && url.password().is_none(){
  let _=std::process::Command::new("explorer.exe").arg(url.as_str()).spawn();
 }
}
fn workspace(app:&tauri::App,origin:Url)->tauri::Result<()>{
 let local=origin.clone();
 let handle=app.handle().clone();
 WebviewWindowBuilder::new(app,"main",WebviewUrl::External(origin.clone()))
 .title("PixelForge").inner_size(1280.,820.).min_inner_size(840.,600.)
 .disable_drag_drop_handler()
 .on_navigation(move |url| {
  if in_workspace(url,&origin){true}else{browser(url);false}
 })
 .on_new_window(move |url,_|{
   if in_workspace(&url,&local){
    if let Some(main)=handle.get_webview_window("main"){let _=main.navigate(url);}
   }else{browser(&url)}
   NewWindowResponse::Deny
 }).build()?;
 Ok(())
}
fn main(){
 tauri::Builder::default().setup(|app|{
  workspace(app,"http://127.0.0.1:3001/".parse()?)?;
  Ok(())
 }).run(tauri::generate_context!()).expect("Windows runtime unavailable")
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn origin_is_exact(){
 let origin="http://127.0.0.1:3001/".parse().unwrap();
 assert!(in_workspace(&origin,&origin));
 for url in ["http://127.0.0.1:3000/","http://user@127.0.0.1:3001/","https://example.org/","file:///C:/"]{
 assert!(!in_workspace(&url.parse().unwrap(),&origin));
 }
 }
}
