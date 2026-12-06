(function () {
  if (window.__netflixRsBooted) return;
  window.__netflixRsBooted = true;

  const initial = window.__NETFLIX_RS_INITIAL_CONFIG__ || {};
  const appVersion = window.__NETFLIX_RS_VERSION__ || "0.4.0";
  let updateState = null;
  let updateBannerDismissed = false;
  const state = {
    playback: Object.assign(
      {
        auto_skip_intro: true,
        auto_skip_recap: true,
        auto_next_episode: false,
        auto_still_watching: true,
        playback_speed: 1.0,
      },
      initial.playback || {}
    ),
    subtitles: Object.assign(
      {
        scale: 100,
        bottom_offset: 0,
        frosted_bg: false,
      },
      initial.subtitles || {}
    ),
    integrations: Object.assign(
      {
        discord_rpc: true,
        global_hotkeys: true,
      },
      initial.integrations || {}
    ),
    ui: Object.assign(
      {
        theme: "sidebar",
        disable_preview_autoplay: true,
        clean_ui: true,
      },
      initial.ui || {}
    ),
  };

  function isWatchPage() {
    return location.pathname.startsWith("/watch/");
  }

  function isBrowseArea() {
    const p = location.pathname;
    return (
      p.startsWith("/browse") ||
      p.startsWith("/latest") ||
      p.startsWith("/search") ||
      p.startsWith("/title")
    );
  }

  // === Media Isolation & Performance Engine ===
  // Prevents browse/modal trailers and detached zombie <video> elements from
  // bleeding audio over the active movie on /watch/ pages.
  const origMediaPlay = HTMLMediaElement.prototype.play;
  const origMediaLoad = HTMLMediaElement.prototype.load;

  const WATCH_CONTAINER_SELECTOR =
    '.watch-video, [data-uia="video-canvas"], .watch-video--player-view';
  const PREVIEW_CONTAINER_SELECTOR =
    '.billboard-row, .volatile-billboard-animations-container, .previewModal--container, .previewModal--player_container, .mini-modal-container, .VideoMerchPlayer, .bob-video-merch-player-wrapper, .lolomo';

  const trackedMedia = new Set();
  const connectedOnce = new WeakSet();
  const browseMedia = new WeakSet();
  const watchMedia = new WeakSet();
  let lastActiveWatchVideo = null;

  function isWatchContainer(el) {
    return !!(el && el.isConnected && el.closest && el.closest(WATCH_CONTAINER_SELECTOR));
  }

  function isPreviewContainer(el) {
    return !!(el && el.closest && el.closest(PREVIEW_CONTAINER_SELECTOR));
  }

  function registerMedia(el) {
    if (!el || !(el instanceof HTMLMediaElement)) return;
    trackedMedia.add(el);
    if (el.isConnected) {
      connectedOnce.add(el);
    }
    if (isWatchContainer(el)) {
      watchMedia.add(el);
      browseMedia.delete(el);
    } else if (isPreviewContainer(el) || !isWatchPage()) {
      browseMedia.add(el);
    }
  }

  function getAllKnownMedia() {
    const all = new Set(trackedMedia);
    document.querySelectorAll("video, audio").forEach((el) => {
      all.add(el);
      if (el.isConnected) connectedOnce.add(el);
    });
    return all;
  }

  function silenceMedia(el, destroyIfDetached = true) {
    if (!el) return;
    try {
      el.autoplay = false;
      el.muted = true;
      if (!el.paused) el.pause();
      el.preload = "none";
      if (
        destroyIfDetached &&
        !el.isConnected &&
        (connectedOnce.has(el) || browseMedia.has(el) || watchMedia.has(el))
      ) {
        el.volume = 0;
        el.removeAttribute("src");
        if ("srcObject" in el && el.srcObject) {
          el.srcObject = null;
        }
        origMediaLoad.call(el);
        trackedMedia.delete(el);
      }
    } catch (_) {}
  }

  function getPrimaryWatchVideo() {
    if (!isWatchPage()) return null;
    const videos = Array.from(document.querySelectorAll("video")).filter(
      (v) => v.isConnected && !isPreviewContainer(v) && !browseMedia.has(v)
    );
    if (videos.length === 0) return null;

    const watchVideos = videos.filter((v) => isWatchContainer(v));
    const pool = watchVideos.length > 0 ? watchVideos : videos;

    if (
      lastActiveWatchVideo &&
      pool.includes(lastActiveWatchVideo) &&
      !lastActiveWatchVideo.paused &&
      !lastActiveWatchVideo.ended
    ) {
      return lastActiveWatchVideo;
    }

    let best = null;
    let bestScore = -1;
    for (const v of pool) {
      const rect = v.getBoundingClientRect();
      const area = Math.max(0, rect.width) * Math.max(0, rect.height);
      const playingBonus = !v.paused && !v.ended ? 1e9 : 0;
      const score = playingBonus + area;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function shouldBlockOnWatchPage(el) {
    if (!el) return true;
    if (!el.isConnected && (connectedOnce.has(el) || browseMedia.has(el))) {
      return true;
    }
    if (isPreviewContainer(el) || browseMedia.has(el)) {
      return true;
    }
    if (!isWatchContainer(el)) {
      const primary = getPrimaryWatchVideo();
      if (
        primary &&
        primary !== el &&
        isWatchContainer(primary) &&
        !primary.paused &&
        !primary.ended
      ) {
        return true;
      }
    }
    return false;
  }

  function silenceOtherMedia(keepEl) {
    getAllKnownMedia().forEach((el) => {
      if (el === keepEl) return;
      silenceMedia(el, true);
    });
  }

  function enforceSingleWatchVideo() {
    if (!isWatchPage()) return;
    const primary = getPrimaryWatchVideo();
    getAllKnownMedia().forEach((el) => {
      if (el === primary) return;
      if (
        !el.paused ||
        !el.muted ||
        (!el.isConnected && (connectedOnce.has(el) || browseMedia.has(el) || watchMedia.has(el)))
      ) {
        silenceMedia(el, true);
      }
    });
  }

  HTMLMediaElement.prototype.play = function () {
    registerMedia(this);

    if (!isWatchPage()) {
      if (state.ui.disable_preview_autoplay) {
        silenceMedia(this, false);
        return Promise.resolve();
      }
      return origMediaPlay.apply(this, arguments);
    }

    if (shouldBlockOnWatchPage(this)) {
      silenceMedia(this, true);
      return Promise.resolve();
    }

    lastActiveWatchVideo = this;
    silenceOtherMedia(this);
    return origMediaPlay.apply(this, arguments);
  };

  HTMLMediaElement.prototype.load = function () {
    registerMedia(this);

    if (!isWatchPage() && state.ui.disable_preview_autoplay) {
      try {
        this.autoplay = false;
        this.muted = true;
        this.preload = "none";
      } catch (_) {}
      return;
    }
    if (isWatchPage() && shouldBlockOnWatchPage(this)) {
      silenceMedia(this, true);
      return;
    }
    return origMediaLoad.apply(this, arguments);
  };

  function handleMediaPlayEvent(e) {
    const el = e.target;
    if (!(el instanceof HTMLMediaElement)) return;
    registerMedia(el);

    if (!isWatchPage()) {
      if (state.ui.disable_preview_autoplay) {
        silenceMedia(el, false);
      }
      return;
    }

    if (shouldBlockOnWatchPage(el)) {
      silenceMedia(el, true);
      return;
    }

    lastActiveWatchVideo = el;
    silenceOtherMedia(el);
  }

  // Capture-phase listeners catch WebKit native `autoplay` that bypasses JS .play()
  document.addEventListener("play", handleMediaPlayEvent, true);
  document.addEventListener("playing", handleMediaPlayEvent, true);

  function pauseBrowsePreviews() {
    if (!state.ui.disable_preview_autoplay || isWatchPage()) return;
    getAllKnownMedia().forEach((el) => {
      registerMedia(el);
      silenceMedia(el, true);
    });
  }

  // Top progress bar & smooth route-enter animation
  let progressTimer = null;
  function ensureProgressBar() {
    let bar = document.getElementById("netflix-rs-progress");
    if (!bar && document.body) {
      bar = document.createElement("div");
      bar.id = "netflix-rs-progress";
      document.body.appendChild(bar);
    }
    return bar;
  }

  function startRouteProgress() {
    const bar = ensureProgressBar();
    if (!bar) return;
    clearTimeout(progressTimer);
    bar.classList.remove("done", "loading");
    void bar.offsetWidth;
    bar.classList.add("loading");
    progressTimer = setTimeout(finishRouteProgress, 1200);
  }

  function finishRouteProgress() {
    const bar = ensureProgressBar();
    if (!bar) return;
    clearTimeout(progressTimer);
    bar.classList.remove("loading");
    bar.classList.add("done");
    progressTimer = setTimeout(() => bar.classList.remove("done"), 420);
  }

  let routeFadeTimer = null;
  function triggerRouteFade() {
    document.documentElement.classList.remove("netflix-rs-route-enter");
    void document.documentElement.offsetWidth;
    document.documentElement.classList.add("netflix-rs-route-enter");
    clearTimeout(routeFadeTimer);
    routeFadeTimer = setTimeout(() => {
      document.documentElement.classList.remove("netflix-rs-route-enter");
    }, 280);
  }

  function postIpc(payload) {
    try {
      if (window.ipc && typeof window.ipc.postMessage === "function") {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    } catch (_) {}
  }

  function persistSettings() {
    postIpc({
      type: "save_settings",
      playback: state.playback,
      subtitles: state.subtitles,
      integrations: state.integrations,
      ui: state.ui,
    });
  }

  function applyThemeAndLayout() {
    const theme = state.ui.theme || "sidebar";
    document.documentElement.setAttribute("data-nrs-theme", theme);

    const isMini = document.documentElement.classList.contains("netflix-rs-mini");
    const showSidebar = theme === "sidebar" && isBrowseArea() && !isMini;
    const showQuickbar = theme !== "sidebar" && isBrowseArea() && !isMini;

    document.documentElement.classList.toggle("netflix-rs-sidebar-active", showSidebar);
    document.documentElement.classList.toggle("netflix-rs-show-quickbar", showQuickbar);
    updateSidebarActiveItem();
  }

  function applySubtitleStyles() {
    const scale = Math.min(180, Math.max(80, Number(state.subtitles.scale) || 100)) / 100;
    const offset = Math.min(120, Math.max(0, Number(state.subtitles.bottom_offset) || 0));
    document.documentElement.style.setProperty("--nrs-sub-scale", String(scale));
    document.documentElement.style.setProperty("--nrs-sub-offset", `${offset}px`);
    document.documentElement.classList.toggle("netflix-rs-sub-bg", !!state.subtitles.frosted_bg);
  }

  function injectStyle() {
    if (document.getElementById("netflix-rs-style")) return;
    const style = document.createElement("style");
    style.id = "netflix-rs-style";
    style.textContent = window.__NETFLIX_RS_CSS__ || "";
    (document.head || document.documentElement).appendChild(style);
    applyThemeAndLayout();
    applySubtitleStyles();
  }

  // HUD toast notification
  let hudTimer = null;
  function showHud(text) {
    let hud = document.getElementById("netflix-rs-hud");
    if (!hud && document.body) {
      hud = document.createElement("div");
      hud.id = "netflix-rs-hud";
      document.body.appendChild(hud);
    }
    if (!hud) return;
    hud.textContent = text;
    hud.classList.add("visible");
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => {
      hud.classList.remove("visible");
    }, 1350);
  }
  window.__netflixRsHud = showHud;

  // SPA-instant navigation via Netflix's own hidden nav links with optimistic UI feedback
  function navigateNetflix(path) {
    // Immediate visual feedback before React finishes rendering
    startRouteProgress();
    document.querySelectorAll("#nrs-sb-nav .nrs-sb-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-path") === path);
    });

    const links = document.querySelectorAll(".tabbed-primary-navigation a[href]");
    for (const a of links) {
      const href = a.getAttribute("href") || "";
      if (href === path || (path === "/browse" && (href === "/browse" || href === "/"))) {
        a.click();
        return;
      }
    }
    window.location.href = `https://www.netflix.com${path}`;
  }

  // macOS Native Sidebar (Theme: "sidebar")
  const NAV_ITEMS = [
    {
      path: "/browse",
      label: "Trang chủ",
      match: (p) => p === "/browse" || p === "/browse/",
      icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/></svg>`,
    },
    {
      path: "/browse/genre/83",
      label: "Phim bộ",
      match: (p) => p.startsWith("/browse/genre/83"),
      icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg>`,
    },
    {
      path: "/browse/genre/34399",
      label: "Phim lẻ",
      match: (p) => p.startsWith("/browse/genre/34399"),
      icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><path d="M7 3v18M17 3v18M2 9h5M17 9h5M2 15h5M17 15h5"/></svg>`,
    },
    {
      path: "/latest",
      label: "Mới & Phổ biến",
      match: (p) => p.startsWith("/latest"),
      icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>`,
    },
    {
      path: "/browse/my-list",
      label: "Danh sách của tôi",
      match: (p) => p.startsWith("/browse/my-list"),
      icon: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
    },
  ];

  function mountSidebar() {
    if (document.getElementById("netflix-rs-sidebar") || !document.body) return;
    const sb = document.createElement("aside");
    sb.id = "netflix-rs-sidebar";
    sb.innerHTML = `
      <div class="nrs-sb-top">
        <div class="nrs-sb-brand">
          <div class="nrs-badge">N</div>
          <span>Netflix</span>
        </div>
        <div class="nrs-sb-nav-controls">
          <button class="nrs-sb-icon-btn" id="nrs-sb-back" title="Quay lại (⌘[)">‹</button>
          <button class="nrs-sb-icon-btn" id="nrs-sb-fwd" title="Đi tiếp (⌘])">›</button>
        </div>
      </div>

      <div class="nrs-sb-section">Khám phá</div>
      <nav class="nrs-sb-nav" id="nrs-sb-nav">
        ${NAV_ITEMS.map(
          (item) => `
          <button class="nrs-sb-item" data-path="${item.path}">
            ${item.icon}
            <span>${item.label}</span>
          </button>`
        ).join("")}
      </nav>

      <div class="nrs-sb-spacer"></div>

      <div class="nrs-sb-footer">
        <button class="nrs-sb-item" id="nrs-sb-mini">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><rect x="12" y="10" width="8" height="5" rx="1" fill="currentColor"/></svg>
          <span>Mini Player</span>
        </button>
        <button class="nrs-sb-item" id="nrs-sb-settings">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          <span>Cài đặt (⌘,)</span>
          <span class="nrs-update-badge" aria-hidden="true"></span>
        </button>
      </div>
    `;
    document.body.appendChild(sb);

    sb.querySelectorAll("#nrs-sb-nav .nrs-sb-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const path = btn.getAttribute("data-path");
        if (path) navigateNetflix(path);
      });
    });

    document.getElementById("nrs-sb-back").addEventListener("click", () => history.back());
    document.getElementById("nrs-sb-fwd").addEventListener("click", () => history.forward());
    document.getElementById("nrs-sb-mini").addEventListener("click", () =>
      postIpc({ type: "toggle_mini_player" })
    );
    document.getElementById("nrs-sb-settings").addEventListener("click", () =>
      toggleSettings(true)
    );

    updateSidebarActiveItem();
  }

  function updateSidebarActiveItem() {
    const p = location.pathname;
    document.querySelectorAll("#nrs-sb-nav .nrs-sb-item").forEach((btn) => {
      const path = btn.getAttribute("data-path");
      const def = NAV_ITEMS.find((i) => i.path === path);
      btn.classList.toggle("active", !!(def && def.match(p)));
    });
  }

  // Floating quickbar for Apple TV / Obsidian / Classic themes
  function mountQuickbar() {
    if (document.getElementById("netflix-rs-quickbar") || !document.body) return;
    const qb = document.createElement("div");
    qb.id = "netflix-rs-quickbar";
    qb.innerHTML = `
      <button class="nrs-qb-btn" id="nrs-qb-mini" title="Mini Player (⌥⌘M)">Mini</button>
      <button class="nrs-qb-btn" id="nrs-qb-settings" title="Cài đặt (⌘,)">⚙ Giao diện & Cài đặt</button>
    `;
    document.body.appendChild(qb);

    document.getElementById("nrs-qb-mini").addEventListener("click", () =>
      postIpc({ type: "toggle_mini_player" })
    );
    document.getElementById("nrs-qb-settings").addEventListener("click", () =>
      toggleSettings(true)
    );
  }

  // Global Play / Pause handler
  window.__netflixRsTogglePlayPause = () => {
    const video = getPrimaryWatchVideo();
    if (!video) {
      showHud("Chưa có phim đang mở");
      return;
    }
    if (video.paused) {
      lastActiveWatchVideo = video;
      silenceOtherMedia(video);
      origMediaPlay.call(video).catch(() => {});
      showHud("▶ Tiếp tục phát");
    } else {
      video.pause();
      showHud("⏸ Đã tạm dừng");
    }
    setTimeout(sendPresenceIfChanged, 200);
  };

  function applySpeedToVideos() {
    const video = getPrimaryWatchVideo();
    if (!video) return;
    if (Math.abs(video.playbackRate - state.playback.playback_speed) > 0.01) {
      video.playbackRate = state.playback.playback_speed;
    }
  }

  function setSpeed(speed, notify = true) {
    const clamped = Math.round(Math.min(2.0, Math.max(0.5, speed)) * 100) / 100;
    state.playback.playback_speed = clamped;
    applySpeedToVideos();
    persistSettings();
    updateSettingsUi();
    if (notify) {
      showHud(`Tốc độ phát: ${clamped.toFixed(2).replace(/\.00$/, ".0")}x`);
    }
  }

  window.__netflixRsSetSpeed = (speed) => setSpeed(speed, true);
  window.__netflixRsAdjustSpeed = (delta) =>
    setSpeed(state.playback.playback_speed + delta, true);

  window.__netflixRsSetMiniPlayer = (enabled) => {
    document.documentElement.classList.toggle("netflix-rs-mini", !!enabled);
    applyThemeAndLayout();
    showHud(enabled ? "Mini Player: ON (Always on Top)" : "Mini Player: OFF");
  };

  // Seamless macOS top dragbar
  function mountDragbar() {
    if (document.getElementById("netflix-rs-dragbar") || !document.body) return;
    const bar = document.createElement("div");
    bar.id = "netflix-rs-dragbar";
    bar.addEventListener("mousedown", (e) => {
      if (e.button === 0 && e.detail === 1) {
        postIpc({ type: "drag_window" });
      }
    });
    bar.addEventListener("dblclick", () => {
      postIpc({ type: "toggle_maximize" });
    });
    document.body.appendChild(bar);
  }

  // Native macOS Settings Modal (Cmd+,)
  function mountSettingsModal() {
    if (document.getElementById("netflix-rs-settings-backdrop") || !document.body)
      return;

    const backdrop = document.createElement("div");
    backdrop.id = "netflix-rs-settings-backdrop";
    backdrop.innerHTML = `
      <div id="netflix-rs-settings-panel" role="dialog" aria-label="Netflix Settings">
        <div class="nrs-header">
          <div class="nrs-title-group">
            <div class="nrs-badge">N</div>
            <h2>Cài đặt & Giao diện</h2>
          </div>
          <button class="nrs-close-btn" id="nrs-close-btn" title="Đóng (Esc)">✕</button>
        </div>

        <div class="nrs-section-title">Giao diện (Theme)</div>
        <div class="nrs-card">
          <div class="nrs-theme-grid" id="nrs-theme-grid">
            <button class="nrs-theme-btn" data-theme="sidebar">
              <strong>macOS Sidebar</strong>
              <span>Menu trái giống ytm-rs</span>
            </button>
            <button class="nrs-theme-btn" data-theme="apple_tv">
              <strong>Apple TV+ Cinema</strong>
              <span>Thanh nổi, bo góc lớn</span>
            </button>
            <button class="nrs-theme-btn" data-theme="obsidian">
              <strong>Obsidian Ultra-Fast</strong>
              <span>Đen OLED, siêu mượt</span>
            </button>
            <button class="nrs-theme-btn" data-theme="classic">
              <strong>Netflix Gốc</strong>
              <span>Giữ nguyên bố cục web</span>
            </button>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Tắt tự phát trailer khi duyệt phim</span>
              <small>Giảm khựng lag khi chuyển tab (Khuyên bật)</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-no-preview">
              <span class="nrs-slider"></span>
            </label>
          </div>
        </div>

        <div class="nrs-section-title">Tự động khi xem phim</div>
        <div class="nrs-card">
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Tự động Skip Intro</span>
              <small>Bỏ qua đoạn giới thiệu đầu phim</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-intro">
              <span class="nrs-slider"></span>
            </label>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Tự động Skip Recap</span>
              <small>Bỏ qua tóm tắt tập trước</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-recap">
              <span class="nrs-slider"></span>
            </label>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Tự động chuyển tập tiếp theo</span>
              <small>Bấm Next Episode ngay khi hiện</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-next">
              <span class="nrs-slider"></span>
            </label>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Bỏ qua "Are you still watching?"</span>
              <small>Tự động bấm tiếp tục xem</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-still">
              <span class="nrs-slider"></span>
            </label>
          </div>
        </div>

        <div class="nrs-section-title">Phụ đề nâng cao</div>
        <div class="nrs-card">
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Cỡ chữ phụ đề</span>
              <small>Phóng to / thu nhỏ phụ đề</small>
            </div>
            <div class="nrs-range-wrap">
              <input class="nrs-range" type="range" id="nrs-sub-scale" min="80" max="180" step="5">
              <span class="nrs-range-val" id="nrs-sub-scale-val">100%</span>
            </div>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Đẩy phụ đề lên cao</span>
              <small>Khoảng cách từ đáy màn hình</small>
            </div>
            <div class="nrs-range-wrap">
              <input class="nrs-range" type="range" id="nrs-sub-offset" min="0" max="120" step="4">
              <span class="nrs-range-val" id="nrs-sub-offset-val">0px</span>
            </div>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Nền tối cho phụ đề</span>
              <small>Dễ đọc hơn trên cảnh phim sáng</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-sub-bg">
              <span class="nrs-slider"></span>
            </label>
          </div>
        </div>

        <div class="nrs-section-title">Tốc độ phát</div>
        <div class="nrs-card">
          <div class="nrs-speed-pills" id="nrs-speed-pills">
            ${[0.5, 0.75, 1.0, 1.25, 1.5, 2.0]
              .map(
                (s) =>
                  `<button class="nrs-pill" data-speed="${s}">${s}x</button>`
              )
              .join("")}
          </div>
        </div>

        <div class="nrs-section-title">Tích hợp hệ thống</div>
        <div class="nrs-card">
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Discord Rich Presence</span>
              <small>Hiển thị phim đang xem lên Discord</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-discord">
              <span class="nrs-slider"></span>
            </label>
          </div>
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Global Hotkeys (toàn hệ thống)</span>
              <small>⌥⌘P phát/dừng · ⌥⌘M mini · ⌥⌘N ẩn/hiện</small>
            </div>
            <label class="nrs-switch">
              <input type="checkbox" id="nrs-opt-hotkeys">
              <span class="nrs-slider"></span>
            </label>
          </div>
        </div>

        <div class="nrs-section-title">Cập nhật ứng dụng</div>
        <div class="nrs-card" id="nrs-update-card">
          <div class="nrs-row">
            <div class="nrs-row-label">
              <span>Phiên bản v${appVersion}</span>
              <small id="nrs-update-status-text">Nhấn kiểm tra để tìm bản mới từ GitHub</small>
            </div>
            <div class="nrs-btn-row">
              <button class="nrs-btn" id="nrs-btn-check-update">Kiểm tra</button>
              <button class="nrs-btn nrs-btn-primary" id="nrs-btn-install-update" style="display:none">Cập nhật ngay</button>
            </div>
          </div>
          <div class="nrs-update-notes" id="nrs-update-notes"></div>
        </div>
      </div>
    `;

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) toggleSettings(false);
    });
    document.body.appendChild(backdrop);

    document
      .getElementById("nrs-close-btn")
      .addEventListener("click", () => toggleSettings(false));

    // Theme buttons
    document.querySelectorAll("#nrs-theme-grid .nrs-theme-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const theme = btn.getAttribute("data-theme") || "sidebar";
        state.ui.theme = theme;
        applyThemeAndLayout();
        persistSettings();
        updateSettingsUi();
        showHud(`Đã đổi giao diện: ${btn.querySelector("strong").textContent}`);
      });
    });

    const bindCheck = (id, get, set) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.checked = get();
      el.addEventListener("change", () => {
        set(el.checked);
        persistSettings();
      });
    };

    bindCheck(
      "nrs-opt-no-preview",
      () => state.ui.disable_preview_autoplay,
      (v) => {
        state.ui.disable_preview_autoplay = v;
        if (v) pauseBrowsePreviews();
      }
    );
    bindCheck(
      "nrs-opt-intro",
      () => state.playback.auto_skip_intro,
      (v) => (state.playback.auto_skip_intro = v)
    );
    bindCheck(
      "nrs-opt-recap",
      () => state.playback.auto_skip_recap,
      (v) => (state.playback.auto_skip_recap = v)
    );
    bindCheck(
      "nrs-opt-next",
      () => state.playback.auto_next_episode,
      (v) => (state.playback.auto_next_episode = v)
    );
    bindCheck(
      "nrs-opt-still",
      () => state.playback.auto_still_watching,
      (v) => (state.playback.auto_still_watching = v)
    );
    bindCheck(
      "nrs-sub-bg",
      () => state.subtitles.frosted_bg,
      (v) => {
        state.subtitles.frosted_bg = v;
        applySubtitleStyles();
      }
    );
    bindCheck(
      "nrs-opt-discord",
      () => state.integrations.discord_rpc,
      (v) => (state.integrations.discord_rpc = v)
    );
    bindCheck(
      "nrs-opt-hotkeys",
      () => state.integrations.global_hotkeys,
      (v) => (state.integrations.global_hotkeys = v)
    );

    const scaleInput = document.getElementById("nrs-sub-scale");
    const scaleVal = document.getElementById("nrs-sub-scale-val");
    if (scaleInput && scaleVal) {
      scaleInput.value = String(state.subtitles.scale);
      scaleVal.textContent = `${state.subtitles.scale}%`;
      scaleInput.addEventListener("input", () => {
        state.subtitles.scale = parseInt(scaleInput.value, 10) || 100;
        scaleVal.textContent = `${state.subtitles.scale}%`;
        applySubtitleStyles();
      });
      scaleInput.addEventListener("change", persistSettings);
    }

    const offsetInput = document.getElementById("nrs-sub-offset");
    const offsetVal = document.getElementById("nrs-sub-offset-val");
    if (offsetInput && offsetVal) {
      offsetInput.value = String(state.subtitles.bottom_offset);
      offsetVal.textContent = `${state.subtitles.bottom_offset}px`;
      offsetInput.addEventListener("input", () => {
        state.subtitles.bottom_offset = parseInt(offsetInput.value, 10) || 0;
        offsetVal.textContent = `${state.subtitles.bottom_offset}px`;
        applySubtitleStyles();
      });
      offsetInput.addEventListener("change", persistSettings);
    }

    document.querySelectorAll("#nrs-speed-pills .nrs-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        const s = parseFloat(btn.getAttribute("data-speed"));
        if (!isNaN(s)) setSpeed(s, true);
      });
    });

    const checkUpdateBtn = document.getElementById("nrs-btn-check-update");
    if (checkUpdateBtn) {
      checkUpdateBtn.addEventListener("click", () => {
        postIpc({ type: "check_updates" });
      });
    }

    const installUpdateBtn = document.getElementById("nrs-btn-install-update");
    if (installUpdateBtn) {
      installUpdateBtn.addEventListener("click", () => {
        triggerInstallFromUpdateState();
      });
    }

    updateSettingsUi();
    renderUpdateUi();
  }

  function triggerInstallFromUpdateState() {
    if (!updateState || updateState.status !== "available") return;
    if (updateState.can_self_update && updateState.download_url) {
      postIpc({
        type: "install_update",
        download_url: updateState.download_url,
        html_url: updateState.html_url || "",
        latest_version: updateState.latest_version || "",
      });
    } else if (updateState.html_url) {
      postIpc({ type: "open_external_url", url: updateState.html_url });
      showHud("Đang mở trang tải phiên bản mới");
    }
  }

  function ensureUpdateBanner() {
    let banner = document.getElementById("netflix-rs-update-banner");
    if (!banner && document.body) {
      banner = document.createElement("div");
      banner.id = "netflix-rs-update-banner";
      banner.innerHTML = `
        <div class="nrs-ub-head">
          <div class="nrs-ub-title" id="nrs-ub-title">Có bản cập nhật mới</div>
          <button class="nrs-ub-close" id="nrs-ub-close" title="Đóng">✕</button>
        </div>
        <div class="nrs-ub-desc" id="nrs-ub-desc"></div>
        <div class="nrs-btn-row">
          <button class="nrs-btn nrs-btn-primary" id="nrs-ub-install">Cập nhật ngay</button>
          <button class="nrs-btn" id="nrs-ub-details">Chi tiết</button>
        </div>
      `;
      document.body.appendChild(banner);

      document.getElementById("nrs-ub-close").addEventListener("click", () => {
        updateBannerDismissed = true;
        banner.classList.remove("visible");
      });
      document.getElementById("nrs-ub-install").addEventListener("click", () => {
        banner.classList.remove("visible");
        triggerInstallFromUpdateState();
      });
      document.getElementById("nrs-ub-details").addEventListener("click", () => {
        banner.classList.remove("visible");
        window.__netflixRsOpenUpdates();
      });
    }
    return banner;
  }

  function renderUpdateUi() {
    const hasUpdate = !!(updateState && updateState.status === "available");
    const sbSettings = document.getElementById("nrs-sb-settings");
    if (sbSettings) {
      sbSettings.classList.toggle("nrs-has-update", hasUpdate);
    }

    const statusEl = document.getElementById("nrs-update-status-text");
    const checkBtn = document.getElementById("nrs-btn-check-update");
    const installBtn = document.getElementById("nrs-btn-install-update");
    const notesEl = document.getElementById("nrs-update-notes");

    if (statusEl && checkBtn && installBtn && notesEl) {
      if (!updateState) {
        statusEl.textContent = "Nhấn kiểm tra để tìm bản mới từ GitHub";
        checkBtn.disabled = false;
        checkBtn.textContent = "Kiểm tra";
        installBtn.style.display = "none";
        notesEl.classList.remove("visible");
      } else {
        switch (updateState.status) {
          case "checking":
            statusEl.textContent = "Đang kiểm tra phiên bản mới...";
            checkBtn.disabled = true;
            checkBtn.textContent = "Đang kiểm tra...";
            installBtn.style.display = "none";
            break;
          case "up_to_date":
            statusEl.textContent = `Bạn đang dùng phiên bản mới nhất (v${updateState.current_version})`;
            checkBtn.disabled = false;
            checkBtn.textContent = "Kiểm tra lại";
            installBtn.style.display = "none";
            notesEl.classList.remove("visible");
            break;
          case "available":
            statusEl.textContent = `Đã có phiên bản mới: v${updateState.latest_version}`;
            checkBtn.disabled = false;
            checkBtn.textContent = "Kiểm tra lại";
            installBtn.style.display = "inline-block";
            installBtn.disabled = false;
            installBtn.textContent = updateState.can_self_update
              ? "Cập nhật & Khởi động lại"
              : "Tải bản mới";
            if (updateState.notes && updateState.notes.trim()) {
              notesEl.textContent = updateState.notes.trim();
              notesEl.classList.add("visible");
            } else {
              notesEl.classList.remove("visible");
            }
            break;
          case "downloading":
            statusEl.textContent = `Đang tải v${updateState.latest_version}...`;
            checkBtn.disabled = true;
            installBtn.style.display = "inline-block";
            installBtn.disabled = true;
            installBtn.textContent = "Đang tải...";
            break;
          case "installing":
            statusEl.textContent = `Đang cài đặt v${updateState.latest_version} và khởi động lại...`;
            checkBtn.disabled = true;
            installBtn.style.display = "inline-block";
            installBtn.disabled = true;
            installBtn.textContent = "Đang cài đặt...";
            break;
          case "error":
            statusEl.textContent = updateState.message || "Kiểm tra cập nhật thất bại";
            checkBtn.disabled = false;
            checkBtn.textContent = "Thử lại";
            installBtn.style.display = "none";
            break;
        }
      }
    }

    const banner = document.getElementById("netflix-rs-update-banner") || (hasUpdate && !updateBannerDismissed ? ensureUpdateBanner() : null);
    if (banner) {
      if (hasUpdate && !updateBannerDismissed && !isWatchPage()) {
        const titleEl = document.getElementById("nrs-ub-title");
        const descEl = document.getElementById("nrs-ub-desc");
        const ubInstall = document.getElementById("nrs-ub-install");
        if (titleEl) titleEl.textContent = `Có bản cập nhật v${updateState.latest_version}`;
        if (descEl) {
          descEl.textContent = updateState.can_self_update
            ? "Bạn có thể cập nhật và khởi động lại ngay trong app."
            : "Đã có phiên bản mới trên GitHub Releases.";
        }
        if (ubInstall) {
          ubInstall.textContent = updateState.can_self_update ? "Cập nhật ngay" : "Tải về";
        }
        banner.classList.add("visible");
      } else {
        banner.classList.remove("visible");
      }
    }
  }

  window.__netflixRsOnUpdateStatus = (statusObj, silent) => {
    updateState = statusObj;
    if (statusObj && statusObj.status === "available" && !silent) {
      updateBannerDismissed = false;
    }
    renderUpdateUi();
    if (!silent && statusObj) {
      if (statusObj.status === "up_to_date") {
        showHud(`Đang ở bản mới nhất (v${statusObj.current_version})`);
      } else if (statusObj.status === "downloading") {
        showHud(`Đang tải bản cập nhật v${statusObj.latest_version}...`);
      } else if (statusObj.status === "installing") {
        showHud("Đang cài đặt & khởi động lại...");
      } else if (statusObj.status === "error" && statusObj.message) {
        showHud(statusObj.message);
      }
    }
  };

  window.__netflixRsOpenUpdates = () => {
    toggleSettings(true);
    const card = document.getElementById("nrs-update-card");
    if (card && card.scrollIntoView) {
      card.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  };

  function updateSettingsUi() {
    document.querySelectorAll("#nrs-theme-grid .nrs-theme-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-theme") === state.ui.theme);
    });
    document.querySelectorAll("#nrs-speed-pills .nrs-pill").forEach((btn) => {
      const s = parseFloat(btn.getAttribute("data-speed"));
      btn.classList.toggle("active", Math.abs(s - state.playback.playback_speed) < 0.01);
    });
  }

  function toggleSettings(force) {
    mountSettingsModal();
    const backdrop = document.getElementById("netflix-rs-settings-backdrop");
    if (!backdrop) return;
    const next =
      typeof force === "boolean" ? force : !backdrop.classList.contains("open");
    backdrop.classList.toggle("open", next);
    if (next) updateSettingsUi();
  }
  window.__netflixRsToggleSettings = () => toggleSettings();

  // Keyboard shortcuts inside WebView
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        const backdrop = document.getElementById("netflix-rs-settings-backdrop");
        if (backdrop && backdrop.classList.contains("open")) {
          e.preventDefault();
          toggleSettings(false);
          return;
        }
      }

      const tag = (e.target && e.target.tagName) || "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        (e.target && e.target.isContentEditable)
      ) {
        return;
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === "]") {
          setSpeed(state.playback.playback_speed + 0.25, true);
        } else if (e.key === "[") {
          setSpeed(state.playback.playback_speed - 0.25, true);
        }
      }
    },
    true
  );

  // Route-change listener (zero-polling event-driven lifecycle!)
  let lastPath = location.pathname;
  let watchIntervalId = null;

  function syncWatchTimer() {
    if (isWatchPage()) {
      if (!watchIntervalId) {
        watchIntervalId = setInterval(runWatchTick, 1000);
      }
    } else if (watchIntervalId) {
      clearInterval(watchIntervalId);
      watchIntervalId = null;
    }
  }

  let watchTransitionTimers = [];
  function clearWatchTransitionTimers() {
    watchTransitionTimers.forEach((id) => clearTimeout(id));
    watchTransitionTimers = [];
  }

  function onRouteChange() {
    if (location.pathname === lastPath) return;
    const wasWatch = lastPath.startsWith("/watch/");
    lastPath = location.pathname;
    clearWatchTransitionTimers();
    applyThemeAndLayout();
    syncWatchTimer();
    if (isWatchPage()) {
      const banner = document.getElementById("netflix-rs-update-banner");
      if (banner) banner.classList.remove("visible");
      enforceSingleWatchVideo();
      watchTransitionTimers.push(
        setTimeout(enforceSingleWatchVideo, 350),
        setTimeout(enforceSingleWatchVideo, 1200)
      );
    } else {
      triggerRouteFade();
      if (wasWatch) {
        getAllKnownMedia().forEach((el) => {
          if (watchMedia.has(el) || !el.isConnected) {
            silenceMedia(el, true);
          }
        });
      }
      pauseBrowsePreviews();
      renderUpdateUi();
    }
    finishRouteProgress();
    sendPresenceIfChanged();
  }

  const origPushState = history.pushState;
  history.pushState = function () {
    const res = origPushState.apply(this, arguments);
    onRouteChange();
    return res;
  };
  const origReplaceState = history.replaceState;
  history.replaceState = function () {
    const res = origReplaceState.apply(this, arguments);
    onRouteChange();
    return res;
  };
  window.addEventListener("popstate", onRouteChange);

  // Discord Rich Presence metadata extractor
  let lastPresenceKey = "";
  function collectPresence() {
    if (!isWatchPage()) {
      return {
        title: "Netflix",
        subtitle: "Đang duyệt phim",
        playing: false,
        remaining_secs: null,
      };
    }

    const titleContainer = document.querySelector('[data-uia="video-title"]');
    let title = "";
    let subtitle = "";

    if (titleContainer) {
      const h4 = titleContainer.querySelector("h4");
      const spans = Array.from(titleContainer.querySelectorAll("span"))
        .map((s) => (s.textContent || "").trim())
        .filter(Boolean);
      if (h4 && h4.textContent) {
        title = h4.textContent.trim();
        subtitle = spans.join(" — ");
      } else {
        title = (titleContainer.textContent || "").trim();
      }
    }

    if (!title) {
      const docTitle = (document.title || "").replace(/\s*[-|–]\s*Netflix$/i, "").trim();
      title = docTitle && docTitle.toLowerCase() !== "netflix" ? docTitle : "Đang xem Netflix";
    }

    const video = getPrimaryWatchVideo();
    const playing = !!(video && !video.paused && !video.ended);
    let remaining_secs = null;
    if (video && isFinite(video.duration) && isFinite(video.currentTime)) {
      const rem = Math.max(
        0,
        Math.round((video.duration - video.currentTime) / (video.playbackRate || 1))
      );
      if (rem > 0) remaining_secs = rem;
    }

    return {
      title,
      subtitle: subtitle || null,
      playing,
      remaining_secs,
    };
  }

  function sendPresenceIfChanged() {
    if (!state.integrations.discord_rpc) return;
    const p = collectPresence();
    const remBucket = p.remaining_secs ? Math.floor(p.remaining_secs / 15) : 0;
    const key = `${p.title}|${p.subtitle || ""}|${p.playing}|${remBucket}`;
    if (key !== lastPresenceKey) {
      lastPresenceKey = key;
      postIpc({
        type: "presence_update",
        title: p.title,
        subtitle: p.subtitle,
        playing: p.playing,
        remaining_secs: p.remaining_secs,
      });
    }
  }

  // Smart Playback automation — ONLY runs when actually watching a video (/watch/)!
  let lastClickAt = 0;
  function tryClick(selector, label) {
    const now = Date.now();
    if (now - lastClickAt < 1500) return false;
    const btn = document.querySelector(selector);
    if (btn && btn.offsetParent !== null) {
      lastClickAt = now;
      btn.click();
      showHud(label);
      return true;
    }
    return false;
  }

  function runWatchTick() {
    if (!isWatchPage()) return;
    enforceSingleWatchVideo();
    if (state.playback.auto_skip_intro) {
      tryClick('[data-uia="player-skip-intro"]', "Đã bỏ qua Intro");
    }
    if (state.playback.auto_skip_recap) {
      tryClick('[data-uia="player-skip-recap"]', "Đã bỏ qua Recap");
    }
    if (state.playback.auto_next_episode) {
      tryClick('[data-uia="next-episode-seamless-button"]', "Chuyển tập tiếp theo");
      tryClick('[data-uia="next-episode-seamless-button-draining"]', "Chuyển tập tiếp theo");
    }
    if (state.playback.auto_still_watching) {
      tryClick('[data-uia="interrupt-autoplay-continue"]', "Tiếp tục phát");
    }
    if (Math.abs(state.playback.playback_speed - 1.0) > 0.01) {
      applySpeedToVideos();
    }
  }

  // Boot
  injectStyle();
  const bootDom = () => {
    injectStyle();
    ensureProgressBar();
    mountDragbar();
    mountSidebar();
    mountQuickbar();
    mountSettingsModal();
    applyThemeAndLayout();
    syncWatchTimer();
    pauseBrowsePreviews();
    sendPresenceIfChanged();
    postIpc({ type: "get_update_status" });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootDom);
  } else {
    bootDom();
  }

  // Zero polling on browse pages; only lazy Discord RPC heartbeat every 8s
  setInterval(sendPresenceIfChanged, 8000);
})();
