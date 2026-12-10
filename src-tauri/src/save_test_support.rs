//! Synthetic filesystem fixtures only. No alternative writer implementation.
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub struct Fixture {
    pub directory: PathBuf,
    keep: bool,
}
impl Fixture {
    pub fn new(label: &str) -> Self {
        let artifacts = std::env::var_os("MILO_SAVE_TEST_ARTIFACTS");
        let parent = artifacts
            .as_ref()
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let directory = parent.join(format!(
            "milo-save-{label}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).unwrap();
        Self {
            directory,
            keep: artifacts.is_some(),
        }
    }
    pub fn record(&self, value: serde_json::Value) {
        fs::write(
            self.directory.join("verification.json"),
            serde_json::to_vec_pretty(&value).unwrap(),
        )
        .unwrap();
        println!("MILO_SAVE_OBSERVATION {}", value);
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        if self.keep || std::thread::panicking() {
            return;
        }
        #[cfg(windows)]
        // Windows toggles the readonly attribute; this function is never
        // compiled on Unix, where set_readonly(false) broadens mode bits.
        #[allow(clippy::permissions_set_readonly_false)]
        fn clear_readonly(path: &Path) {
            for item in fs::read_dir(path).unwrap() {
                let item = item.unwrap();
                if item.file_type().unwrap().is_dir() {
                    clear_readonly(&item.path());
                } else {
                    let mut permissions = item.metadata().unwrap().permissions();
                    if permissions.readonly() {
                        permissions.set_readonly(false);
                        fs::set_permissions(item.path(), permissions).unwrap();
                    }
                }
            }
        }
        #[cfg(windows)]
        clear_readonly(&self.directory);
        let _ = fs::remove_dir_all(&self.directory);
    }
}

pub fn temporary_files(directory: &Path) -> Vec<String> {
    let mut paths: Vec<_> = fs::read_dir(directory)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".tmp"))
        .collect();
    paths.sort();
    paths
}
