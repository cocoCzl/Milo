//! Filesystem arguments, not URLs. Resolve against the sender's cwd, never ours.
use std::path::{Path, PathBuf};

#[derive(Debug)]
pub struct LaunchRequest {
    pub path: String,
    pub error: Option<String>,
}

impl LaunchRequest {
    pub fn from_result(argument: &Argument, result: Result<String, String>) -> Self {
        match result {
            Ok(path) => Self { path, error: None },
            Err(error) => Self {
                path: argument.raw.clone(),
                error: Some(error),
            },
        }
    }
}

#[derive(Debug, Eq, PartialEq)]
pub struct Argument {
    pub raw: String,
    option: bool,
}

// Tokenization is lexical. In particular, preserve -- across the whole
// invocation even when each filesystem lookup runs separately.
pub fn split(arguments: impl IntoIterator<Item = String>) -> impl Iterator<Item = Argument> {
    let mut positional = false;
    arguments.into_iter().filter_map(move |raw| {
        if !positional && raw == "--" {
            positional = true;
            return None;
        }
        Some(Argument {
            option: !positional && raw.starts_with('-'),
            raw,
        })
    })
}

impl Argument {
    pub fn validate(&self, cwd: &Path) -> Result<String, String> {
        if self.option {
            return Err(
                "Unsupported launch option (use -- before a filename beginning with -).".into(),
            );
        }
        resolve(&self.raw, cwd)
    }
}

fn resolve(argument: &str, cwd: &Path) -> Result<String, String> {
    if argument.is_empty() || argument.contains('\0') || argument.contains("://") {
        return Err(
            "Expected a local Markdown filesystem path, not a URL or empty argument.".into(),
        );
    }
    let path = Path::new(argument);
    let path = absolute(path, cwd)?;
    if !path
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("md") || s.eq_ignore_ascii_case("markdown"))
    {
        return Err("Unsupported file type: expected .md or .markdown.".into());
    }
    #[cfg(all(windows, feature = "instance-test"))]
    crate::instance_probe::before_io(&path, "metadata");
    let metadata =
        std::fs::metadata(&path).map_err(|error| format!("Could not open launch path: {error}"))?;
    if !metadata.is_file() {
        return Err("The launch path is not a regular Markdown file.".into());
    }
    #[cfg(all(windows, feature = "instance-test"))]
    crate::instance_probe::before_io(&path, "canonicalize");
    let canonical = std::fs::canonicalize(path)
        .map_err(|error| format!("Could not resolve launch path: {error}"))?;
    canonical
        .into_os_string()
        .into_string()
        .map_err(|_| "The launch path is not valid Unicode.".into())
}

fn absolute(path: &Path, cwd: &Path) -> Result<PathBuf, String> {
    if path.is_absolute() {
        return Ok(path.to_owned());
    }
    if !cwd.is_absolute() {
        return Err(
            "A relative launch path requires the sender's absolute working directory.".into(),
        );
    }
    #[cfg(target_os = "windows")]
    {
        use std::path::{Component, Prefix};
        // C:note.md depends on a process-local per-drive cwd. Only the sender's
        // actual cwd is transported; do not guess another drive's directory.
        if let Some(Component::Prefix(prefix)) = path.components().next() {
            if let Prefix::Disk(drive) = prefix.kind() {
                let current_drive = cwd
                    .components()
                    .next()
                    .and_then(|component| match component {
                        Component::Prefix(prefix) => match prefix.kind() {
                            Prefix::Disk(drive) | Prefix::VerbatimDisk(drive) => Some(drive),
                            _ => None,
                        },
                        _ => None,
                    });
                if current_drive.map(|d| d.to_ascii_uppercase()) == Some(drive.to_ascii_uppercase())
                {
                    let mut components = path.components();
                    components.next();
                    return Ok(cwd.join(components.as_path()));
                }
            }
            return Err(
                "Drive-relative launch paths on another drive require an absolute path.".into(),
            );
        }
    }
    Ok(cwd.join(path))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(arguments: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<LaunchRequest> {
        split(arguments)
            .map(|a| LaunchRequest::from_result(&a, a.validate(cwd)))
            .collect()
    }

    #[test]
    fn resolves_multiple_unicode_and_literal_filename_characters_without_url_decoding() {
        let dir = std::env::temp_dir().join(format!("milo-launch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let names = ["中文 空格 #%25.MD", "second.markdown", "-literal.md"];
        for name in names {
            std::fs::write(dir.join(name), "# synthetic").unwrap();
        }
        let requests = parse(names[..2].iter().map(|s| s.to_string()), &dir);
        assert_eq!(requests.len(), 2);
        for (request, name) in requests.iter().zip(names) {
            assert!(request.error.is_none(), "{:?}", request);
            assert_eq!(
                Path::new(&request.path),
                dir.join(name).canonicalize().unwrap()
            );
        }
        let escaped = parse(["--".into(), names[2].into()], &dir);
        assert!(escaped[0].error.is_none());
        let rejected = parse(
            [
                "--unknown".into(),
                "missing.md".into(),
                ".".into(),
                "https://host/file.md".into(),
            ],
            &dir,
        );
        assert!(rejected.iter().all(|r| r.error.is_some()));
        assert_eq!(rejected.len(), 4);
        let directory = dir.join("directory.md");
        std::fs::create_dir(&directory).unwrap();
        assert!(parse([directory.to_string_lossy().into_owned()], &dir)[0]
            .error
            .as_ref()
            .unwrap()
            .contains("not a regular"));
        assert!(parse(["second.markdown".into()], Path::new("relative"))[0]
            .error
            .is_some());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn preserves_windows_volumes_roots_unc_and_extended_paths() {
        let cwd = Path::new(r"C:\工作 目录");
        for path in [
            r"C:\中文\a.md",
            r"\\server\share\中文 空格.md",
            r"\\?\C:\中文\a.md",
            r"\\?\UNC\server\share\a.md",
        ] {
            assert_eq!(absolute(Path::new(path), cwd).unwrap(), Path::new(path));
        }
        assert_eq!(
            absolute(Path::new(r"..\相对.md"), cwd).unwrap(),
            cwd.join(r"..\相对.md")
        );
        assert_eq!(
            absolute(Path::new(r"C:相对.md"), cwd).unwrap(),
            cwd.join("相对.md")
        );
        assert!(absolute(Path::new("D:ambiguous.md"), cwd).is_err());
        assert_eq!(
            absolute(Path::new(r"\root.md"), cwd).unwrap(),
            Path::new(r"C:\root.md")
        );
    }
}
