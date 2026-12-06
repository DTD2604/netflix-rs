mod config;
mod discord;
mod hotkeys;
mod menu;
mod tray;
mod updater;

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use global_hotkey::{GlobalHotKeyEvent, HotKeyState};
use muda::MenuEvent;
use serde::Deserialize;
use tao::{
    dpi::{LogicalSize, PhysicalPosition},
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
#[cfg(target_os = "macos")]
use tao::platform::macos::WindowBuilderExtMacOS;
use wry::WebViewBuilder;

use crate::config::{
    AppConfig, IntegrationSettings, PlaybackSettings, SubtitleSettings, UiSettings, WindowState,
};
use crate::discord::{DiscordController, PresenceUpdate};
use crate::hotkeys::{HotkeyAction, HotkeyController};
use crate::updater::{UpdateStatus, CURRENT_VERSION};

#[cfg(target_os = "macos")]
const USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

#[cfg(not(target_os = "macos"))]
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

const STYLE_CSS: &str = include_str!("style.css");
const INJECT_JS: &str = include_str!("inject.js");

#[derive(Debug)]
enum UserEvent {
    Menu(MenuEvent),
    Hotkey(GlobalHotKeyEvent),
    Ipc(IpcMessage),
    Update { status: UpdateStatus, silent: bool },
    UpdateRelaunchReady,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum IpcMessage {
    DragWindow,
    ToggleMaximize,
    ToggleMiniPlayer,
    CheckUpdates,
    GetUpdateStatus,
    InstallUpdate {
        download_url: String,
        html_url: String,
        latest_version: String,
    },
    OpenExternalUrl {
        url: String,
    },
    SaveSettings {
        playback: PlaybackSettings,
        subtitles: SubtitleSettings,
        integrations: IntegrationSettings,
        ui: UiSettings,
    },
    PresenceUpdate(PresenceUpdate),
}

fn build_init_script(config: &AppConfig) -> String {
    let config_json = serde_json::to_string(config).unwrap_or_else(|_| "{}".to_string());
    let css_json = serde_json::to_string(STYLE_CSS).unwrap_or_else(|_| "\"\"".to_string());
    let ver_json = serde_json::to_string(CURRENT_VERSION).unwrap_or_else(|_| "\"0.0.0\"".to_string());

    format!(
        r#"
window.__NETFLIX_RS_INITIAL_CONFIG__ = {config_json};
window.__NETFLIX_RS_CSS__ = {css_json};
window.__NETFLIX_RS_VERSION__ = {ver_json};
{INJECT_JS}
"#
    )
}

fn main() -> wry::Result<()> {
    let config = Arc::new(Mutex::new(AppConfig::load()));
    let initial_cfg = config.lock().unwrap().clone();

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    // Forward macOS native menu & tray menu events into the tao event loop
    let menu_proxy = proxy.clone();
    MenuEvent::set_event_handler(Some(Arc::new(move |event| {
        let _ = menu_proxy.send_event(UserEvent::Menu(event));
    })));

    // Forward global hotkey events into the tao event loop
    let hk_proxy = proxy.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |event| {
        let _ = hk_proxy.send_event(UserEvent::Hotkey(event));
    }));

    let _menu = menu::build_menu();
    let _tray = tray::build_tray();
    let mut hotkeys = HotkeyController::new(initial_cfg.integrations.global_hotkeys);
    let discord = DiscordController::new(initial_cfg.integrations.discord_rpc);

    let mut builder = WindowBuilder::new()
        .with_title("Netflix")
        .with_inner_size(LogicalSize::new(
            initial_cfg.window.width.clamp(480.0, 3840.0),
            initial_cfg.window.height.clamp(270.0, 2160.0),
        ))
        .with_min_inner_size(LogicalSize::new(400.0, 225.0));

    if let (Some(x), Some(y)) = (initial_cfg.window.x, initial_cfg.window.y) {
        builder = builder.with_position(PhysicalPosition::new(x, y));
    }

    #[cfg(target_os = "macos")]
    {
        builder = builder
            .with_titlebar_transparent(true)
            .with_fullsize_content_view(true)
            .with_title_hidden(true);
    }

    let window = builder
        .build(&event_loop)
        .expect("Không thể tạo cửa sổ Netflix");

    let ipc_proxy = proxy.clone();
    let init_script = build_init_script(&initial_cfg);

    let webview = WebViewBuilder::new()
        .with_url("https://www.netflix.com")
        .with_user_agent(USER_AGENT)
        .with_autoplay(true)
        .with_devtools(true)
        .with_initialization_script(&init_script)
        .with_ipc_handler(move |req| {
            if let Ok(msg) = serde_json::from_str::<IpcMessage>(req.body()) {
                let _ = ipc_proxy.send_event(UserEvent::Ipc(msg));
            }
        })
        .build(&window)?;

    let mut is_mini_player = false;
    let mut is_always_on_top = false;
    let mut saved_normal_state: Option<WindowState> = None;
    let update_busy = Arc::new(AtomicBool::new(false));
    let mut cached_update_status: Option<UpdateStatus> = None;

    // Silent background update check shortly after launch
    {
        let startup_proxy = proxy.clone();
        let startup_busy = Arc::clone(&update_busy);
        std::thread::Builder::new()
            .name("updater-startup".into())
            .spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                if startup_busy
                    .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    let status = updater::check_for_updates();
                    startup_busy.store(false, Ordering::SeqCst);
                    let _ = startup_proxy.send_event(UserEvent::Update {
                        status,
                        silent: true,
                    });
                }
            })
            .ok();
    }

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::NewEvents(StartCause::Init) => {
                println!("netflix-rs v{CURRENT_VERSION} đã sẵn sàng.");
            }
            Event::UserEvent(UserEvent::Hotkey(hk_event)) => {
                if hk_event.state == HotKeyState::Pressed {
                    if let Some(action) = hotkeys.match_id(hk_event.id) {
                        match action {
                            HotkeyAction::PlayPause => {
                                let _ = webview.evaluate_script(
                                    "window.__netflixRsTogglePlayPause && window.__netflixRsTogglePlayPause()",
                                );
                            }
                            HotkeyAction::MiniPlayer => {
                                window.set_visible(true);
                                window.set_focus();
                                toggle_mini_player(
                                    &window,
                                    &webview,
                                    &mut is_mini_player,
                                    &mut is_always_on_top,
                                    &mut saved_normal_state,
                                );
                            }
                            HotkeyAction::ShowHide => {
                                toggle_show_hide(&window);
                            }
                        }
                    }
                }
            }
            Event::UserEvent(UserEvent::Menu(menu_event)) => {
                let id = menu_event.id.as_ref();
                match id {
                    menu::ID_SETTINGS | tray::ID_TRAY_SETTINGS => {
                        window.set_visible(true);
                        window.set_focus();
                        let _ = webview.evaluate_script(
                            "window.__netflixRsToggleSettings && window.__netflixRsToggleSettings()",
                        );
                    }
                    menu::ID_CHECK_UPDATES | tray::ID_TRAY_CHECK_UPDATES => {
                        window.set_visible(true);
                        window.set_focus();
                        let _ = webview.evaluate_script(
                            "window.__netflixRsOpenUpdates && window.__netflixRsOpenUpdates()",
                        );
                        trigger_update_check(&proxy, &webview, &update_busy, false);
                    }
                    menu::ID_HOME => {
                        let _ = webview.load_url("https://www.netflix.com/browse");
                    }
                    menu::ID_NAV_BACK => {
                        let _ = webview.evaluate_script("history.back()");
                    }
                    menu::ID_NAV_FORWARD => {
                        let _ = webview.evaluate_script("history.forward()");
                    }
                    menu::ID_RELOAD => {
                        let _ = webview.evaluate_script("location.reload()");
                    }
                    menu::ID_MINI_PLAYER | tray::ID_TRAY_MINI_PLAYER => {
                        window.set_visible(true);
                        window.set_focus();
                        toggle_mini_player(
                            &window,
                            &webview,
                            &mut is_mini_player,
                            &mut is_always_on_top,
                            &mut saved_normal_state,
                        );
                    }
                    menu::ID_ALWAYS_ON_TOP => {
                        is_always_on_top = !is_always_on_top;
                        window.set_always_on_top(is_always_on_top);
                        let label = if is_always_on_top {
                            "Always on Top: ON"
                        } else {
                            "Always on Top: OFF"
                        };
                        let _ = webview.evaluate_script(&format!(
                            "window.__netflixRsHud && window.__netflixRsHud({:?})",
                            label
                        ));
                    }
                    menu::ID_SPEED_UP => {
                        let _ = webview.evaluate_script(
                            "window.__netflixRsAdjustSpeed && window.__netflixRsAdjustSpeed(0.25)",
                        );
                    }
                    menu::ID_SPEED_DOWN => {
                        let _ = webview.evaluate_script(
                            "window.__netflixRsAdjustSpeed && window.__netflixRsAdjustSpeed(-0.25)",
                        );
                    }
                    menu::ID_SPEED_RESET => {
                        let _ = webview.evaluate_script(
                            "window.__netflixRsSetSpeed && window.__netflixRsSetSpeed(1.0)",
                        );
                    }
                    tray::ID_TRAY_SHOW_HIDE => {
                        toggle_show_hide(&window);
                    }
                    tray::ID_TRAY_PLAY_PAUSE => {
                        let _ = webview.evaluate_script(
                            "window.__netflixRsTogglePlayPause && window.__netflixRsTogglePlayPause()",
                        );
                    }
                    tray::ID_TRAY_QUIT => {
                        if let Ok(cfg) = config.lock() {
                            cfg.save();
                        }
                        *control_flow = ControlFlow::Exit;
                    }
                    _ => {}
                }
            }
            Event::UserEvent(UserEvent::Ipc(msg)) => match msg {
                IpcMessage::DragWindow => {
                    let _ = window.drag_window();
                }
                IpcMessage::ToggleMaximize => {
                    window.set_maximized(!window.is_maximized());
                }
                IpcMessage::ToggleMiniPlayer => {
                    toggle_mini_player(
                        &window,
                        &webview,
                        &mut is_mini_player,
                        &mut is_always_on_top,
                        &mut saved_normal_state,
                    );
                }
                IpcMessage::CheckUpdates => {
                    trigger_update_check(&proxy, &webview, &update_busy, false);
                }
                IpcMessage::GetUpdateStatus => {
                    if let Some(ref status) = cached_update_status {
                        push_update_status(&webview, status, true);
                    }
                }
                IpcMessage::InstallUpdate {
                    download_url,
                    html_url,
                    latest_version,
                } => {
                    if update_busy
                        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                        .is_ok()
                    {
                        push_update_status(
                            &webview,
                            &UpdateStatus::Downloading {
                                latest_version: latest_version.clone(),
                            },
                            false,
                        );
                        let install_proxy = proxy.clone();
                        let busy = Arc::clone(&update_busy);
                        std::thread::Builder::new()
                            .name("updater-install".into())
                            .spawn(move || {
                                let res = updater::download_and_install(&download_url, &html_url);
                                busy.store(false, Ordering::SeqCst);
                                match res {
                                    Ok(()) => {
                                        let _ = install_proxy.send_event(UserEvent::Update {
                                            status: UpdateStatus::Installing { latest_version },
                                            silent: false,
                                        });
                                        let _ = install_proxy
                                            .send_event(UserEvent::UpdateRelaunchReady);
                                    }
                                    Err(message) => {
                                        let _ = install_proxy.send_event(UserEvent::Update {
                                            status: UpdateStatus::Error { message },
                                            silent: false,
                                        });
                                    }
                                }
                            })
                            .ok();
                    }
                }
                IpcMessage::OpenExternalUrl { url } => {
                    updater::open_url_in_browser(&url);
                }
                IpcMessage::SaveSettings {
                    playback,
                    subtitles,
                    integrations,
                    ui,
                } => {
                    discord.set_enabled(integrations.discord_rpc);
                    hotkeys.set_enabled(integrations.global_hotkeys);
                    if let Ok(mut cfg) = config.lock() {
                        cfg.playback = playback;
                        cfg.subtitles = subtitles;
                        cfg.integrations = integrations;
                        cfg.ui = ui;
                        cfg.save();
                    }
                }
                IpcMessage::PresenceUpdate(update) => {
                    discord.update(update);
                }
            },
            Event::UserEvent(UserEvent::Update { status, silent }) => {
                if !silent || matches!(status, UpdateStatus::Available { .. } | UpdateStatus::UpToDate { .. }) {
                    cached_update_status = Some(status.clone());
                }
                if !silent || matches!(status, UpdateStatus::Available { .. }) {
                    push_update_status(&webview, &status, silent);
                }
            }
            Event::UserEvent(UserEvent::UpdateRelaunchReady) => {
                if let Ok(cfg) = config.lock() {
                    cfg.save();
                }
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event, .. } => match event {
                WindowEvent::Resized(size) => {
                    if !is_mini_player && window.fullscreen().is_none() {
                        let scale = window.scale_factor();
                        let logical: LogicalSize<f64> = size.to_logical(scale);
                        if logical.width >= 480.0 && logical.height >= 270.0 {
                            if let Ok(mut cfg) = config.lock() {
                                cfg.window.width = logical.width;
                                cfg.window.height = logical.height;
                            }
                        }
                    }
                }
                WindowEvent::Moved(pos) => {
                    if !is_mini_player && window.fullscreen().is_none() {
                        if let Ok(mut cfg) = config.lock() {
                            cfg.window.x = Some(pos.x);
                            cfg.window.y = Some(pos.y);
                        }
                    }
                }
                WindowEvent::CloseRequested => {
                    if let Ok(cfg) = config.lock() {
                        cfg.save();
                    }
                    *control_flow = ControlFlow::Exit;
                }
                _ => {}
            },
            _ => {}
        }
    });
}

fn toggle_show_hide(window: &tao::window::Window) {
    if window.is_visible() && window.is_focused() {
        window.set_visible(false);
    } else {
        window.set_visible(true);
        window.set_focus();
    }
}

fn toggle_mini_player(
    window: &tao::window::Window,
    webview: &wry::WebView,
    is_mini_player: &mut bool,
    is_always_on_top: &mut bool,
    saved_normal_state: &mut Option<WindowState>,
) {
    if !*is_mini_player {
        let scale = window.scale_factor();
        let size: LogicalSize<f64> = window.inner_size().to_logical(scale);
        let pos = window.outer_position().ok();
        *saved_normal_state = Some(WindowState {
            width: size.width,
            height: size.height,
            x: pos.map(|p| p.x),
            y: pos.map(|p| p.y),
        });

        if window.fullscreen().is_some() {
            window.set_fullscreen(None);
        }
        window.set_inner_size(LogicalSize::new(480.0, 270.0));
        window.set_always_on_top(true);
        *is_mini_player = true;
        *is_always_on_top = true;

        let _ = webview.evaluate_script(
            "window.__netflixRsSetMiniPlayer && window.__netflixRsSetMiniPlayer(true)",
        );
    } else {
        window.set_always_on_top(false);
        if let Some(prev) = saved_normal_state.take() {
            window.set_inner_size(LogicalSize::new(prev.width, prev.height));
            if let (Some(x), Some(y)) = (prev.x, prev.y) {
                window.set_outer_position(PhysicalPosition::new(x, y));
            }
        } else {
            window.set_inner_size(LogicalSize::new(1280.0, 820.0));
        }
        *is_mini_player = false;
        *is_always_on_top = false;

        let _ = webview.evaluate_script(
            "window.__netflixRsSetMiniPlayer && window.__netflixRsSetMiniPlayer(false)",
        );
    }
}

fn push_update_status(webview: &wry::WebView, status: &UpdateStatus, silent: bool) {
    if let Ok(json) = serde_json::to_string(status) {
        let _ = webview.evaluate_script(&format!(
            "window.__netflixRsOnUpdateStatus && window.__netflixRsOnUpdateStatus({json}, {silent})"
        ));
    }
}

fn trigger_update_check(
    proxy: &tao::event_loop::EventLoopProxy<UserEvent>,
    webview: &wry::WebView,
    busy: &Arc<AtomicBool>,
    silent: bool,
) {
    if busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    if !silent {
        push_update_status(webview, &UpdateStatus::Checking, false);
    }

    let check_proxy = proxy.clone();
    let check_busy = Arc::clone(busy);
    std::thread::Builder::new()
        .name("updater-check".into())
        .spawn(move || {
            let status = updater::check_for_updates();
            check_busy.store(false, Ordering::SeqCst);
            let _ = check_proxy.send_event(UserEvent::Update { status, silent });
        })
        .ok();
}
