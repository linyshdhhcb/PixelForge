use tauri::{
    menu::{Menu, MenuItem, Submenu},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};
#[link(name = "kernel32")]
extern "system" {
    fn CreateEventW(attributes: usize, manual: i32, initial: i32, name: *const u16) -> usize;
    fn GetLastError() -> u32;
    fn SetEvent(h: usize) -> i32;
    fn WaitForSingleObject(h: usize, timeout: u32) -> u32;
}
// Session-local auto-reset event. Windows releases the last handle on process exit.
pub fn instance() -> Option<usize> {
    let key: Vec<u16> = "Local\\com.linyshdhhcb.pixelforge.show\0"
        .encode_utf16()
        .collect();
    unsafe {
        let h = CreateEventW(0, 0, 0, key.as_ptr());
        let exists = GetLastError() == 183;
        assert_ne!(h, 0);
        if exists {
            SetEvent(h);
            None
        } else {
            Some(h)
        }
    }
}
pub fn listen(event: usize, app: AppHandle) {
    while unsafe { WaitForSingleObject(event, u32::MAX) } == 0 {
        show(&app)
    }
}
pub fn show(app: &AppHandle) {
    if let Some(w) = app
        .get_webview_window("main")
        .or_else(|| app.get_webview_window("startup"))
    {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(parent: usize, text: *const u16, title: *const u16, flags: u32) -> i32;
}
pub fn message(text: &str, flags: u32) -> bool {
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<_>>();
    unsafe {
        MessageBoxW(
            0,
            wide(text).as_ptr(),
            wide("PixelForge").as_ptr(),
            flags | 0x10000,
        ) == 6
    }
}
pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::new(app)?;
    let sub = Submenu::new(app, "PixelForge", true)?;
    for (id, title) in [
        ("show", "显示工作台"),
        ("tasks", "任务与日志"),
        ("files", "打开导出目录"),
        ("tools", "本机工具诊断"),
        ("folder", "打开数据目录"),
        ("backup", "备份并退出…"),
        ("restore", "恢复最近备份…"),
        ("import", "导入本地数据…"),
        ("update", "检查更新"),
        ("quit", "退出 PixelForge"),
    ] {
        sub.append(&MenuItem::with_id(app, id, title, true, None::<&str>)?)?;
    }
    menu.append(&sub)?;
    app.set_menu(menu)?;
    app.on_menu_event(|app,e|match e.id().as_ref(){
 "show"=>show(app),
 "tasks"=>{show(app);if let Some(w)=app.get_webview_window("main"){let _=w.eval("location.assign('/studio/logs')");}},
 "files"=>if let Some(path)=crate::files::folder(app){if std::fs::create_dir_all(&path).is_ok(){let _=std::process::Command::new("explorer.exe").arg(path).spawn();}},
 "tools"=>if let Some(w)=app.get_webview_window("main"){show(app);let _=w.eval(format!("alert({})",serde_json::json!(crate::tools::report())));},
 "folder"=>{let _=std::process::Command::new("explorer.exe").arg(crate::runtime::home(app)).spawn();},
 op @ ("backup"|"restore"|"import")=>{
 let prompt=match op{"backup"=>"将备份到 snapshots，包含私密配置，请妥善保管。","restore"=>"恢复最近一次备份，当前数据保留到 rollback 目录。",_=>"请先将已停用的可信项目 data 目录复制到数据目录的 import 下。当前数据保留到 rollback 目录。"};
 if message(&format!("{prompt}\\n请先等待任务完成。确定退出并执行吗？").replace("\\n","\n"),4|256){
 *app.state::<crate::runtime::Services>().operation.lock().unwrap()=op.into();app.exit(0)
 }
 },
 "update"=>crate::runtime::update(app,true),
 "quit"=>app.exit(0),
 _=>()
 });
    TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("PixelForge")
        .menu(&sub)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|t, e| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = e
            {
                show(t.app_handle())
            }
        })
        .build(app)?;
    Ok(())
}
