# netflix-rs (PoC cho macOS)

Bản thử nghiệm tối giản bằng **Rust + `tao` + `wry` (`WKWebView`)** để kiểm tra khả năng phát phim Netflix (FairPlay DRM) trên macOS trước khi phát triển đầy đủ tính năng.

## 1. Cài đặt Rust (nếu chưa có)

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
```

## 2. Chạy bản thử nghiệm

```bash
cd /Users/dowin/Document/MyProject/netflix-rs
cargo run
```

## 3. Cách kiểm tra DRM trên máy Mac của bạn

1. Đăng nhập tài khoản Netflix và thử bấm **Play** một bộ phim bất kỳ.
2. Chuột phải vào trang -> **Inspect Element** -> mở tab **Console** để xem dòng log:
   `[netflix-rs] DRM / EME support: { ... }`
   (Hoặc gõ trực tiếp `await window.__netflixRsCheckDrm()` trong Console).
3. Nếu phim phát được bình thường -> có thể tiếp tục nâng cấp lên app hoàn chỉnh (Global Hotkeys, Discord RPC, Mini player / Always-on-top, Tray icon, Custom UI).
4. Nếu báo lỗi DRM (ví dụ `S7701` / `S7363` hoặc màn hình đen) -> `WKWebView` đã bị Apple hạn chế FairPlay EME cho app bên thứ ba, cần cân nhắc chuyển sang hướng `cef-rs` (Chromium + Widevine).
