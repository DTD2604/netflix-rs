use muda::{
    accelerator::{Accelerator, Code, Modifiers},
    Menu, MenuItem, PredefinedMenuItem, Submenu,
};

pub const ID_SETTINGS: &str = "settings";
pub const ID_CHECK_UPDATES: &str = "check_updates";
pub const ID_NAV_BACK: &str = "nav_back";
pub const ID_NAV_FORWARD: &str = "nav_forward";
pub const ID_RELOAD: &str = "reload";
pub const ID_HOME: &str = "home";
pub const ID_MINI_PLAYER: &str = "mini_player";
pub const ID_ALWAYS_ON_TOP: &str = "always_on_top";
pub const ID_SPEED_UP: &str = "speed_up";
pub const ID_SPEED_DOWN: &str = "speed_down";
pub const ID_SPEED_RESET: &str = "speed_reset";

pub fn build_menu() -> Menu {
    let menu = Menu::new();

    // App Menu (macOS)
    let app_menu = Submenu::new("Netflix", true);
    let _ = app_menu.append_items(&[
        &PredefinedMenuItem::about(Some("About Netflix"), None),
        &MenuItem::with_id(ID_CHECK_UPDATES, "Check for Updates...", true, None),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id(
            ID_SETTINGS,
            "Settings...",
            true,
            Some(Accelerator::new(Modifiers::META, Code::Comma)),
        ),
        &PredefinedMenuItem::separator(),
        &PredefinedMenuItem::hide(Some("Hide Netflix")),
        &PredefinedMenuItem::hide_others(Some("Hide Others")),
        &PredefinedMenuItem::show_all(Some("Show All")),
        &PredefinedMenuItem::separator(),
        &PredefinedMenuItem::quit(Some("Quit Netflix")),
    ]);

    // Edit Menu (enables Cmd+C, Cmd+V, Cmd+X, Cmd+A, Cmd+Z in WKWebView)
    let edit_menu = Submenu::new("Edit", true);
    let _ = edit_menu.append_items(&[
        &PredefinedMenuItem::undo(None),
        &PredefinedMenuItem::redo(None),
        &PredefinedMenuItem::separator(),
        &PredefinedMenuItem::cut(None),
        &PredefinedMenuItem::copy(None),
        &PredefinedMenuItem::paste(None),
        &PredefinedMenuItem::select_all(None),
    ]);

    // View Menu
    let view_menu = Submenu::new("View", true);
    let _ = view_menu.append_items(&[
        &MenuItem::with_id(
            ID_HOME,
            "Home",
            true,
            Some(Accelerator::new(
                Modifiers::META | Modifiers::SHIFT,
                Code::KeyH,
            )),
        ),
        &MenuItem::with_id(
            ID_NAV_BACK,
            "Back",
            true,
            Some(Accelerator::new(Modifiers::META, Code::BracketLeft)),
        ),
        &MenuItem::with_id(
            ID_NAV_FORWARD,
            "Forward",
            true,
            Some(Accelerator::new(Modifiers::META, Code::BracketRight)),
        ),
        &MenuItem::with_id(
            ID_RELOAD,
            "Reload",
            true,
            Some(Accelerator::new(Modifiers::META, Code::KeyR)),
        ),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id(
            ID_MINI_PLAYER,
            "Mini Player (Always on Top)",
            true,
            Some(Accelerator::new(
                Modifiers::META | Modifiers::SHIFT,
                Code::KeyM,
            )),
        ),
        &MenuItem::with_id(
            ID_ALWAYS_ON_TOP,
            "Toggle Always on Top",
            true,
            Some(Accelerator::new(
                Modifiers::META | Modifiers::SHIFT,
                Code::KeyT,
            )),
        ),
        &PredefinedMenuItem::separator(),
        &PredefinedMenuItem::fullscreen(Some("Toggle Full Screen")),
    ]);

    // Playback Menu
    let playback_menu = Submenu::new("Playback", true);
    let _ = playback_menu.append_items(&[
        &MenuItem::with_id(ID_SPEED_UP, "Speed Up (+0.25x)  [ ] ]", true, None),
        &MenuItem::with_id(ID_SPEED_DOWN, "Slow Down (-0.25x)  [ [ ]", true, None),
        &MenuItem::with_id(ID_SPEED_RESET, "Normal Speed (1.0x)", true, None),
    ]);

    // Window Menu
    let window_menu = Submenu::new("Window", true);
    let _ = window_menu.append_items(&[
        &PredefinedMenuItem::minimize(None),
        &PredefinedMenuItem::close_window(Some("Close Window")),
    ]);

    let _ = menu.append_items(&[&app_menu, &edit_menu, &view_menu, &playback_menu, &window_menu]);

    #[cfg(target_os = "macos")]
    menu.init_for_nsapp();

    menu
}
