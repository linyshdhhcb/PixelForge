#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{WebviewWindowBuilder,WebviewUrl};
fn main(){
 tauri::Builder::default().setup(|app|{
  WebviewWindowBuilder::new(app,"main",WebviewUrl::default()).title("PixelForge").inner_size(1280.,820.).min_inner_size(840.,600.).build()?;
  Ok(())
 }).run(tauri::generate_context!()).expect("Windows runtime unavailable")
}
