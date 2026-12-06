use tray_icon::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    Icon, TrayIcon, TrayIconBuilder,
};

pub const ID_TRAY_SHOW_HIDE: &str = "tray_show_hide";
pub const ID_TRAY_PLAY_PAUSE: &str = "tray_play_pause";
pub const ID_TRAY_MINI_PLAYER: &str = "tray_mini_player";
pub const ID_TRAY_SETTINGS: &str = "tray_settings";
pub const ID_TRAY_CHECK_UPDATES: &str = "tray_check_updates";
pub const ID_TRAY_QUIT: &str = "tray_quit";

/// Generates a crisp 32x32 monochrome "N" template icon for the macOS Menu Bar.
fn build_template_icon() -> Option<Icon> {
    let size: usize = 32;
    let mut rgba = vec![0u8; size * size * 4];

    // Draw a bold geometric "N" centered in 32x32 (margins: x in 7..25, y in 5..27)
    let left_x0 = 7.0f32;
    let left_x1 = 11.5f32;
    let right_x0 = 20.5f32;
    let right_x1 = 25.0f32;
    let top_y = 5.0f32;
    let bot_y = 27.0f32;

    for y in 0..size {
        for x in 0..size {
            let fx = x as f32 + 0.5;
            let fy = y as f32 + 0.5;

            if fy < top_y || fy > bot_y {
                continue;
            }

            // Left vertical bar
            let in_left = fx >= left_x0 && fx <= left_x1;
            // Right vertical bar
            let in_right = fx >= right_x0 && fx <= right_x1;
            // Diagonal ribbon from (left_x0..left_x1, top_y) to (right_x0..right_x1, bot_y)
            let t = (fy - top_y) / (bot_y - top_y);
            let diag_left = left_x0 + t * (right_x0 - left_x0);
            let diag_right = left_x1 + t * (right_x1 - left_x1);
            let in_diag = fx >= diag_left && fx <= diag_right;

            if in_left || in_right || in_diag {
                let idx = (y * size + x) * 4;
                rgba[idx] = 255;
                rgba[idx + 1] = 255;
                rgba[idx + 2] = 255;
                rgba[idx + 3] = 255;
            }
        }
    }

    Icon::from_rgba(rgba, size as u32, size as u32).ok()
}

pub fn build_tray() -> Option<TrayIcon> {
    let menu = Menu::new();
    let _ = menu.append_items(&[
        &MenuItem::with_id(ID_TRAY_SHOW_HIDE, "Hiện / Ẩn Netflix  (⌥⌘N)", true, None),
        &MenuItem::with_id(ID_TRAY_PLAY_PAUSE, "Phát / Tạm dừng  (⌥⌘P)", true, None),
        &MenuItem::with_id(ID_TRAY_MINI_PLAYER, "Mini Player  (⌥⌘M)", true, None),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id(ID_TRAY_SETTINGS, "Cài đặt...  (⌘,)", true, None),
        &MenuItem::with_id(ID_TRAY_CHECK_UPDATES, "Kiểm tra cập nhật...", true, None),
        &PredefinedMenuItem::separator(),
        &MenuItem::with_id(ID_TRAY_QUIT, "Thoát Netflix", true, None),
    ]);

    let icon = build_template_icon()?;

    TrayIconBuilder::new()
        .with_menu(Box::new(menu))
        .with_tooltip("Netflix")
        .with_icon_templated(icon)
        .build()
        .ok()
}
