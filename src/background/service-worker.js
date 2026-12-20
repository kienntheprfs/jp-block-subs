const DEFAULT_SETTINGS = {
  enabled: true,
  showVi: true,
  leadTimeSec: 0.35,
  hoverPause: true,
  furiganaMode: "off",
  jpFontSize: 22,
  viFontSize: 16,
  bgOpacity: 0.8,
  bottomOffsetPx: 64,
  apiBaseUrl: "https://api.openai.com/v1",
  apiKey: "YOUR_API_KEY_HERE",
  modelName: "gpt-4o-mini",
  asrEngine: "webgpu-kotoba-v2.2",
  groqApiKey: "",
  companionUrl: "http://127.0.0.1:8000",
  enableFallbackMock: true,
};

let lastAsrStatus = {
  status: "idle",
  progress: 0,
  indeterminate: false,
  isCapturing: false,
  message: "Chưa tải model",
  modelKey: "webgpu-kotoba-v2.2",
  modelStatus: "idle",
  modelProgress: 0,
  modelDevice: "",
  modelFile: "",
  modelMessage: "Chưa tải model",
  modelError: "",
  updatedAt: Date.now(),
};
let offscreenCreating = null;

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const toSet = {};
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[k] === undefined) {
      toSet[k] = v;
    }
  }
  if (Object.keys(toSet).length > 0) {
    await chrome.storage.local.set(toSet);
  }
});

async function getSettings() {
  const data = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...data };
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL("src/offscreen/offscreen.html");
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });
  if (existing.length > 0) return;

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = chrome.offscreen.createDocument({
    url: "src/offscreen/offscreen.html",
    reasons: ["USER_MEDIA", "WORKERS"],
    justification: "Chạy ASR tiếng Nhật WebGPU/WASM và thu audio tab bằng tabCapture.",
  });
  await offscreenCreating;
  offscreenCreating = null;
}

function extractJsonArray(rawText, expectedLength) {
  const trimmed = String(rawText || "").trim();
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) {
    throw new Error("Phản hồi LLM không phải JSON array");
  }
  if (parsed.length !== expectedLength) {
    const out = [];
    for (let i = 0; i < expectedLength; i++) {
      out.push(typeof parsed[i] === "string" ? parsed[i] : "");
    }
    return out;
  }
  return parsed.map((x) => (typeof x === "string" ? x : String(x ?? "")));
}

async function translateBatchOpenAI(settings, contextLines, targetLines) {
  const baseUrl = settings.apiBaseUrl.replace(/\/+$/, "");
  const endpoint = `${baseUrl}/chat/completions`;

  const systemPrompt = [
    "Bạn là dịch giả Nhật-Việt chuyên nghiệp.",
    "Dịch tự nhiên, súc tích, giữ đúng chủ ngữ/đại từ theo ngữ cảnh và giữ nguyên tên riêng.",
    "Chỉ trả về MỘT mảng JSON (JSON array of strings) có đúng độ dài bằng mảng target_lines, không giải thích thêm.",
  ].join(" ");

  const userPayload = {
    context_lines: contextLines,
    target_lines: targetLines,
  };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${settings.apiKey}`,
    },
    body: JSON.stringify({
      model: settings.modelName,
      temperature: 0.2,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(userPayload) },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Không nhận được nội dung dịch từ API");
  }

  return extractJsonArray(content, targetLines.length);
}

async function handleTranslateBatch({ contextLines = [], targetLines = [] }) {
  if (!Array.isArray(targetLines) || targetLines.length === 0) {
    return { ok: true, translations: [], mode: "empty", modelName: "none" };
  }

  const settings = await getSettings();
  const hasRealKey =
    settings.apiKey &&
    settings.apiKey.trim() !== "" &&
    settings.apiKey.trim() !== "YOUR_API_KEY_HERE";

  if (!hasRealKey) {
    if (settings.enableFallbackMock) {
      const mock = targetLines.map((line) => `[Chưa đặt API Key] ${line}`);
      return { ok: true, translations: mock, mode: "placeholder", modelName: "placeholder" };
    }
    return {
      ok: false,
      error: "Chưa cấu hình API Key trong Settings của popup extension.",
    };
  }

  try {
    const translations = await translateBatchOpenAI(settings, contextLines, targetLines);
    return { ok: true, translations, mode: "openai-compatible", modelName: settings.modelName };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Gọi API dịch thất bại",
    };
  }
}

function normalizeBaseUrl(rawUrl, fallbackUrl) {
  const trimmed = String(rawUrl || "").trim();
  const base = trimmed || fallbackUrl;
  const withScheme = /^https?:\/\//i.test(base) ? base : `http://${base}`;
  return withScheme.replace(/\/+$/, "");
}

async function handleCompanionTranscribe({ pageUrl, mediaUrl }) {
  const settings = await getSettings();
  const baseUrl = normalizeBaseUrl(settings.companionUrl, DEFAULT_SETTINGS.companionUrl);
  const endpoint = `${baseUrl}/transcribe-url`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 180000);

  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: mediaUrl || pageUrl,
        page_url: pageUrl,
        language: "ja",
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error(`Companion Server quá thời gian phản hồi tại ${baseUrl}`);
    }
    throw new Error(
      `Không kết nối được Companion Server tại ${baseUrl}. Hãy chắc chắn server FastAPI (/transcribe-url) đang chạy hoặc đổi sang WebGPU ASR.`
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Companion lỗi HTTP ${res.status}: ${text.slice(0, 120)}`);
  }

  const data = await res.json();
  const cues = Array.isArray(data) ? data : data.cues || [];
  return { ok: true, cues };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "TRANSLATE_BATCH") {
    handleTranslateBatch(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Unknown error" }));
    return true;
  }

  if (msg.type === "COMPANION_TRANSCRIBE") {
    handleCompanionTranscribe(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Không kết nối được Companion Server" }));
    return true;
  }

  if (msg.type === "GET_SETTINGS") {
    getSettings().then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (msg.type === "GET_ASR_STATUS") {
    sendResponse({ ok: true, ...lastAsrStatus });
    return false;
  }

  if (msg.type === "ASR_RESET_STATUS") {
    const nextModelKey = msg.modelKey || "";
    if (!lastAsrStatus.modelKey || lastAsrStatus.modelKey !== nextModelKey) {
      lastAsrStatus = {
        status: "idle",
        modelKey: nextModelKey,
        progress: 0,
        indeterminate: false,
        device: "",
        message: "Chưa tải model",
        modelStatus: "idle",
        modelProgress: 0,
        modelDevice: "",
        modelMessage: "Chưa tải model",
        modelError: "",
        updatedAt: Date.now(),
      };
      chrome.runtime
        .sendMessage({
          target: "offscreen",
          type: "RESET_MODEL_STATUS",
          modelKey: nextModelKey,
        })
        .catch(() => {});
    }
    sendResponse({ ok: true, ...lastAsrStatus });
    return false;
  }

  if (msg.type === "ASR_PRELOAD_MODEL") {
    (async () => {
      await ensureOffscreenDocument();
      const settings = await getSettings();
      const modelKey = msg.modelKey || settings.asrEngine;
      lastAsrStatus = {
        ...lastAsrStatus,
        status: "initializing",
        progress: 0,
        indeterminate: true,
        modelKey,
        message: `Đang khởi tạo worker cho ${modelKey}...`,
        updatedAt: Date.now(),
      };
      chrome.runtime.sendMessage({ target: "offscreen", type: "LOAD_MODEL", modelKey }).catch(() => {});
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err?.message || "Không mở được offscreen worker" }));
    return true;
  }

  if (msg.type === "ASR_CLEAR_MODEL_CACHE") {
    (async () => {
      await ensureOffscreenDocument();
      lastAsrStatus = {
        ...lastAsrStatus,
        status: "clearing_cache",
        progress: 0,
        indeterminate: true,
        message: "Đang xóa cache model trong trình duyệt...",
        updatedAt: Date.now(),
      };
      chrome.runtime.sendMessage({ target: "offscreen", type: "CLEAR_MODEL_CACHE" }).catch(() => {});
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err?.message || "Không xóa được cache model" }));
    return true;
  }

  if (msg.type === "ASR_START_TAB_CAPTURE") {
    (async () => {
      await ensureOffscreenDocument();
      const settings = await getSettings();
      const tabId = msg.tabId;
      const modelKey = msg.modelKey || settings.asrEngine;
      lastAsrStatus = {
        ...lastAsrStatus,
        status: "capturing",
        progress: 0,
        indeterminate: true,
        isCapturing: true,
        modelKey,
        message: "Đang xin quyền thu audio từ tab...",
        updatedAt: Date.now(),
      };
      const streamId = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
          if (chrome.runtime.lastError || !id) {
            reject(new Error(chrome.runtime.lastError?.message || "Không lấy được streamId từ tab"));
            return;
          }
          resolve(id);
        });
      });
      const res = await chrome.runtime.sendMessage({
        target: "offscreen",
        type: "START_TAB_CAPTURE",
        streamId,
        tabId,
        modelKey,
        offsetSec: Math.max(0, Number(msg.offsetSec) || 0),
      });
      sendResponse(res || { ok: true });
    })().catch((err) => {
      lastAsrStatus = {
        ...lastAsrStatus,
        status: "error",
        progress: 0,
        indeterminate: false,
        isCapturing: false,
        message: err?.message || "Lỗi bật Realtime Tab Audio",
        updatedAt: Date.now(),
      };
      sendResponse({ ok: false, error: lastAsrStatus.message });
    });
    return true;
  }

  if (msg.type === "ASR_STOP_TAB_CAPTURE") {
    lastAsrStatus = {
      ...lastAsrStatus,
      status: "idle",
      progress: 0,
      indeterminate: false,
      isCapturing: false,
      message: "Đã dừng nghe audio tab",
      updatedAt: Date.now(),
    };
    chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_TAB_CAPTURE" }).catch(() => {});
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "OFFSCREEN_ASR_STATUS" || msg.type === "ASR_STATUS") {
    // Ignore stale status updates from a model that is no longer selected
    if (msg.modelKey && lastAsrStatus.modelKey && msg.modelKey !== lastAsrStatus.modelKey) {
      sendResponse({ ok: true, ignored: true });
      return false;
    }
    lastAsrStatus = {
      ...lastAsrStatus,
      status: msg.status || "idle",
      progress: Number(msg.progress) || 0,
      indeterminate: Boolean(msg.indeterminate),
      isCapturing: typeof msg.isCapturing === "boolean" ? msg.isCapturing : lastAsrStatus.isCapturing,
      modelKey: msg.modelKey || lastAsrStatus.modelKey,
      device: msg.device || lastAsrStatus.device,
      file: msg.file || "",
      message: msg.message || "",
      modelStatus: msg.modelStatus || lastAsrStatus.modelStatus,
      modelProgress: typeof msg.modelProgress === "number" ? msg.modelProgress : lastAsrStatus.modelProgress,
      modelDevice: msg.modelDevice || lastAsrStatus.modelDevice,
      modelFile: msg.modelFile !== undefined ? msg.modelFile : lastAsrStatus.modelFile,
      modelMessage: msg.modelMessage || lastAsrStatus.modelMessage,
      modelError: msg.modelError !== undefined ? msg.modelError : lastAsrStatus.modelError,
      updatedAt: msg.updatedAt || Date.now(),
    };
    return false;
  }

  if (msg.type === "OFFSCREEN_ASR_CUES" && msg.tabId && Array.isArray(msg.cues) && msg.cues.length > 0) {
    const delivery = {
      status: "sending",
      tabId: msg.tabId,
      cueCount: msg.cues.length,
      firstCueText: String(msg.cues[0]?.text || "").slice(0, 160),
      firstCueStart: Number(msg.cues[0]?.startTime) || 0,
      updatedAt: Date.now(),
    };
    lastAsrStatus = { ...lastAsrStatus, cueDelivery: delivery };
    chrome.tabs.sendMessage(msg.tabId, {
      type: "APPEND_ASR_CUES",
      cues: msg.cues,
      sourceLabel: `Realtime ASR (${msg.modelKey || "local"})`,
    }).then((response) => {
      lastAsrStatus = {
        ...lastAsrStatus,
        cueDelivery: {
          ...delivery,
          status: response?.ok ? "delivered" : "rejected",
          response: response || null,
          updatedAt: Date.now(),
        },
      };
    }).catch((err) => {
      lastAsrStatus = {
        ...lastAsrStatus,
        cueDelivery: {
          ...delivery,
          status: "error",
          error: err?.message || String(err),
          updatedAt: Date.now(),
        },
      };
    });
    return false;
  }

  return false;
});
