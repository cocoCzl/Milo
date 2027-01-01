//! Tauri's set_theme changes NSApplication on macOS. Override only Milo's
//! main NSWindow so menus, other windows and print previews keep inheriting.
use crate::settings::AppearancePreference;
use std::{
    ffi::{c_char, c_void},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Appearance {
    #[default]
    Inherit,
    Aqua,
    DarkAqua,
}

impl From<&AppearancePreference> for Appearance {
    fn from(preference: &AppearancePreference) -> Self {
        match preference {
            AppearancePreference::System => Self::Inherit,
            AppearancePreference::Light | AppearancePreference::Warm => Self::Aqua,
            AppearancePreference::Dark => Self::DarkAqua,
        }
    }
}

#[derive(Default)]
pub struct WindowAppearance(Mutex<Changes>);

#[derive(Default)]
struct Changes {
    ready: bool,
    queued: bool,
    requested: Appearance,
    applied: Appearance,
}

impl Changes {
    // The settings worker can finish before a native window exists.
    fn request(&mut self, appearance: Appearance) -> bool {
        self.requested = appearance;
        self.ready && appearance != self.applied
    }

    fn enqueue(&mut self, appearance: Appearance) -> bool {
        if !self.request(appearance) || self.queued {
            return false;
        }
        self.queued = true;
        true
    }

    // A failed dispatch or missing handle must not consume the preference.
    // Allow the next settings sync to retry, including the same appearance.
    fn unavailable(&mut self) {
        self.ready = true;
        self.queued = false;
    }

    fn next(&mut self) -> Option<Appearance> {
        self.ready = true;
        self.queued = false;
        if self.requested == self.applied {
            return None;
        }
        self.applied = self.requested;
        Some(self.requested)
    }
}

// Called inside the ordered settings lane. Unrelated saves and light/warm
// transitions do not post work to the event loop.
pub fn sync(app: &AppHandle, preference: &AppearancePreference) {
    let state = app.state::<WindowAppearance>();
    let enqueue = state.0.lock().unwrap().enqueue(preference.into());
    if enqueue {
        let handle = app.clone();
        if app
            .run_on_main_thread(move || apply_latest(&handle))
            .is_err()
        {
            state.0.lock().unwrap().unavailable();
        }
    }
}

// Called from setup and subsequent main-thread callbacks. Always consume the
// latest value, even if several changes arrived during a modal operation.
pub fn apply_latest(app: &AppHandle) {
    let state = app.state::<WindowAppearance>();
    let Some(native) = app
        .get_webview_window("main")
        .and_then(|window| window.ns_window().ok())
    else {
        state.0.lock().unwrap().unavailable();
        return;
    };
    let change = state.0.lock().unwrap().next();
    if let Some(appearance) = change {
        // SAFETY: Tauri provides this live NSWindow on the main thread.
        // No borrowed Objective-C pointer escapes this callback.
        unsafe { apply(native, appearance) };
    }
}

type Object = *mut c_void;

#[link(name = "AppKit", kind = "framework")]
extern "C" {
    static NSAppearanceNameAqua: Object;
    static NSAppearanceNameDarkAqua: Object;
}

#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> Object;
    fn sel_registerName(name: *const c_char) -> Object;
    fn objc_msgSend();
}

unsafe fn apply(window: Object, appearance: Appearance) {
    // Public AppKit APIs: +[NSAppearance appearanceNamed:] returns a borrowed
    // object. NSWindow retains it, or resumes inheritance when passed nil.
    let named: unsafe extern "C" fn(Object, Object, Object) -> Object =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let set: unsafe extern "C" fn(Object, Object, Object) =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let value = match appearance {
        Appearance::Inherit => std::ptr::null_mut(),
        fixed => named(
            objc_getClass(c"NSAppearance".as_ptr()),
            sel_registerName(c"appearanceNamed:".as_ptr()),
            if fixed == Appearance::Aqua {
                NSAppearanceNameAqua
            } else {
                NSAppearanceNameDarkAqua
            },
        ),
    };
    set(window, sel_registerName(c"setAppearance:".as_ptr()), value);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_the_stored_preference_not_the_resolved_webview_theme() {
        use AppearancePreference::*;
        assert_eq!(Appearance::from(&Light), Appearance::Aqua);
        assert_eq!(Appearance::from(&Warm), Appearance::Aqua);
        assert_eq!(Appearance::from(&Dark), Appearance::DarkAqua);
        assert_eq!(Appearance::from(&System), Appearance::Inherit);
    }

    #[test]
    fn accepts_settings_before_or_after_window_setup_without_reapplying() {
        let mut early = Changes::default();
        assert!(!early.request(Appearance::Aqua));
        assert_eq!(early.next(), Some(Appearance::Aqua));
        assert!(!early.request(Appearance::from(&AppearancePreference::Warm)));
        assert_eq!(early.next(), None);

        let mut late = Changes::default();
        assert_eq!(late.next(), None);
        assert!(late.request(Appearance::DarkAqua));
        assert_eq!(late.next(), Some(Appearance::DarkAqua));
        assert!(late.request(Appearance::Inherit));
        assert_eq!(late.next(), Some(Appearance::Inherit));
    }

    #[test]
    fn queued_callbacks_only_apply_the_latest_request_once() {
        let mut changes = Changes::default();
        assert_eq!(changes.next(), None);
        assert!(changes.request(Appearance::Aqua));
        assert!(changes.request(Appearance::DarkAqua));
        assert_eq!(changes.next(), Some(Appearance::DarkAqua));
        assert_eq!(changes.next(), None);
        assert!(!changes.request(Appearance::DarkAqua));
    }

    #[test]
    fn retries_after_missing_startup_window_and_failed_dispatch() {
        let mut changes = Changes::default();
        assert!(!changes.enqueue(Appearance::Aqua));
        changes.unavailable();
        assert!(changes.enqueue(Appearance::Aqua));
        changes.unavailable();
        assert_eq!(changes.applied, Appearance::Inherit);
        assert!(changes.enqueue(Appearance::Aqua));
        assert!(!changes.enqueue(Appearance::Aqua));
        assert_eq!(changes.next(), Some(Appearance::Aqua));
        assert!(!changes.enqueue(Appearance::Aqua));
    }

    #[test]
    fn one_pending_callback_consumes_even_a_reverted_preference() {
        let mut changes = Changes::default();
        assert_eq!(changes.next(), None);
        assert!(changes.enqueue(Appearance::Aqua));
        assert!(!changes.enqueue(Appearance::DarkAqua));
        assert!(!changes.enqueue(Appearance::Inherit));
        assert_eq!(changes.next(), None);
        assert!(changes.enqueue(Appearance::DarkAqua));
        assert_eq!(changes.next(), Some(Appearance::DarkAqua));
    }
}
