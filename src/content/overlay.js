(function (ns) {
  "use strict";

  if (window.__JP_BLOCK_SUBS_OVERLAY__) return;
  window.__JP_BLOCK_SUBS_OVERLAY__ = true;

  const state = {
    enabled: true,
    showVi: true,
    showSidebar: false,
    offsetSec: 0,
    leadTimeSec: 0.35,
    video: null,
    blocks: [],
    activeIndex: -1,
    loopBlockId: null,
    videoKey: null,
    sourceLabel: "Chưa có phụ đề",
    lastMediaUrl: "",
    translatorStatus: { state: "idle", translated: 0, total: 0 },
  };

  let hostEl = null;
  let shadowRoot = null;
  let els = {};
  let toastTimer = null;

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    if (h > 0) return `${h}:${String(mm).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
    return `${String(mm).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function sendRuntimeMessage(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (response) => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve(response);
        });
      } catch (err) {
        reject(err);
      }
    });
  }

  const translator = new ns.PrefetchTranslator(
    async ({ contextLines, targetLines }) => {
      const res = await sendRuntimeMessage({
        type: "TRANSLATE_BATCH",
        contextLines,
        targetLines,
      });
      if (!res || !res.ok) {
        throw new Error((res && res.error) || "Lỗi dịch từ background");
      }
      return res.translations;
    },
    (blockId, viText) => {
      if (state.blocks[blockId]) {
        state.blocks[blockId].viText = viText;
      }
      if (state.videoKey) {
        ns.db.saveTranslation(state.videoKey, blockId, viText, "configured");
      }
      if (blockId === state.activeIndex) {
        renderActiveBlock();
      } else {
        updateBadge();
      }
      updateSidebarItem(blockId);
    },
    (status) => {
      state.translatorStatus = status;
      updateBadge();
    }
  );

  const syncCtrl = new ns.sync.VideoSyncController((idx) => {
    state.activeIndex = idx;
    if (idx >= 0) {
      translator.updateAnchor(idx);
    }
    renderActiveBlock();
    highlightSidebarActive(idx);
  });

  function showToast(text) {
    if (!els.toast) return;
    els.toast.textContent = text;
    els.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove("show");
    }, 1800);
  }

  function ensureUI() {
    if (hostEl) return;

    hostEl = document.createElement("div");
    hostEl.id = "jp-block-subs-host";
    hostEl.style.cssText = "position:absolute;inset:0;pointer-events:none;z-index:2147483640;";
    shadowRoot = hostEl.attachShadow({ mode: "open" });

    const cssUrl = chrome.runtime.getURL("src/content/overlay.css");
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = cssUrl;
    shadowRoot.appendChild(link);

    const layer = document.createElement("div");
    layer.className = "jp-sub-layer";
    layer.innerHTML = `
      <div class="jp-toast"></div>
      <div class="jp-drop-banner">Thả file .srt / .vtt / .ass để nạp phụ đề</div>
      <aside class="jp-sidebar hidden">
        <div class="jp-sidebar-header">
          <span class="jp-sidebar-title">Transcript (0)</span>
          <button type="button" data-action="close-sidebar" title="Đóng (T)">✕</button>
        </div>
        <div class="jp-sidebar-list"></div>
      </aside>
      <div class="jp-sub-card hidden">
        <div class="jp-line"></div>
        <div class="vi-line"></div>
        <div class="jp-sub-controls">
          <button type="button" data-action="seek" data-delta="-10" title="Tua lùi 10s (J / Shift+←)">-10s</button>
          <button type="button" data-action="seek" data-delta="-5" title="Tua lùi 5s (←)">-5s</button>
          <button type="button" data-action="jump" data-offset="-1" title="Câu trước (A)">‹ Câu</button>
          <button type="button" data-action="jump" data-offset="0" title="Nghe lại câu này (S)">↺</button>
          <button type="button" data-action="jump" data-offset="1" title="Câu sau (D)">Câu ›</button>
          <button type="button" data-action="loop" title="Lặp câu (R)">Loop</button>
          <button type="button" data-action="seek" data-delta="5" title="Tua tới 5s (→)">+5s</button>
          <button type="button" data-action="seek" data-delta="10" title="Tua tới 10s (L / Shift+→)">+10s</button>
          <button type="button" data-action="toggle-vi" title="Ẩn/hiện tiếng Việt (V)">VI</button>
          <button type="button" data-action="toggle-sidebar" title="Transcript (T)">List</button>
          <button type="button" data-action="offset" data-delta="-0.5" title="Sớm hơn 0.5s">−0.5s</button>
          <button type="button" data-action="offset" data-delta="0.5" title="Trễ hơn 0.5s">+0.5s</button>
          <span class="prefetch-badge" title="Số câu đã dịch sẵn phía trước">● +0</span>
        </div>
      </div>
    `;
    shadowRoot.appendChild(layer);

    els = {
      layer,
      toast: layer.querySelector(".jp-toast"),
      dropBanner: layer.querySelector(".jp-drop-banner"),
      sidebar: layer.querySelector(".jp-sidebar"),
      sidebarTitle: layer.querySelector(".jp-sidebar-title"),
      sidebarList: layer.querySelector(".jp-sidebar-list"),
      card: layer.querySelector(".jp-sub-card"),
      jpLine: layer.querySelector(".jp-line"),
      viLine: layer.querySelector(".vi-line"),
      loopBtn: layer.querySelector('[data-action="loop"]'),
      viBtn: layer.querySelector('[data-action="toggle-vi"]'),
      badge: layer.querySelector(".prefetch-badge"),
    };

    layer.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();

      const action = btn.dataset.action;
      if (action === "seek") seekBy(parseFloat(btn.dataset.delta));
      else if (action === "jump") jumpBlock(parseInt(btn.dataset.offset, 10));
      else if (action === "loop") toggleLoop();
      else if (action === "toggle-vi") toggleVi();
      else if (action === "toggle-sidebar") toggleSidebar();
      else if (action === "close-sidebar") setSidebar(false);
      else if (action === "offset") adjustOffset(parseFloat(btn.dataset.delta));
    });
  }

  function mountToTarget(video) {
    ensureUI();
    const target = ns.videoFinder.getMountTarget(video);
    if (target && hostEl.parentElement !== target) {
      target.appendChild(hostEl);
    }
  }

  function seekBy(deltaSec) {
    if (!state.video) return;
    const dur = Number.isFinite(state.video.duration) ? state.video.duration : Infinity;
    state.video.currentTime = Math.max(0, Math.min(dur, state.video.currentTime + deltaSec));
  }

  function jumpBlock(offset) {
    if (!state.video || state.blocks.length === 0) return;
    const base = state.activeIndex >= 0 ? state.activeIndex : 0;
    const targetIdx = Math.max(0, Math.min(state.blocks.length - 1, base + offset));
    const target = state.blocks[targetIdx];
    if (target) {
      state.video.currentTime = Math.max(0, target.startTime + state.offsetSec);
      if (state.loopBlockId !== null) {
        state.loopBlockId = target.id;
        syncCtrl.setLoopBlockId(target.id);
      }
    }
  }

  function toggleLoop() {
    if (state.loopBlockId !== null) {
      state.loopBlockId = null;
      syncCtrl.setLoopBlockId(null);
      showToast("Đã tắt lặp câu");
    } else if (state.activeIndex >= 0 && state.blocks[state.activeIndex]) {
      const id = state.blocks[state.activeIndex].id;
      state.loopBlockId = id;
      syncCtrl.setLoopBlockId(id);
      showToast(`Đang lặp câu #${id + 1}`);
    }
    if (els.loopBtn) {
      els.loopBtn.classList.toggle("active", state.loopBlockId !== null);
    }
  }

  function toggleVi() {
    state.showVi = !state.showVi;
    renderActiveBlock();
    showToast(state.showVi ? "Hiện phụ đề Việt" : "Ẩn phụ đề Việt");
  }

  function setSidebar(open) {
    state.showSidebar = Boolean(open);
    if (els.sidebar) {
      els.sidebar.classList.toggle("hidden", !state.showSidebar);
    }
  }

  function toggleSidebar() {
    setSidebar(!state.showSidebar);
  }

  function adjustOffset(delta) {
    state.offsetSec = Math.round((state.offsetSec + delta) * 10) / 10;
    syncCtrl.setOffset(state.offsetSec);
    showToast(`Offset: ${state.offsetSec >= 0 ? "+" : ""}${state.offsetSec.toFixed(1)}s`);
  }

  function updateBadge() {
    if (!els.badge) return;
    const ahead = translator.getBufferedAhead(state.activeIndex);
    if (state.translatorStatus.state === "error") {
      els.badge.textContent = `! lỗi dịch`;
      els.badge.title = state.translatorStatus.message || "Lỗi dịch";
      els.badge.classList.add("error");
    } else {
      els.badge.textContent = `● +${ahead}`;
      els.badge.title = `Đã dịch sẵn ${ahead} câu phía trước (${translator.getTranslatedCount()}/${state.blocks.length})`;
      els.badge.classList.remove("error");
    }
  }

  function renderActiveBlock() {
    if (!els.card) return;
    if (!state.enabled || state.blocks.length === 0 || state.activeIndex < 0) {
      els.card.classList.add("hidden");
      return;
    }

    const block = state.blocks[state.activeIndex];
    if (!block) {
      els.card.classList.add("hidden");
      return;
    }

    els.card.classList.remove("hidden");
    els.jpLine.textContent = block.jpText;

    if (state.showVi) {
      els.viLine.style.display = "block";
      const vi = block.viText || translator.getTranslation(block.id);
      if (vi) {
        els.viLine.textContent = vi;
        els.viLine.classList.remove("pending");
      } else {
        els.viLine.textContent = "Đang dịch trước...";
        els.viLine.classList.add("pending");
      }
    } else {
      els.viLine.style.display = "none";
    }

    if (els.viBtn) els.viBtn.classList.toggle("active", state.showVi);
    if (els.loopBtn) els.loopBtn.classList.toggle("active", state.loopBlockId === block.id);
    updateBadge();
  }

  function renderSidebar() {
    if (!els.sidebarList) return;
    els.sidebarTitle.textContent = `Transcript (${state.blocks.length})`;
    els.sidebarList.innerHTML = "";

    const frag = document.createDocumentFragment();
    state.blocks.forEach((b) => {
      const item = document.createElement("div");
      item.className = "jp-sidebar-item" + (b.id === state.activeIndex ? " active" : "");
      item.dataset.id = String(b.id);
      item.innerHTML = `
        <div class="jp-item-meta">
          <span>#${b.id + 1} · ${formatTime(b.startTime)}</span>
          <span class="jp-status-dot ${b.viText ? "ready" : ""}"></span>
        </div>
        <div class="jp-item-jp"></div>
        <div class="jp-item-vi"></div>
      `;
      item.querySelector(".jp-item-jp").textContent = b.jpText;
      item.querySelector(".jp-item-vi").textContent = b.viText || "";
      item.addEventListener("click", () => {
        if (state.video) {
          state.video.currentTime = Math.max(0, b.startTime + state.offsetSec);
        }
      });
      frag.appendChild(item);
    });
    els.sidebarList.appendChild(frag);
  }

  function updateSidebarItem(blockId) {
    if (!els.sidebarList) return;
    const item = els.sidebarList.querySelector(`.jp-sidebar-item[data-id="${blockId}"]`);
    if (!item || !state.blocks[blockId]) return;
    const viEl = item.querySelector(".jp-item-vi");
    const dot = item.querySelector(".jp-status-dot");
    if (viEl) viEl.textContent = state.blocks[blockId].viText || "";
    if (dot && state.blocks[blockId].viText) dot.classList.add("ready");
  }

  function highlightSidebarActive(activeIdx) {
    if (!els.sidebarList) return;
    els.sidebarList.querySelectorAll(".jp-sidebar-item.active").forEach((el) => {
      el.classList.remove("active");
    });
    if (activeIdx >= 0) {
      const el = els.sidebarList.querySelector(`.jp-sidebar-item[data-id="${activeIdx}"]`);
      if (el) {
        el.classList.add("active");
        if (state.showSidebar) {
          el.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      }
    }
  }

  async function applyRawCues(rawCues, sourceLabel) {
    if (!Array.isArray(rawCues) || rawCues.length === 0) return false;
    const blocks = ns.merger.mergeIntoSentenceBlocks(rawCues, {
      leadTimeSec: state.leadTimeSec,
    });
    if (blocks.length === 0) return false;

    const fingerprint = `${location.hostname}${location.pathname}|${blocks.length}|${blocks[0].jpText.slice(0, 20)}`;
    const videoKey = await ns.db.hashText(fingerprint);
    const cached = await ns.db.loadVideoTranslations(videoKey);

    blocks.forEach((b) => {
      if (cached.has(b.id)) {
        b.viText = cached.get(b.id);
      }
    });

    state.videoKey = videoKey;
    state.blocks = blocks;
    state.sourceLabel = sourceLabel;
    state.loopBlockId = null;

    syncCtrl.setBlocks(blocks);
    translator.setBlocks(blocks, cached);
    renderSidebar();
    renderActiveBlock();
    showToast(`Đã nạp ${blocks.length} câu (${sourceLabel})`);
    return true;
  }

  function scanTextTracks(video) {
    if (!video || !video.textTracks || state.blocks.length > 0) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      const track = video.textTracks[i];
      if (!track || !track.cues || track.cues.length === 0) continue;
      const rawCues = [];
      for (let j = 0; j < track.cues.length; j++) {
        const c = track.cues[j];
        if (c && c.text) {
          rawCues.push({ startTime: c.startTime, endTime: c.endTime, text: c.text });
        }
      }
      if (rawCues.length > 0) {
        applyRawCues(rawCues, `textTrack: ${track.language || "auto"}`);
        break;
      }
    }
  }

  // Receive intercepted subtitles from MAIN world
  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== "JP_BLOCK_SUBS_INTERCEPTOR") return;

    const { type, payload } = event.data;
    if (type === "MEDIA_URL" && payload && payload.url) {
      state.lastMediaUrl = payload.url;
    } else if (type === "SUBTITLE_PAYLOAD" && payload && payload.content) {
      const cues = ns.parsers.parseAuto(payload.content, payload.url);
      if (cues.length > 0) {
        applyRawCues(cues, "Network intercept");
      }
    }
  });

  // Global keyboard shortcuts
  window.addEventListener(
    "keydown",
    (e) => {
      if (!state.enabled || !state.video) return;
      const el = e.target;
      if (el && (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.isContentEditable)) {
        return;
      }

      const key = e.key.toLowerCase();
      let handled = true;

      if (key === "arrowleft") seekBy(e.shiftKey ? -10 : -5);
      else if (key === "arrowright") seekBy(e.shiftKey ? 10 : 5);
      else if (key === "j") seekBy(-10);
      else if (key === "l") seekBy(10);
      else if (key === "a") jumpBlock(-1);
      else if (key === "s") jumpBlock(0);
      else if (key === "d") jumpBlock(1);
      else if (key === "r") toggleLoop();
      else if (key === "v") toggleVi();
      else if (key === "t") toggleSidebar();
      else handled = false;

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  // Drag & Drop .srt / .vtt / .ass onto page
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
    dragDepth += 1;
    if (els.dropBanner) els.dropBanner.classList.add("active");
  });
  window.addEventListener("dragover", (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && els.dropBanner) els.dropBanner.classList.remove("active");
  });
  window.addEventListener("drop", (e) => {
    dragDepth = 0;
    if (els.dropBanner) els.dropBanner.classList.remove("active");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.(srt|vtt|ass|ssa|json3?|xml)$/i.test(file.name)) return;
    e.preventDefault();
    const reader = new FileReader();
    reader.onload = () => {
      const cues = ns.parsers.parseAuto(String(reader.result || ""), file.name);
      if (cues.length > 0) {
        applyRawCues(cues, file.name);
      } else {
        showToast("Không đọc được phụ đề trong file");
      }
    };
    reader.readAsText(file, "utf-8");
  });

  // Listen for popup commands
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === "GET_STATUS") {
      sendResponse({
        hasVideo: Boolean(state.video),
        blockCount: state.blocks.length,
        translatedCount: translator.getTranslatedCount(),
        sourceLabel: state.sourceLabel,
        enabled: state.enabled,
        showVi: state.showVi,
        showSidebar: state.showSidebar,
        offsetSec: state.offsetSec,
        lastMediaUrl: state.lastMediaUrl,
        translatorStatus: state.translatorStatus,
      });
      return false;
    }

    if (msg.type === "SET_ENABLED") {
      state.enabled = Boolean(msg.enabled);
      renderActiveBlock();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "TOGGLE_VI") {
      state.showVi = typeof msg.value === "boolean" ? msg.value : !state.showVi;
      renderActiveBlock();
      sendResponse({ ok: true, showVi: state.showVi });
      return false;
    }

    if (msg.type === "TOGGLE_SIDEBAR") {
      setSidebar(typeof msg.value === "boolean" ? msg.value : !state.showSidebar);
      sendResponse({ ok: true, showSidebar: state.showSidebar });
      return false;
    }

    if (msg.type === "ADJUST_OFFSET") {
      if (msg.reset) {
        state.offsetSec = 0;
        syncCtrl.setOffset(0);
        showToast("Offset: 0.0s");
      } else {
        adjustOffset(parseFloat(msg.delta) || 0);
      }
      sendResponse({ ok: true, offsetSec: state.offsetSec });
      return false;
    }

    if (msg.type === "LOAD_SUBTITLE_TEXT") {
      const cues = ns.parsers.parseAuto(msg.content || "", msg.filename || "");
      applyRawCues(cues, msg.filename || "File cục bộ").then((ok) => {
        sendResponse({ ok, count: cues.length });
      });
      return true;
    }

    if (msg.type === "LOAD_COMPANION_CUES") {
      applyRawCues(msg.cues || [], "Companion ASR").then((ok) => {
        sendResponse({ ok, count: (msg.cues || []).length });
      });
      return true;
    }

    if (msg.type === "RETRY_TRANSLATE") {
      translator.retry();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "CLEAR_CACHE") {
      ns.db.clearAllCache().then((ok) => {
        showToast(ok ? "Đã xóa cache dịch" : "Không thể xóa cache");
        sendResponse({ ok });
      });
      return true;
    }

    return false;
  });

  // Load saved preferences and watch for videos
  chrome.storage.local.get(["enabled", "showVi", "leadTimeSec"], (cfg) => {
    if (typeof cfg.enabled === "boolean") state.enabled = cfg.enabled;
    if (typeof cfg.showVi === "boolean") state.showVi = cfg.showVi;
    if (typeof cfg.leadTimeSec === "number") state.leadTimeSec = cfg.leadTimeSec;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.enabled) {
      state.enabled = Boolean(changes.enabled.newValue);
      renderActiveBlock();
    }
    if (changes.leadTimeSec && typeof changes.leadTimeSec.newValue === "number") {
      state.leadTimeSec = changes.leadTimeSec.newValue;
    }
  });

  ns.videoFinder.watchVideos((video, isFullscreenChange) => {
    if (!video) return;
    const isNewVideo = video !== state.video;
    state.video = video;
    mountToTarget(video);
    if (isNewVideo || isFullscreenChange) {
      syncCtrl.attach(video);
      scanTextTracks(video);
      renderActiveBlock();
    }
  });
})((window.JPBlockSubs = window.JPBlockSubs || {}));
