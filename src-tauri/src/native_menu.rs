use std::sync::Mutex;
use tauri::{
    menu::{MenuBuilder, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, SubmenuBuilder},
    AppHandle, Manager,
};

pub struct NativeMenuLocale(Mutex<String>);
impl Default for NativeMenuLocale {
    fn default() -> Self {
        Self(Mutex::new("en".into()))
    }
}

pub fn install(app: &AppHandle, locale: &str) -> tauri::Result<()> {
    let tr = |en, zh| if locale == "zh-CN" { zh } else { en };
    let file = SubmenuBuilder::new(app, tr("File", "文件"))
        .item(&menu_item(
            app,
            "new-document",
            tr("New Document", "新建文档"),
            "CmdOrCtrl+N",
        )?)
        .item(&menu_item(
            app,
            "open-document",
            tr("Open…", "打开…"),
            "CmdOrCtrl+O",
        )?)
        .item(&menu_item(
            app,
            "quick-open",
            tr("Quick Open…", "快速打开…"),
            "CmdOrCtrl+P",
        )?)
        .item(&menu_item(
            app,
            "save-document",
            tr("Save", "保存"),
            "CmdOrCtrl+S",
        )?)
        .item(&menu_item(
            app,
            "save-as",
            tr("Save As…", "另存为…"),
            "CmdOrCtrl+Shift+S",
        )?)
        .item(&PredefinedMenuItem::close_window(
            app,
            Some(tr("Close Window", "关闭窗口")),
        )?)
        .separator()
        .item(&menu_item(
            app,
            "open-folder",
            tr("Open Folder…", "打开文件夹…"),
            "CmdOrCtrl+Shift+O",
        )?)
        .build()?;
    let edit = SubmenuBuilder::new(app, tr("Edit", "编辑"))
        .item(&menu_item(
            app,
            "find-document",
            tr("Find in Document…", "文内查找…"),
            "CmdOrCtrl+F",
        )?)
        .separator()
        .item(&PredefinedMenuItem::undo(app, Some(tr("Undo", "撤销")))?)
        .item(&PredefinedMenuItem::redo(app, Some(tr("Redo", "重做")))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some(tr("Cut", "剪切")))?)
        .item(&PredefinedMenuItem::copy(app, Some(tr("Copy", "复制")))?)
        .item(&PredefinedMenuItem::paste(app, Some(tr("Paste", "粘贴")))?)
        .item(&PredefinedMenuItem::select_all(
            app,
            Some(tr("Select All", "全选")),
        )?)
        .build()?;
    let view = SubmenuBuilder::new(app, tr("View", "视图"))
        .item(&menu_item(
            app,
            "toggle-sidebar",
            tr("Toggle Sidebar", "切换文件侧栏"),
            "CmdOrCtrl+\\",
        )?)
        .item(&menu_item(
            app,
            "toggle-focus-mode",
            tr("Focus Mode", "专注模式"),
            "CmdOrCtrl+Shift+F",
        )?)
        .separator()
        .item(&menu_item(
            app,
            "zoom-in",
            tr("Zoom In", "放大"),
            "CmdOrCtrl++",
        )?)
        .item(&menu_item(
            app,
            "zoom-out",
            tr("Zoom Out", "缩小"),
            "CmdOrCtrl+-",
        )?)
        .item(&menu_item(
            app,
            "zoom-reset",
            tr("Actual Size", "实际大小"),
            "CmdOrCtrl+0",
        )?)
        .build()?;
    let format = SubmenuBuilder::new(app, tr("Format", "格式"))
        .item(&menu_item(
            app,
            "format-bold",
            tr("Bold", "粗体"),
            "CmdOrCtrl+B",
        )?)
        .item(&menu_item(
            app,
            "format-italic",
            tr("Italic", "斜体"),
            "CmdOrCtrl+I",
        )?)
        .build()?;
    let help = SubmenuBuilder::new(app, tr("Help", "帮助"))
        .item(&PredefinedMenuItem::about(
            app,
            Some(tr("About Milo", "关于 Milo")),
            None,
        )?)
        .build()?;
    // muda's Windows predefined Quit posts WM_QUIT directly, bypassing Tauri's
    // cancellable ExitRequested and Milo's frontend unsaved-content protection.
    #[cfg(target_os = "windows")]
    let quit =
        MenuItemBuilder::with_id("milo-request-quit", tr("Quit Milo", "退出 Milo")).build(app)?;
    #[cfg(not(target_os = "windows"))]
    let quit = PredefinedMenuItem::quit(app, Some(tr("Quit Milo", "退出 Milo")))?;
    let application = SubmenuBuilder::new(app, "Milo")
        .item(&PredefinedMenuItem::about(
            app,
            Some(tr("About Milo", "关于 Milo")),
            None,
        )?)
        .separator()
        .item(&quit)
        .build()?;
    let menu = MenuBuilder::new(app)
        .item(&application)
        .item(&file)
        .item(&edit)
        .item(&view)
        .item(&format)
        .item(&help)
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

#[tauri::command]
pub fn update_native_menu(
    app: AppHandle,
    locale: String,
    can_format: bool,
    can_find: bool,
) -> Result<(), String> {
    if locale != "en" && locale != "zh-CN" {
        return Err("Unsupported menu locale".into());
    }
    let state = app.state::<NativeMenuLocale>();
    let mut previous = state.0.lock().map_err(|e| e.to_string())?;
    if *previous != locale {
        install(&app, &locale).map_err(|e| e.to_string())?;
        *previous = locale;
    }
    if let Some(menu) = app.menu() {
        update_editor_items(
            menu.items().map_err(|e| e.to_string())?,
            can_format,
            can_find,
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Menu::get only searches direct children. Formatting and Find live inside
// submenus; traverse those rather than silently leaving their defaults enabled.
fn update_editor_items<R: tauri::Runtime>(
    items: Vec<MenuItemKind<R>>,
    can_format: bool,
    can_find: bool,
) -> tauri::Result<()> {
    for item in items {
        match item {
            MenuItemKind::MenuItem(item) => {
                let enabled = match item.id().0.as_str() {
                    "format-bold" | "format-italic" => Some(can_format),
                    "find-document" => Some(can_find),
                    _ => None,
                };
                if let Some(enabled) = enabled {
                    item.set_enabled(enabled)?;
                }
            }
            MenuItemKind::Submenu(submenu) => {
                update_editor_items(submenu.items()?, can_format, can_find)?
            }
            _ => {}
        }
    }
    Ok(())
}

fn menu_item<R: tauri::Runtime, M: Manager<R>>(
    app: &M,
    id: &str,
    text: &str,
    accelerator: &str,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    MenuItemBuilder::with_id(id, text)
        .accelerator(accelerator)
        .build(app)
}
