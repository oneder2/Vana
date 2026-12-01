use crate::db::{
    self, AppState, ApplyRemoteResult, DocumentRecord, DocumentSummary, LegacyImportResult,
    SaveDocumentInput, SupabaseConfig, SyncDocumentRecord, SyncDocumentStructure,
    SyncExport, SyncSnapshot, TagRecord,
};
use crate::keychain::{export_master_key, import_master_key};
use crate::storage::{
    copy_file_or_directory, create_directory, create_file, delete_directory, delete_file,
    list_directory, move_file_or_directory, read_encrypted_file, rename_file_or_directory,
    write_encrypted_file, FileInfo,
};
use crate::typst_export::compile_typst_source_to_pdf;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AtmosphereConfig {
    pub theme: String,
}

use crate::db::SearchResult;

#[tauri::command]
pub async fn check_release_update(
    app: AppHandle,
) -> Result<crate::release_updates::ReleaseUpdate, String> {
    crate::release_updates::check(&app.package_info().version.to_string())
        .await
        .map_err(|_| "无法读取最新版本，请稍后重试。".to_owned())
}

#[tauri::command]
pub async fn open_release_download(app: AppHandle) -> Result<(), String> {
    app.opener()
        .open_url("https://github.com/oneder2/Vana/releases/latest", None::<&str>)
        .map_err(|_| "无法打开版本下载页。".to_owned())
}

#[tauri::command]
pub fn get_platform() -> Result<String, String> {
    let platform = std::env::consts::OS;
    match platform {
        "windows" => Ok("windows".to_string()),
        "linux" => Ok("linux".to_string()),
        "android" => Ok("android".to_string()),
        other => Err(format!("不支持的平台: {}", other)),
    }
}

#[tauri::command]
pub fn get_workspace_path(app: AppHandle) -> Result<String, String> {
    db::legacy_workspace_dir(&app)
        .map(|path| path.to_string_lossy().to_string())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn ensure_workspace_initialized(app: AppHandle) -> Result<(), String> {
    db::open_db(&app)
        .and_then(|_| db::legacy_workspace_dir(&app).map(|_| ()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_app_state_command(app: AppHandle) -> Result<AppState, String> {
    db::get_app_state(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn list_documents_command(
    app: AppHandle,
    status: Option<String>,
) -> Result<Vec<DocumentSummary>, String> {
    db::list_documents(&app, status).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_document_command(app: AppHandle, id: String) -> Result<Option<DocumentRecord>, String> {
    db::get_document(&app, &id).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn create_document_command(
    app: AppHandle,
    expected_scope: String,
    title: Option<String>,
    is_template: Option<bool>,
    node_kind: Option<String>,
    parent_id: Option<String>,
) -> Result<DocumentRecord, String> {
    db::create_document(
        &app,
        &expected_scope,
        title,
        is_template.unwrap_or(false),
        node_kind,
        parent_id,
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_document_command(
    app: AppHandle,
    input: SaveDocumentInput,
) -> Result<DocumentRecord, String> {
    db::save_document(&app, input).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn list_document_history_command(
    app: AppHandle,
    expected_scope: String,
    id: String,
) -> Result<Vec<db::DocumentHistoryEntry>, String> {
    db::list_document_history(&app, &expected_scope, &id).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn restore_document_history_command(
    app: AppHandle,
    input: db::RestoreDocumentHistoryInput,
) -> Result<DocumentRecord, String> {
    db::restore_document_history(&app, input).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn export_space_backup_command(app: AppHandle, expected_scope: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_export(&app, "Vana-space", crate::export_file::BACKUP_SUFFIX, || {
            db::export_space_backup(&app, &expected_scope)
                .map(String::into_bytes)
                .map_err(|error| error.to_string())
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_space_backup_command(app: AppHandle, expected_scope: String, json: String) -> Result<db::BackupPreview, String> {
    tauri::async_runtime::spawn_blocking(move || db::preview_space_backup(&app, &expected_scope, &json).map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn import_space_backup_command(app: AppHandle, expected_scope: String, json: String) -> Result<db::BackupImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || db::import_space_backup(&app, &expected_scope, &json).map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn share_space_backup_command(app: AppHandle, path: String) -> Result<(), String> {
    let path = crate::export_file::validate_backup_path(&export_dir(&app)?, &PathBuf::from(path))?;
    share_export_path(&path.to_string_lossy(), "backup", "Vana 空间备份")
}

#[tauri::command]
pub fn list_document_conflicts_command(app: AppHandle, expected_scope: String) -> Result<Vec<db::DocumentConflictSummary>, String> {
    db::list_document_conflicts(&app, &expected_scope).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn get_document_conflict_command(app: AppHandle, expected_scope: String, copy_id: String) -> Result<db::DocumentConflict, String> {
    db::get_document_conflict(&app, &expected_scope, &copy_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn acknowledge_document_conflict_command(app: AppHandle, expected_scope: String, copy_id: String) -> Result<(), String> {
    db::acknowledge_document_conflict(&app, &expected_scope, &copy_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn move_document_command(
    app: AppHandle,
    expected_scope: String,
    id: String,
    parent_id: Option<String>,
) -> Result<DocumentRecord, String> {
    db::move_document(&app, &expected_scope, &id, parent_id.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_document_status_command(
    app: AppHandle,
    expected_scope: String,
    id: String,
    status: String,
) -> Result<DocumentRecord, String> {
    db::set_document_status(&app, &expected_scope, &id, &status).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn toggle_favorite_command(
    app: AppHandle,
    expected_scope: String,
    id: String,
    favorite: bool,
) -> Result<DocumentRecord, String> {
    db::toggle_favorite(&app, &expected_scope, &id, favorite).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recover_local_documents_command(
    app: AppHandle,
    expected_scope: String,
    source: String,
) -> Result<usize, String> {
    db::recover_local_documents(&app, &expected_scope, &source).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn permanently_delete_document_command(
    app: AppHandle,
    expected_scope: String,
    id: String,
) -> Result<(), String> {
    db::permanently_delete_document(&app, &expected_scope, &id).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn list_tags_command(app: AppHandle) -> Result<Vec<TagRecord>, String> {
    db::list_tags(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn upsert_tag_command(
    app: AppHandle,
    expected_scope: String,
    id: Option<String>,
    name: String,
    color: Option<String>,
) -> Result<TagRecord, String> {
    db::upsert_tag(&app, &expected_scope, id, &name, color).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_supabase_config_command(app: AppHandle) -> Result<SupabaseConfig, String> {
    db::get_supabase_config(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_supabase_config_command(
    app: AppHandle,
    config: SupabaseConfig,
) -> Result<SupabaseConfig, String> {
    db::save_supabase_config(&app, config).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn get_supabase_session_command(app: AppHandle) -> Result<Option<crate::auth::PublicSession>, String> {
    tauri::async_runtime::spawn_blocking(move || db::get_supabase_session(&app).map(|session| session.map(Into::into)).map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn authenticate_supabase_command(app: AppHandle, expected_project: String, expected_scope: String, email: String, password: String, register: bool) -> Result<crate::auth::Registration, String> {
    crate::auth::password_auth(app, expected_project, expected_scope, email, password, register).await.map_err(|e|e.to_string())
}

#[tauri::command]
pub async fn refresh_supabase_session_command(app: AppHandle, expected_project: String, expected_scope: String) -> Result<crate::auth::PublicSession, String> {
    crate::auth::refresh(app, expected_project, expected_scope).await.map_err(|e|e.to_string())
}

#[tauri::command]
pub async fn import_supabase_session_command(app: AppHandle, expected_project: String, expected_scope: String, raw: String) -> Result<crate::auth::PublicSession, String> {
    crate::auth::import(app, expected_project, expected_scope, raw).await.map_err(|e|e.to_string())
}

#[tauri::command]
pub async fn logout_supabase_command(app: AppHandle, expected_project: String, expected_scope: String) -> Result<(), String> {
    crate::auth::logout(app, expected_project, expected_scope).await.map_err(|e|e.to_string())
}

#[tauri::command]
pub fn clear_supabase_session_command(
    app: AppHandle,
    expected_scope: String,
) -> Result<(), String> {
    db::clear_supabase_session(&app, &expected_scope).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn complete_onboarding_command(app: AppHandle) -> Result<(), String> {
    db::complete_onboarding(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn mark_sync_attempt_command(
    app: AppHandle,
    success: bool,
    error: Option<String>,
) -> Result<SyncSnapshot, String> {
    db::mark_sync_attempt(&app, success, error.as_deref()).map_err(|err| err.to_string())
}

#[tauri::command]
pub fn export_sync_documents_command(
    app: AppHandle,
    expected_scope: String,
) -> Result<SyncExport, String> {
    db::export_sync_documents(&app, &expected_scope).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn export_document_structures_command(
    app: AppHandle,
) -> Result<Vec<SyncDocumentStructure>, String> {
    db::export_document_structures(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn export_documents_structured_command(
    app: AppHandle,
) -> Result<Vec<SyncDocumentStructure>, String> {
    db::export_document_structures(&app).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn apply_remote_documents_command(
    app: AppHandle,
    expected_scope: String,
    documents: Vec<SyncDocumentRecord>,
) -> Result<ApplyRemoteResult, String> {
    db::apply_remote_documents(&app, &expected_scope, documents).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn finalize_sync_jobs_command(
    app: AppHandle,
    expected_scope: String,
    processed_job_ids: Vec<i64>,
    acknowledgements: Vec<SyncDocumentRecord>,
    conflict_copies: usize,
    success: bool,
    error: Option<String>,
    pulled_cursor: Option<String>,
) -> Result<SyncSnapshot, String> {
    db::finalize_sync_jobs(
        &app,
        &expected_scope,
        &processed_job_ids,
        &acknowledgements,
        success,
        error.as_deref(),
        pulled_cursor.as_deref(),
    )
    .map(|mut snapshot| {
        snapshot.conflict_copies = conflict_copies;
        snapshot
    })
    .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn import_legacy_workspace_command(
    app: AppHandle,
    expected_scope: String,
) -> Result<LegacyImportResult, String> {
    db::import_legacy_workspace(&app, &expected_scope, |path| {
        let runtime = tokio::runtime::Handle::current();
        runtime.block_on(read_encrypted_file(path, &app))
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn read_file(path: String, app: AppHandle) -> Result<String, String> {
    read_encrypted_file(&path, &app)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn write_file(path: String, content: String, app: AppHandle) -> Result<(), String> {
    write_encrypted_file(&path, &content, &app)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn list_directory_command(path: String) -> Result<Vec<FileInfo>, String> {
    list_directory(&path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn create_file_command(
    path: String,
    content: String,
    app: AppHandle,
) -> Result<(), String> {
    create_file(&path, &content, &app)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn create_directory_command(path: String) -> Result<(), String> {
    create_directory(&path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn delete_file_command(path: String) -> Result<(), String> {
    delete_file(&path).await.map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn delete_directory_command(path: String) -> Result<(), String> {
    delete_directory(&path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn rename_file_or_directory_command(
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    rename_file_or_directory(&old_path, &new_path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn copy_file_or_directory_command(
    source_path: String,
    dest_path: String,
) -> Result<(), String> {
    copy_file_or_directory(&source_path, &dest_path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn move_file_or_directory_command(
    source_path: String,
    dest_path: String,
) -> Result<(), String> {
    move_file_or_directory(&source_path, &dest_path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn search_files_command(
    app: AppHandle,
    _workspace_path: String,
    query: String,
) -> Result<Vec<SearchResult>, String> {
    db::simple_search(&app, &query).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn read_atmosphere_config(path: String) -> Result<AtmosphereConfig, String> {
    let config_path = std::path::PathBuf::from(&path).join(".vnode.json");
    if !config_path.exists() {
        return Ok(AtmosphereConfig {
            theme: "arcane".to_string(),
        });
    }

    let content = tokio::fs::read_to_string(&config_path)
        .await
        .map_err(|error| format!("无法读取配置文件: {}", error))?;
    serde_json::from_str(&content).map_err(|error| format!("无法解析配置文件: {}", error))
}

#[tauri::command]
pub async fn write_atmosphere_config(path: String, config: AtmosphereConfig) -> Result<(), String> {
    let config_path = std::path::PathBuf::from(&path).join(".vnode.json");
    if let Some(parent) = config_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| format!("无法创建目录: {}", error))?;
    }
    let content = serde_json::to_string_pretty(&config).map_err(|error| error.to_string())?;
    tokio::fs::write(config_path, content)
        .await
        .map_err(|error| format!("无法写入配置文件: {}", error))
}

#[tauri::command]
pub async fn export_master_key_command(app: AppHandle) -> Result<String, String> {
    export_master_key(&app)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn import_master_key_command(app: AppHandle, key_base64: String) -> Result<(), String> {
    import_master_key(&app, &key_base64)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_export_file(
    app: AppHandle,
    filename: String,
    content: Vec<u8>,
    file_type: String,
) -> Result<Option<String>, String> {
    let suffix = crate::export_file::extension(&file_type)?;
    tokio::task::spawn_blocking(move || save_export(&app, &filename, suffix, || Ok(content)))
        .await
        .map_err(|error| format!("导出任务执行失败：{error}"))?
}

#[tauri::command]
pub fn share_export_file(
    app: AppHandle,
    path: String,
    file_type: String,
    title: String,
) -> Result<(), String> {
    let path = crate::export_file::validate_share_path(
        &export_dir(&app)?,
        &PathBuf::from(path),
        &file_type,
    )?;
    share_export_path(&path.to_string_lossy(), &file_type, &title)
}

#[tauri::command]
pub async fn export_pdf_with_typst(
    app: AppHandle,
    filename: String,
    typst_source: String,
    images: Option<Vec<Vec<u8>>>,
) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || {
        save_export(&app, &filename, "pdf", || {
            compile_typst_source_to_pdf(&typst_source, images.unwrap_or_default())
                .map_err(|error| error.to_string())
        })
    })
    .await
    .map_err(|error| format!("PDF 导出任务执行失败: {}", error))?
}

fn export_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if std::env::consts::OS == "android" {
        return app
            .path()
            .app_cache_dir()
            .map(|dir| dir.join("exports"))
            .map_err(|error| format!("无法获取 Android 导出目录: {}", error));
    }

    if let Some(docs_dir) = dirs::document_dir() {
        return Ok(docs_dir.join("vana"));
    }

    app.path()
        .app_data_dir()
        .map(|dir| dir.join("exports"))
        .map_err(|error| format!("无法获取导出目录: {}", error))
}

#[cfg(desktop)]
fn save_export(
    app: &AppHandle,
    filename: &str,
    suffix: &str,
    generate: impl FnOnce() -> Result<Vec<u8>, String>,
) -> Result<Option<String>, String> {
    static EXPORT_IN_PROGRESS: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _export = EXPORT_IN_PROGRESS.try_lock().map_err(|_| "请先完成当前导出".to_owned())?;
    let extension = suffix.rsplit('.').next().unwrap_or(suffix);
    let mut dialog = app.dialog().file()
        .set_title("另存为")
        .set_file_name(format!("{}.{suffix}", crate::export_file::sanitize_filename(filename)))
        .add_filter(extension.to_ascii_uppercase(), &[extension]);
    if let Ok(directory) = app.path().document_dir() {
        if directory.is_dir() {
            dialog = dialog.set_directory(directory);
        }
    }
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&window);
    }
    let Some(selected) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = selected.into_path().map_err(|error| error.to_string())?;
    let path = crate::export_file::save_selected(&path, &generate()?, extension)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg(not(desktop))]
fn save_export(
    app: &AppHandle,
    filename: &str,
    suffix: &str,
    generate: impl FnOnce() -> Result<Vec<u8>, String>,
) -> Result<Option<String>, String> {
    let path = crate::export_file::save_with_extension(&export_dir(app)?, filename, &generate()?, suffix)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[cfg(target_os = "android")]
fn share_export_path(path: &str, file_type: &str, title: &str) -> Result<(), String> {
    crate::android_share::share_export_path(path, file_type, title)
}

#[cfg(not(target_os = "android"))]
fn share_export_path(_path: &str, _file_type: &str, _title: &str) -> Result<(), String> {
    Err("当前平台不支持系统分享".to_string())
}
