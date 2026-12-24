#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod files;
mod menu;
mod runtime;
mod tools;
use tauri::{webview::NewWindowResponse, Manager, Url, WebviewUrl, WebviewWindowBuilder};
fn in_workspace(url: &Url, origin: &Url) -> bool {
    url.origin() == origin.origin() && url.username().is_empty() && url.password().is_none()
}
fn browser(url: &Url) {
    if url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
    {
        let _ = std::process::Command::new("explorer.exe")
            .arg(url.as_str())
            .spawn();
    }
}
fn workspace(app: &tauri::AppHandle, origin: Url) -> tauri::Result<()> {
    let local = origin.clone();
    let source = origin.origin();
    let handle = app.clone();
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(origin.clone()))
        .title("PixelForge")
        .inner_size(1280., 820.)
        .min_inner_size(840., 600.)
        .disable_drag_drop_handler()
        .on_download(move |w, event| {
            if let tauri::webview::DownloadEvent::Requested {
                url, destination, ..
            } = event
            {
                if url.origin() != source {
                    return false;
                }
                let Some(path) =
                    files::folder(w.app_handle()).and_then(|dir| files::reserve(&dir, destination))
                else {
                    return false;
                };
                *destination = path;
            } else if let tauri::webview::DownloadEvent::Finished { success: false, .. } = event {
                let _ = w.eval("alert('导出失败，请检查下载目录及磁盘空间。')");
            }
            true
        })
        .on_navigation(move |url| {
            if in_workspace(url, &origin) {
                true
            } else {
                browser(url);
                false
            }
        })
        .on_new_window(move |url, _| {
            if in_workspace(&url, &local) {
                if let Some(main) = handle.get_webview_window("main") {
                    let _ = main.navigate(url);
                }
            } else {
                browser(&url)
            }
            NewWindowResponse::Deny
        })
        .build()?;
    Ok(())
}
fn main() {
    let Some(event) = menu::instance() else {
        return;
    };
    tauri::Builder::default()
 .on_window_event(|w,e|if w.label()=="main"{if let tauri::WindowEvent::CloseRequested{api,..}=e{api.prevent_close();let _=w.hide();}})
 .manage(runtime::Services::default()).setup(move |app|{
  let a=app.handle().clone();
  std::thread::spawn(move||menu::listen(event,a));

  let splash=WebviewWindowBuilder::new(app,"startup",WebviewUrl::default()).title("PixelForge").inner_size(520.,280.).resizable(false).build()?;
  let handle=app.handle().clone();
  std::thread::spawn(move||{
   let services=handle.state::<runtime::Services>();
   if services.start(&handle).and_then(|url|workspace(&handle,url).map_err(|_|"window".into())).is_ok(){
    let _=splash.destroy();
    if menu::setup(&handle).is_err(){handle.exit(1);return}
    runtime::update(&handle,false);
    while services.running(){std::thread::sleep(std::time::Duration::from_secs(1));}
    handle.exit(1);
   }else{
    services.stop();
    let _=splash.eval("document.querySelector('p').textContent='工作台启动失败，请检查磁盘空间及本地日志后重试。'");
   }
  });
  Ok(())
 }).build(tauri::generate_context!()).expect("Windows runtime unavailable").run(|app,event|{
  if let tauri::RunEvent::Exit=event{app.state::<runtime::Services>().finish(app);}
 });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origin_is_exact() {
        let origin = "http://127.0.0.1:3001/".parse().unwrap();
        assert!(in_workspace(&origin, &origin));
        for url in [
            "http://127.0.0.1:3000/",
            "http://user@127.0.0.1:3001/",
            "https://example.org/",
            "file:///C:/",
        ] {
            assert!(!in_workspace(&url.parse().unwrap(), &origin));
        }
    }
}
