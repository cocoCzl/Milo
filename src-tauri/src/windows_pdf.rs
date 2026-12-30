//! Direct PDF output on Windows. The WebView never receives the chosen path.
//! Only the native picker and the explicit replacement decision authorize a write.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    os::windows::fs::MetadataExt,
    path::Path,
    sync::{mpsc, Mutex},
    time::{Duration, SystemTime},
};
use tauri::{webview::PageLoadEvent, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_16},
    PrintToPdfStreamCompletedHandler,
};
use windows::{core::Interface, Win32::System::Com::IStream};

const LIMIT: usize = 48 * 1024 * 1024;
// Fail closed if documentParts changes the offline policy. A command argument
// with arbitrary HTML must not authorize a network or filesystem fetch.
const OFFLINE_HEAD: &str = concat!(
    r#"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">"#,
    r#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'">"#,
);
static EXPORT: Mutex<()> = Mutex::new(());

#[tauri::command]
pub async fn export_document_pdf(
    window: WebviewWindow,
    html: String,
    filename: String,
    chinese: bool,
) -> Result<bool, String> {
    if window.label() != "main" || html.len() > LIMIT || !html.starts_with(OFFLINE_HEAD) {
        return Err("Invalid PDF snapshot.".into());
    }
    // File and message dialogs and the WebView callback all need the UI pump.
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = EXPORT
            .try_lock()
            .map_err(|_| "A PDF export is already running.")?;
        let suggested = Path::new(&filename)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.contains([':', '\0']) && n.to_ascii_lowercase().ends_with(".pdf"))
            .unwrap_or("Milo.pdf");
        let Some(destination) = window
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(suggested)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = destination.into_path().map_err(|e| e.to_string())?;
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
            || path
                .file_name()
                .is_some_and(|n| n.to_string_lossy().contains(':'))
        {
            return Err("Choose a .pdf filename. No file was written.".into());
        }
        let version = inspect(&path).map_err(|e| format!("Cannot access PDF destination: {e}"))?;
        if version.is_some() {
            let (title, question, yes, cancel) = if chinese {
                (
                    "确认替换 PDF",
                    "替换以下文件的当前版本？若文件发生变化将停止导出。",
                    "替换此版本",
                    "取消",
                )
            } else {
                (
                    "Confirm PDF replacement",
                    "Replace the current version of this file? Changes will stop the export.",
                    "Replace this version",
                    "Cancel",
                )
            };
            if !window
                .dialog()
                .message(format!("{question}\n\n{}", path.display()))
                .title(title)
                .parent(&window)
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    yes.into(),
                    cancel.into(),
                ))
                .blocking_show()
            {
                return Ok(false);
            }
        }
        let bytes = render(&window, html)?;
        publish(&path, &bytes, version).map_err(|e| format!("Could not save PDF: {e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(PartialEq, Eq)]
struct Version {
    modified: SystemTime,
    digest: [u8; 32],
}

fn inspect(path: &Path) -> io::Result<Option<Version>> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    if !metadata.is_file()
        || metadata.file_attributes()
            & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
            != 0
        || metadata.permissions().readonly()
    {
        return Err(io::Error::other(
            "Choose a writable regular file, not a link or read-only target.",
        ));
    }
    let mut hash = Sha256::new();
    io::copy(&mut File::open(path)?, &mut hash)?;
    Ok(Some(Version {
        modified: metadata.modified()?,
        digest: hash.finalize().into(),
    }))
}

fn publish(path: &Path, bytes: &[u8], expected: Option<Version>) -> io::Result<()> {
    let end = bytes
        .iter()
        .rposition(|b| !b.is_ascii_whitespace())
        .map_or(0, |i| i + 1);
    if !bytes.starts_with(b"%PDF-") || !bytes[..end].ends_with(b"%%EOF") {
        return Err(io::Error::other("Incomplete WebView2 output."));
    }
    let mut tmp = tempfile::Builder::new()
        .prefix(".milo-pdf-")
        .suffix(".tmp")
        .tempfile_in(
            path.parent()
                .ok_or_else(|| io::Error::other("Invalid PDF path"))?,
        )?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    if expected.is_some() {
        if inspect(path)? != expected {
            return Err(io::Error::other(
                "The destination changed. Choose it again.",
            ));
        }
        tmp.persist(path).map_err(|e| e.error)?;
    } else {
        // MoveFileEx without REPLACE_EXISTING, even if a new file raced the dialog.
        tmp.persist_noclobber(path).map_err(|e| e.error)?;
    }
    Ok(())
}

fn render(main: &WebviewWindow, html: String) -> Result<Vec<u8>, String> {
    let cache = main.path().app_cache_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let mut snapshot = tempfile::Builder::new()
        .prefix(".milo-pdf-")
        .suffix(".html")
        .tempfile_in(cache)
        .map_err(|e| e.to_string())?;
    snapshot
        .write_all(html.as_bytes())
        .map_err(|e| e.to_string())?;
    drop(html);
    let snapshot = snapshot.into_temp_path();
    let url = tauri::Url::from_file_path(&snapshot).map_err(|_| "Invalid PDF snapshot path")?;
    let allowed = url.clone();
    let (loaded, ready) = mpsc::channel();
    // Same offline CSP snapshot as print, no main-window capabilities or scripts.
    let view = WebviewWindowBuilder::new(
        main.app_handle(),
        "document-pdf",
        WebviewUrl::External(url.clone()),
    )
    // Tauri otherwise attaches the app's shared HMENU. DestroyWindow can
    // invalidate that menu for the main window, including its Quit command.
    .menu(tauri::menu::Menu::new(main).map_err(|e| e.to_string())?)
    .visible(false)
    .title("Milo — PDF export")
    .focused(false)
    .skip_taskbar(true)
    .disable_javascript()
    .inner_size(850., 700.)
    .on_navigation(move |u| u == &allowed)
    .on_page_load(move |_, event| {
        if event.url() == &url && matches!(event.event(), PageLoadEvent::Finished) {
            let _ = loaded.send(());
        }
    })
    .build()
    .map_err(|e| e.to_string())?;
    let result = (|| {
        ready
            .recv_timeout(Duration::from_secs(30))
            .map_err(|_| "Could not load PDF snapshot.")?;
        let (send, receive) = mpsc::channel();
        view.with_webview(move |webview| {
            let completion = send.clone();
            let handler =
                PrintToPdfStreamCompletedHandler::create(Box::new(move |status, stream| {
                    let result = status
                        .map_err(|e| e.to_string())
                        .and_then(|_| stream.ok_or_else(|| "WebView2 returned no PDF.".to_owned()))
                        .and_then(read_pdf);
                    let _ = completion.send(result);
                    Ok(())
                }));
            // COM interfaces stay on their owning WebView thread. Only bytes
            // cross back to the worker, which alone may commit the file.
            let started = (|| -> windows::core::Result<()> {
                unsafe {
                    let core = webview
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_16>()?;
                    let settings = webview
                        .environment()
                        .cast::<ICoreWebView2Environment6>()?
                        .CreatePrintSettings()?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    core.PrintToPdfStream(&settings, &handler)
                }
            })();
            if let Err(e) = started {
                let _ = send.send(Err(format!("WebView2 PDF export unavailable: {e}")));
            }
        })
        .map_err(|e| e.to_string())?;
        receive
            .recv_timeout(Duration::from_secs(120))
            .map_err(|_| "WebView2 did not complete PDF export.")?
    })();
    // Detach the private menu from Tauri's menu stash even on render failure.
    let detached = view.remove_menu();
    view.destroy().map_err(|e| e.to_string())?;
    detached.map_err(|e| e.to_string())?;
    snapshot.close().map_err(|e| e.to_string())?;
    result
}

fn read_pdf(stream: IStream) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut chunk = [0u8; 65536];
    loop {
        let mut count = 0;
        // IStream::Read may return S_FALSE with a final non-empty chunk.
        unsafe {
            stream
                .Read(
                    chunk.as_mut_ptr().cast(),
                    chunk.len() as u32,
                    Some(&mut count),
                )
                .ok()
        }
        .map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        if bytes.len() + count as usize > LIMIT {
            return Err("PDF exceeds the 48 MiB export limit.".into());
        }
        bytes.extend_from_slice(&chunk[..count as usize]);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    const OUTPUT: &[u8] = b"%PDF-1.7\nnew\n%%EOF\n";

    #[test]
    fn exact_destination_requires_the_approved_version() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("测试 #%.PDF");
        publish(&path, OUTPUT, None).unwrap();
        assert_eq!(fs::read(&path).unwrap(), OUTPUT);
        let approved = inspect(&path).unwrap();
        fs::write(&path, b"%PDF-1.7\nold\n%%EOF\n").unwrap();
        assert!(publish(&path, OUTPUT, approved).is_err());
        assert!(publish(&path, OUTPUT, None).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"%PDF-1.7\nold\n%%EOF\n");
        publish(&path, OUTPUT, inspect(&path).unwrap()).unwrap();
        assert_eq!(fs::read(&path).unwrap(), OUTPUT);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn invalid_stream_and_denied_replacement_leave_no_staging_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("locked.pdf");
        assert!(publish(&path, b"%PDF-truncated", None).is_err());
        assert!(!path.exists());
        fs::write(&path, b"original").unwrap();
        let approved = inspect(&path).unwrap();
        let lock = File::options()
            .read(true)
            .share_mode(1)
            .open(&path)
            .unwrap();
        assert!(publish(&path, OUTPUT, approved).is_err());
        drop(lock);
        let writable = fs::metadata(&path).unwrap().permissions();
        let mut ro = writable.clone();
        ro.set_readonly(true);
        fs::set_permissions(&path, ro).unwrap();
        assert!(inspect(&path).is_err());
        fs::set_permissions(&path, writable).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"original");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
