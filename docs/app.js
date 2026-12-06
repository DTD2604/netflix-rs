(function () {
  const REPO = "DTD2604/netflix-rs";
  const RELEASES_API = `https://api.github.com/repos/${REPO}/releases?per_page=5`;
  const FALLBACK_URL = `https://github.com/${REPO}/releases/latest`;

  // Theme preview switcher
  const previewWindow = document.getElementById("app-preview");
  document.querySelectorAll(".theme-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const theme = tab.getAttribute("data-preview-theme");
      if (!theme || !previewWindow) return;
      previewWindow.setAttribute("data-theme", theme);
      document.querySelectorAll(".theme-tab").forEach((t) => {
        const active = t === tab;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
    });
  });

  // Live subtitle preview controls
  const scaleSlider = document.getElementById("demo-sub-scale");
  const scaleVal = document.getElementById("demo-scale-val");
  const subCaption = document.getElementById("sub-demo-caption");
  const subBgCheck = document.getElementById("demo-sub-bg");

  if (scaleSlider && scaleVal && subCaption) {
    const syncScale = () => {
      const pct = Number(scaleSlider.value) || 115;
      scaleVal.textContent = `${pct}%`;
      subCaption.style.setProperty("--demo-scale", String(pct / 100));
    };
    scaleSlider.addEventListener("input", syncScale);
    syncScale();
  }

  if (subBgCheck && subCaption) {
    subBgCheck.addEventListener("change", () => {
      subCaption.classList.toggle("no-bg", !subBgCheck.checked);
    });
  }

  // Copy Gatekeeper command button
  const copyBtn = document.getElementById("copy-cmd-btn");
  const cmdEl = document.getElementById("gatekeeper-cmd");
  if (copyBtn && cmdEl) {
    copyBtn.addEventListener("click", async () => {
      const text = cmdEl.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "Đã chép";
      } catch (_) {
        copyBtn.textContent = "Hãy chọn & ⌘C";
      }
      setTimeout(() => {
        copyBtn.textContent = "Sao chép";
      }, 1800);
    });
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return "";
    try {
      return new Intl.DateTimeFormat("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }).format(new Date(iso));
    } catch (_) {
      return iso.slice(0, 10);
    }
  }

  function pickAsset(assets, ext) {
    const list = (assets || []).filter((a) =>
      a.name.toLowerCase().endsWith(ext.toLowerCase())
    );
    if (list.length === 0) return null;
    return (
      list.find((a) => a.name.toLowerCase().includes("universal")) || list[0]
    );
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (typeof text === "string") el.textContent = text;
    return el;
  }

  function appendInlineFormatted(parent, text) {
    const tokenRe = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+)/g;
    let lastIndex = 0;
    let match;
    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parent.appendChild(
          document.createTextNode(text.slice(lastIndex, match.index))
        );
      }
      const token = match[0];
      if (token.startsWith("**") && token.endsWith("**")) {
        parent.appendChild(createEl("strong", "", token.slice(2, -2)));
      } else if (token.startsWith("`") && token.endsWith("`")) {
        parent.appendChild(createEl("code", "", token.slice(1, -1)));
      } else if (token.startsWith("http")) {
        const a = createEl("a", "", token);
        a.href = token;
        a.target = "_blank";
        a.rel = "noopener";
        parent.appendChild(a);
      }
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < text.length) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex)));
    }
  }

  function renderReleaseNotes(rawText) {
    const wrapper = createEl("div", "release-notes");
    const lines = (rawText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      wrapper.appendChild(createEl("p", "", "Bản phát hành cho macOS."));
      return wrapper;
    }

    let currentList = null;
    for (const line of lines) {
      if (line.startsWith("- ") || line.startsWith("* ")) {
        if (!currentList) {
          currentList = createEl("ul");
          wrapper.appendChild(currentList);
        }
        const li = createEl("li");
        appendInlineFormatted(li, line.slice(2).trim());
        currentList.appendChild(li);
      } else {
        currentList = null;
        const clean = line.replace(/^#{1,6}\s+/, "");
        const p = createEl("p");
        appendInlineFormatted(p, clean);
        wrapper.appendChild(p);
      }
    }
    return wrapper;
  }

  function renderFallbackRelease(container, message) {
    container.innerHTML = "";
    const box = createEl("div", "release-item");
    const top = createEl("div", "release-top");
    const titleWrap = createEl("div", "release-title-wrap");
    titleWrap.appendChild(createEl("h3", "", "Netflix for macOS"));
    titleWrap.appendChild(createEl("span", "release-tag", "v0.4.0"));
    top.appendChild(titleWrap);
    box.appendChild(top);
    box.appendChild(createEl("p", "release-notes", message));

    const actions = createEl("div", "release-assets");
    const ghLink = createEl("a", "btn btn-sm btn-primary", "Mở trang Releases trên GitHub");
    ghLink.href = FALLBACK_URL;
    ghLink.target = "_blank";
    ghLink.rel = "noopener";
    actions.appendChild(ghLink);
    box.appendChild(actions);
    container.appendChild(box);
  }

  async function loadReleases() {
    const listEl = document.getElementById("releases-list");
    const navBtn = document.getElementById("nav-download-btn");
    const heroDmgBtn = document.getElementById("hero-dmg-btn");
    const heroDmgLabel = document.getElementById("hero-dmg-label");
    const heroZipBtn = document.getElementById("hero-zip-btn");
    const specVer = document.getElementById("spec-version");
    const specSize = document.getElementById("spec-size");

    try {
      const res = await fetch(RELEASES_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const rawReleases = await res.json();
      const releases = (Array.isArray(rawReleases) ? rawReleases : []).filter(
        (r) => !r.draft && !r.prerelease
      );

      if (releases.length === 0) {
        if (listEl) {
          renderFallbackRelease(
            listEl,
            "Chưa có bản phát hành công khai nào trên GitHub Releases. Sau khi push code và chạy GitHub Actions, các bản tải sẽ tự động hiển thị tại đây."
          );
        }
        return;
      }

      const latest = releases[0];
      const latestDmg = pickAsset(latest.assets, ".dmg");
      const latestZip = pickAsset(latest.assets, ".zip");
      const primaryUrl =
        (latestDmg && latestDmg.browser_download_url) ||
        (latestZip && latestZip.browser_download_url) ||
        latest.html_url ||
        FALLBACK_URL;

      if (navBtn) navBtn.href = primaryUrl;
      if (heroDmgBtn) heroDmgBtn.href = primaryUrl;
      if (heroDmgLabel) {
        heroDmgLabel.textContent = latestDmg
          ? `Tải ${latest.tag_name} (.dmg)`
          : `Tải ${latest.tag_name}`;
      }
      if (heroZipBtn) {
        if (latestZip) {
          heroZipBtn.href = latestZip.browser_download_url;
        } else {
          heroZipBtn.style.display = "none";
        }
      }
      if (specVer) specVer.textContent = latest.tag_name || "v0.4.0";
      if (specSize) {
        const sizeBytes =
          (latestDmg && latestDmg.size) || (latestZip && latestZip.size) || 0;
        if (sizeBytes > 0) specSize.textContent = formatBytes(sizeBytes);
      }

      if (!listEl) return;
      listEl.innerHTML = "";

      releases.forEach((rel) => {
        const item = createEl("article", "release-item");
        const top = createEl("div", "release-top");
        const titleWrap = createEl("div", "release-title-wrap");
        titleWrap.appendChild(
          createEl("h3", "", rel.name || `Netflix for macOS ${rel.tag_name}`)
        );
        titleWrap.appendChild(createEl("span", "release-tag", rel.tag_name));
        top.appendChild(titleWrap);
        top.appendChild(
          createEl("span", "release-date", formatDate(rel.published_at))
        );
        item.appendChild(top);

        const notesText = (rel.body || "").trim();
        item.appendChild(renderReleaseNotes(notesText));

        const assetsWrap = createEl("div", "release-assets");
        const dmg = pickAsset(rel.assets, ".dmg");
        const zip = pickAsset(rel.assets, ".zip");

        if (dmg) {
          const btn = createEl(
            "a",
            "btn btn-sm btn-primary",
            `Tải .dmg (${formatBytes(dmg.size)})`
          );
          btn.href = dmg.browser_download_url;
          assetsWrap.appendChild(btn);
        }
        if (zip) {
          const btn = createEl(
            "a",
            "btn btn-sm btn-ghost",
            `Tải .zip (${formatBytes(zip.size)})`
          );
          btn.href = zip.browser_download_url;
          assetsWrap.appendChild(btn);
        }
        if (!dmg && !zip && rel.html_url) {
          const btn = createEl("a", "btn btn-sm btn-ghost", "Xem trên GitHub");
          btn.href = rel.html_url;
          btn.target = "_blank";
          btn.rel = "noopener";
          assetsWrap.appendChild(btn);
        }

        item.appendChild(assetsWrap);
        listEl.appendChild(item);
      });
    } catch (_) {
      if (listEl) {
        renderFallbackRelease(
          listEl,
          "Không tải được danh sách phát hành trực tiếp từ GitHub API. Bạn có thể mở trực tiếp trang Releases để tải bản mới nhất."
        );
      }
    }
  }

  loadReleases();
})();
