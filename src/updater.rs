use std::cmp::Ordering;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

const GITHUB_REPO: &str = "DTD2604/netflix-rs";
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum UpdateStatus {
    Checking,
    UpToDate {
        current_version: String,
    },
    Available {
        current_version: String,
        latest_version: String,
        notes: String,
        download_url: String,
        asset_name: String,
        html_url: String,
        can_self_update: bool,
    },
    Downloading {
        latest_version: String,
    },
    Installing {
        latest_version: String,
    },
    Error {
        message: String,
    },
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
    #[serde(default)]
    body: Option<String>,
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    assets: Vec<GithubAsset>,
}

#[derive(Debug, Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct SemVer(u64, u64, u64);

fn parse_semver(raw: &str) -> Option<SemVer> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some(SemVer(major, minor, patch))
}

impl Ord for SemVer {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.0, self.1, self.2).cmp(&(other.0, other.1, other.2))
    }
}

impl PartialOrd for SemVer {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn is_newer_version(current: &str, remote: &str) -> bool {
    match (parse_semver(current), parse_semver(remote)) {
        (Some(cur), Some(rem)) => rem > cur,
        _ => false,
    }
}

fn pick_macos_zip_asset(assets: &[GithubAsset]) -> Option<&GithubAsset> {
    let zips: Vec<&GithubAsset> = assets
        .iter()
        .filter(|a| a.name.to_ascii_lowercase().ends_with(".zip"))
        .collect();

    if zips.is_empty() {
        return None;
    }

    if let Some(universal) = zips
        .iter()
        .find(|a| a.name.to_ascii_lowercase().contains("universal"))
    {
        return Some(universal);
    }

    let arch = env::consts::ARCH; // "aarch64" or "x86_64"
    if arch == "aarch64" {
        if let Some(arm) = zips.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.contains("arm64") || lower.contains("aarch64")
        }) {
            return Some(arm);
        }
    } else if arch == "x86_64" {
        if let Some(x64) = zips.iter().find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.contains("x86_64") || lower.contains("x64") || lower.contains("intel")
        }) {
            return Some(x64);
        }
    }

    zips.first().copied()
}

/// Returns the `.app` bundle directory if currently running inside a macOS `.app` bundle.
pub fn current_app_bundle() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?.canonicalize().ok()?;
    // Expected layout: <Name>.app/Contents/MacOS/<Binary>
    let macos_dir = exe.parent()?;
    if macos_dir.file_name()?.to_str()? != "MacOS" {
        return None;
    }
    let contents_dir = macos_dir.parent()?;
    if contents_dir.file_name()?.to_str()? != "Contents" {
        return None;
    }
    let app_dir = contents_dir.parent()?;
    let ext = app_dir.extension()?.to_str()?;
    if ext.eq_ignore_ascii_case("app") {
        Some(app_dir.to_path_buf())
    } else {
        None
    }
}

pub fn check_for_updates() -> UpdateStatus {
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let ua = format!("netflix-rs/{CURRENT_VERSION}");

    let output = match Command::new("/usr/bin/curl")
        .args([
            "-fsSL",
            "--connect-timeout",
            "10",
            "--max-time",
            "20",
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            &format!("User-Agent: {ua}"),
            &url,
        ])
        .output()
    {
        Ok(out) => out,
        Err(e) => {
            return UpdateStatus::Error {
                message: format!("Không thể chạy curl để kiểm tra cập nhật: {e}"),
            };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("404") {
            return UpdateStatus::Error {
                message: "Chưa có bản phát hành (Release) nào trên GitHub.".to_string(),
            };
        }
        return UpdateStatus::Error {
            message: "Không thể kết nối GitHub để kiểm tra cập nhật.".to_string(),
        };
    }

    let release: GithubRelease = match serde_json::from_slice(&output.stdout) {
        Ok(r) => r,
        Err(e) => {
            return UpdateStatus::Error {
                message: format!("Dữ liệu Release từ GitHub không hợp lệ: {e}"),
            };
        }
    };

    if release.draft || release.prerelease {
        return UpdateStatus::UpToDate {
            current_version: CURRENT_VERSION.to_string(),
        };
    }

    let remote_ver = release.tag_name.trim().trim_start_matches(['v', 'V']);
    if !is_newer_version(CURRENT_VERSION, remote_ver) {
        return UpdateStatus::UpToDate {
            current_version: CURRENT_VERSION.to_string(),
        };
    }

    let Some(asset) = pick_macos_zip_asset(&release.assets) else {
        return UpdateStatus::Available {
            current_version: CURRENT_VERSION.to_string(),
            latest_version: remote_ver.to_string(),
            notes: release.body.unwrap_or_default(),
            download_url: String::new(),
            asset_name: String::new(),
            html_url: release.html_url,
            can_self_update: false,
        };
    };

    UpdateStatus::Available {
        current_version: CURRENT_VERSION.to_string(),
        latest_version: remote_ver.to_string(),
        notes: release.body.unwrap_or_default(),
        download_url: asset.browser_download_url.clone(),
        asset_name: asset.name.clone(),
        html_url: release.html_url,
        can_self_update: current_app_bundle().is_some(),
    }
}

fn find_extracted_app(dir: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir()
            && path
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("app"))
        {
            let macos_dir = path.join("Contents").join("MacOS");
            if macos_dir.is_dir() {
                return Some(path);
            }
        }
    }
    None
}

fn shell_escape(path: &Path) -> String {
    let s = path.to_string_lossy();
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Downloads the release ZIP, extracts it, spawns a detached swap+relaunch script,
/// and returns `Ok(())` so the caller can exit immediately.
pub fn download_and_install(
    download_url: &str,
    html_url: &str,
) -> Result<(), String> {
    let Some(target_app) = current_app_bundle() else {
        if !html_url.is_empty() {
            let _ = Command::new("/usr/bin/open").arg(html_url).spawn();
        }
        return Err(
            "App đang chạy ở chế độ dev (không nằm trong gói .app). Đã mở trang tải trên trình duyệt."
                .to_string(),
        );
    };

    if download_url.is_empty() {
        if !html_url.is_empty() {
            let _ = Command::new("/usr/bin/open").arg(html_url).spawn();
        }
        return Err(
            "Bản phát hành không có file .zip cho macOS. Đã mở trang tải trên trình duyệt."
                .to_string(),
        );
    }

    let work_dir = env::temp_dir().join(format!("netflix-rs-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&work_dir);
    fs::create_dir_all(&work_dir)
        .map_err(|e| format!("Không tạo được thư mục tạm để cập nhật: {e}"))?;

    let zip_path = work_dir.join("update.zip");
    let extract_dir = work_dir.join("extracted");
    fs::create_dir_all(&extract_dir)
        .map_err(|e| format!("Không tạo được thư mục giải nén: {e}"))?;

    let ua = format!("netflix-rs/{CURRENT_VERSION}");
    let dl = Command::new("/usr/bin/curl")
        .args([
            "-fsSL",
            "--connect-timeout",
            "15",
            "--max-time",
            "300",
            "-H",
            &format!("User-Agent: {ua}"),
            "-o",
        ])
        .arg(&zip_path)
        .arg(download_url)
        .output()
        .map_err(|e| format!("Lỗi khi tải bản cập nhật: {e}"))?;

    if !dl.status.success() {
        let _ = fs::remove_dir_all(&work_dir);
        return Err("Tải bản cập nhật thất bại. Vui lòng kiểm tra kết nối mạng.".to_string());
    }

    let unzip = Command::new("/usr/bin/ditto")
        .arg("-xk")
        .arg(&zip_path)
        .arg(&extract_dir)
        .output()
        .map_err(|e| format!("Lỗi khi giải nén bản cập nhật: {e}"))?;

    if !unzip.status.success() {
        let _ = fs::remove_dir_all(&work_dir);
        return Err("Giải nén file cập nhật thất bại.".to_string());
    }

    let Some(new_app) = find_extracted_app(&extract_dir) else {
        let _ = fs::remove_dir_all(&work_dir);
        return Err("Không tìm thấy gói .app hợp lệ trong file cập nhật.".to_string());
    };

    // Strip macOS quarantine attribute so Gatekeeper won't block relaunch
    let _ = Command::new("/usr/bin/xattr")
        .args(["-cr"])
        .arg(&new_app)
        .output();

    let backup_app = work_dir.join("Netflix.backup.app");
    let pid = std::process::id();
    let swap_script_path = work_dir.join("swap.sh");
    let runner_script_path = work_dir.join("run.sh");

    let swap_script = format!(
        r#"#!/bin/sh
set -eu
TARGET={target}
NEW_APP={new_app}
BACKUP={backup}

rm -rf "$BACKUP"
if [ -e "$TARGET" ]; then
  mv "$TARGET" "$BACKUP"
fi
if ! /usr/bin/ditto "$NEW_APP" "$TARGET"; then
  rm -rf "$TARGET"
  if [ -e "$BACKUP" ]; then
    mv "$BACKUP" "$TARGET"
  fi
  exit 1
fi
rm -rf "$BACKUP"
/usr/bin/xattr -cr "$TARGET" 2>/dev/null || true
"#,
        target = shell_escape(&target_app),
        new_app = shell_escape(&new_app),
        backup = shell_escape(&backup_app),
    );

    fs::write(&swap_script_path, swap_script)
        .map_err(|e| format!("Không thể ghi script cài đặt: {e}"))?;

    let runner_script = format!(
        r#"#!/bin/sh
PID={pid}
TARGET={target}
SWAP_SH={swap_sh}
WORK_DIR={work_dir}

i=0
while kill -0 "$PID" 2>/dev/null && [ $i -lt 50 ]; do
  sleep 0.2
  i=$((i + 1))
done

if ! /bin/sh "$SWAP_SH" 2>/dev/null; then
  /usr/bin/osascript \
    -e 'on run argv' \
    -e 'do shell script "/bin/sh " & quoted form of (item 1 of argv) with administrator privileges' \
    -e 'end run' \
    "$SWAP_SH" || exit 1
fi

rm -rf "$WORK_DIR"
/usr/bin/open -n "$TARGET"
"#,
        pid = pid,
        target = shell_escape(&target_app),
        swap_sh = shell_escape(&swap_script_path),
        work_dir = shell_escape(&work_dir),
    );

    fs::write(&runner_script_path, runner_script)
        .map_err(|e| format!("Không thể ghi script khởi chạy lại: {e}"))?;

    Command::new("/bin/sh")
        .arg(&runner_script_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Không thể khởi chạy tiến trình cài đặt: {e}"))?;

    Ok(())
}

pub fn open_url_in_browser(url: &str) {
    if !url.is_empty() {
        let _ = Command::new("/usr/bin/open").arg(url).spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_compares_semver() {
        assert!(is_newer_version("0.4.0", "0.4.1"));
        assert!(is_newer_version("0.4.0", "v0.5.0"));
        assert!(is_newer_version("0.4.9", "1.0.0"));
        assert!(!is_newer_version("0.4.1", "0.4.1"));
        assert!(!is_newer_version("0.5.0", "0.4.9"));
        assert!(!is_newer_version("0.4.1", "v0.4.1-beta"));
    }

    #[test]
    fn prefers_universal_zip_asset() {
        let assets = vec![
            GithubAsset {
                name: "Netflix-macOS-universal-v0.4.1.dmg".into(),
                browser_download_url: "https://example.com/dmg".into(),
            },
            GithubAsset {
                name: "Netflix-macOS-arm64-v0.4.1.zip".into(),
                browser_download_url: "https://example.com/arm64.zip".into(),
            },
            GithubAsset {
                name: "Netflix-macOS-universal-v0.4.1.zip".into(),
                browser_download_url: "https://example.com/universal.zip".into(),
            },
        ];
        let picked = pick_macos_zip_asset(&assets).unwrap();
        assert_eq!(picked.name, "Netflix-macOS-universal-v0.4.1.zip");
    }
}
