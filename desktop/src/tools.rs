use std::{env, path::PathBuf, process::Command};
fn find(name: &str, key: &str) -> Option<PathBuf> {
    if let Some(path) = env::var_os(key).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(path);
        if p.is_absolute() {
            return p.is_file().then_some(p);
        }
    }
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|p| p.is_absolute())
        .collect();
    if name == "aseprite" {
        for (var, sub) in [
            ("ProgramFiles", "Aseprite"),
            ("ProgramFiles(x86)", "Steam/steamapps/common/Aseprite"),
            ("LOCALAPPDATA", "Programs/Aseprite"),
            (
                "LOCALAPPDATA",
                "PixelForge/tools/Aseprite-1.3.18.6-headless",
            ),
        ] {
            if let Some(path) = env::var_os(var) {
                dirs.push(PathBuf::from(path).join(sub))
            }
        }
    }
    dirs.iter()
        .flat_map(|dir| ["exe", "cmd", "bat"].map(|ext| dir.join(format!("{name}.{ext}"))))
        .find(|p| p.is_file())
}
const TOOLS: [(&str, &str); 3] = [
    ("aseprite", "PIXELFORGE_ASEPRITE_PATH"),
    ("codex", "PIXELFORGE_VISUAL_REVIEW_CODEX_PATH"),
    ("codex-acp", "PIXELFORGE_CODEX_ACP_PATH"),
];
pub fn configure(cmd: &mut Command) {
    for (name, key) in &TOOLS[..2] {
        if let Some(p) = find(name, key) {
            cmd.env(key, p);
        }
    }
}
pub fn report() -> String {
    TOOLS
        .map(|(name, key)| {
            format!(
                "{name}  {}",
                find(name, key)
                    .map(|p| p.display().to_string())
                    .unwrap_or_else(|| "未发现".into())
            )
        })
        .join("\n")
}
#[test]
fn discovery() {
    assert!(find("cmd", "PF_TEST_SHELL").is_some());
    assert!(find("pf-test-nonexistent", "PF_MISSING").is_none());
}
