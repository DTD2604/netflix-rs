use std::fs;
use std::path::PathBuf;

use directories::ProjectDirs;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    pub x: Option<i32>,
    pub y: Option<i32>,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            width: 1280.0,
            height: 820.0,
            x: None,
            y: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct PlaybackSettings {
    pub auto_skip_intro: bool,
    pub auto_skip_recap: bool,
    pub auto_next_episode: bool,
    pub auto_still_watching: bool,
    pub playback_speed: f64,
}

impl Default for PlaybackSettings {
    fn default() -> Self {
        Self {
            auto_skip_intro: true,
            auto_skip_recap: true,
            auto_next_episode: false,
            auto_still_watching: true,
            playback_speed: 1.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SubtitleSettings {
    /// Percentage scale (80..=180)
    pub scale: u32,
    /// Extra vertical offset in px (0..=120)
    pub bottom_offset: u32,
    /// Show frosted dark background behind subtitle text
    pub frosted_bg: bool,
}

impl Default for SubtitleSettings {
    fn default() -> Self {
        Self {
            scale: 100,
            bottom_offset: 0,
            frosted_bg: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct IntegrationSettings {
    pub discord_rpc: bool,
    pub global_hotkeys: bool,
}

impl Default for IntegrationSettings {
    fn default() -> Self {
        Self {
            discord_rpc: true,
            global_hotkeys: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UiSettings {
    /// Theme: "apple_tv" | "sidebar" | "obsidian" | "classic"
    pub theme: String,
    /// Stop background trailer autoplay on browse pages for instant tab switching
    pub disable_preview_autoplay: bool,
    pub clean_ui: bool,
}

impl Default for UiSettings {
    fn default() -> Self {
        Self {
            theme: "sidebar".to_string(),
            disable_preview_autoplay: true,
            clean_ui: true,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct AppConfig {
    pub window: WindowState,
    pub playback: PlaybackSettings,
    pub subtitles: SubtitleSettings,
    pub integrations: IntegrationSettings,
    pub ui: UiSettings,
}

impl AppConfig {
    fn config_path() -> Option<PathBuf> {
        ProjectDirs::from("com", "dowin", "netflix-rs")
            .map(|dirs| dirs.config_dir().join("config.json"))
    }

    pub fn load() -> Self {
        let Some(path) = Self::config_path() else {
            return Self::default();
        };
        match fs::read_to_string(&path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self) {
        let Some(path) = Self::config_path() else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let _ = fs::write(&path, json);
        }
    }
}
