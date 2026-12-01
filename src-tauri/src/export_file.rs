#[cfg(any(target_os = "android", test))]
use std::{fs::{self, OpenOptions}, io::ErrorKind};
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn extension(file_type: &str) -> Result<&'static str, String> {
    match file_type {
        "pdf" => Ok("pdf"), "docx" => Ok("docx"), "md" => Ok("md"),
        "png" => Ok("png"), "json" => Ok("json"),
        _ => Err("不支持的导出格式".into()),
    }
}

pub fn sanitize_filename(title: &str) -> String {
    let cleaned: String = title.chars().map(|c| {
        if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }
    }).collect();
    let mut name = String::new();
    for c in cleaned.trim_matches(|c: char| c.is_whitespace() || c == '.').chars() {
        if name.len() + c.len_utf8() > 180 { break; }
        name.push(c);
    }
    name = name.trim_end_matches(['.', ' ']).to_owned();
    if name.is_empty() { return "vana-document".into(); }
    let stem = name.split('.').next().unwrap_or("").to_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ["COM", "LPT"].iter().any(|prefix| stem.strip_prefix(prefix).is_some_and(|n|
            matches!(n, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")));
    if reserved { name.insert(0, '_'); }
    name
}

#[cfg(test)]
fn save_bytes(directory: &Path, title: &str, bytes: &[u8], file_type: &str) -> Result<PathBuf, String> {
    let extension = extension(file_type)?;
    save_with_extension(directory, title, bytes, extension)
}

pub const BACKUP_SUFFIX: &str = "vana-backup.json";

#[cfg(any(target_os = "android", test))]
pub fn save_with_extension(directory: &Path, title: &str, bytes: &[u8], extension: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(directory).map_err(|e| format!("创建导出目录失败: {e}"))?;
    let root = directory.canonicalize().map_err(|e| format!("无法访问导出目录: {e}"))?;
    let name = sanitize_filename(title);
    for counter in 0..u32::MAX {
        let suffix = if counter == 0 { String::new() } else { format!("({counter})") };
        let path = root.join(format!("{name}{suffix}.{extension}"));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                if let Err(error) = file.write_all(bytes).and_then(|_| file.sync_all()) {
                    drop(file);
                    let _ = fs::remove_file(&path);
                    return Err(format!("保存导出文件失败: {error}"));
                }
                return Ok(path);
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("创建导出文件失败: {error}")),
        }
    }
    Err("同名导出文件过多".into())
}

#[cfg(any(not(target_os = "android"), test))]
pub fn save_selected(path: &Path, bytes: &[u8], extension: &str) -> Result<PathBuf, String> {
    let name = path.file_name().ok_or("缺少导出文件名")?;
    let parent = path.parent().filter(|dir| dir.is_absolute()).ok_or("导出位置无效")?;
    let has_extension = path.extension().and_then(|part| part.to_str())
        .is_some_and(|part| part.eq_ignore_ascii_case(extension));
    let target = if has_extension {
        path.to_owned()
    } else {
        let mut name = name.to_os_string();
        name.push(format!(".{extension}"));
        parent.join(name)
    };
    let mut temporary = tempfile::NamedTempFile::new_in(parent)
        .map_err(|error| format!("无法在所选目录创建文件：{error}"))?;
    temporary.write_all(bytes).and_then(|_| temporary.as_file().sync_all())
        .map_err(|error| format!("保存导出文件失败：{error}"))?;
    // The system dialog confirms replacement only for the exact path it returns.
    if has_extension {
        temporary.persist(&target)
    } else {
        temporary.persist_noclobber(&target)
    }.map_err(|error| format!("保存导出文件失败：{}", error.error))?;
    Ok(target)
}

pub fn validate_backup_path(directory: &Path, path: &Path) -> Result<PathBuf, String> {
    let root = directory.canonicalize().map_err(|e| format!("无法访问备份目录: {e}"))?;
    let file = path.canonicalize().map_err(|e| format!("无法访问备份文件: {e}"))?;
    if !file.starts_with(root) || !file.is_file()
        || !file.file_name().and_then(|s| s.to_str()).is_some_and(|s| s.ends_with(".vana-backup.json")) {
        return Err("只能分享备份目录内的 Vana 备份文件".into());
    }
    Ok(file)
}

pub fn validate_share_path(directory: &Path, path: &Path, file_type: &str) -> Result<PathBuf, String> {
    let expected_extension = extension(file_type)?;
    let root = directory.canonicalize().map_err(|e| format!("无法访问导出目录: {e}"))?;
    let file = path.canonicalize().map_err(|e| format!("无法访问分享文件: {e}"))?;
    if !file.starts_with(root) || !file.is_file()
        || file.extension().and_then(|s| s.to_str()) != Some(expected_extension) {
        return Err("只能分享导出目录内对应格式的文件".into());
    }
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selected_names_keep_the_requested_location_and_avoid_unconfirmed_replacement() {
        let root = tempfile::tempdir().unwrap();
        let selected = root.path().join("改名后的创作");
        let target = root.path().join("改名后的创作.md");
        assert_eq!(save_selected(&selected, b"first", "md").unwrap(), target);
        assert!(!selected.exists());
        assert!(save_selected(&selected, b"unconfirmed replacement", "md").is_err());
        assert_eq!(fs::read(&target).unwrap(), b"first");
        assert_eq!(save_selected(&target, b"confirmed replacement", "md").unwrap(), target);
        assert_eq!(fs::read(&target).unwrap(), b"confirmed replacement");
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn letterpress_exports_preserve_png_bytes_and_recipe_without_overwriting() {
        let root = std::env::temp_dir().join(format!("vana-letterpress-{}", uuid::Uuid::new_v4()));
        let png = b"\x89PNG\r\n\x1a\n";
        let first = save_bytes(&root, "../来信", png, "png").unwrap();
        let second = save_bytes(&root, "../来信", png, "png").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&first).unwrap(), png);
        assert!(validate_share_path(&root, &first, "png").is_ok());
        assert!(validate_share_path(&root, &first, "pdf").is_err());
        let recipe = save_bytes(&root, "来信-信稿", b"{\"version\":1}", "json").unwrap();
        assert_eq!(fs::read_to_string(&recipe).unwrap(), "{\"version\":1}");
        assert!(validate_share_path(&root, &recipe, "png").is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn backup_files_are_unique_and_only_controlled_backups_can_be_shared() {
        let root = std::env::temp_dir().join(format!("vana-backup-file-{}", uuid::Uuid::new_v4()));
        let first = save_with_extension(&root, "../Vana", b"{\"version\":1}", BACKUP_SUFFIX).unwrap();
        let second = save_with_extension(&root, "../Vana", b"second", BACKUP_SUFFIX).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(&first).unwrap(), "{\"version\":1}");
        assert!(validate_backup_path(&root, &first).is_ok());
        assert!(validate_share_path(&root, &first, "md").is_err());
        assert!(save_bytes(&root, "bad", b"", "backup").is_err());
        fs::write(root.join("wrong.json"), "{}").unwrap();
        assert!(validate_backup_path(&root, &root.join("wrong.json")).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn portable_names_and_utf8_boundaries() {
        for title in ["CON", "con.txt", "AUX", "LPT1", "COM¹"] {
            assert!(sanitize_filename(title).starts_with('_'));
        }
        assert_eq!(sanitize_filename(" . "), "vana-document");
        let name = sanitize_filename("../a\\b:报告?\n");
        assert!(!name.contains(['/', '\\', ':', '?', '\n']));
        assert!(sanitize_filename(&"中文".repeat(150)).len() <= 180);
    }
    #[test]
    fn exporting_twice_never_overwrites_and_stays_inside_root() {
        let root = std::env::temp_dir().join(format!("vana-export-test-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let first = save_bytes(&root, "../CON", b"first", "md").unwrap();
        let second = save_bytes(&root, "../CON", b"second", "md").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read(&first).unwrap(), b"first");
        assert!(validate_share_path(&root, &first, "md").is_ok());
        assert!(validate_share_path(&root, &first, "pdf").is_err());
        assert!(save_bytes(&root, "name", b"", "../../escape").is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn sharing_rejects_symlinks_outside_the_export_root() {
        let root = std::env::temp_dir().join(format!("vana-share-test-{}", std::process::id()));
        fs::create_dir_all(root.join("exports")).unwrap();
        fs::write(root.join("private.md"), b"private").unwrap();
        std::os::unix::fs::symlink(root.join("private.md"), root.join("exports/link.md")).unwrap();
        assert!(validate_share_path(&root.join("exports"), &root.join("exports/link.md"), "md").is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
