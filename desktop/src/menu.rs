use tauri::{AppHandle,Manager,menu::{Menu,Submenu,MenuItem},tray::{TrayIconBuilder,TrayIconEvent,MouseButton,MouseButtonState}};
#[link(name="kernel32")]
extern "system"{
 fn CreateEventW(attributes:usize,manual:i32,initial:i32,name:*const u16)->usize;
 fn GetLastError()->u32;
 fn SetEvent(h:usize)->i32;
 fn WaitForSingleObject(h:usize,timeout:u32)->u32;
}
// Session-local auto-reset event. Windows releases the last handle on process exit.
pub fn instance()->Option<usize>{
 let key:Vec<u16>="Local\\com.linyshdhhcb.pixelforge.show\0".encode_utf16().collect();
 unsafe{
 let h=CreateEventW(0,0,0,key.as_ptr());
 let exists=GetLastError()==183;
 assert_ne!(h,0);
 if exists{SetEvent(h);None}else{Some(h)}
 }
}
pub fn listen(event:usize,app:AppHandle){
 while unsafe{WaitForSingleObject(event,u32::MAX)}==0{show(&app)}
}
pub fn show(app:&AppHandle){
 if let Some(w)=app.get_webview_window("main").or_else(||app.get_webview_window("startup")){
 let _=w.show();let _=w.unminimize();let _=w.set_focus();
 }
}
pub fn setup(app:&AppHandle)->tauri::Result<()>{
 let menu=Menu::new(app)?;
 let sub=Submenu::new(app,"PixelForge",true)?;
 for (id,title) in [("show","显示工作台"),("tasks","任务与日志"),("files","打开导出目录"),("tools","本机工具诊断"),("quit","退出 PixelForge")]{
 sub.append(&MenuItem::with_id(app,id,title,true,None::<&str>)?)?;
 }
 menu.append(&sub)?;
 app.set_menu(menu)?;
 app.on_menu_event(|app,e|match e.id().as_ref(){
 "show"=>show(app),
 "tasks"=>{show(app);if let Some(w)=app.get_webview_window("main"){let _=w.eval("location.assign('/studio/logs')");}},
 "files"=>if let Some(path)=crate::files::folder(app){if std::fs::create_dir_all(&path).is_ok(){let _=std::process::Command::new("explorer.exe").arg(path).spawn();}},
 "tools"=>if let Some(w)=app.get_webview_window("main"){show(app);let _=w.eval(format!("alert({})",serde_json::json!(crate::tools::report())));},
 "quit"=>app.exit(0),
 _=>()
 });
 TrayIconBuilder::new().icon(app.default_window_icon().unwrap().clone()).tooltip("PixelForge").menu(&sub).show_menu_on_left_click(false).on_tray_icon_event(|t,e|{
 if let TrayIconEvent::Click{button:MouseButton::Left,button_state:MouseButtonState::Up,..}=e{show(t.app_handle())}
 }).build(app)?;
 Ok(())
}
