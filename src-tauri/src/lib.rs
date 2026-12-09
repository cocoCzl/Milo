mod disk_job;
mod document_export;
mod draft_recovery;
mod file_open;
mod file_system;
#[cfg(target_os = "macos")]
mod macos_commands;
#[cfg(target_os = "macos")]
mod macos_safe_save;
#[cfg(target_os = "macos")]
mod macos_termination;
mod native_menu;
#[cfg(feature = "native-test")]
mod native_test;
mod open_profile;
mod settings;

use tauri::{Emitter, Manager};

#[derive(Default)]
struct CloseCoordinator(std::sync::Mutex<CloseState>);
#[derive(Default)]
struct CloseState {
    pending: Option<String>,
    approved_exit: bool,
    frontend_ready: bool,
    #[cfg(feature = "diagnostics")]
    trace_sequence: u64,
    #[cfg(feature = "diagnostics")]
    trace_id: String,
}

fn request_close(app: &tauri::AppHandle, kind: &str, source: &str) {
    let state = app.state::<CloseCoordinator>();
    let mut state = state.0.lock().unwrap();
    if state.pending.is_some() {
        open_profile::input_event(
            "close-request-coalesced",
            serde_json::json!({"source": source, "closeId": close_trace_id(&state)}),
        );
        return;
    }
    #[cfg(feature = "diagnostics")]
    {
        state.trace_sequence += 1;
        state.trace_id = format!("native-{}-{}", std::process::id(), state.trace_sequence);
    }
    open_profile::input_event(
        "close-request-accepted",
        serde_json::json!({"kind": kind, "source": source,
        "closeId": close_trace_id(&state)}),
    );
    state.pending = Some(kind.to_owned());
    if state.frontend_ready {
        emit_close(app, &state, kind);
    }
    drop(state);
    if let Some(window) = app.get_webview_window("main") {
        open_profile::input_event(
            "close-window-focus-request",
            serde_json::json!({
                "focused": window.is_focused().ok(), "visible": window.is_visible().ok(),
                "closeId": close_trace_id(&app.state::<CloseCoordinator>().0.lock().unwrap())
            }),
        );
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn close_trace_id(state: &CloseState) -> &str {
    #[cfg(feature = "diagnostics")]
    {
        &state.trace_id
    }
    #[cfg(not(feature = "diagnostics"))]
    {
        let _ = state;
        ""
    }
}

fn emit_close(app: &tauri::AppHandle, state: &CloseState, kind: &str) {
    #[cfg(feature = "diagnostics")]
    let _ = app.emit(
        "milo://request-close",
        serde_json::json!({"kind": kind, "traceId": close_trace_id(state)}),
    );
    #[cfg(not(feature = "diagnostics"))]
    {
        let _ = state;
        let _ = app.emit("milo://request-close", kind);
    }
}

#[tauri::command]
fn close_coordinator_ready(app: tauri::AppHandle) {
    let coordinator = app.state::<CloseCoordinator>();
    let mut state = coordinator.0.lock().unwrap();
    state.frontend_ready = true;
    if let Some(kind) = &state.pending {
        emit_close(&app, &state, kind);
    }
}

#[tauri::command]
fn cancel_close(state: tauri::State<'_, CloseCoordinator>) {
    let mut state = state.0.lock().unwrap();
    open_profile::input_event(
        "close-cancelled",
        serde_json::json!({"closeId": close_trace_id(&state)}),
    );
    state.pending = None;
}

#[tauri::command]
fn complete_close(app: tauri::AppHandle, kind: String) -> Result<(), String> {
    let coordinator = app.state::<CloseCoordinator>();
    let mut state = coordinator.0.lock().unwrap();
    if state.pending.as_deref() != Some(kind.as_str()) {
        return Err("No matching close request.".into());
    }
    #[cfg(feature = "diagnostics")]
    let _ = open_profile::record(
        &app,
        serde_json::json!({"kind":"native-input", "event":"exit-approved", "closeId": close_trace_id(&state),
        "unixMs": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default().as_secs_f64() * 1000.0}),
    );
    state.pending = None;
    if kind == "quit" {
        state.approved_exit = true;
        drop(state);
        app.exit(0);
    } else if let Some(window) = app.get_webview_window("main") {
        drop(state);
        window.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

struct LaunchMarkdownFile(Option<String>);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    open_profile::start_process_clock();
    let app = tauri::Builder::default()
        .manage(CloseCoordinator::default())
        .manage(file_open::OpenQueue::default())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    request_close(window.app_handle(), "window", "window-close");
                }
            }
        })
        .manage(LaunchMarkdownFile(launch_markdown_file()))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            #[cfg(feature = "diagnostics")]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = open_profile::record(
                        &handle,
                        serde_json::json!({
                            "kind": "process-run", "origin": "lib-run-entry", "atMs": 0
                        }),
                    );
                });
            }
            #[cfg(target_os = "macos")]
            macos_termination::install(app.handle()).map_err(std::io::Error::other)?;
            #[cfg(target_os = "macos")]
            macos_commands::install(app.handle()).map_err(std::io::Error::other)?;
            native_menu::install(app.handle(), "en")?;
            app.manage(native_menu::NativeMenuLocale::default());
            app.on_menu_event(|app, event| {
                let _ = app.emit("milo://command", event.id().0.clone());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_profile::record_open_profile,
            open_profile::profile_clock,
            close_coordinator_ready,
            cancel_close,
            complete_close,
            file_open::pending_markdown_open_requests,
            file_open::acknowledge_markdown_open_request,
            draft_recovery::read_draft_recovery,
            draft_recovery::write_draft_recovery,
            file_system::read_markdown_document,
            file_system::write_markdown_document,
            file_system::write_markdown_document_safe_v2,
            file_system::recover_markdown_document_safe_v2,
            file_system::browse_markdown_folder,
            file_system::validate_markdown_directory,
            file_system::write_image_asset,
            file_system::write_image_asset_binary,
            native_menu::update_native_menu,
            document_export::read_document_export_image,
            document_export::write_document_export,
            document_export::print_document_export,
            settings::load_application_settings,
            settings::save_application_settings,
            initial_launch_markdown_file
        ])
        .build(tauri::generate_context!())
        .expect("error while building Milo");

    app.run(|app, event| {
        if let tauri::RunEvent::ExitRequested { ref api, .. } = event {
            if !app
                .state::<CloseCoordinator>()
                .0
                .lock()
                .unwrap()
                .approved_exit
            {
                api.prevent_exit();
                request_close(app, "quit", "tauri-exit");
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for url in urls {
                if let Some(path) = markdown_path_from_file_url(&url) {
                    app.state::<file_open::OpenQueue>().enqueue(path);
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                    // Only a wake-up. The retained queue is authoritative.
                    let _ = app.emit("milo://open-file", ());
                }
            }
        }
    });
}

#[tauri::command]
fn initial_launch_markdown_file(file: tauri::State<'_, LaunchMarkdownFile>) -> Option<String> {
    file.0.clone()
}

fn launch_markdown_file() -> Option<String> {
    launch_markdown_file_from_arguments(std::env::args().skip(1))
}

fn launch_markdown_file_from_arguments(
    arguments: impl IntoIterator<Item = String>,
) -> Option<String> {
    arguments.into_iter().find(|argument| {
        std::path::Path::new(argument)
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
            })
    })
}

#[cfg(any(target_os = "macos", test))]
fn markdown_path_from_file_url(url: &tauri::Url) -> Option<String> {
    if url.scheme() != "file" {
        return None;
    }

    let path = url.to_file_path().ok()?;
    let is_markdown = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("md") || extension.eq_ignore_ascii_case("markdown")
        });

    is_markdown.then(|| path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{launch_markdown_file_from_arguments, markdown_path_from_file_url};

    #[test]
    fn accepts_markdown_launch_arguments_case_insensitively() {
        let file = launch_markdown_file_from_arguments([
            "--activate".to_owned(),
            "/Users/milo/Notes/Welcome.MARKDOWN".to_owned(),
        ]);

        assert_eq!(file.as_deref(), Some("/Users/milo/Notes/Welcome.MARKDOWN"));
    }

    #[test]
    fn ignores_non_markdown_launch_arguments() {
        let file = launch_markdown_file_from_arguments([
            "--activate".to_owned(),
            "/Users/milo/assets/logo.png".to_owned(),
            "/Users/milo/readme.txt".to_owned(),
        ]);

        assert_eq!(file, None);
    }

    #[test]
    fn accepts_only_local_markdown_file_urls() {
        let path = std::env::temp_dir()
            .join("Milo 中文目录")
            .join("with spaces.md");
        let markdown_url = tauri::Url::from_file_path(&path).unwrap();
        let remote_url = tauri::Url::parse("https://milo.example/welcome.md").unwrap();

        assert_eq!(
            markdown_path_from_file_url(&markdown_url).as_deref(),
            path.to_str()
        );
        assert_eq!(markdown_path_from_file_url(&remote_url), None);
    }
}
