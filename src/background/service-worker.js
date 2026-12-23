import { retryRequest } from "./retry.js";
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
  translateProvider: "browser",
  translateBrowserFallback: true,
  translateFallbacks: [],
  apiBaseUrl: "https://api.openai.com/v1",
  apiKey: "YOUR_API_KEY_HERE",
  modelName: "gpt-4o-mini",
  asrEngine: "wasm-reazonspeech-k2-v2",
  groqApiKey: "",
  groqBaseUrl: "https://api.groq.com/openai/v1",
  prefetchWindowSec: 120,
  companionUrl: "http://127.0.0.1:8000",
  enableFallbackMock: false,
};

let lastAsrStatus = {
  status: "idle",
  progress: 0,
  indeterminate: false,
  isCapturing: false,
  message: "Chưa tải model",
  modelKey: "wasm-reazonspeech-k2-v2",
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
  try {
    await offscreenCreating;
  } finally {
    offscreenCreating = null;
  }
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
  if (parsed.length !== expectedLength || parsed.some(x => typeof x !== "string" || !x.trim())) {
    throw new Error("API trả bản dịch thiếu hoặc không hợp lệ");
  }
  return parsed.map((x) => (typeof x === "string" ? x : String(x ?? "")));
}

async function translateBatchOpenAI(settings, contextLines, targetLines) {
  const baseUrl = settings.apiBaseUrl.replace(/\/+$/, "");
  const endpoint = `${baseUrl}/chat/completions`;

  const systemPrompt = [
    "Bạn là dịch giả Nhật-Việt chuyên nghiệp.",
    "Dịch tiếng Nhật sang tiếng Việt tự nhiên, ngắn gọn như phụ đề hội thoại; không dịch word-by-word.",
    "Suy luận chủ ngữ/đại từ bị lược từ context_lines và mạch hội thoại; không tự thêm nhân vật, quan hệ hay thông tin không có căn cứ.",
    "Giữ nhất quán tên riêng, cách gọi, thuật ngữ và đại từ; không tự phiên âm tên nhân vật nếu chưa có quy ước rõ.",
    "Chuyển thành ngữ, tiếng lóng, kính ngữ và sắc thái cảm xúc sang tiếng Việt tương đương; giữ mức lịch sự, thân mật, mỉa mai hoặc thô tục phù hợp bản gốc.",
    "Với lời hát/thơ, giữ hình ảnh và sắc thái, ưu tiên câu Việt gọn; không tự biến lời thoại thành lời hát hoặc ngược lại.",
    "Mỗi target_lines tương ứng đúng một chuỗi đầu ra, giữ thứ tự; không gộp/tách dòng, không thêm chú giải, nhãn người nói hay markdown.",
    "Chỉ trả về MỘT mảng JSON có đúng độ dài bằng target_lines; nếu câu mơ hồ, chọn cách dịch ít suy diễn nhất.",
  ].join(" ");

  const userPayload = {
    context_lines: contextLines,
    target_lines: targetLines,
  };

  const startedAt = Date.now();
  const res = await retryRequest(() => fetch(endpoint, {
    method: "POST",
    signal: AbortSignal.timeout(30000),
    headers: {
      "Content-Type": "application/json",
      ...(settings.apiKey && settings.apiKey !== "YOUR_API_KEY_HERE" ? { Authorization: `Bearer ${settings.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: settings.modelName,
      temperature: 0.2,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: JSON.stringify(userPayload) },
      ],
    }),
  }));

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Không nhận được nội dung dịch từ API");
  }

  return {
    translations: extractJsonArray(content, targetLines.length),
    usage: data?.usage ? {
      inputTokens: Number(data.usage.prompt_tokens ?? data.usage.input_tokens) || 0,
      outputTokens: Number(data.usage.completion_tokens ?? data.usage.output_tokens) || 0,
      totalTokens: Number(data.usage.total_tokens) || 0,
    } : null,
    latencyMs: Date.now() - startedAt,
  };
}

async function translateBatchBrowser(targetLines) {
  // A visible extension document owns the user-activated translator session.
  // Offscreen documents cannot obtain the activation needed to download packs.
  const url = chrome.runtime.getURL("src/popup/translator-setup.html");
  const tabs = await chrome.tabs.query({ url });
  if (!tabs.length) throw new Error("Mở tab thiết lập bộ dịch và tải gói Nhật → Việt trước.");
  const result = await chrome.runtime.sendMessage({
    target: "browser-translator-page", type: "BROWSER_TRANSLATE_BATCH", targetLines
  });
  if (!result?.ok) throw new Error(result?.error || "Browser Translator không khả dụng");
  return result.translations;
}

async function handleTranslateBatch({ contextLines = [], targetLines = [] }) {
  if (!Array.isArray(targetLines) || targetLines.length === 0) {
    return { ok: true, translations: [], mode: "empty", modelName: "none" };
  }
  const settings = await getSettings();
  const provider = settings.translateProvider || "openai-compatible";
  const errors = [];
  // Prefer the browser's local Translator API. The selected API provider and
  // ordered providers are fallbacks, each with its own credentials.
  if (provider === "browser" || settings.translateBrowserFallback) {
    try {
      const translations = await translateBatchBrowser(targetLines);
      return { ok: true, translations, usage: null, latencyMs: null, mode: "browser", modelName: "browser-ja-vi" };
    } catch (err) {
      errors.push("Browser: " + (err?.message || "Không khả dụng"));
    }
  }
  // Each fallback has its own endpoint and key; never reuse the primary key.
  const candidates = [
    // In browser-first mode, an explicitly configured API key also enables
    // the main OpenAI-compatible endpoint as a fallback. Never send the
    // placeholder key, and keep separately configured fallbacks independent.
    ...(provider === "browser"
      ? (String(settings.apiKey || "").trim() && String(settings.apiKey).trim() !== "YOUR_API_KEY_HERE"
        ? [{ ...settings, translateProvider: "openai-compatible" }] : [])
      : [{ ...settings, translateProvider: provider }]),
    ...(Array.isArray(settings.translateFallbacks) ? settings.translateFallbacks.slice(0, 4) : []),
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object" || candidate.translateProvider === "browser") continue;
    const key = String(candidate.apiKey || "").trim();
    const name = String(candidate.translateProvider || "openai-compatible");
    if (!candidate.apiBaseUrl || !candidate.modelName) {
      errors.push(name + ": thiếu endpoint/model");
      continue;
    }
    if ((!key || key === "YOUR_API_KEY_HERE") && name !== "local" && name !== "lmstudio") {
      errors.push(name + ": chưa cấu hình API Key");
      continue;
    }
    try {
      const result = await translateBatchOpenAI(candidate, contextLines, targetLines);
      return { ok: true, ...result, mode: name, modelName: candidate.modelName };
    } catch (err) {
      errors.push(name + ": " + (err?.message || "Gọi API dịch thất bại"));
    }
  }
  // Placeholder is explicitly marked and never persisted as a real translation.
  if (settings.enableFallbackMock) {
    return { ok: true, translations: targetLines.map(line => "[Chưa dịch] " + line),
      mode: "placeholder", modelName: "placeholder", warning: errors.join("; ") };
  }
  return { ok: false, error: errors.join("; ") || "Không có bộ dịch khả dụng" };
}

function normalizeBaseUrl(rawUrl, fallbackUrl) {
  const trimmed = String(rawUrl || "").trim();
  const base = trimmed || fallbackUrl;
  const withScheme = /^https?:\/\//i.test(base) ? base : `http://${base}`;
  return withScheme.replace(/\/+$/, "");
}

async function handleCompanionTranscribe({ pageUrl, mediaUrl }, externalSignal) {
  const settings = await getSettings();
  const baseUrl = normalizeBaseUrl(settings.companionUrl, DEFAULT_SETTINGS.companionUrl);
  const endpoint = `${baseUrl}/transcribe-url`;

  const controller = new AbortController();
  const abort = () => controller.abort();
  if (externalSignal?.aborted) abort();
  externalSignal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 180000);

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
    if (externalSignal?.aborted) throw new Error("Đã hủy Companion job");
    if (err && err.name === "AbortError") {
      throw new Error(`Companion Server quá thời gian phản hồi tại ${baseUrl}`);
    }
    throw new Error(
      `Không kết nối được Companion Server tại ${baseUrl}. Hãy chắc chắn server FastAPI (/transcribe-url) đang chạy hoặc đổi sang WebGPU ASR.`
    );
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abort);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Companion lỗi HTTP ${res.status}: ${text.slice(0, 120)}`);
  }

  const data = await res.json();
  const cues = Array.isArray(data) ? data : data.cues || [];
  return { ok: true, cues };
}

async function handleGroqAudioChunk(msg) {
  const settings = await getSettings();
  const apiKey = String(settings.groqApiKey || "").trim();
  if (!apiKey) throw new Error("Chưa cấu hình Groq API Key trong Popup → Cài đặt.");
  if (!Array.isArray(msg.audioSamples)) throw new Error("Audio chunk không hợp lệ.");

  const pcm = Float32Array.from(msg.audioSamples);
  const wavBuffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(wavBuffer);
  const writeAscii = (offset, value) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, "data");
  view.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const sample = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }

  const form = new FormData();
  form.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "tab-audio.wav");
  form.append("model", "whisper-large-v3-turbo");
  form.append("language", "ja");
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  const groqBaseUrl = String(settings.groqBaseUrl || DEFAULT_SETTINGS.groqBaseUrl).replace(/\/+$/, "");
  const response = await fetch(`${groqBaseUrl}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Groq ASR HTTP ${response.status}: ${detail.slice(0, 180)}`);
  }

  const data = await response.json();
  const offsetSec = Math.max(0, Number(msg.offsetSec) || 0);
  let cues = Array.isArray(data.segments)
    ? data.segments.map((segment) => ({
        startTime: offsetSec + Math.max(0, Number(segment.start) || 0),
        endTime: offsetSec + Math.max(0.15, Number(segment.end) || 0.15),
        text: String(segment.text || "").trim(),
      })).filter((cue) => cue.text)
    : [];
  if (cues.length === 0 && String(data.text || "").trim()) {
    cues = [{
      startTime: offsetSec,
      endTime: offsetSec + pcm.length / 16000,
      text: String(data.text).trim(),
    }];
  }
  if (cues.length > 0) {
    await chrome.tabs.sendMessage(msg.tabId, {
      type: "APPEND_ASR_CUES",
      cues,
      sourceLabel: "Realtime ASR (Groq Whisper v3 Turbo)",
    });
  }
  lastAsrStatus = {
    ...lastAsrStatus,
    status: "listening",
    isCapturing: true,
    message: `Groq ASR: nhận ${cues.length} đoạn phụ đề từ chunk ${(pcm.length / 16000).toFixed(1)}s.`,
    updatedAt: Date.now(),
  };
}

const prefetchJobs = new Map();
const prefetchResults = new Map();
const prefetchSessionKey = tabId => `jpBlockSubs.prefetch.${tabId}`;
const prefetchResultKey = tabId => `jpBlockSubs.prefetchResult.${tabId}`;
async function isPrefetchJobActive(tabId, jobId) {
  const job = prefetchJobs.get(tabId);
  if (job) return !job.cancelled && job.id === jobId;
  // MV3 service workers may be suspended while offscreen ASR is still running.
  // Keep the session token in storage.session so streamed cues survive a restart.
  const key = prefetchSessionKey(tabId);
  const stored = (await chrome.storage.session.get(key))[key];
  return Boolean(stored && !stored.cancelled && stored.id === jobId);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === "TRANSLATE_BATCH") {
    handleTranslateBatch(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Unknown error" }));
    return true;
  }

  if (msg.type === "PREFETCH_CUES") {
    (async () => {
      if (!await isPrefetchJobActive(msg.tabId, msg.jobId)) {
        sendResponse({ ok: false, stale: true });
        return;
      }
      const result = await chrome.tabs.sendMessage(msg.tabId, {
        type: "APPEND_ASR_CUES", jobId: msg.jobId,
        cues: Array.isArray(msg.cues) ? msg.cues : [],
        sourceLabel: "Prefetch ASR (incremental)",
      });
      sendResponse({ ok: Boolean(result?.ok), error: result?.error });
    })().catch(err => sendResponse({ ok: false, error: err?.message || "Không gửi được cues" }));
    return true;
  }

  if (msg.type === "PREFETCH_PROGRESS") {
    isPrefetchJobActive(msg.tabId, msg.jobId).then(active => {
      if (active) chrome.tabs.sendMessage(msg.tabId, {
        type: "PREFETCH_STATUS", jobId: msg.jobId, message: msg.message,
        readyUntilSec: Number(msg.readyUntilSec) || 0,
      }).catch(() => {});
    }).catch(() => {});
    return false;
  }

  if (msg.type === "PREFETCH_CANCEL") {
    const tabId = sender.tab?.id;
    const job = prefetchJobs.get(tabId);
    if (job) {
      job.cancelled = true;
      job.controller.abort();
    }
    (async () => {
      const key = prefetchSessionKey(tabId);
      const stored = (await chrome.storage.session.get(key))[key];
      if (stored) await chrome.storage.session.set({ [key]: { ...stored, cancelled: true } });
      await chrome.runtime.sendMessage({ target: "offscreen", type: "CANCEL_PREFETCH", tabId }).catch(() => {});
      sendResponse({ ok: true });
    })().catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "PREFETCH_AUDIO") {
    const tabId = Number.isInteger(msg.tabId) ? msg.tabId : sender.tab?.id;
    if (!Number.isInteger(tabId)) {
      sendResponse({ ok: false, error: "Thiếu tab video" });
      return false;
    }
    const jobId = crypto.randomUUID();
    const requestTabCaptureStreamId = () => new Promise(resolve => {
      try {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, id => {
          resolve(id
            ? { id, requestedAt: Date.now() }
            : { error: chrome.runtime.lastError?.message || "Chrome không cấp stream ID" });
        });
      } catch (captureError) {
        resolve({ error: captureError?.message || String(captureError) });
      }
    });
    // Capture the permission-bound ID immediately while the action popup's
    // activeTab grant is fresh. A new ID is requested later if this one expires.
    const initialStreamIdPromise = Number.isInteger(tabId)
      ? requestTabCaptureStreamId()
      : Promise.resolve(null);

    // A popup may close at any time. Acknowledge immediately; the job owns its lifetime.
    sendResponse({ ok: true, started: true, jobId });
    (async () => {
      if (!Number.isInteger(tabId)) throw new Error("Thiếu tab video");
      if (prefetchJobs.has(tabId)) throw new Error("Đang xử lý prefetch cho tab này");
      const sessionKey = prefetchSessionKey(tabId);
      const existingSession = (await chrome.storage.session.get(sessionKey))[sessionKey];
      if (existingSession && !existingSession.cancelled) throw new Error("Prefetch tab này vẫn đang chạy trong offscreen worker");
      if (existingSession) await chrome.storage.session.remove(sessionKey);
      const job = { id: jobId, cancelled: false, controller: new AbortController() };
      prefetchJobs.set(tabId, job);
      await chrome.storage.session.set({ [sessionKey]: { id: job.id, cancelled: false, startedAt: Date.now() } });
      prefetchResults.delete(tabId);
      await chrome.storage.session.remove(prefetchResultKey(tabId));
      const status = message => chrome.tabs.sendMessage(tabId, { type: "PREFETCH_STATUS", message });
      let modelKey = msg.modelKey;
      let prefetchStarted = false;
      let windowDone = null;
      try {
        const settings = await getSettings();
        modelKey = modelKey || settings.asrEngine;
        const beginMessage = msg.continuation
          ? { type: "PREFETCH_WINDOW_BEGIN", jobId: job.id, startAtSec: Number(msg.startAtSec) || 0 }
          : { type: "PREFETCH_BEGIN", jobId: job.id, mediaUrl: msg.mediaUrl, modelKey, pageUrl: msg.pageUrl, startAtSec: Number(msg.startAtSec) || 0 };
        const started = await chrome.tabs.sendMessage(tabId, beginMessage);
        if (!started?.ok) throw new Error("Không tìm thấy video để bắt đầu prefetch");
        prefetchStarted = true;
        let cues;
        let streamed = false;
        let streamedCount = 0;
        let moreAvailable = false;
        let audioReadyUntilSec = 0;
        if (modelKey === "companion-local") {
          await status("Đang nhận dạng trên Companion...");
          cues = (await handleCompanionTranscribe(msg, job.controller.signal)).cues;
        } else {
          if (!msg.mediaUrl) throw new Error("Chưa phát hiện URL audio/video. Hãy phát video để nhận diện nguồn rồi thử lại.");
          await ensureOffscreenDocument();
          const result = await chrome.runtime.sendMessage({
            target: "offscreen", type: "PREFETCH_AUDIO", tabId, jobId: job.id, modelKey,
            mediaUrl: msg.mediaUrl, startAtSec: Math.max(0, Number(msg.startAtSec) || 0),
            groqApiKey: settings.groqApiKey, groqBaseUrl: settings.groqBaseUrl,
            windowSec: settings.prefetchWindowSec
          });
          if (!result?.ok) throw new Error(result?.error || "ASR thất bại");
          cues = result.cues;
          streamed = Boolean(result.streamed);
          streamedCount = Number(result.count) || 0;
          moreAvailable = Boolean(result.moreAvailable);
          audioReadyUntilSec = Number(result.audioReadyUntilSec) || 0;
        }
        if (job.cancelled) throw new Error("Đã hủy prefetch");
        if (!streamed && !cues?.length) throw new Error("ASR không trả về phụ đề");
        await status("Đang nạp và dịch phụ đề...");
        let loaded = { ok: true, count: 0 };
        if (!streamed) {
          loaded = await chrome.tabs.sendMessage(tabId, { type: "LOAD_PREFETCH_CUES", cues, sourceLabel: `Prefetch ASR (${modelKey})` });
          if (!loaded?.ok) throw new Error(loaded?.error || "Không nạp được phụ đề");
        }
        if (job.cancelled) throw new Error("Đã hủy prefetch");
        const completed = {
          ok: true, count: streamed ? streamedCount : loaded.count,
          moreAvailable, readyUntilSec: audioReadyUntilSec,
        };
        if (moreAvailable) {
          windowDone = { jobId: job.id, readyUntilSec: audioReadyUntilSec, count: completed.count };
        } else {
          await chrome.tabs.sendMessage(tabId, { type: "PREFETCH_END", jobId: job.id, ok: true });
        }
        prefetchResults.set(tabId, completed);
        await chrome.storage.session.set({ [prefetchResultKey(tabId)]: completed });
      } catch (err) {
        const reason = err?.message || "Prefetch thất bại";
        await chrome.tabs.sendMessage(tabId, { type: "PREFETCH_END", jobId: job.id, ok: false, error: reason }).catch(() => {});

        // Companion uses its own downloader. Other engines can fall back to
        // tab audio for DRM, opaque URLs, HLS/DASH or unsupported media codecs.
        const drmOrEncrypted = /\bdrm\b|mã hóa|encrypted|protected media/i.test(reason);
        const resourceLimit = /giới hạn .*prefetch đồng thời/i.test(reason);
        if (!job.cancelled && prefetchStarted && modelKey !== "companion-local" && !drmOrEncrypted && !resourceLimit) {
          // Stream IDs expire after a short window. Reuse the ID acquired
          // during the action click if still fresh; otherwise request a new one.
          let streamResult = await initialStreamIdPromise;
          if (!streamResult?.id || Date.now() - streamResult.requestedAt > 55_000) {
            streamResult = await requestTabCaptureStreamId();
          }
          const streamId = streamResult?.id;
          if (!streamId) {
            throw new Error(`${reason}; không lấy được tabCapture stream ID: ${streamResult?.error || "unknown error"}`);
          }
          if (streamId) {
            const tabState = await chrome.tabs.sendMessage(tabId, { type: "GET_STATUS" }).catch(() => null);
            const offsetSec = Math.max(0, Number(tabState?.videoCurrentTime) || 0);
            try {
              await ensureOffscreenDocument();
              const fallback = await chrome.runtime.sendMessage({
                target: "offscreen",
                type: "START_TAB_CAPTURE",
                streamId,
                tabId,
                modelKey,
                offsetSec
              });
              if (fallback?.ok) {
                const fallbackResult = { ok: false, fallback: "realtime", error: reason };
                prefetchResults.set(tabId, fallbackResult);
                await chrome.storage.session.set({ [prefetchResultKey(tabId)]: fallbackResult });
                await chrome.tabs.sendMessage(tabId, {
                  type: "PREFETCH_FALLBACK", jobId: job.id,
                  message: `Không thể prefetch (${reason}). Đã chuyển sang realtime từ ${offsetSec.toFixed(1)}s.`
                }).catch(() => {});
                return;
              }
              throw new Error(fallback?.error || "Không khởi động được realtime capture");
            } catch (fallbackError) {
              throw new Error(`${reason}; fallback realtime thất bại: ${fallbackError?.message || fallbackError}`);
            }
          }
        }
        throw err;
      } finally {
        prefetchJobs.delete(tabId);
        const sessionKey = prefetchSessionKey(tabId);
        const stored = (await chrome.storage.session.get(sessionKey))[sessionKey];
        if (stored?.id === job.id) await chrome.storage.session.remove(sessionKey);
        if (windowDone) await chrome.tabs.sendMessage(tabId, {
          type: "PREFETCH_WINDOW_DONE", ...windowDone,
        }).catch(() => {});
      }
    })().catch(async err => {
      const failure = { ok: false, error: err?.message || "Prefetch thất bại" };
      prefetchResults.set(tabId, failure);
      chrome.storage.session.set({ [prefetchResultKey(tabId)]: failure }).catch(() => {});
      await chrome.tabs.sendMessage(tabId, { type: "PREFETCH_END", jobId, ok: false, error: failure.error }).catch(() => {});
      console.error("[JP-Sub] Prefetch failed:", err);
    });
    return false;
  }

  if (msg.type === "GET_PREFETCH_STATUS") {
    (async () => {
      const sessionKey = prefetchSessionKey(msg.tabId);
      const resultKey = prefetchResultKey(msg.tabId);
      const stored = await chrome.storage.session.get([sessionKey, resultKey]);
      sendResponse({
        ok: true,
        running: prefetchJobs.has(msg.tabId) || Boolean(stored[sessionKey] && !stored[sessionKey].cancelled),
        result: prefetchResults.get(msg.tabId) || stored[resultKey] || null,
      });
    })().catch(err => sendResponse({ ok: false, error: err?.message || "Không đọc được trạng thái prefetch" }));
    return true;
  }

  if (msg.type === "COMPANION_TRANSCRIBE") {
    handleCompanionTranscribe(msg)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: err?.message || "Không kết nối được Companion Server" }));
    return true;
  }

  if (msg.type === "OFFSCREEN_GROQ_AUDIO") {
    handleGroqAudioChunk(msg)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        lastAsrStatus = {
          ...lastAsrStatus,
          status: "error",
          isCapturing: true,
          message: err?.message || "Groq ASR thất bại",
          updatedAt: Date.now(),
        };
        sendResponse({ ok: false, error: lastAsrStatus.message });
      });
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
