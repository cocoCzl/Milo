//! Invoke the product worker and implementation, not a stand-in writer.
use super::*;
use crate::save_test_support::{temporary_files, Fixture};

fn save(
    path: &Path,
    markdown: &str,
    line_ending: LineEnding,
    has_bom: bool,
) -> Result<MarkdownDocument, String> {
    let request = MarkdownWriteRequest {
        path: path.to_string_lossy().into_owned(),
        markdown: markdown.into(),
        line_ending,
        has_bom,
    };
    let path = markdown_path(request.path.clone())?;
    tauri::async_runtime::block_on(crate::disk_job::run(
        crate::disk_job::Lane::Documents,
        move || write_markdown_document_impl(path, request),
    ))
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
            for text in [
                "# 中文\r\nfirst\r",
                "# replaced\nlonger text 中文\n",
                "短\n",
                "\n",
                "# final\n",
            ] {
                let saved = save(&path, text, ending, bom).unwrap();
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
    let error = save(&path, "new unsaved text\n", LineEnding::Lf, false).unwrap_err();
    assert_eq!(
        fs::read(&path).unwrap(),
        b"original must remain byte-identical\r\n"
    );
    assert!(fs::metadata(&path).unwrap().permissions().readonly());
    // Evidence first: do not equate a successful error return with cleanup.
    let leftovers = temporary_files(&fixture.directory);
    fixture.record(serde_json::json!({"case":"readonly-target","error":error,"originalIntact":true,"originalReadonly":true,"temporaryFiles":leftovers}));
}

#[cfg(windows)]
#[test]
fn product_save_surfaces_sharing_violation_and_keeps_original_and_cleans_temporary() {
    use std::os::windows::fs::OpenOptionsExt;
    let fixture = Fixture::new("deny-delete-handle");
    let path = fixture.directory.join("被占用 笔记 #%25.md");
    fs::write(&path, b"original before sharing violation\r\n").unwrap();
    // FILE_SHARE_READ | FILE_SHARE_WRITE, deliberately NOT FILE_SHARE_DELETE.
    let blocker = OpenOptions::new()
        .read(true)
        .share_mode(0x1 | 0x2)
        .open(&path)
        .unwrap();
    let error = save(&path, "must not replace\n", LineEnding::Lf, false).unwrap_err();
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
fn characterizes_external_change_between_frontend_preflight_and_product_write() {
    let fixture = Fixture::new("preflight-gap");
    let path = fixture.directory.join("外部 修改 #%25.md");
    fs::write(&path, b"before\r\n").unwrap();
    let preflight = read_markdown_document_impl(path.clone()).unwrap();
    fs::write(&path, b"external edit after frontend preflight\r\n").unwrap();
    // The CURRENT product payload contains no expected disk version. This
    // characterization is evidence of behavior, not a conflict-safety claim.
    save(&path, "local edit\n", LineEnding::Crlf, false).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"local edit\r\n");
    fixture.record(serde_json::json!({"case":"preflight-gap","preflight":preflight.markdown,"externalBytesBeforeWrite":"external edit after frontend preflight\r\n","bytesAfterWrite":fs::read(&path).unwrap(),"externalEditOverwritten":true,"scope":"native filesystem writer after a real preflight read; not GUI"}));
}
