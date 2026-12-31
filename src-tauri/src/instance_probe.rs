//! Explicit instance-test build only: no WebView, user settings, editor or saves.
//! Real Tauri event loop/window and production Single Instance/OpenQueue adapter.
use crate::{file_open::OpenQueue, windows_instance, CloseCoordinator};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;

struct Barrier {
    app: tauri::AppHandle,
    directory: PathBuf,
    stage: String,
    main: thread::ThreadId,
}
static BARRIER: OnceLock<Barrier> = OnceLock::new();

// This module is only compiled for the explicit probe. Hold immediately
// before the real syscall; the Node parent releases it even on a failed check.
pub fn before_io(path: &Path, stage: &str) {
    let Some(test) = BARRIER.get() else { return };
    if test.stage != stage || path.file_name() != Some("slow B.md".as_ref()) {
        return;
    }
    let dir = &test.directory;
    let started = Instant::now();
    let on_main = thread::current().id() == test.main;
    // Post from a different thread: run_on_main_thread can run inline from
    // the event loop. Observe the coordinator without ever waiting for it.
    thread::spawn(move || {
        let available = test.app.state::<CloseCoordinator>().0.try_lock().is_ok();
        let entered = serde_json::json!({
            "pid": std::process::id(), "stage":test.stage, "onMain":on_main,
            "closeLockAvailable":available,
            "queued":test.app.state::<OpenQueue>().pending(),
        });
        fs::write(dir.join("entered.json"), entered.to_string()).unwrap();
        tauri::async_runtime::spawn(async move {
            crate::disk_job::run(crate::disk_job::Lane::Documents, move || {
                fs::write(
                    dir.join("lane.json"),
                    started.elapsed().as_millis().to_string(),
                )
                .map_err(|error| error.to_string())
            })
            .await
            .unwrap();
        });
        test.app
            .run_on_main_thread(move || {
                let pulse = serde_json::json!({
                    "onMain":thread::current().id() == test.main,
                    "elapsedMs":started.elapsed().as_millis(),
                    "released":dir.join("release").exists()
                });
                fs::write(dir.join("pulse.json"), pulse.to_string()).unwrap();
            })
            .unwrap();
    });
    while !dir.join("release").exists() {
        if started.elapsed() > Duration::from_secs(45) {
            let _ = fs::write(dir.join("barrier-timeout"), "release missing");
            std::process::exit(4);
        }
        thread::sleep(Duration::from_millis(10));
    }
}

pub fn run() {
    let directory =
        PathBuf::from(std::env::var_os("MILO_INSTANCE_PROBE_DIR").expect("probe directory"));
    assert!(directory.is_absolute());
    let mut context = tauri::generate_context!();
    context.config_mut().identifier =
        std::env::var("MILO_INSTANCE_PROBE_ID").expect("isolated probe identifier");
    assert!(context
        .config()
        .identifier
        .starts_with("io.github.milo.instance-probe-"));
    context.config_mut().app.windows.clear();
    let config_dir = directory.clone();
    let app = windows_instance::configure(
        tauri::Builder::default()
            .manage(CloseCoordinator::default())
            .manage(OpenQueue::default()),
    )
    .setup(move |app| {
        tauri::WindowBuilder::new(app, "main")
            .title("Milo synthetic instance probe")
            .visible(false)
            .build()?;
        if let Ok(stage) = std::env::var("MILO_INSTANCE_PROBE_HOLD") {
            assert!(BARRIER
                .set(Barrier {
                    app: app.handle().clone(),
                    directory: config_dir,
                    stage,
                    main: thread::current().id(),
                })
                .is_ok());
        }
        windows_instance::enqueue_initial(app.handle());
        Ok(())
    })
    .build(context)
    .expect("build native instance probe");
    app.run(move |app, event| {
        if let tauri::RunEvent::ExitRequested { ref api, .. } = event {
            if windows_instance::prevent_exit(app) {
                api.prevent_exit();
                fs::write(directory.join("prevented.json"), "true").unwrap();
            }
        }
        if matches!(event, tauri::RunEvent::Ready) {
            publish(app, &directory, 0, None);
            let app = app.clone();
            let directory = directory.clone();
            std::thread::spawn(move || {
                let started = Instant::now();
                let mut previous = 0;
                while started.elapsed() < Duration::from_secs(120) {
                    let command = fs::read(directory.join("command.json"))
                        .ok()
                        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
                    if let Some(command) = command {
                        let id = command["id"].as_u64().unwrap();
                        if id > previous {
                            previous = id;
                            let handle = app.clone();
                            let directory = directory.clone();
                            app.run_on_main_thread(move || {
                                let window = handle.get_window("main").unwrap();
                                let action = command["action"].as_str().unwrap();
                                let mut close_result = None;
                                match action {
                                    "snapshot" | "request-exit" => {}
                                    "hide" => window.hide().unwrap(),
                                    "minimize" => {
                                        window.show().unwrap();
                                        window.minimize().unwrap();
                                    }
                                    "ack" => handle
                                        .state::<OpenQueue>()
                                        .acknowledge(command["requestId"].as_u64().unwrap()),
                                    "begin-close" => {
                                        crate::request_close(&handle, "quit", "instance-probe")
                                    }
                                    "complete-close" => {
                                        close_result = Some(
                                            crate::complete_close(handle.clone(), "quit".into())
                                                .err()
                                                .unwrap_or_else(|| "approved".into()),
                                        );
                                    }
                                    "cancel-close" => {
                                        crate::cancel_close(handle.state::<CloseCoordinator>())
                                    }
                                    "shutdown" => {
                                        assert!(!handle.state::<OpenQueue>().has_pending());
                                    }
                                    _ => panic!("unknown probe action"),
                                }
                                publish(&handle, &directory, id, close_result);
                                if action == "shutdown" {
                                    crate::request_close(&handle, "quit", "probe-shutdown");
                                    crate::complete_close(handle.clone(), "quit".into()).unwrap();
                                } else if action == "request-exit" {
                                    handle.exit(0);
                                }
                            })
                            .unwrap();
                        }
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                let _ = fs::write(
                    directory.join("timeout"),
                    "Native probe exceeded 120 seconds.",
                );
                app.exit(3);
            });
        }
    });
}

fn publish(
    app: &tauri::AppHandle,
    directory: &std::path::Path,
    command: u64,
    close_result: Option<String>,
) {
    let window = app.get_window("main").unwrap();
    let queue = app.state::<OpenQueue>();
    let (validating, active) = queue.validation_state();
    let (generation, pending, blocked) = {
        let close = app.state::<CloseCoordinator>();
        let close = close.0.lock().unwrap();
        (
            close.activation_generation,
            close.pending.clone(),
            close.open_requests_block_close(&queue),
        )
    };
    let snapshot = serde_json::json!({
        "pid": std::process::id(), "command": command,
        "requests": queue.pending(), "validating":validating, "activeLookups":active,
        "closeBlocked":blocked,
        "visible": window.is_visible().unwrap(), "minimized": window.is_minimized().unwrap(),
        "activationGeneration": generation, "pendingClose": pending,
        "closeResult": close_result,
    });
    fs::write(
        directory.join("state.json"),
        serde_json::to_vec_pretty(&snapshot).unwrap(),
    )
    .unwrap();
}
