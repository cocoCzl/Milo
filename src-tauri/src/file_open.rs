use serde::Serialize;
use std::sync::Mutex;

#[derive(Clone, Serialize)]
pub struct OpenRequest {
    pub id: u64,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Default)]
pub struct OpenQueue(Mutex<Pending>);

#[derive(Default)]
struct Pending {
    #[cfg(any(target_os = "macos", target_os = "windows", test))]
    next_id: u64,
    requests: Vec<OpenRequest>,
}

impl OpenQueue {
    pub fn pending(&self) -> Vec<OpenRequest> {
        self.0.lock().unwrap().requests.clone()
    }

    pub fn acknowledge(&self, id: u64) {
        self.0.lock().unwrap().requests.retain(|r| r.id != id);
    }

    #[cfg(any(target_os = "macos", target_os = "windows", test))]
    pub fn enqueue(&self, path: String) {
        self.enqueue_request(path, None);
    }

    #[cfg(any(target_os = "windows", test))]
    pub fn enqueue_error(&self, path: String, error: String) {
        self.enqueue_request(path, Some(error));
    }

    #[cfg(any(target_os = "macos", target_os = "windows", test))]
    fn enqueue_request(&self, path: String, error: Option<String>) {
        let mut state = self.0.lock().unwrap();
        if state
            .requests
            .iter()
            .any(|request| request.path == path && request.error == error)
        {
            return;
        }
        state.next_id += 1;
        let id = state.next_id;
        state.requests.push(OpenRequest { id, path, error });
    }

    #[cfg(any(target_os = "windows", test))]
    pub fn has_pending(&self) -> bool {
        !self.0.lock().unwrap().requests.is_empty()
    }
}

// Reads do not remove requests. Registration/recovery can outlive wake-up events.
#[tauri::command]
pub fn pending_markdown_open_requests(queue: tauri::State<'_, OpenQueue>) -> Vec<OpenRequest> {
    queue.pending()
}

#[tauri::command]
pub fn acknowledge_markdown_open_request(queue: tauri::State<'_, OpenQueue>, id: u64) {
    queue.acknowledge(id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_arguments_remain_visible_until_ack_without_removing_other_files() {
        let queue = OpenQueue::default();
        queue.enqueue_error("--unknown".into(), "Unsupported launch option.".into());
        queue.enqueue("中文 a.md".into());
        let requests = queue.pending();
        assert!(queue.has_pending());
        assert!(requests[0].error.is_some());
        queue.acknowledge(requests[0].id);
        queue.acknowledge(requests[0].id);
        assert_eq!(queue.pending()[0].path, "中文 a.md");
        queue.acknowledge(requests[1].id);
        assert!(!queue.has_pending());
    }

    #[test]
    fn retains_early_and_multiple_opens_until_each_is_acknowledged() {
        let queue = OpenQueue::default();
        queue.enqueue("/notes/a.md".into());
        queue.enqueue("/notes/b.md".into());
        queue.enqueue("/notes/a.md".into());
        let snapshot = queue.pending();
        assert_eq!(snapshot.len(), 2);
        assert_eq!(snapshot[0].path, "/notes/a.md");
        assert_eq!(queue.pending().len(), 2);
        queue.acknowledge(snapshot[0].id);
        queue.enqueue("/notes/a.md".into());
        queue.acknowledge(snapshot[0].id);
        let pending = queue.pending();
        assert_eq!(pending.len(), 2);
        assert_eq!(pending[0].path, "/notes/b.md");
        assert_eq!(pending[1].path, "/notes/a.md");
        assert_ne!(pending[1].id, snapshot[0].id);
    }
}
