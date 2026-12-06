use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use discord_rich_presence::{
    activity::{Activity, ActivityType, Assets, Timestamps},
    DiscordIpc, DiscordIpcClient,
};
use serde::Deserialize;

/// Public Discord Application ID registered as "Netflix".
const DISCORD_APP_ID: &str = "926541425682829352";

#[derive(Debug, Clone, Deserialize)]
pub struct PresenceUpdate {
    pub title: String,
    pub subtitle: Option<String>,
    pub playing: bool,
    pub remaining_secs: Option<u64>,
}

enum DiscordCommand {
    SetEnabled(bool),
    Update(PresenceUpdate),
}

pub struct DiscordController {
    tx: Sender<DiscordCommand>,
}

impl DiscordController {
    pub fn new(initial_enabled: bool) -> Self {
        let (tx, rx) = mpsc::channel::<DiscordCommand>();

        thread::Builder::new()
            .name("discord-rpc".into())
            .spawn(move || {
                let mut enabled = initial_enabled;
                let mut client: Option<DiscordIpcClient> = None;
                let mut last_update: Option<PresenceUpdate> = None;

                while let Ok(cmd) = rx.recv() {
                    match cmd {
                        DiscordCommand::SetEnabled(next) => {
                            enabled = next;
                            if !enabled {
                                if let Some(mut c) = client.take() {
                                    let _ = c.clear_activity();
                                    let _ = c.close();
                                }
                            } else if let Some(ref update) = last_update {
                                apply_presence(&mut client, update);
                            }
                        }
                        DiscordCommand::Update(update) => {
                            last_update = Some(update.clone());
                            if enabled {
                                apply_presence(&mut client, &update);
                            }
                        }
                    }
                }

                if let Some(mut c) = client {
                    let _ = c.clear_activity();
                    let _ = c.close();
                }
            })
            .ok();

        Self { tx }
    }

    pub fn set_enabled(&self, enabled: bool) {
        let _ = self.tx.send(DiscordCommand::SetEnabled(enabled));
    }

    pub fn update(&self, update: PresenceUpdate) {
        let _ = self.tx.send(DiscordCommand::Update(update));
    }
}

fn ensure_connected(client: &mut Option<DiscordIpcClient>) -> bool {
    if client.is_some() {
        return true;
    }
    let mut c = DiscordIpcClient::new(DISCORD_APP_ID);
    if c.connect().is_ok() {
        *client = Some(c);
        true
    } else {
        false
    }
}

fn apply_presence(client: &mut Option<DiscordIpcClient>, update: &PresenceUpdate) {
    if !ensure_connected(client) {
        return;
    }

    let Some(ref mut c) = client else {
        return;
    };

    let state_text = match (&update.subtitle, update.playing) {
        (Some(sub), true) if !sub.is_empty() => sub.clone(),
        (Some(sub), false) if !sub.is_empty() => format!("{sub} (Đã tạm dừng)"),
        (_, true) => "Đang xem phim".to_string(),
        (_, false) => "Đang duyệt phim".to_string(),
    };

    let mut activity = Activity::new()
        .activity_type(ActivityType::Watching)
        .details(&update.title)
        .state(&state_text)
        .assets(Assets::new().large_image("netflix").large_text("Netflix (macOS)"));

    if update.playing {
        if let Some(rem) = update.remaining_secs {
            if rem > 0 {
                if let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) {
                    let end = (now.as_secs() + rem) as i64;
                    activity = activity.timestamps(Timestamps::new().end(end));
                }
            }
        }
    }

    if c.set_activity(activity).is_err() {
        // Discord may have restarted; drop client so next update reconnects cleanly.
        let _ = c.close();
        *client = None;
    }
}
