# Review handoff: 0.3.6 development snapshot

This review starts at `12360d2cddedfa4cdf9eebe731c9fe1f355e7380`. The changes remain uncommitted. No version, dependency, release tag or publication has been changed. Memory experiments are stopped; there is no scheduled continuation.

## Correctness changes

- Saving tracks logical Markdown and decoded disk text separately. CRLF encoding cannot create a false conflict on the next save. Preflight and watcher echoes also check BOM and line-ending metadata. Safe Save V2, recovery and real external-conflict detection remain in place.
- Asynchronous binary-image insertion validates the originating editor, document, mode, path generation, content and selection. Leaving that context cancels insertion; the first explicit save requested by a paste into an unsaved document can still complete. Written assets follow the existing orphan policy.
- Converting a quoted block uses one mapped transaction and one undo step, including blocks already of the requested type and mixed selections. Selection inspection does not apply speculative plugin states.
- Find owns one case-sensitive state. Closing or changing tabs clears the query and preserves the case preference. Native formatting uses the guarded model command path; native Find respects pending composition.
- Code-block controls are noneditable chrome, preventing native caret navigation from changing ignored DOM instead of the document model.

## Performance and interaction changes

Unvisited restored tabs defer content reads, safety inspection and watching until activation. Visited editors retain their histories and plugin state. App-to-panel navigation callbacks are stable. Code highlighting falls back to plain code above 16,384 UTF-16 units per block or 1,000 per line, then resumes within both limits. No serializer semantics, publication boundaries or worker model were changed.

Pure-file sibling listings above 400 loaded rows are windowed with keyboard navigation and focused-row retention; pagination, snapshots, cache budgets and retry remain intact. Mixed directory trees retain their original layout. Narrow windows use a file drawer. Native labels follow the interface locale, and tab styling uses shared theme rules. There is no new persistent formatting toolbar.

Measured benefits are scenario-specific:

| Measurement                                                                                    | Before                         | After                         | Limit                                          |
| ---------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------- | ---------------------------------------------- |
| Ordinary native Release: long single code line, key dispatch to AX confirmation, three actions | 3051 / 3065 / 3051 ms          | 435 / 417 / 451 ms            | Includes automation and accessibility overhead |
| Development profiler: one edit/publication with five visited panels                            | 10 panel updates, 8 background | 2 panel updates, 0 background | Counts, not CPU time                           |
| Browser diagnostic: 10,000 loaded flat files                                                   | 80,039 DOM elements            | 328 DOM elements              | Mocked IPC; not native filesystem latency      |

Structured 1 MB native input-to-disk notification timings did not show a clear improvement. They include publication, IPC and save/notification costs and do not isolate serialization. Unvisited-tab startup savings do not establish memory benefits after visiting and editing every tab.

## Acceptance limits

The ordinary native memory matrix completed 18 of 72 planned runs. Values vary substantially; stable memory improvement after actual access/editing is unconfirmed. The extra-AX comparison did not show a reproducible clear influence; AX has not been excluded. The image-reference/idle comparison did not complete a valid pair because of measurement-driver failures. These small comparisons visited only one editor and cannot replace all-tab access/edit acceptance. A valid historical main-process reading of 216.38 MiB remains a separate investigation item.

Auxiliary diagnostic-browser destruction counters and natural finalization callbacks are not ordinary Release memory results or proof that native objects are unretained. WebKit allocation categories alone cannot distinguish JS retention from caches. No forced GC, WebView restart or history disposal was used to claim a benefit. There is no general 200 MB acceptance or same-machine Typora comparison.

Human Pinyin exit-save and historical replace/undo failures still lack confirmed root causes and targeted native acceptance. Intel, older supported macOS versions, VoiceOver speech and all binary-image/IME timing combinations remain insufficiently covered. See [Known issues](KNOWN_ISSUES.md).

Targeted human acceptance subsequently found that pressing Cmd+F during unconfirmed Pinyin in Edit appended `f` to the candidate without opening Find. The native pre-WKWebView command route now also consumes Cmd+F before dispatching to the existing guarded Find handler. Human retesting of the corrected build passed the Simplified Pinyin `zhongwen` path in both Edit and Source: candidates and caret remain, no extra `f` or Find bar appears during composition, and confirming “中文” with Space restores normal focused Find on Cmd+F. This is acceptance for the reported path on the current machine, not all input methods or platforms, and does not resolve the separate exit-save or historical replace/undo failures. Previously confirmed Chinese also survived native save, tab close and exact-file reopen; that reopen preceded the last Source composition and is not an additional reopen of that final input.

## Verification and delivery

Regression tests cover CRLF/BOM, external changes and echoes; delayed images and first save; quote conversion and undo/redo; case-sensitive search; highlight budgets and recovery; drawer and virtual-list focus. CI runs the audit interaction regression in Chromium and WebKit. Diagnostics require explicit frontend flags or Rust features and are not enabled by the normal release configuration. Standalone samplers are not imported by the app.

The external review bundle supplies the final file hashes, check results, a patch against the starting HEAD and suggested buildable commit groups. Raw sampling data, logs, temporary applications and personal files are kept outside the repository and are not bundled with that patch. No publication is authorized by this handoff.
