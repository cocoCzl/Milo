#[cfg(target_os = "windows")]
fn main() {
    milo_lib::run_windows_instance_probe();
}

#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("This native probe requires Windows.");
}
