//! Invoke the product worker and implementation, not a stand-in writer.
use super::*;
use crate::save_test_support::{temporary_files, Fixture};

fn save(
    path: &Path,
    markdown: &str,
    line_ending: LineEnding,
    has_bom: bool,
    expected: Option<&MarkdownDocument>,
) -> Result<MarkdownDocument, String> {
    let request = MarkdownWriteRequest {
        path: path.to_string_lossy().into_owned(),
        markdown: markdown.into(),
        line_ending,
        has_bom,
        expected_disk: expected.map(|disk| ExpectedDiskVersion {
            markdown: disk.markdown.clone(),
            has_bom: disk.has_bom,
        }),
        create_new: false,
    };
    run_request(request)
}

fn run_request(request: MarkdownWriteRequest) -> Result<MarkdownDocument, String> {
    let path = markdown_path(request.path.clone())?;
    tauri::async_runtime::block_on(crate::disk_job::run(
        crate::disk_job::Lane::Documents,
        move || write_markdown_document_impl(path, request),
    ))
}

#[test]
fn save_target_inspection_is_read_only_and_captures_exact_destination_bytes() {
    let fixture = Fixture::new("save-target-inspection");
    let path = fixture.directory.join("中文 目标 #%25.MARKDOWN");
    let absent = inspect_markdown_save_target_impl(path.clone()).unwrap();
    assert!(absent.expected_disk.is_none());
    assert!(!path.exists());
    fs::write(&path, b"\xef\xbb\xbfB target\r\n").unwrap();
    let target = inspect_markdown_save_target_impl(path.clone()).unwrap();
    let expected = target.expected_disk.unwrap();
    assert_eq!(expected.markdown, "B target\r\n");
    assert!(expected.has_bom);
    assert_eq!(target.path, expected.path);
    assert_eq!(fs::read(&path).unwrap(), b"\xef\xbb\xbfB target\r\n");
    let folder = fixture.directory.join("directory.md");
    fs::create_dir(&folder).unwrap();
    assert!(inspect_markdown_save_target_impl(folder).is_err());
    assert!(temporary_files(&fixture.directory).is_empty());
}

// Spawn a distinct process to represent an external editor, not Milo's disk
// lane or a second copy of the product writer. The normal test run does no I/O.
#[test]
fn external_process_writer() {
    if let Some(path) = std::env::var_os("MILO_SYNTHETIC_EXTERNAL_TARGET") {
        let bytes = std::env::var("MILO_SYNTHETIC_EXTERNAL_TEXT").unwrap();
        fs::write(path, bytes.as_bytes()).unwrap();
    }
}

fn external_write(path: &Path, text: &str) {
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "file_system::save_contract_tests::external_process_writer",
            "--nocapture",
        ])
        .env("MILO_SYNTHETIC_EXTERNAL_TARGET", path)
        .env("MILO_SYNTHETIC_EXTERNAL_TEXT", text)
        .output()
        .unwrap();
    assert!(output.status.success(), "{:?}", output);
    assert_eq!(fs::read(path).unwrap(), text.as_bytes());
}

#[test]
fn exclusive_new_save_never_overwrites_a_destination_created_before_commit() {
    let fixture = Fixture::new("exclusive-new-target");
    let path = fixture.directory.join("提交前 新建 中文 #%25.md");
    let error = write_atomically_with_commit(&path, b"local unsaved contents\n", true, || {
        external_write(&path, "external process created this target\r\n");
        Ok(())
    })
    .unwrap_err();
    assert_eq!(
        fs::read(&path).unwrap(),
        b"external process created this target\r\n"
    );
    assert!(temporary_files(&fixture.directory).is_empty());
    fixture.record(serde_json::json!({"case":"exclusive-new-target","error":error,"externalProcessWriteVerified":true,"originalIntact":true,"temporaryFiles":[]}));
}

#[test]
fn target_replacement_uses_b_baseline_and_rejects_a_real_external_process_change() {
    let fixture = Fixture::new("target-b-confirmation");
    let source = fixture.directory.join("source A.md");
    let target = fixture.directory.join("目标 B #%25.md");
    fs::write(&source, b"A original\n").unwrap();
    fs::write(&target, b"\xef\xbb\xbfB confirmed\r\n").unwrap();
    let confirmed = inspect_markdown_save_target_impl(target.clone())
        .unwrap()
        .expected_disk
        .unwrap();
    external_write(&target, "B external process version\r\n");
    #[cfg(target_os = "macos")]
    let result = write_markdown_document_safe_v2_impl(SafeMarkdownWriteRequest {
        path: target.to_string_lossy().into_owned(),
        markdown: "A local unsaved\n".into(),
        line_ending: LineEnding::Lf,
        has_bom: false,
        expected_markdown: Some(confirmed.markdown),
        expected_line_ending: Some(confirmed.line_ending),
        expected_has_bom: Some(confirmed.has_bom),
        failure_point: None,
    });
    #[cfg(not(target_os = "macos"))]
    let result = save(
        &target,
        "A local unsaved\n",
        LineEnding::Lf,
        false,
        Some(&confirmed),
    );
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    {
        let error = result.unwrap_err();
        assert!(error.contains("external change conflict"));
        assert_eq!(
            fs::read(&target).unwrap(),
            b"B external process version\r\n"
        );
        assert_eq!(fs::read(&source).unwrap(), b"A original\n");
        assert!(temporary_files(&fixture.directory).is_empty());
        fixture.record(serde_json::json!({"case":"target-b-external-process-conflict","error":error,"externalBytesVerified":true,"sourceIntact":true,"targetIntact":true,"temporaryFiles":[]}));
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let _ = result;
}

#[test]
fn product_markdown_creates_replaces_repeatedly_and_reopens_exact_bom_and_newline_bytes() {
    let fixture = Fixture::new("markdown-bytes");
    let mut observations = Vec::new();
    for bom in [false, true] {
        for ending in [LineEnding::Lf, LineEnding::Crlf] {
            let folder = fixture
                .directory
                .join(format!("中文 空格 #%25-{bom}-{ending:?}"));
            fs::create_dir(&folder).unwrap();
            let path = folder.join("中文 笔记 #%25.MARKDOWN");
            let mut rounds = Vec::new();
            let mut previous = None;
            for text in [
                "# 中文\r\nfirst\r",
                "# replaced\nlonger text 中文\n",
                "短\n",
                "\n",
                "# final\n",
            ] {
                let saved = save(&path, text, ending, bom, previous.as_ref()).unwrap();
                let logical = if text == "# 中文\r\nfirst\r" {
                    "# 中文\nfirst\n"
                } else {
                    text
                };
                let expected_text = match ending {
                    LineEnding::Lf => logical.to_owned(),
                    LineEnding::Crlf => logical.split('\n').collect::<Vec<_>>().join("\r\n"),
                };
                let mut expected = if bom { vec![0xef, 0xbb, 0xbf] } else { vec![] };
                expected.extend_from_slice(expected_text.as_bytes());
                let actual = fs::read(&path).unwrap();
                assert_eq!(actual, expected);
                let reopened = read_markdown_document_impl(path.clone()).unwrap();
                assert_eq!(reopened.path, saved.path);
                assert_eq!(reopened.markdown, expected_text);
                assert_eq!(reopened.has_bom, bom);
                assert_eq!(format!("{:?}", reopened.line_ending), format!("{ending:?}"));
                assert!(temporary_files(&folder).is_empty());
                rounds.push(serde_json::json!({"bytes":actual,"canonicalPath":saved.path}));
                previous = Some(reopened);
            }
            observations.push(
                serde_json::json!({"bom":bom,"lineEnding":format!("{ending:?}"),"rounds":rounds}),
            );
        }
    }
    fixture.record(serde_json::json!({"case":"product-markdown-bytes","os":std::env::consts::OS,"observations":observations}));
}

#[cfg(windows)]
#[test]
fn observes_readonly_target_failure_original_bytes_and_temporary_cleanup() {
    let fixture = Fixture::new("readonly-target");
    let path = fixture.directory.join("只读 原文 #%25.md");
    fs::write(&path, b"original must remain byte-identical\r\n").unwrap();
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    let expected = read_markdown_document_impl(path.clone()).unwrap();
    let error = save(
        &path,
        "new unsaved text\n",
        LineEnding::Lf,
        false,
        Some(&expected),
    )
    .unwrap_err();
    assert_eq!(
        fs::read(&path).unwrap(),
        b"original must remain byte-identical\r\n"
    );
    assert!(fs::metadata(&path).unwrap().permissions().readonly());
    let leftovers = temporary_files(&fixture.directory);
    assert!(leftovers.is_empty());
    fixture.record(serde_json::json!({"case":"readonly-target","error":error,"originalIntact":true,"originalReadonly":true,"temporaryFiles":leftovers}));
}

#[cfg(windows)]
#[test]
fn product_save_surfaces_sharing_violation_and_keeps_original_and_cleans_temporary() {
    use std::os::windows::fs::OpenOptionsExt;
    let fixture = Fixture::new("deny-delete-handle");
    let path = fixture.directory.join("被占用 笔记 #%25.md");
    fs::write(&path, b"original before sharing violation\r\n").unwrap();
    let expected = read_markdown_document_impl(path.clone()).unwrap();
    // FILE_SHARE_READ | FILE_SHARE_WRITE, deliberately NOT FILE_SHARE_DELETE.
    let blocker = OpenOptions::new()
        .read(true)
        .share_mode(0x1 | 0x2)
        .open(&path)
        .unwrap();
    let error = save(
        &path,
        "must not replace\n",
        LineEnding::Lf,
        false,
        Some(&expected),
    )
    .unwrap_err();
    assert_eq!(
        fs::read(&path).unwrap(),
        b"original before sharing violation\r\n"
    );
    assert!(temporary_files(&fixture.directory).is_empty());
    drop(blocker);
    save(
        &path,
        "explicit save after handle release\n",
        LineEnding::Crlf,
        true,
        Some(&expected),
    )
    .unwrap();
    assert_eq!(
        fs::read(&path).unwrap(),
        b"\xef\xbb\xbfexplicit save after handle release\r\n"
    );
    fixture.record(serde_json::json!({"case":"deny-delete-handle","error":error,"originalIntactOnFailure":true,"temporaryFiles":[],"explicitSaveAfterRelease":true}));
}

#[cfg(windows)]
#[test]
fn rejects_external_change_between_frontend_preflight_and_product_write() {
    let fixture = Fixture::new("preflight-gap");
    let path = fixture.directory.join("外部 修改 #%25.md");
    fs::write(&path, b"before\r\n").unwrap();
    let preflight = read_markdown_document_impl(path.clone()).unwrap();
    fs::write(&path, b"external edit after frontend preflight\r\n").unwrap();
    // Deserialize the same payload as Tauri IPC, then use the product worker.
    let request: MarkdownWriteRequest = serde_json::from_value(serde_json::json!({
        "path":path.to_string_lossy(), "markdown":"local edit\n", "lineEnding":"crlf", "hasBom":false,
        "expectedDisk":{"markdown":preflight.markdown.clone(),"hasBom":preflight.has_bom}
    })).unwrap();
    let error = run_request(request).unwrap_err();
    assert!(error.contains("Markdown external change conflict:"));
    assert_eq!(
        fs::read(&path).unwrap(),
        b"external edit after frontend preflight\r\n"
    );
    assert!(temporary_files(&fixture.directory).is_empty());
    fixture.record(serde_json::json!({"case":"preflight-gap","error":error,"preflight":preflight.markdown,"bytesAfterWrite":fs::read(&path).unwrap(),"externalEditOverwritten":false,"temporaryFiles":[],"scope":"native filesystem writer; not GUI"}));
}

#[cfg(windows)]
thread_local! { static EXTERNAL_BYTES: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) }; }

#[cfg(windows)]
pub(super) fn apply_external_interference(destination: &Path) {
    if let Some(bytes) = EXTERNAL_BYTES.with(|slot| slot.borrow_mut().take()) {
        let destination = destination.to_owned();
        // A real filesystem write, deliberately outside Milo's Documents lane.
        std::thread::spawn(move || fs::write(destination, bytes))
            .join()
            .unwrap()
            .unwrap();
    }
}

#[cfg(windows)]
#[test]
fn rejects_external_changes_after_temporary_flush_before_replacement() {
    let fixture = Fixture::new("native-precommit-conflict");
    let path = fixture.directory.join("提交前 变化 #%25.md");
    fs::write(&path, b"before\n").unwrap();
    let expected = read_markdown_document_impl(path.clone()).unwrap();
    let request = MarkdownWriteRequest {
        path: path.to_string_lossy().into_owned(),
        markdown: "local\n".into(),
        line_ending: LineEnding::Lf,
        has_bom: false,
        expected_disk: Some(ExpectedDiskVersion {
            markdown: expected.markdown,
            has_bom: expected.has_bom,
        }),
        create_new: false,
    };
    let write_path = path.clone();
    let error = tauri::async_runtime::block_on(crate::disk_job::run(
        crate::disk_job::Lane::Documents,
        move || {
            struct Reset;
            impl Drop for Reset {
                fn drop(&mut self) {
                    let _ = EXTERNAL_BYTES.with(|slot| slot.borrow_mut().take());
                }
            }
            let _reset = Reset;
            EXTERNAL_BYTES
                .with(|slot| *slot.borrow_mut() = Some(b"external after temp sync\n".to_vec()));
            write_markdown_document_impl(write_path, request)
        },
    ))
    .unwrap_err();
    assert!(error.contains("Markdown external change conflict:"));
    assert_eq!(fs::read(&path).unwrap(), b"external after temp sync\n");
    assert!(temporary_files(&fixture.directory).is_empty());
    fixture.record(serde_json::json!({"case":"native-precommit-conflict","error":error,"externalIntact":true,"temporaryFiles":[],"injection":"test-only deterministic pause point + real separate-thread write, not a GUI or power-loss test"}));
}

#[cfg(windows)]
#[test]
fn guards_bom_only_newline_only_and_deleted_file_changes() {
    let fixture = Fixture::new("byte-only-conflicts");
    let path = fixture.directory.join("格式变化 #%25.md");
    let mut errors = Vec::new();
    for change in [
        Some(b"\xef\xbb\xbfbefore\n".as_slice()),
        Some(b"before\r\n".as_slice()),
        None,
    ] {
        fs::write(&path, b"before\n").unwrap();
        let expected = read_markdown_document_impl(path.clone()).unwrap();
        if let Some(bytes) = change {
            fs::write(&path, bytes).unwrap();
        } else {
            fs::remove_file(&path).unwrap();
        }
        let error = save(&path, "local\n", LineEnding::Lf, false, Some(&expected)).unwrap_err();
        assert!(error.contains("Markdown external change conflict:"));
        if let Some(bytes) = change {
            assert_eq!(fs::read(&path).unwrap(), bytes);
        } else {
            assert!(!path.exists());
        }
        assert!(temporary_files(&fixture.directory).is_empty());
        errors.push(error);
    }
    fixture.record(serde_json::json!({"case":"byte-only-conflicts","errors":errors,"allExternalStatesPreserved":true,"temporaryFiles":[]}));
}

#[cfg(windows)]
#[test]
fn raw_mixed_newline_baseline_matches_and_explicit_save_as_overwrite_is_preserved() {
    let fixture = Fixture::new("mixed-and-save-as");
    let path = fixture.directory.join("混合换行.md");
    fs::write(&path, b"\xef\xbb\xbfmixed\r\nline\nlast\r").unwrap();
    let expected = read_markdown_document_impl(path.clone()).unwrap();
    save(&path, "updated\n", LineEnding::Crlf, true, Some(&expected)).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"\xef\xbb\xbfupdated\r\n");
    // A selected Save As destination has no session disk baseline. Keep the
    // existing explicit overwrite policy; do not invent create-only semantics.
    save(&path, "explicit target\n", LineEnding::Lf, false, None).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"explicit target\n");
    assert!(temporary_files(&fixture.directory).is_empty());
    fixture.record(serde_json::json!({"case":"mixed-and-save-as","rawMixedBaselineAccepted":true,"explicitTargetOverwrite":true,"temporaryFiles":[]}));
}
