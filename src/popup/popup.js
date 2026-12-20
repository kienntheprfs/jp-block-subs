(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  let activeTab = null;
  let lastMediaUrl = "";

  function showMessage(text, isError = false) {
    const el = $("messageBar");
    el.textContent = text;
    el.classList.toggle("error", isError);
    el.classList.remove("hidden");
    clearTimeout(showMessage._timer);
    showMessage._timer = setTimeout(() => el.classList.add("hidden"), 3000);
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
      $("statusProgress").textContent = `${status.translatedCount || 0} / ${status.blockCount || 0} câu`;
      const off = Number(status.offsetSec) || 0;
      $("btnOffsetReset").textContent = `${off >= 0 ? "+" : ""}${off.toFixed(1)}s`;
      lastMediaUrl = status.lastMediaUrl || "";
    } catch {
      $("statusVideo").textContent = "Tải lại trang";
      $("statusVideo").className = "badge neutral";
    }
  }

  async function loadSettings() {
    chrome.runtime.sendMessage({ type: "GET_SETTINGS" }, (res) => {
      if (!res || !res.ok || !res.settings) return;
      const s = res.settings;
      $("apiBaseUrl").value = s.apiBaseUrl || "";
      $("apiKey").value = s.apiKey || "";
      $("modelName").value = s.modelName || "";
      $("companionUrl").value = s.companionUrl || "";
      $("leadTimeSec").value = s.leadTimeSec ?? 0.35;
      $("enableFallbackMock").checked = Boolean(s.enableFallbackMock);
    });
  }

  async function init() {
    activeTab = await getActiveTab();
    await loadSettings();
    await refreshStatus();

    $("toggleEnabled").addEventListener("change", async (e) => {
      const enabled = e.target.checked;
      await chrome.storage.local.set({ enabled });
      if (activeTab) {
        sendTabMessage(activeTab.id, { type: "SET_ENABLED", enabled }).catch(() => {});
      }
      showMessage(enabled ? "Đã bật JP Block Subs" : "Đã tắt JP Block Subs");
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

    $("btnCompanion").addEventListener("click", () => {
      if (!activeTab) return;
      showMessage("Đang gửi yêu cầu tới Companion Server...");
      chrome.runtime.sendMessage(
        {
          type: "COMPANION_TRANSCRIBE",
          pageUrl: activeTab.url,
          mediaUrl: lastMediaUrl,
        },
        async (res) => {
          if (!res || !res.ok) {
            showMessage((res && res.error) || "Không kết nối được Companion Server", true);
            return;
          }
          try {
            const loaded = await sendTabMessage(activeTab.id, {
              type: "LOAD_COMPANION_CUES",
              cues: res.cues,
            });
            if (loaded && loaded.ok) {
              showMessage(`Đã nhận ${loaded.count} câu từ ASR!`);
              refreshStatus();
            } else {
              showMessage("Companion không trả về cue hợp lệ", true);
            }
          } catch {
            showMessage("Không gửi được dữ liệu ASR vào tab", true);
          }
        }
      );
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

    $("btnSaveSettings").addEventListener("click", async () => {
      const next = {
        apiBaseUrl: $("apiBaseUrl").value.trim() || "https://api.openai.com/v1",
        apiKey: $("apiKey").value.trim() || "YOUR_API_KEY_HERE",
        modelName: $("modelName").value.trim() || "gpt-4o-mini",
        companionUrl: $("companionUrl").value.trim() || "http://127.0.0.1:8000",
        leadTimeSec: Math.max(0, Math.min(2, parseFloat($("leadTimeSec").value) || 0.35)),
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
