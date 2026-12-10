use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};
use tauri::{webview::PageLoadEvent, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_fs::FsExt;
static EXPORT_ID: AtomicU64 = AtomicU64::new(0);

#[tauri::command]
pub async fn read_document_export_image(
    app: tauri::AppHandle,
    window: WebviewWindow,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    if window.label() != "main" {
        return Err("Image export is only available from the document window.".into());
    }
    let path = fs::canonicalize(path).map_err(|e| e.to_string())?;
    if !app.asset_protocol_scope().is_allowed(&path) {
        return Err("Image is outside the document's granted resource directory.".into());
    }
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"].contains(&extension.as_str()) {
        return Err("Unsupported image type.".into());
    }
    let bytes = crate::disk_job::run(crate::disk_job::Lane::Documents, move || {
        read_image_bytes(path)
    })
    .await?;
    Ok(tauri::ipc::Response::new(bytes))
}
fn read_image_bytes(path: PathBuf) -> Result<Vec<u8>, String> {
    let file = fs::File::open(path).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("Image must be a regular file.".into());
    }
    let mut bytes = Vec::new();
    file.take(16 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 16 * 1024 * 1024 {
        return Err("Image exceeds 16 MiB.".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn write_document_export(
    app: tauri::AppHandle,
    window: WebviewWindow,
    path: String,
    html: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Export is only available from the document window.".into());
    }
    let path = PathBuf::from(path);
    if !app.fs_scope().is_allowed(&path)
        || path
            .extension()
            .and_then(|s| s.to_str())
            .map_or(true, |s| !s.eq_ignore_ascii_case("html"))
    {
        return Err("Choose an HTML destination in the export dialog.".into());
    }
    if html.len() > 48 * 1024 * 1024 || !html.starts_with("<!doctype html>") {
        return Err("Invalid or oversized export.".into());
    }
    crate::disk_job::run(crate::disk_job::Lane::Documents, move || {
        write_html(path, &html)
    })
    .await
}
fn write_html(path: PathBuf, html: &str) -> Result<(), String> {
    if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err("Export destination must not be a symbolic link.".into());
    }
    let parent = path.parent().ok_or("Invalid export destination")?;
    let temporary = parent.join(format!(
        ".milo-export-{}-{}.tmp",
        std::process::id(),
        EXPORT_ID.fetch_add(1, Ordering::Relaxed)
    ));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        file.write_all(html.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        fs::rename(&temporary, &path).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}
#[tauri::command]
pub async fn print_document_export(
    app: tauri::AppHandle,
    window: WebviewWindow,
    html: String,
) -> Result<(), String> {
    if window.label() != "main"
        || !html.starts_with("<!doctype html>")
        || html.len() > 48 * 1024 * 1024
    {
        return Err("Invalid print document.".into());
    }
    // print() dispatches a native modal operation; it does not report file
    // creation or completion. Keep one preview alive until the user closes it.
    if let Some(existing) = app.get_webview_window("document-print") {
        let _ = existing.set_focus();
        return Err("Close the previous print preview before printing another snapshot.".into());
    }
    // One bounded, replaceable cache file; no document history or user path.
    // The self-contained HTML has its own no-script/no-network CSP. The print
    // window has no main-window capability and cannot navigate elsewhere.
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let path = cache.join("document-print.html");
    let write_path = path.clone();
    crate::disk_job::run(crate::disk_job::Lane::Documents, move || {
        write_html(write_path, &html)
    })
    .await?;
    let url = tauri::Url::from_file_path(&path).map_err(|_| "Invalid print cache path")?;
    let allowed = url.clone();
    let loaded = url.clone();
    let cleanup = path.clone();
    let (send, receive) = std::sync::mpsc::channel();
    let send = Arc::new(Mutex::new(Some(send)));
    let on_closed = send.clone();
    let label = "document-print";
    let preview = WebviewWindowBuilder::new(&app, label, WebviewUrl::External(url))
        .title("Milo — Print / Save as PDF")
        .inner_size(850., 700.)
        .on_navigation(move |url| url == &allowed)
        .on_page_load(move |preview, event| {
            if event.url() == &loaded && matches!(event.event(), PageLoadEvent::Finished) {
                if let Some(send) = send.lock().unwrap().take() {
                    let _ = preview.set_focus();
                    let result = preview.print().map_err(|e| e.to_string());
                    let _ = send.send(result);
                }
            }
        })
        .build()
        .map_err(|e| {
            let _ = fs::remove_file(&path);
            e.to_string()
        })?;
    preview.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = fs::remove_file(&cleanup);
            if let Some(send) = on_closed.lock().unwrap().take() {
                let _ = send.send(Err("Print window closed before loading.".into()));
            }
        }
    });
    let result =
        tauri::async_runtime::spawn_blocking(move || receive.recv().map_err(|e| e.to_string())?)
            .await
            .map_err(|e| e.to_string())?;
    if result.is_err() {
        let _ = preview.close();
    }
    result
}
#[cfg(test)]
mod tests {
    #[test]
    fn product_html_writer_overwrites_exact_unicode_bytes_and_cleans_failed_replacement() {
        let fixture = crate::save_test_support::Fixture::new("html-independent-writer");
        let path = fixture.directory.join("中文 导出 #%25.html");
        for html in [
            "<!doctype html><h1>中文</h1>",
            "<!doctype html><p>longer body #%25</p>",
            "<!doctype html>短",
        ] {
            super::write_html(path.clone(), html).unwrap();
            assert_eq!(std::fs::read(&path).unwrap(), html.as_bytes());
            assert!(crate::save_test_support::temporary_files(&fixture.directory).is_empty());
        }
        let directory = fixture.directory.join("directory.html");
        std::fs::create_dir(&directory).unwrap();
        assert!(super::write_html(directory.clone(), "<!doctype html>must fail").is_err());
        assert!(directory.is_dir());
        assert!(crate::save_test_support::temporary_files(&fixture.directory).is_empty());
        fixture.record(serde_json::json!({"case":"html-independent-writer","os":std::env::consts::OS,"replacements":3,"temporaryFiles":[],"directoryProtected":true}));
    }

    #[cfg(windows)]
    #[test]
    fn product_html_preserves_readonly_or_delete_locked_targets_on_failure() {
        use std::{fs, fs::OpenOptions, os::windows::fs::OpenOptionsExt};
        let fixture = crate::save_test_support::Fixture::new("html-native-failures");
        let path = fixture.directory.join("只读 HTML #%25.html");
        fs::write(&path, b"<!doctype html>original").unwrap();
        let original_permissions = fs::metadata(&path).unwrap().permissions();
        let mut permissions = original_permissions.clone();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions.clone()).unwrap();
        let readonly_error = super::write_html(path.clone(), "<!doctype html>new").unwrap_err();
        assert_eq!(fs::read(&path).unwrap(), b"<!doctype html>original");
        assert!(crate::save_test_support::temporary_files(&fixture.directory).is_empty());
        fs::set_permissions(&path, original_permissions).unwrap();
        let blocker = OpenOptions::new()
            .read(true)
            .share_mode(0x1 | 0x2)
            .open(&path)
            .unwrap();
        let sharing_error = super::write_html(path.clone(), "<!doctype html>new").unwrap_err();
        assert_eq!(fs::read(&path).unwrap(), b"<!doctype html>original");
        assert!(crate::save_test_support::temporary_files(&fixture.directory).is_empty());
        drop(blocker);
        fixture.record(serde_json::json!({"case":"html-native-failures","readonlyError":readonly_error,"sharingError":sharing_error,"originalIntact":true,"temporaryFiles":[]}));
    }
    #[test]
    fn writes_exact_html_and_cleans_up_on_failure() {
        let dir = std::env::temp_dir().join(format!("milo-export-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("note.html");
        super::write_html(path.clone(), "<!doctype html><h1>中文</h1>").unwrap();
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "<!doctype html><h1>中文</h1>"
        );
        assert!(super::write_html(dir.clone(), "fail").is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        assert_eq!(
            super::read_image_bytes(path.clone()).unwrap(),
            std::fs::read(&path).unwrap()
        );
        assert!(super::read_image_bytes(dir.clone()).is_err());
        #[cfg(unix)]
        {
            let link = dir.join("link.html");
            std::os::unix::fs::symlink(&path, &link).unwrap();
            assert!(super::write_html(link, "must not replace a linked user file").is_err());
            assert_eq!(
                std::fs::read_to_string(&path).unwrap(),
                "<!doctype html><h1>中文</h1>"
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }
}
