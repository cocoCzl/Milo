//! Route Save/Quit/Find before WKWebView's text input context sees the command key.
//! Forward every other event to Tao's original sendEvent: implementation.
use std::{
    ffi::{c_char, c_void},
    sync::OnceLock,
};
use tauri::{AppHandle, Emitter, Manager};

type SendEvent = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void);
static ORIGINAL: OnceLock<SendEvent> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();
static MAIN_WINDOW: OnceLock<usize> = OnceLock::new();

const COMMAND: usize = 1 << 20;
const OTHER_MODIFIERS: usize = (1 << 17) | (1 << 18) | (1 << 19);

fn command(character: u16, modifiers: usize) -> Option<&'static str> {
    if modifiers & COMMAND == 0 || modifiers & OTHER_MODIFIERS != 0 {
        return None;
    }
    match character {
        0x73 | 0x53 => Some("save-document"),
        0x71 | 0x51 => Some("quit"),
        0x66 | 0x46 => Some("find-document"),
        _ => None,
    }
}

#[link(name = "objc")]
extern "C" {
    fn objc_getClass(name: *const c_char) -> *mut c_void;
    fn object_getClass(object: *mut c_void) -> *mut c_void;
    fn sel_registerName(name: *const c_char) -> *mut c_void;
    fn objc_msgSend();
    fn class_getInstanceMethod(class: *mut c_void, selector: *mut c_void) -> *mut c_void;
    fn method_getImplementation(method: *mut c_void) -> SendEvent;
    fn method_getTypeEncoding(method: *mut c_void) -> *const c_char;
    fn class_replaceMethod(
        class: *mut c_void,
        selector: *mut c_void,
        implementation: SendEvent,
        types: *const c_char,
    ) -> *mut c_void;
}

#[cfg(feature = "diagnostics")]
unsafe fn key_trace_fields(event: *mut c_void) -> serde_json::Value {
    let number: unsafe extern "C" fn(*mut c_void, *mut c_void) -> usize =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let key_code: unsafe extern "C" fn(*mut c_void, *mut c_void) -> u16 =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let flags = number(event, sel_registerName(c"modifierFlags".as_ptr()));
    let code = key_code(event, sel_registerName(c"keyCode".as_ptr()));
    let named_key = if flags & COMMAND != 0 {
        match code {
            6 if flags & (1 << 17) != 0 => "redo",
            6 => "undo",
            1 => "save",
            12 => "quit",
            3 => "find",
            _ => "other-command",
        }
    } else if code == 53 {
        "escape"
    } else {
        "other"
    };
    // eventNumber is mouse-only and throws for keyboard events. Correlation
    // uses open_profile's existing sequence and timestamps, never that getter.
    serde_json::json!({
        "type": number(event, sel_registerName(c"type".as_ptr())),
        "flags": flags,
        "namedKey": named_key,
    })
}

unsafe extern "C" fn send_event(
    application: *mut c_void,
    selector: *mut c_void,
    event: *mut c_void,
) {
    // Cocoa invokes this on its main thread. These selectors/signatures are
    // public AppKit APIs; object pointers are borrowed only for this dispatch.
    let object: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let number: unsafe extern "C" fn(*mut c_void, *mut c_void) -> usize =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let boolean: unsafe extern "C" fn(*mut c_void, *mut c_void) -> bool =
        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
    let sel = |name: &std::ffi::CStr| sel_registerName(name.as_ptr());
    #[cfg(feature = "diagnostics")]
    if [10, 11, 12].contains(&number(event, sel(c"type"))) {
        let window = object(application, sel(c"keyWindow"));
        if !window.is_null() && MAIN_WINDOW.get() == Some(&(window as usize)) {
            let responder = object(window, sel(c"firstResponder"));
            let responds: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> bool =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            let supports_marked = !responder.is_null()
                && responds(
                    responder,
                    sel(c"respondsToSelector:"),
                    sel(c"hasMarkedText"),
                );
            let mut fields = key_trace_fields(event);
            fields["markedSupported"] = supports_marked.into();
            fields["marked"] =
                (supports_marked && boolean(responder, sel(c"hasMarkedText"))).into();
            crate::open_profile::input_event("appkit:key-dispatch", fields);
        }
    }
    if number(event, sel(c"type")) == 10 {
        let flags = number(event, sel(c"modifierFlags"));
        if flags & COMMAND != 0 && flags & OTHER_MODIFIERS == 0 {
            let window = object(event, sel(c"window"));
            // File/save panels keep their own native shortcuts. Do not route
            // commands from another window, a sheet, or a background app.
            if !window.is_null()
                && MAIN_WINDOW.get() == Some(&(window as usize))
                && object(application, sel(c"keyWindow")) == window
                && object(window, sel(c"attachedSheet")).is_null()
            {
                let characters = object(event, sel(c"charactersIgnoringModifiers"));
                if !characters.is_null() && number(characters, sel(c"length")) == 1 {
                    let character: unsafe extern "C" fn(*mut c_void, *mut c_void, usize) -> u16 =
                        std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
                    if let Some(command) =
                        command(character(characters, sel(c"characterAtIndex:"), 0), flags)
                    {
                        if !boolean(event, sel(c"isARepeat")) {
                            if let Some(app) = APP.get() {
                                if command == "quit" {
                                    crate::request_close(app, "quit", "appkit-command");
                                } else {
                                    let _ = app.emit("milo://command", command);
                                }
                            }
                        }
                        // Consumed once, even when frontend Find is blocked by
                        // composition. A disabled menu accelerator must not
                        // fall through as literal s/q/f into the IME.
                        return;
                    }
                }
            }
        }
    }
    if let Some(original) = ORIGINAL.get() {
        original(application, selector, event);
    }
}

pub fn install(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("Main window unavailable for native commands.")?;
    let window = window.ns_window().map_err(|error| error.to_string())?;
    APP.set(app.clone())
        .map_err(|_| "Native commands already installed.")?;
    MAIN_WINDOW
        .set(window as usize)
        .map_err(|_| "Native command window already installed.")?;
    // setup is on the main thread. Replace only the concrete application
    // class's implementation, preserving Tao's Cmd-keyup handling in ORIGINAL.
    unsafe {
        let object: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
        let application = object(
            objc_getClass(c"NSApplication".as_ptr()),
            sel_registerName(c"sharedApplication".as_ptr()),
        );
        let class = object_getClass(application);
        let selector = sel_registerName(c"sendEvent:".as_ptr());
        let method = class_getInstanceMethod(class, selector);
        if method.is_null() {
            return Err("Cocoa sendEvent: unavailable.".into());
        }
        ORIGINAL
            .set(method_getImplementation(method))
            .map_err(|_| "Original event dispatcher already installed.")?;
        class_replaceMethod(class, selector, send_event, method_getTypeEncoding(method));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn consumes_find_command_before_the_text_input_context() {
        assert_eq!(command('f' as u16, COMMAND), Some("find-document"));
        assert_eq!(
            command('F' as u16, COMMAND | (1 << 16)),
            Some("find-document")
        );
        assert_eq!(command('f' as u16, 0), None);
        for modifier in [1 << 17, 1 << 18, 1 << 19] {
            assert_eq!(command('f' as u16, COMMAND | modifier), None);
        }
    }

    #[cfg(feature = "diagnostics")]
    #[test]
    fn keyboard_diagnostics_read_real_appkit_events_without_mouse_properties() {
        // API regression only: create event objects, never post or dispatch
        // them to an application. This does not count as native user input.
        #[repr(C)]
        struct Point {
            x: f64,
            y: f64,
        }
        unsafe {
            let object: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            let string: unsafe extern "C" fn(
                *mut c_void,
                *mut c_void,
                *const c_char,
            ) -> *mut c_void = std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            let make_event: unsafe extern "C" fn(
                *mut c_void,
                *mut c_void,
                usize,
                Point,
                usize,
                f64,
                isize,
                *mut c_void,
                *mut c_void,
                *mut c_void,
                bool,
                u16,
            ) -> *mut c_void = std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            let pool = object(
                objc_getClass(c"NSAutoreleasePool".as_ptr()),
                sel_registerName(c"new".as_ptr()),
            );
            let text = string(
                objc_getClass(c"NSString".as_ptr()),
                sel_registerName(c"stringWithUTF8String:".as_ptr()),
                c"z".as_ptr(),
            );
            for kind in [10, 11, 12] {
                for (code, flags, expected) in [
                    (6, COMMAND, "undo"),
                    (6, COMMAND | (1 << 17), "redo"),
                    (3, COMMAND, "find"),
                    (1, COMMAND, "save"),
                    (12, COMMAND, "quit"),
                    (53, 0, "escape"),
                ] {
                    let event = make_event(
                        objc_getClass(c"NSEvent".as_ptr()),
                        sel_registerName(c"keyEventWithType:location:modifierFlags:timestamp:windowNumber:context:characters:charactersIgnoringModifiers:isARepeat:keyCode:".as_ptr()),
                        kind, Point { x: 0.0, y: 0.0 }, flags, 1.0, 0,
                        std::ptr::null_mut(), text, text, false, code,
                    );
                    assert!(!event.is_null());
                    let fields = key_trace_fields(event);
                    assert_eq!(fields["type"], kind);
                    assert_eq!(fields["flags"], flags);
                    assert_eq!(fields["namedKey"], expected);
                }
            }
            let drain: unsafe extern "C" fn(*mut c_void, *mut c_void) =
                std::mem::transmute(objc_msgSend as unsafe extern "C" fn());
            drain(pool, sel_registerName(c"drain".as_ptr()));
        }
    }

    #[test]
    fn routes_save_and_quit_with_command_without_intercepting_plain_text() {
        assert_eq!(command('s' as u16, COMMAND), Some("save-document"));
        assert_eq!(command('q' as u16, COMMAND), Some("quit"));
        assert_eq!(
            command('S' as u16, COMMAND | (1 << 16)),
            Some("save-document")
        );
        for modifier in [1 << 17, 1 << 18, 1 << 19] {
            assert_eq!(command('s' as u16, COMMAND | modifier), None);
            assert_eq!(command('q' as u16, COMMAND | modifier), None);
        }
        for character in ['s', 'q', 'z', 'v', '中'] {
            assert_eq!(command(character as u16, 0), None);
        }
        assert_eq!(command('z' as u16, COMMAND), None);
        assert_eq!(command('v' as u16, COMMAND), None);
    }
}
