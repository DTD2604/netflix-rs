use global_hotkey::{
    hotkey::{Code, HotKey, Modifiers},
    GlobalHotKeyManager,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HotkeyAction {
    PlayPause,
    MiniPlayer,
    ShowHide,
}

pub struct HotkeyController {
    manager: Option<GlobalHotKeyManager>,
    hk_play_pause: HotKey,
    hk_mini_player: HotKey,
    hk_show_hide: HotKey,
    enabled: bool,
}

impl HotkeyController {
    pub fn new(initial_enabled: bool) -> Self {
        let manager = GlobalHotKeyManager::new().ok();
        let mods = Modifiers::ALT | Modifiers::META;

        let hk_play_pause = HotKey::new(Some(mods), Code::KeyP);
        let hk_mini_player = HotKey::new(Some(mods), Code::KeyM);
        let hk_show_hide = HotKey::new(Some(mods), Code::KeyN);

        let mut controller = Self {
            manager,
            hk_play_pause,
            hk_mini_player,
            hk_show_hide,
            enabled: false,
        };
        controller.set_enabled(initial_enabled);
        controller
    }

    pub fn set_enabled(&mut self, enable: bool) {
        if self.enabled == enable {
            return;
        }
        let Some(ref mgr) = self.manager else {
            return;
        };

        let all = [self.hk_play_pause, self.hk_mini_player, self.hk_show_hide];
        if enable {
            for hk in all {
                let _ = mgr.register(hk);
            }
        } else {
            for hk in all {
                let _ = mgr.unregister(hk);
            }
        }
        self.enabled = enable;
    }

    pub fn match_id(&self, id: u32) -> Option<HotkeyAction> {
        if !self.enabled {
            return None;
        }
        if id == self.hk_play_pause.id() {
            Some(HotkeyAction::PlayPause)
        } else if id == self.hk_mini_player.id() {
            Some(HotkeyAction::MiniPlayer)
        } else if id == self.hk_show_hide.id() {
            Some(HotkeyAction::ShowHide)
        } else {
            None
        }
    }
}
