//! Windows launch admission and FIFO validation. Only this bounded worker
//! touches launch paths; no LaunchGate, close lock or document I/O lane here.
use super::OpenQueue;
use crate::launch_arguments::{split, Argument, LaunchRequest};
use std::{
    collections::{HashSet, VecDeque},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc::{sync_channel, RecvTimeoutError},
        Arc,
    },
    time::{Duration, Instant},
};

const MAX_PENDING: usize = 256;
const MAX_LOOKUPS: usize = 2;
const LOOKUP_LIMIT: Duration = Duration::from_secs(10);
const QUEUE_LIMIT: Duration = Duration::from_secs(30);

struct Batch {
    cwd: Arc<PathBuf>,
    arguments: Vec<Arc<Argument>>,
    deadline: Instant,
}

#[derive(Default)]
pub(super) struct Inbox {
    batches: VecDeque<Batch>,
    // Includes the current batch until each result is transferred to requests.
    pub(super) reserved: usize,
    running: bool,
    active: Arc<AtomicUsize>,
}

impl OpenQueue {
    /// The first registration starts a single drain. Further launches only
    /// append work. One extra slot reports overload even if no UI is ready.
    pub fn register(&self, args: impl IntoIterator<Item = String>, cwd: &Path) -> bool {
        let mut state = self.0.lock().unwrap();
        let used = state.requests.len() + state.validation.reserved;
        if used > MAX_PENDING {
            return false; // An aggregate overload notice is already outstanding.
        }
        let free = MAX_PENDING - used;
        let mut arguments: Vec<_> = split(args).take(free + 1).map(Arc::new).collect();
        if arguments.is_empty() {
            return false;
        }
        if arguments.len() > free {
            // Reject the whole launch, never silently truncate a batch.
            arguments.clear();
        }
        let inbox = &mut state.validation;
        inbox.reserved += arguments.len().max(1);
        inbox.batches.push_back(Batch {
            cwd: Arc::new(cwd.to_owned()),
            arguments,
            deadline: Instant::now() + QUEUE_LIMIT,
        });
        !std::mem::replace(&mut inbox.running, true)
    }

    pub fn drain_validations(&self, mut wake: impl FnMut()) {
        loop {
            let (batch, active) = {
                let mut state = self.0.lock().unwrap();
                let inbox = &mut state.validation;
                let Some(batch) = inbox.batches.pop_front() else {
                    inbox.running = false;
                    return;
                };
                (batch, inbox.active.clone())
            };
            let mut results = Vec::new();
            if batch.arguments.is_empty() {
                results.push(LaunchRequest { path: "Milo".into(), error: Some(
                    "Too many pending opens. Additional launches rejected. Retry the files after reviewing pending requests.".into(),
                )});
            }
            let mut seen = HashSet::new();
            for arg in batch.arguments {
                let deadline = batch.deadline.min(Instant::now() + LOOKUP_LIMIT);
                let outcome = validate(&active, deadline, arg.clone(), batch.cwd.clone());
                results.push(LaunchRequest::from_result(&arg, outcome));
                // Publish a successful prefix immediately. Keep errors and
                // the remainder together so a later wake in this batch can't
                // clear the frontend's error message.
                if results[0].error.is_none() {
                    self.publish(&mut results, &mut seen, &mut wake);
                }
            }
            self.publish(&mut results, &mut seen, &mut wake);
        }
    }

    fn publish(
        &self,
        results: &mut Vec<LaunchRequest>,
        seen: &mut HashSet<(String, Option<String>)>,
        wake: &mut impl FnMut(),
    ) {
        if results.is_empty() {
            return;
        }
        let mut state = self.0.lock().unwrap();
        // has_pending() observes either the reservation or the unacked
        // request. Even an ACK racing this handoff can't expose an empty gap.
        state.validation.reserved -= results.len();
        let before = state.requests.len();
        for request in results.drain(..) {
            if seen.insert((request.path.clone(), request.error.clone())) {
                state.enqueue_request(request.path, request.error);
            }
        }
        let changed = state.requests.len() != before;
        drop(state);
        if changed {
            wake();
        }
    }

    #[cfg(any(test, feature = "instance-test"))]
    pub fn validation_state(&self) -> (usize, usize) {
        let state = self.0.lock().unwrap();
        (
            state.validation.reserved,
            state.validation.active.load(Ordering::Acquire),
        )
    }
}

// Timing out a synchronous OS call doesn't cancel it. Its private sender
// cannot publish to the queue, and it holds its slot until the call returns.
fn validate(
    active: &Arc<AtomicUsize>,
    deadline: Instant,
    arg: Arc<Argument>,
    cwd: Arc<PathBuf>,
) -> Result<String, String> {
    let timed_out = "Launch path validation timed out. Check the location and open it again.";
    if Instant::now() >= deadline {
        return Err(timed_out.into());
    }
    if active.load(Ordering::Acquire) >= MAX_LOOKUPS {
        return Err(
            "Launch path validation is busy. Retry after the blocked locations respond.".into(),
        );
    }
    // Only the single drain increments this count.
    active.fetch_add(1, Ordering::AcqRel);
    struct Slot(Arc<AtomicUsize>);
    impl Drop for Slot {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::AcqRel);
        }
    }
    let slot = Slot(active.clone());
    let (send, receive) = sync_channel(1);
    tauri::async_runtime::spawn_blocking(move || {
        let result = arg.validate(&cwd);
        drop(slot);
        let _ = send.send(result);
    });
    match receive.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        Ok(result) if Instant::now() < deadline => result,
        Err(RecvTimeoutError::Disconnected) => Err("Launch path validation failed.".into()),
        _ => Err(timed_out.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CloseState;

    #[test]
    fn transfers_close_protection_to_each_request_and_keeps_sender_order() {
        let queue = OpenQueue::default();
        let close = CloseState::default();
        let dir = std::env::temp_dir().join(format!("milo-fifo-{}", std::process::id()));
        let names = ["A.md", "C.md", "-D.md"];
        std::fs::create_dir_all(&dir).unwrap();
        for name in names {
            std::fs::write(dir.join(name), "# synthetic").unwrap();
        }
        assert!(!queue.register(["--".into()], &dir));
        assert!(queue.register(
            ["A.md", "missing.md", "C.md", "./A.md"].map(String::from),
            &dir
        ));
        assert!(queue.pending().is_empty());
        assert!(close.open_requests_block_close(&queue));
        let mut paths = Vec::new();
        queue.drain_validations(|| {
            let pending = queue.pending();
            assert!(close.open_requests_block_close(&queue));
            if paths.is_empty() {
                assert_eq!(pending.len(), 1);
                assert!(!queue.register(["--".into(), "-D.md".into()], &dir));
            }
            for request in pending {
                if request.path == "missing.md" {
                    assert!(request.error.is_some());
                } else {
                    assert!(request.error.is_none());
                }
                paths.push(Path::new(&request.path).file_name().unwrap().to_owned());
                queue.acknowledge(request.id);
                queue.acknowledge(request.id);
                assert_eq!(close.open_requests_block_close(&queue), paths.len() < 4);
            }
        });
        assert_eq!(paths, ["A.md", "missing.md", "C.md", "-D.md"]);
        assert_eq!(queue.validation_state(), (0, 0));
        assert!(queue.register(["A.md".into()], &dir));
        queue.drain_validations(|| {});
        assert_eq!(queue.pending()[0].id, 5);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn overload_is_bounded_and_visible_until_acknowledged() {
        let queue = OpenQueue::default();
        let cwd = Path::new(".");
        assert!(queue.register((0..MAX_PENDING).map(|i| format!("--{i}")), cwd));
        for _ in 0..512 {
            assert!(!queue.register(["extra.md".into()], cwd));
        }
        assert_eq!(queue.validation_state(), (MAX_PENDING + 1, 0));
        queue.drain_validations(|| {});
        let pending = queue.pending();
        assert_eq!(pending.len(), MAX_PENDING + 1);
        assert!(pending
            .last()
            .unwrap()
            .error
            .as_ref()
            .unwrap()
            .contains("Too many"));
        for item in pending {
            queue.acknowledge(item.id);
        }
        assert!(!queue.has_pending());
    }

    #[test]
    fn expired_and_saturated_lookups_fail_without_starting_more_io() {
        let queue = OpenQueue::default();
        assert!(queue.register(["expired.md".into()], Path::new(".")));
        queue.0.lock().unwrap().validation.batches[0].deadline = Instant::now();
        assert!(!queue.register(["busy.md".into()], Path::new(".")));
        queue
            .0
            .lock()
            .unwrap()
            .validation
            .active
            .store(MAX_LOOKUPS, Ordering::Release);
        queue.drain_validations(|| {});
        let requests = queue.pending();
        assert!(requests[0].error.as_ref().unwrap().contains("timed out"));
        assert!(requests[1].error.as_ref().unwrap().contains("busy"));
        assert_eq!(queue.validation_state(), (0, MAX_LOOKUPS));
        for item in requests {
            queue.acknowledge(item.id);
        }
        assert!(!queue.has_pending());
    }
}
