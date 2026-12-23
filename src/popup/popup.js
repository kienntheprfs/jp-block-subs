(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  let activeTab = null;
  let lastMediaUrl = "";
  let asrPollTimer = null;
  let prefetchPollTimer = null;
  let lastPrefetchResult = null;

  function pollPrefetch() {
    if (!activeTab) return;
    chrome.runtime.sendMessage({ type: "GET_PREFETCH_STATUS", tabId: activeTab.id }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) return;
      $("btnPrefetchAudio").disabled = res.running;
      if (res.running) lastPrefetchResult = null;
      const resultKey = JSON.stringify(res.result);
      if (!res.running && res.result && resultKey !== lastPrefetchResult) {
        lastPrefetchResult = resultKey;
        if (res.result.fallback === "realtime") {
          showMessage(`Prefetch không khả thi; đã chuyển sang realtime. ${res.result.error || ""}`, false, 10000);
        } else {
          showMessage(res.result.ok ? `Đã nạp ${res.result.count} câu phụ đề.` : res.result.error || "Prefetch thất bại", !res.result.ok, 10000);
        }
        refreshStatus();
      }
    });
  }

  function showMessage(text, isError = false, durationMs = 3500) {
    const el = $("messageBar");
    el.textContent = text;
    el.classList.toggle("error", isError);
    el.classList.remove("hidden");
    clearTimeout(showMessage._timer);
    const delay = isError ? Math.max(durationMs, 7000) : durationMs;
    showMessage._timer = setTimeout(() => el.classList.add("hidden"), delay);
  }

  async function getActiveTab() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] || null;
  }

  function sendTabMessage(tabId, msg) {
    return new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(res);
      });
    });
  }

  async function refreshStatus() {
    if (!activeTab) return;
    try {
      const status = await sendTabMessage(activeTab.id, { type: "GET_STATUS" });
      if (!status) return;
      $("toggleEnabled").checked = Boolean(status.enabled);
      const vidBadge = $("statusVideo");
      if (status.hasVideo) {
        vidBadge.textContent = "Đã phát hiện";
        vidBadge.className = "badge ok";
      } else {
        vidBadge.textContent = "Không thấy video";
        vidBadge.className = "badge neutral";
      }
      $("statusSource").textContent = status.sourceLabel || "—";
      const readyUntil = Number(status.readyUntilSec) || 0;
      const readyLabel = readyUntil > 0 ? ` · sẵn đến ${Math.floor(readyUntil / 60)}:${String(Math.floor(readyUntil % 60)).padStart(2, "0")}` : "";
      $("statusProgress").textContent = `${status.translatedCount || 0} / ${status.blockCount || 0} câu${readyLabel}`;
      const off = Number(status.offsetSec) || 0;
      $("btnOffsetReset").textContent = `${off >= 0 ? "+" : ""}${off.toFixed(1)}s`;
      lastMediaUrl = status.lastMediaUrl || "";
    } catch {
      $("statusVideo").textContent = "Tải lại trang";
      $("statusVideo").className = "badge neutral";
    }
  }

  function refreshAsrStatus() {
    chrome.runtime.sendMessage({ type: "GET_ASR_STATUS" }, (res) => {
      if (!res || !res.ok) return;
      const badge = $("asrStatusBadge");
      const textEl = $("asrProgressText");
      const modelLine = $("asrModelStateLine");
      const fill = $("asrProgressFill");

      const status = res.status || "idle";
      const pct = Math.max(0, Math.min(100, Number(res.progress) || 0));
      const indeterminate = Boolean(res.indeterminate);
      const dev = res.device ? ` (${res.device.toUpperCase()})` : "";

      if (modelLine) {
        const mStatus = res.modelStatus || "idle";
        const mDev = res.modelDevice ? ` (${res.modelDevice.toUpperCase()})` : "";
        const mMsg = res.modelError || res.modelMessage || "";
        modelLine.className = "asr-model-state-line";
        if (mStatus === "ready") {
          modelLine.classList.add("ready");
          modelLine.textContent = `Model: Sẵn sàng${mDev}`;
        } else if (mStatus === "error") {
          modelLine.classList.add("error");
          modelLine.textContent = `Model lỗi: ${mMsg || "Không tải được model"}`;
        } else if (["initializing", "loading", "compiling"].includes(mStatus)) {
          modelLine.classList.add("loading");
          const mPct = Math.max(0, Math.min(100, Number(res.modelProgress) || 0));
          modelLine.textContent = `Model: ${mMsg || `Đang tải ${mPct}%`}`;
        } else {
          modelLine.textContent = `Model: ${mMsg || "Chưa tải"}`;
        }
      }

      fill.className = "asr-progress-fill";

      if (status === "ready") {
        badge.textContent = `Sẵn sàng${dev}`;
        badge.className = "badge ok";
        fill.classList.add("ready");
        fill.style.width = "100%";
      } else if (status === "initializing") {
        badge.textContent = "Đang khởi tạo…";
        badge.className = "badge loading";
        fill.classList.add("indeterminate");
      } else if (status === "loading") {
        badge.textContent = indeterminate ? "Đang tải…" : `Đang tải ${pct}%`;
        badge.className = "badge loading";
        if (indeterminate) {
          fill.classList.add("indeterminate");
        } else {
          fill.style.width = `${pct}%`;
        }
      } else if (status === "compiling") {
        badge.textContent = "Đang nạp model…";
        badge.className = "badge loading";
        fill.classList.add("indeterminate");
      } else if (status === "capturing") {
        badge.textContent = "Đang kết nối audio…";
        badge.className = "badge loading";
        fill.classList.add("indeterminate");
      } else if (status === "listening") {
        badge.textContent = `Đang nghe ${pct}%`;
        badge.className = "badge loading";
        fill.style.width = `${pct}%`;
      } else if (status === "transcribing") {
        badge.textContent = "Đang tạo sub…";
        badge.className = "badge loading";
        fill.classList.add("indeterminate");
      } else if (status === "clearing_cache") {
        badge.textContent = "Đang xóa cache…";
        badge.className = "badge loading";
        fill.classList.add("indeterminate");
      } else if (status === "error") {
        badge.textContent = "Lỗi";
        badge.className = "badge error";
        fill.classList.add("error");
        fill.style.width = "100%";
      } else {
        badge.textContent = "Chưa tải";
        badge.className = "badge neutral";
        fill.style.width = "0%";
      }

      if (res.message) {
        textEl.textContent = res.message;
      }
    });
  }

  async function loadSettings() {
    chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (res) => {
      if (!res || !res.ok || !res.settings) return;
      const s = res.settings;
      $("translateProvider").value = s.translateProvider || "browser";
      $("translateFallbacks").value = JSON.stringify(s.translateFallbacks || [], null, 2);
      $("translateBrowserFallback").checked = s.translateBrowserFallback !== false;
      $("apiBaseUrl").value = s.apiBaseUrl || "";
      $("apiKey").value = s.apiKey || "";
      $("modelName").value = s.modelName || "";
      $("groqApiKey").value = s.groqApiKey || "";
      $("groqBaseUrl").value = s.groqBaseUrl || "https://api.groq.com/openai/v1";
      $("companionUrl").value = s.companionUrl || "";
      $("asrEngine").value = s.asrEngine || "wasm-reazonspeech-k2-v2";
      $("prefetchWindowSec").value = String(s.prefetchWindowSec || 120);
      $("furiganaMode").value = s.furiganaMode || "off";
      $("leadTimeSec").value = s.leadTimeSec ?? 0.35;
      $("bottomOffsetPx").value = s.bottomOffsetPx ?? 64;
      $("jpFontSize").value = s.jpFontSize ?? 22;
      $("viFontSize").value = s.viFontSize ?? 16;
      $("bgOpacity").value = s.bgOpacity ?? 0.8;
      $("hoverPause").checked = s.hoverPause !== false;
      $("enableFallbackMock").checked = Boolean(s.enableFallbackMock);
    });
  }

  async function init() {
    activeTab = await getActiveTab();
    await loadSettings();
    await refreshStatus();
    refreshAsrStatus();
    asrPollTimer = setInterval(refreshAsrStatus, 800);
    prefetchPollTimer = setInterval(pollPrefetch, 1000);
    pollPrefetch();
    window.addEventListener("unload", () => clearInterval(prefetchPollTimer));
    window.addEventListener("unload", () => clearInterval(asrPollTimer));

    $("toggleEnabled").addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      await chrome.storage.local.set({ enabled });
      if (activeTab) {
        sendTabMessage(activeTab.id, { type: "SET_ENABLED", enabled }).catch(() => {});
      }
      showMessage(enabled ? "Đã bật JP Block Subs" : "Đã tắt JP Block Subs");
    });

    $("asrEngine").addEventListener("change", async (e) => {
      const asrEngine = e.target.value;
      await chrome.storage.local.set({ asrEngine });
      chrome.runtime.sendMessage({ type: "ASR_RESET_STATUS", modelKey: asrEngine }, () => {
        refreshAsrStatus();
      });
      showMessage(`Đã chuyển sang model: ${asrEngine}`);
    });

    $("btnPreloadModel").addEventListener("click", () => {
      const modelKey = $("asrEngine").value;
      if (modelKey === "groq-whisper-turbo" || modelKey === "companion-local") {
        showMessage("Model này chạy qua API/Server, không cần tải trước.");
        return;
      }
      chrome.runtime.sendMessage({ type: "ASR_PRELOAD_MODEL", modelKey }, (res) => {
        if (res && res.ok) {
          showMessage(`Đang tải trước ${modelKey}...`);
          refreshAsrStatus();
        } else {
          showMessage((res && res.error) || "Không khởi tạo được WebGPU worker", true);
        }
      });
    });

    $("btnClearModel").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "ASR_CLEAR_MODEL_CACHE" }, () => {
        showMessage("Đang xóa cache model trình duyệt...");
        refreshAsrStatus();
      });
    });

    $("btnStartTabAsr").addEventListener("click", async () => {
      if (!activeTab) return;
      const modelKey = $("asrEngine").value;
      if (modelKey === "groq-whisper-turbo" && !$("groqApiKey").value.trim()) {
        showMessage("Hãy nhập Groq API Key trong Cài đặt trước khi bắt đầu ASR cloud.", true);
        return;
      }
      let offsetSec = 0;
      try {
        const tabStatus = await sendTabMessage(activeTab.id, { type: "GET_STATUS" });
        offsetSec = Math.max(0, Number(tabStatus?.videoCurrentTime) || 0);
      } catch {
        showMessage("Không đọc được thời gian video; ASR sẽ bắt đầu từ 0s.", true);
      }
      chrome.runtime.sendMessage(
        { type: "ASR_START_TAB_CAPTURE", tabId: activeTab.id, modelKey, offsetSec },
        (res) => {
          if (res && res.ok) {
            showMessage(`Đang nghe audio tab từ ${offsetSec.toFixed(1)}s và tạo phụ đề Nhật...`);
          } else {
            showMessage((res && res.error) || "Không thể bắt đầu nghe audio tab", true);
          }
        }
      );
    });

    $("btnStopTabAsr").addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "ASR_STOP_TAB_CAPTURE" }, () => {
        showMessage("Đã dừng nghe audio tab");
      });
    });

    $("btnToggleVi").addEventListener("click", async () => {
      if (!activeTab) return;
      try {
        const res = await sendTabMessage(activeTab.id, { type: "TOGGLE_VI" });
        if (res && typeof res.showVi === "boolean") {
          await chrome.storage.local.set({ showVi: res.showVi });
        }
      } catch {
        showMessage("Hãy mở trang có video trước", true);
      }
    });

    $("btnToggleSidebar").addEventListener("click", async () => {
      if (!activeTab) return;
      try {
        await sendTabMessage(activeTab.id, { type: "TOGGLE_SIDEBAR" });
      } catch {
        showMessage("Hãy mở trang có video trước", true);
      }
    });

    const adjustOffset = async (payload) => {
      if (!activeTab) return;
      try {
        const res = await sendTabMessage(activeTab.id, { type: "ADJUST_OFFSET", ...payload });
        if (res && typeof res.offsetSec === "number") {
          const off = res.offsetSec;
          $("btnOffsetReset").textContent = `${off >= 0 ? "+" : ""}${off.toFixed(1)}s`;
        }
      } catch {
        showMessage("Không thể chỉnh offset trên trang này", true);
      }
    };

    $("btnOffsetMinus").addEventListener("click", () => adjustOffset({ delta: -0.5 }));
    $("btnOffsetPlus").addEventListener("click", () => adjustOffset({ delta: 0.5 }));
    $("btnOffsetReset").addEventListener("click", () => adjustOffset({ reset: true }));

    $("fileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file || !activeTab) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const res = await sendTabMessage(activeTab.id, {
            type: "LOAD_SUBTITLE_TEXT",
            filename: file.name,
            content: String(reader.result || ""),
          });
          if (res && res.ok) {
            showMessage(`Đã nạp ${res.count} dòng từ ${file.name}`);
            refreshStatus();
          } else {
            showMessage("File phụ đề không hợp lệ hoặc rỗng", true);
          }
        } catch {
          showMessage("Không thể gửi phụ đề vào tab hiện tại", true);
        }
      };
      reader.readAsText(file, "utf-8");
      e.target.value = "";
    });

    $("btnPrefetchAudio").addEventListener("click", async () => {
      if (!activeTab) return;
      const button = $("btnPrefetchAudio");
      button.disabled = true;
      showMessage("Đang xử lý; xem tiến trình trên video.", false, 15000);
      let startAtSec = 0;
      try {
        const status = await sendTabMessage(activeTab.id, { type: "GET_STATUS" });
        startAtSec = Math.max(0, Number(status?.videoCurrentTime) || 0);
      } catch { /* The background will return a precise source/video error. */ }
      chrome.runtime.sendMessage({
        type: "PREFETCH_AUDIO", tabId: activeTab.id,
        pageUrl: activeTab.url, mediaUrl: lastMediaUrl,
        startAtSec, modelKey: $("asrEngine").value,
      }, (res) => {
        button.disabled = !res?.ok;
        if (chrome.runtime.lastError || !res?.ok) {
          showMessage(res?.error || chrome.runtime.lastError?.message || "Prefetch thất bại", true);
        } else {
          showMessage(`Đã bắt đầu từ ${startAtSec.toFixed(1)}s; xem tiến trình trên video.`, false, 8000);
          refreshStatus();
        }
      });
    });

    $("btnRetry").addEventListener("click", async () => {
      if (!activeTab) return;
      try {
        await sendTabMessage(activeTab.id, { type: "RETRY_TRANSLATE" });
        showMessage("Đang thử dịch lại...");
      } catch {
        showMessage("Không có video đang mở", true);
      }
    });

    $("btnPrepareBrowserTranslator").addEventListener("click", () => {
      // A popup can be destroyed when focus changes, cancelling the download.
      // Keep setup in a normal extension tab with a stable document lifetime.
      const url = chrome.runtime.getURL("src/popup/translator-setup.html");
      chrome.tabs.query({ url }).then(tabs => tabs.length
        ? chrome.tabs.update(tabs[0].id, { active: true })
        : chrome.tabs.create({ url }));
    });

    $("translateProvider").addEventListener("change", () => {
      const presets = {
        openai: ["https://api.openai.com/v1", "gpt-4o-mini"],
        groq: ["https://api.groq.com/openai/v1", "llama-3.3-70b-versatile"],
        gemini: ["https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.0-flash"],
        local: ["http://127.0.0.1:11434/v1", "qwen2.5:7b"],
        lmstudio: ["http://127.0.0.1:1234/v1", "local-model"]
      };
      const preset = presets[$("translateProvider").value];
      if (preset) {
        $("apiBaseUrl").value = preset[0];
        $("modelName").value = preset[1];
      }
      // Never send a previous provider's key to a newly selected endpoint.
      $("apiKey").value = "";
    });

    $("btnSaveSettings").addEventListener("click", async () => {
      let translateFallbacks;
      try {
        translateFallbacks = JSON.parse($("translateFallbacks").value.trim() || "[]");
        if (!Array.isArray(translateFallbacks) || translateFallbacks.length > 4 ||
            translateFallbacks.some(x => !x || typeof x !== "object" || !x.apiBaseUrl || !x.modelName ||
              !/^https?:\/\//i.test(x.apiBaseUrl) || !x.translateProvider || x.translateProvider === "browser")) {
          throw new Error("Fallback cần là mảng tối đa 4 cấu hình có provider, endpoint HTTP(S) và model.");
        }
      } catch (error) {
        showMessage("Fallback JSON không hợp lệ: " + error.message, true);
        return;
      }
      const next = {
        translateFallbacks,
        translateProvider: $("translateProvider").value,
        translateBrowserFallback: $("translateBrowserFallback").checked,
        apiBaseUrl: $("apiBaseUrl").value.trim() || "https://api.openai.com/v1",
        apiKey: $("apiKey").value.trim() || "YOUR_API_KEY_HERE",
        modelName: $("modelName").value.trim() || "gpt-4o-mini",
        groqApiKey: $("groqApiKey").value.trim(),
        groqBaseUrl: $("groqBaseUrl").value.trim() || "https://api.groq.com/openai/v1",
        companionUrl: $("companionUrl").value.trim() || "http://127.0.0.1:8000",
        asrEngine: $("asrEngine").value,
        prefetchWindowSec: Math.min(120, Math.max(30, Number($("prefetchWindowSec").value) || 120)),
        furiganaMode: $("furiganaMode").value,
        leadTimeSec: Math.max(0, Math.min(2, parseFloat($("leadTimeSec").value) || 0.35)),
        bottomOffsetPx: Math.max(16, Math.min(240, parseInt($("bottomOffsetPx").value, 10) || 64)),
        jpFontSize: Math.max(14, Math.min(42, parseInt($("jpFontSize").value, 10) || 22)),
        viFontSize: Math.max(12, Math.min(32, parseInt($("viFontSize").value, 10) || 16)),
        bgOpacity: Math.max(0.1, Math.min(1, parseFloat($("bgOpacity").value) || 0.8)),
        hoverPause: $("hoverPause").checked,
        enableFallbackMock: $("enableFallbackMock").checked,
      };
      await chrome.storage.local.set(next);
      showMessage("Đã lưu cài đặt!");
    });

    $("btnClearCache").addEventListener("click", async () => {
      if (!activeTab) return;
      try {
        await sendTabMessage(activeTab.id, { type: "CLEAR_CACHE" });
        showMessage("Đã xóa cache IndexedDB");
        refreshStatus();
      } catch {
        showMessage("Hãy mở tab có video để xóa cache trang đó", true);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
