use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
pub fn folder(a: &AppHandle) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if std::env::var_os("PF_TEST_DIR").is_some() {
        return Some(
            crate::runtime::home(a)
                .canonicalize()
                .ok()?
                .join("downloads"),
        );
    }
    Some(a.path().download_dir().ok()?.join("PixelForge"))
}
pub fn reserve(dir: &Path, file: &Path) -> Option<PathBuf> {
    let name = file.file_name()?.to_str()?;
    if name.ends_with(['.', ' '])
        || name.contains([':', '/', '\\'])
        || name.chars().any(char::is_control)
    {
        return None;
    }
    let ext = file.extension()?.to_str()?;
    if ![
        "png", "webp", "jpg", "jpeg", "gif", "zip", "json", "glb", "gltf", "ase", "aseprite",
        "txt", "csv", "svg", "webm", "mp4", "atlas", "tmx", "tsx", "tres", "res", "psd", "xml",
    ]
    .contains(&ext.to_lowercase().as_str())
    {
        return None;
    }
    std::fs::create_dir_all(dir).ok()?;
    let stem = file.file_stem()?.to_str()?;
    for i in 0..10000 {
        let p = dir.join(if i == 0 {
            name.to_owned()
        } else {
            format!("{stem} ({i}).{ext}")
        });
        // WebView2 requires a non-existent path. Reserve names across simultaneous events.
        static USED: std::sync::Mutex<std::collections::BTreeSet<PathBuf>> =
            std::sync::Mutex::new(std::collections::BTreeSet::new());
        let mut used = USED.lock().ok()?;
        if !p.try_exists().ok()? && used.insert(p.clone()) {
            return Some(p);
        }
    }
    None
}
#[test]
fn boundary() {
    let dir = std::env::temp_dir().join(format!("pf-test-{}", std::process::id()));
    for s in ["a.exe", "asset:evil.png", "x.png."] {
        assert!(reserve(&dir, Path::new(s)).is_none())
    }
    for expected in ["a.png", "a (1).png"] {
        assert_eq!(
            reserve(&dir, Path::new("../a.png")).unwrap(),
            dir.join(expected)
        )
    }

    std::fs::remove_dir(dir).unwrap();
}
