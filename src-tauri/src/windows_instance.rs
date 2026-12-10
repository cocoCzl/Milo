//! Windows-only adapter. macOS Opened/Reopen and termination are independent.
use crate::{file_open::OpenQueue, launch_arguments, CloseCoordinator};
use std::{path::Path, sync::Mutex};
use tauri::{Emitter, Manager};
use windows_sys::Win32::{
    Foundation::{CloseHandle, WAIT_ABANDONED, WAIT_OBJECT_0},
    System::Threading::{CreateMutexW, ReleaseMutex, WaitForSingleObject},
};

struct Gate(isize);
impl Drop for Gate {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0 as _);
            CloseHandle(self.0 as _);
        }
    }
}
struct LaunchGate(Mutex<Option<Gate>>);

fn acquire_gate(identifier: &str, timeout: u32) -> std::io::Result<Gate> {
    let name: Vec<u16> = format!("Local\\{identifier}-launch-ready")
        .encode_utf16()
        .chain(Some(0))
        .collect();
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
    if handle.is_null() {
        return Err(std::io::Error::last_os_error());
    }
    let result = unsafe { WaitForSingleObject(handle, timeout) };
    if result == WAIT_OBJECT_0 || result == WAIT_ABANDONED {
        Ok(Gate(handle as isize))
    } else {
        unsafe {
            CloseHandle(handle);
        }
        Err(std::io::Error::new(
            std::io::ErrorKind::TimedOut,
            "Milo launch receiver did not become ready (or exit remained busy).",
        ))
    }
}

pub fn configure(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    // Upstream creates its mutex before its IPC window. Serialize until Ready
    // so simultaneous cold starts can't find a mutex without a receiver.
    builder
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("milo-launch-gate")
                .setup(|app, _| {
                    let gate = acquire_gate(&app.config().identifier, 30_000)?;
                    app.manage(LaunchGate(Mutex::new(Some(gate))));
                    Ok(())
                })
                .on_event(|app, event| {
                    if matches!(event, tauri::RunEvent::Ready) {
                        drop(app.state::<LaunchGate>().0.lock().unwrap().take());
                    }
                })
                .build(),
        )
        .plugin(tauri_plugin_single_instance::init(|app, arguments, cwd| {
            receive(app, arguments.into_iter().skip(1), Path::new(&cwd));
        }))
}

pub fn prevent_exit(app: &tauri::AppHandle) -> bool {
    let coordinator = app.state::<CloseCoordinator>();
    let mut close = coordinator.0.lock().unwrap();
    if close.exit_interrupted || app.state::<OpenQueue>().has_pending() {
        close.exit_interrupted = false;
        close.approved_exit = false;
        return true;
    }
    if close.approved_exit {
        let gate = app.state::<LaunchGate>();
        let mut gate = gate.0.lock().unwrap();
        if gate.is_none() {
            // Never wait on the event-loop thread: a sender owning this gate
            // may already be waiting for our WM_COPYDATA handler.
            match acquire_gate(&app.config().identifier, 0) {
                Ok(owned) => *gate = Some(owned),
                Err(_) => {
                    close.approved_exit = false;
                    return true;
                }
            }
        }
        // Hold until app destruction, AFTER the upstream Exit handler removes
        // its receiver. A late sender then starts a new primary with its args
        // instead of forwarding successfully into a process already exiting.
    }
    false
}

pub fn enqueue_initial(app: &tauri::AppHandle) {
    let cwd = std::env::current_dir().unwrap_or_default();
    enqueue(app, std::env::args().skip(1), &cwd, false);
}

pub fn receive(app: &tauri::AppHandle, arguments: impl IntoIterator<Item = String>, cwd: &Path) {
    enqueue(app, arguments, cwd, true);
    show_main(app);
    let _ = app.emit("milo://open-file", ()); // Wake-up only; queue is authoritative.
}

fn enqueue(
    app: &tauri::AppHandle,
    arguments: impl IntoIterator<Item = String>,
    cwd: &Path,
    activation: bool,
) {
    // Same lock order as complete_close. Approval cannot race validation and
    // insertion, including a slow network filesystem validation.
    let coordinator = app.state::<CloseCoordinator>();
    let mut close = coordinator.0.lock().unwrap();
    if activation {
        close.receive_activation();
    }
    let queue = app.state::<OpenQueue>();
    for request in launch_arguments::parse(arguments, cwd) {
        if let Some(error) = request.error {
            queue.enqueue_error(request.path, error);
        } else {
            queue.enqueue(request.path);
        }
    }
}

pub fn show_main(app: &tauri::AppHandle) {
    // Production uses the stable WebviewWindow API. Only the explicit native
    // probe feature enables Tauri's non-WebView window builder/lookup.
    #[cfg(feature = "instance-test")]
    let window = app.get_window("main");
    #[cfg(not(feature = "instance-test"))]
    let window = app.get_webview_window("main");
    if let Some(window) = window {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
