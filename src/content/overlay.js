(function (ns) {
  "use strict";

  if (window.__JP_BLOCK_SUBS_OVERLAY__) return;
  window.__JP_BLOCK_SUBS_OVERLAY__ = true;

  const state = {
    enabled: true,
    showVi: true,
    showSidebar: false,
    useShadowDom: false, // Default Light DOM so Yomitan/10ten/Mazii/Rikaikun work natively
    hoverPause: true,
    furiganaMode: "off", // "off" | "always" | "hover"
    jpFontSize: 22,
    viFontSize: 16,
    bgOpacity: 0.8,
    bottomOffsetPx: 64,
    offsetSec: 0,
    leadTimeSec: 0.35,
    modelName: "gpt-4o-mini",
    video: null,
    rawCues: [],
    blocks: [],
    activeIndex: -1,
    loopBlockId: null,
    videoKey: null,
    sourceLabel: "Chưa có phụ đề",
    lastMediaUrl: "",
    pausedByHover: false,
    translatorStatus: { state: "idle", translated: 0, total: 0 },
    readyUntilSec: 0,
  };

  let hostEl = null;
  let rootNode = null; // hostEl (Light DOM) or ShadowRoot
  let els = {};
  let toastTimer = null;
  let prefetchSession = null;
  let cueApplyGeneration = 0;
  let autoAttemptedVideo = null;
  let settingsLoaded = false;

  // Start once per video when both the player and a media source are available.
  // Do not replace an existing subtitle track or retry a failed job in a loop.
  function maybeAutoPrefetch() {
    const video = state.video;
    if (!settingsLoaded || !state.enabled || !video || video.paused ||
        prefetchSession || state.blocks.length || autoAttemptedVideo === video) return;
    const mediaUrl = state.lastMediaUrl || (/^https?:/.test(video.currentSrc || "") ? video.currentSrc : "");
    if (!mediaUrl) return;
    autoAttemptedVideo = video;
    sendRuntimeMessage({ type: "PREFETCH_AUDIO", mediaUrl, pageUrl: location.href,
      startAtSec: Math.max(0, Number(video.currentTime) || 0) })
      .then(result => { if (!result?.ok) showToast(result?.error || "Không thể bắt đầu prefetch"); })
      .catch(error => showToast(error.message));
  }

  async function waitForTranslations(session) {
    const deadline = Date.now() + 120000;
    while (prefetchSession === session) {
      if (state.translatorStatus.state === "error")
        throw new Error(state.translatorStatus.message || "Dịch thất bại");
      if (state.blocks.length && state.blocks.every(b => b.viText || translator.getTranslation(b.id))) return;
      if (Date.now() > deadline) throw new Error("Hết thời gian chờ dịch phụ đề");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("Prefetch đã hủy");
  }

  function endPrefetch(ok, error) {
    const session = prefetchSession;
    if (!session) return;
    prefetchSession = null;
    session.video.removeEventListener("seeking", session.seek);
    session.video.removeEventListener("timeupdate", session.timeUpdate);
    session.panel.remove();
    if (!ok) {
      showToast(error || "Xử lý thất bại.");
    }
  }

  function beginPrefetch(meta = {}) {
    const video = state.video;
    if (!video || prefetchSession) return false;
    ensureUI();
    const panel = document.createElement("div");
    panel.className = "jp-prefetch-panel";
    panel.setAttribute("role", "status");
    panel.innerHTML = '<strong>JP Block Subs · Prefetch</strong><span class="jp-prefetch-status"></span><button type="button">Hủy</button>';
    panel.querySelector(".jp-prefetch-status").textContent = "Đang chuẩn bị...";
    const session = {
      video, panel, jobId: meta.jobId || null,
      mediaUrl: meta.mediaUrl || "", modelKey: meta.modelKey || "",
      pageUrl: meta.pageUrl || location.href, readyUntilSec: 0,
      audioReadyUntilSec: 0, moreAvailable: false, continuationRequested: false,
    };
    // A seek cancels the old job and restarts from the new timeline position.
    session.seek = () => {
      if (prefetchSession !== session) return;
      const restart = session.mediaUrl && session.modelKey ? {
        mediaUrl: session.mediaUrl, modelKey: session.modelKey, pageUrl: session.pageUrl,
      } : null;
      endPrefetch(false, "Đã hủy prefetch cũ; đang ưu tiên vị trí vừa tua...");
      sendRuntimeMessage({ type: "PREFETCH_CANCEL" }).then(() => {
        if (!restart || state.video !== video) return;
        return sendRuntimeMessage({
          type: "PREFETCH_AUDIO", ...restart,
          startAtSec: Math.max(0, Number(video.currentTime) || 0),
        });
      }).catch(() => {});
    };
    session.timeUpdate = () => maybeContinuePrefetch(session);
    prefetchSession = session;
    video.addEventListener("seeking", session.seek);
    video.addEventListener("timeupdate", session.timeUpdate);
    panel.querySelector("button").addEventListener("click", () => {
      endPrefetch(false, "Đã hủy.");
      sendRuntimeMessage({ type: "PREFETCH_CANCEL" }).catch(() => {});
    });
    rootNode.appendChild(panel);
    return true;
  }

  function maybeContinuePrefetch(session) {
    if (prefetchSession !== session || !session.moreAvailable || session.continuationRequested) return;
    const currentTime = Math.max(0, Number(session.video.currentTime) || 0);
    const nextStart = Math.max(Number(session.audioReadyUntilSec) || 0, currentTime);
    if (nextStart - currentTime > 45) return;
    session.continuationRequested = true;
    sendRuntimeMessage({
      type: "PREFETCH_AUDIO", mediaUrl: session.mediaUrl, modelKey: session.modelKey,
      pageUrl: session.pageUrl, startAtSec: nextStart, continuation: true,
    }).then(result => {
      if (result?.jobId && prefetchSession === session) session.jobId = result.jobId;
      if (!result?.ok && prefetchSession === session) {
        session.continuationRequested = false;
        const node = session.panel.querySelector(".jp-prefetch-status");
        if (node) node.textContent = result?.error || "Không thể tiếp tục prefetch";
      }
    }).catch(error => {
      if (prefetchSession === session) {
        session.continuationRequested = false;
        const node = session.panel.querySelector(".jp-prefetch-status");
        if (node) node.textContent = error?.message || "Không thể tiếp tục prefetch";
      }
    });
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    const h = Math.floor(m / 60);
    const mm = m % 60;
    if (h > 0) return `${h}:${String(mm).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
    return `${String(mm).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function formatSrtTime(sec) {
    const totalMs = Math.max(0, Math.round((sec || 0) * 1000));
    const h = Math.floor(totalMs / 3600000);
    const m = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return (
      `${String(h).padStart(2, "0")}:` +
      `${String(m).padStart(2, "0")}:` +
      `${String(s).padStart(2, "0")},` +
      `${String(ms).padStart(3, "0")}`
    );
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
      return {
        translations: res.translations,
        mode: res.mode || "openai-compatible",
        modelName: res.modelName || state.modelName,
        usage: res.usage || null,
        latencyMs: Number(res.latencyMs) || 0,
        warning: res.warning || "",
      };
    },
    (blockId, viText, meta) => {
      if (state.blocks[blockId]) {
        state.blocks[blockId].viText = viText;
      }
      const mode = meta && meta.mode;
      const model = (meta && meta.modelName) || state.modelName;
      if (state.videoKey && mode !== "placeholder") {
        ns.db.saveTranslation(state.videoKey, blockId, viText, model, state.blocks[blockId]?.jpText);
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
      const currentVideoTime = Math.max(0, (Number(state.video?.currentTime) || 0) - state.offsetSec);
      const candidate = state.activeIndex >= 0 ? state.activeIndex
        : state.blocks.findIndex(block => Number(block.endTime) >= currentVideoTime);
      const anchor = Math.max(0, candidate);
      const ahead = candidate >= 0 ? translator.getBufferedAhead(anchor) : 0;
      state.readyUntilSec = ahead > 0
        ? Number(state.blocks[Math.min(state.blocks.length - 1, anchor + ahead - 1)]?.endTime) || 0
        : Number(state.video?.currentTime) || 0;
      if (prefetchSession) {
        const label = status.state === "error" ? `Lỗi dịch: ${status.message || "không rõ"}`
          : ahead > 0 ? `Phụ đề đã dịch sẵn đến ${formatTime(state.readyUntilSec)} (${ahead} câu)`
          : `Đang dịch trước (${status.translated || 0}/${status.total || 0})`;
        const node = prefetchSession.panel.querySelector(".jp-prefetch-status");
        if (node) node.textContent = label;
      }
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

  function applyStyleVars() {
    if (!hostEl) return;
    hostEl.style.setProperty("--jbs-jp-size", `${state.jpFontSize}px`);
    hostEl.style.setProperty("--jbs-vi-size", `${state.viFontSize}px`);
    hostEl.style.setProperty("--jbs-bg-opacity", String(state.bgOpacity));
    hostEl.style.setProperty("--jbs-bottom-offset", `${state.bottomOffsetPx}px`);
  }

  function injectLightDomStylesheet() {
    const styleId = "jp-block-subs-stylesheet";
    if (document.getElementById(styleId)) return;
    const link = document.createElement("link");
    link.id = styleId;
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("src/content/overlay.css");
    (document.head || document.documentElement).appendChild(link);
  }

  function ensureUI() {
    if (hostEl) return;

    hostEl = document.createElement("div");
    hostEl.id = "jp-block-subs-host";
    applyStyleVars();

    if (state.useShadowDom) {
      const shadow = hostEl.attachShadow({ mode: "open" });
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = chrome.runtime.getURL("src/content/overlay.css");
      shadow.appendChild(link);
      rootNode = shadow;
    } else {
      injectLightDomStylesheet();
      rootNode = hostEl;
    }

    const layer = document.createElement("div");
    layer.className = "jp-sub-layer";
    layer.innerHTML = `
      <div class="jp-toast"></div>
      <div class="jp-drop-banner">Thả file .srt / .vtt / .ass để nạp phụ đề</div>
      <aside class="jp-sidebar hidden">
        <div class="jp-sidebar-header">
          <span class="jp-sidebar-title">Transcript (0)</span>
          <div class="jp-sidebar-actions">
            <button type="button" data-action="export-srt" title="Xuất file .srt song ngữ">Export .srt</button>
            <button type="button" data-action="close-sidebar" title="Đóng (T)">✕</button>
          </div>
        </div>
        <div class="jp-sidebar-list"></div>
      </aside>
      <div class="jp-sub-card hidden">
        <div class="jp-line" lang="ja"></div>
        <div class="vi-line" lang="vi"></div>
        <div class="jp-sub-controls">
          <button type="button" data-action="seek" data-delta="-10" title="Tua lùi 10s (J / Shift+←)">-10s</button>
          <button type="button" data-action="seek" data-delta="-5" title="Tua lùi 5s (←)">-5s</button>
          <button type="button" data-action="jump" data-offset="-1" title="Câu trước (A)">‹ Câu</button>
          <button type="button" data-action="jump" data-offset="0" title="Nghe lại câu này (S)">↺</button>
          <button type="button" data-action="jump" data-offset="1" title="Câu sau (D)">Câu ›</button>
          <button type="button" data-action="loop" title="Lặp câu (R)">Loop</button>
          <button type="button" data-action="seek" data-delta="5" title="Tua tới 5s (→)">+5s</button>
          <button type="button" data-action="seek" data-delta="10" title="Tua tới 10s (L / Shift+→)">+10s</button>
          <button type="button" data-action="toggle-furi" title="Bật/tắt Furigana (F)">FG</button>
          <button type="button" data-action="toggle-vi" title="Ẩn/hiện tiếng Việt (V)">VI</button>
          <button type="button" data-action="toggle-sidebar" title="Transcript (T)">List</button>
          <button type="button" data-action="offset" data-delta="-0.5" title="Sớm hơn 0.5s">−0.5s</button>
          <button type="button" data-action="offset" data-delta="0.5" title="Trễ hơn 0.5s">+0.5s</button>
          <span class="prefetch-badge" title="Số câu đã dịch sẵn phía trước">● +0</span>
        </div>
      </div>
    `;
    rootNode.appendChild(layer);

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
      furiBtn: layer.querySelector('[data-action="toggle-furi"]'),
      badge: layer.querySelector(".prefetch-badge"),
    };

    // Hover-to-pause on Japanese line so external dictionary lookup is effortless
    els.jpLine.addEventListener("mouseenter", () => {
      if (!state.hoverPause || !state.video || state.video.paused) return;
      state.pausedByHover = true;
      state.video.pause();
    });
    els.jpLine.addEventListener("mouseleave", () => {
      if (!state.pausedByHover || !state.video) return;
      state.pausedByHover = false;
      state.video.play().catch(() => {});
    });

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
      else if (action === "toggle-furi") cycleFurigana();
      else if (action === "toggle-sidebar") toggleSidebar();
      else if (action === "close-sidebar") setSidebar(false);
      else if (action === "export-srt") exportBilingualSrt();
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

  function cycleFurigana() {
    const order = ["off", "always", "hover"];
    const nextIdx = (order.indexOf(state.furiganaMode) + 1) % order.length;
    state.furiganaMode = order[nextIdx];
    chrome.storage.local.set({ furiganaMode: state.furiganaMode });
    renderActiveBlock();
    const labels = {
      off: "Furigana: Tắt",
      always: "Furigana: Luôn hiện (cần <ruby>)",
      hover: "Furigana: Hiện khi di chuột",
    };
    showToast(labels[state.furiganaMode]);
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

  function exportBilingualSrt() {
    if (!state.blocks.length) {
      showToast("Chưa có phụ đề để xuất");
      return;
    }
    const lines = state.blocks.map((b, i) => {
      const vi = b.viText || translator.getTranslation(b.id) || "";
      const text = vi ? `${b.jpText}\n${vi}` : b.jpText;
      return `${i + 1}\n${formatSrtTime(b.startTime)} --> ${formatSrtTime(b.endTime)}\n${text}\n`;
    });
    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `jp-block-subs-${Date.now()}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Đã xuất ${state.blocks.length} câu (.srt)`);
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
      const metrics = state.translatorStatus.metrics;
      const usage = metrics?.totalTokens ? ` · ${metrics.totalTokens.toLocaleString()} tokens / ${metrics.requests} request` : "";
      const latency = metrics?.latencyMs ? ` · ${(metrics.latencyMs / 1000).toFixed(1)}s API` : "";
      els.badge.title = `Đã dịch sẵn ${ahead} câu phía trước (${translator.getTranslatedCount()}/${state.blocks.length})${usage}${latency}`;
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
    els.jpLine.classList.toggle("furi-hover", state.furiganaMode === "hover");

    if (state.showVi) {
      els.viLine.style.display = "block";
      const vi = block.viText || translator.getTranslation(block.id);
      const display = ns.translationDisplay.resolve(vi, state.translatorStatus);
      els.viLine.textContent = display.text;
      els.viLine.title = display.title;
      els.viLine.classList.toggle("pending", display.state === "pending");
      els.viLine.classList.toggle("error", display.state === "error");
    } else {
      els.viLine.style.display = "none";
    }

    if (els.viBtn) els.viBtn.classList.toggle("active", state.showVi);
    if (els.furiBtn) els.furiBtn.classList.toggle("active", state.furiganaMode !== "off");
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
        <div class="jp-item-jp" lang="ja"></div>
        <div class="jp-item-vi" lang="vi"></div>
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

  async function applyRawCues(rawCues, sourceLabel, preserveExistingTranslations = false) {
    if (!Array.isArray(rawCues) || rawCues.length === 0) return false;
    const generation = ++cueApplyGeneration;
    const video = state.video;
    const session = prefetchSession;
    state.rawCues = rawCues.slice();
    const blocks = ns.merger.mergeIntoSentenceBlocks(rawCues, {
      leadTimeSec: state.leadTimeSec,
    });
    if (blocks.length === 0) return false;

    const fingerprint = `${location.origin}${location.pathname}${location.search}`;
    const videoKey = await ns.db.hashText(fingerprint);
    const cached = await ns.db.loadVideoTranslations(videoKey, state.modelName, blocks);
    // Ignore stale asynchronous cache lookups after a seek or video replacement.
    if (generation !== cueApplyGeneration || video !== state.video || session !== prefetchSession) return false;

    if (preserveExistingTranslations && state.blocks.length > 0) {
      const byText = new Map();
      state.blocks.forEach((b) => {
        const vi = b.viText || translator.getTranslation(b.id);
        if (vi) byText.set(b.jpText, vi);
      });
      blocks.forEach((b) => {
        if (cached.has(b.id)) b.viText = cached.get(b.id);
        else if (byText.has(b.jpText)) {
          b.viText = byText.get(b.jpText);
          cached.set(b.id, b.viText);
        }
      });
    } else {
      blocks.forEach((b) => {
        if (cached.has(b.id)) b.viText = cached.get(b.id);
      });
    }

    state.videoKey = videoKey;
    state.blocks = blocks;
    state.sourceLabel = sourceLabel;
    state.loopBlockId = null;

    syncCtrl.setBlocks(blocks);
    translator.setBlocks(blocks, cached, preserveExistingTranslations);
    renderSidebar();
    renderActiveBlock();
    if (!preserveExistingTranslations) {
      showToast(`Đã nạp ${blocks.length} câu (${sourceLabel})`);
    }
    return true;
  }

  async function appendRawCues(newCues, sourceLabel) {
    if (!Array.isArray(newCues) || newCues.length === 0) return false;
    const merged = state.rawCues.concat(newCues);
    return applyRawCues(merged, sourceLabel || state.sourceLabel, true);
  }

  function remergeWithLeadTime() {
    if (state.rawCues.length === 0) return;
    applyRawCues(state.rawCues, state.sourceLabel, true);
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

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data) return;
    if (event.data.source !== "JP_BLOCK_SUBS_INTERCEPTOR") return;

    const { type, payload } = event.data;
    if (type === "MEDIA_URL" && payload && payload.url) {
      state.lastMediaUrl = payload.url;
      maybeAutoPrefetch();
    } else if (type === "SUBTITLE_PAYLOAD" && payload && payload.content) {
      const cues = ns.parsers.parseAuto(payload.content, payload.url);
      if (cues.length > 0) {
        applyRawCues(cues, "Network intercept");
      }
    }
  });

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
      else if (key === "f") cycleFurigana();
      else if (key === "t") toggleSidebar();
      else handled = false;

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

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

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === "PREFETCH_BEGIN") {
      sendResponse({ ok: beginPrefetch(msg) });
      return false;
    }
    if (msg.type === "PREFETCH_WINDOW_BEGIN") {
      if (prefetchSession) {
        prefetchSession.jobId = msg.jobId || prefetchSession.jobId;
        prefetchSession.continuationRequested = true;
        prefetchSession.panel.querySelector(".jp-prefetch-status").textContent = `Đang nạp tiếp từ ${formatTime(msg.startAtSec)}...`;
      }
      sendResponse({ ok: Boolean(prefetchSession) });
      return false;
    }
    if (msg.type === "PREFETCH_WINDOW_DONE") {
      if (prefetchSession && (!msg.jobId || prefetchSession.jobId === msg.jobId)) {
        prefetchSession.readyUntilSec = Number(msg.readyUntilSec) || 0;
        prefetchSession.audioReadyUntilSec = prefetchSession.readyUntilSec;
        prefetchSession.moreAvailable = true;
        prefetchSession.continuationRequested = false;
        prefetchSession.panel.querySelector(".jp-prefetch-status").textContent = `Đã prefetch đến ${formatTime(prefetchSession.readyUntilSec)} · đang chờ phát tới vùng tiếp theo`;
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "PREFETCH_STATUS") {
      if (prefetchSession && (!msg.jobId || prefetchSession.jobId === msg.jobId)) {
        if (Number(msg.readyUntilSec) > 0) prefetchSession.audioReadyUntilSec = Number(msg.readyUntilSec);
        prefetchSession.panel.querySelector(".jp-prefetch-status").textContent = msg.message || "Đang xử lý...";
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "PREFETCH_FALLBACK") {
      if (msg.jobId && (!prefetchSession || prefetchSession.jobId !== msg.jobId)) {
        sendResponse({ ok: false, stale: true });
        return false;
      }
      showToast(msg.message || "Đã chuyển sang realtime audio capture.");
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "PREFETCH_END") {
      if (msg.jobId && (!prefetchSession || prefetchSession.jobId !== msg.jobId)) {
        sendResponse({ ok: false, stale: true });
        return false;
      }
      endPrefetch(Boolean(msg.ok), msg.error);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "GET_STATUS") {
      sendResponse({
        hasVideo: Boolean(state.video),
        videoCurrentTime: Number(state.video?.currentTime) || 0,
        blockCount: state.blocks.length,
        firstCueStartTime: state.blocks.length ? state.blocks[0].startTime : null,
        lastCueEndTime: state.blocks.length ? state.blocks[state.blocks.length - 1].endTime : null,
        translatedCount: translator.getTranslatedCount(),
        sourceLabel: state.sourceLabel,
        enabled: state.enabled,
        showVi: state.showVi,
        showSidebar: state.showSidebar,
        offsetSec: state.offsetSec,
        furiganaMode: state.furiganaMode,
        hoverPause: state.hoverPause,
        lastMediaUrl: state.lastMediaUrl || (/^https?:/.test(state.video?.currentSrc || "") ? state.video.currentSrc : ""),
        translatorStatus: state.translatorStatus,
        readyUntilSec: state.readyUntilSec,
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

    if (msg.type === "LOAD_PREFETCH_CUES") {
      const session = prefetchSession;
      (async () => {
        if (!session) throw new Error("Prefetch đã hủy");
        const ok = await applyRawCues(msg.cues || [], msg.sourceLabel || "Prefetch ASR");
        if (!ok) throw new Error("Không có cue hợp lệ");
        // Wait for the translator to finish before unlocking playback.
        while (prefetchSession === session && state.translatorStatus.state !== "done") {
          if (state.translatorStatus.state === "error") throw new Error(state.translatorStatus.message || "Dịch thất bại");
          await new Promise(resolve => setTimeout(resolve, 250));
        }
        if (prefetchSession !== session) throw new Error("Đã hủy prefetch");
        if (state.blocks.some(b => !b.viText && !translator.getTranslation(b.id))) throw new Error("Chưa dịch đủ phụ đề");
        if (state.blocks.some(b => (b.viText || "").startsWith("[Chưa đặt API Key]"))) throw new Error("Cần cấu hình API key dịch để hoàn tất prefetch");
        sendResponse({ ok: true, count: state.blocks.length });
      })().catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }

    if (msg.type === "LOAD_COMPANION_CUES") {
      applyRawCues(msg.cues || [], msg.sourceLabel || "Companion ASR").then((ok) => {
        sendResponse({ ok, count: (msg.cues || []).length });
      });
      return true;
    }

    if (msg.type === "APPEND_ASR_CUES") {
      if (msg.jobId && (!prefetchSession || prefetchSession.jobId !== msg.jobId)) {
        sendResponse({ ok: false, stale: true });
        return false;
      }
      {
        ns.prefetch.appendAsrCues(
          msg.cues || [],
          msg.sourceLabel || "Realtime ASR",
          appendRawCues
        ).then(
          result => sendResponse({ ok: true, count: state.blocks.length, accepted: result.count }),
          error => sendResponse({ ok: false, error: error.message })
        );
      }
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

  chrome.storage.local.get(
    [
      "enabled",
      "showVi",
      "leadTimeSec",
      "modelName",
      "hoverPause",
      "furiganaMode",
      "jpFontSize",
      "viFontSize",
      "bgOpacity",
      "bottomOffsetPx",
    ],
    (cfg) => {
      if (typeof cfg.enabled === "boolean") state.enabled = cfg.enabled;
      if (typeof cfg.showVi === "boolean") state.showVi = cfg.showVi;
      if (typeof cfg.leadTimeSec === "number") state.leadTimeSec = cfg.leadTimeSec;
      if (typeof cfg.modelName === "string") state.modelName = cfg.modelName;
      if (typeof cfg.hoverPause === "boolean") state.hoverPause = cfg.hoverPause;
      if (typeof cfg.furiganaMode === "string") state.furiganaMode = cfg.furiganaMode;
      if (typeof cfg.jpFontSize === "number") state.jpFontSize = cfg.jpFontSize;
      if (typeof cfg.viFontSize === "number") state.viFontSize = cfg.viFontSize;
      if (typeof cfg.bgOpacity === "number") state.bgOpacity = cfg.bgOpacity;
      if (typeof cfg.bottomOffsetPx === "number") state.bottomOffsetPx = cfg.bottomOffsetPx;
      applyStyleVars();
      settingsLoaded = true;
      maybeAutoPrefetch();
    }
  );

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.enabled) {
      state.enabled = Boolean(changes.enabled.newValue);
      renderActiveBlock();
    }
    if (changes.modelName && typeof changes.modelName.newValue === "string") {
      state.modelName = changes.modelName.newValue;
    }
    if (changes.hoverPause) {
      state.hoverPause = Boolean(changes.hoverPause.newValue);
    }
    if (changes.furiganaMode && typeof changes.furiganaMode.newValue === "string") {
      state.furiganaMode = changes.furiganaMode.newValue;
      renderActiveBlock();
    }
    if (changes.leadTimeSec && typeof changes.leadTimeSec.newValue === "number") {
      state.leadTimeSec = changes.leadTimeSec.newValue;
      remergeWithLeadTime();
    }
    if (changes.jpFontSize) state.jpFontSize = Number(changes.jpFontSize.newValue) || 22;
    if (changes.viFontSize) state.viFontSize = Number(changes.viFontSize.newValue) || 16;
    if (changes.bgOpacity) state.bgOpacity = Number(changes.bgOpacity.newValue) || 0.8;
    if (changes.bottomOffsetPx) state.bottomOffsetPx = Number(changes.bottomOffsetPx.newValue) || 64;
    applyStyleVars();
  });

  ns.videoFinder.watchVideos((video, isFullscreenChange) => {
    const isNewVideo = video !== state.video;
    if (isNewVideo && prefetchSession) {
      endPrefetch(false, "Đã hủy prefetch vì trang chuyển sang video khác.");
      sendRuntimeMessage({ type: "PREFETCH_CANCEL" }).catch(() => {});
    }
    if (isNewVideo && state.video) state.video.removeEventListener("play", maybeAutoPrefetch);
    state.video = video || null;
    if (isNewVideo && video) video.addEventListener("play", maybeAutoPrefetch);
    if (!video) {
      syncCtrl.attach(null);
      return;
    }
    mountToTarget(video);
    if (isNewVideo || isFullscreenChange) {
      syncCtrl.attach(video);
      scanTextTracks(video);
      renderActiveBlock();
    }
    maybeAutoPrefetch();
  });
})((window.JPBlockSubs = window.JPBlockSubs || {}));
