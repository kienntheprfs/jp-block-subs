const DEFAULT_SETTINGS = {
  enabled: true,
  showVi: true,
  leadTimeSec: 0.35,
  apiBaseUrl: "https://api.openai.com/v1",
  apiKey: "YOUR_API_KEY_HERE",
  modelName: "gpt-4o-mini",
  companionUrl: "http://127.0.0.1:8000",
  enableFallbackMock: true,
};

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

function extractJsonArray(rawText, expectedLength) {
  const trimmed = String(rawText || "").trim();
  // Remove markdown code fences if present
  const cleaned = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) {
    throw new Error("Phản hồi LLM không phải JSON array");
  }
  if (parsed.length !== expectedLength) {
    // Pad or slice softly to stay resilient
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
    return { ok: true, translations: [] };
  }

  const settings = await getSettings();
  const hasRealKey =
    settings.apiKey &&
    settings.apiKey.trim() !== "" &&
    settings.apiKey.trim() !== "YOUR_API_KEY_HERE";

  if (!hasRealKey) {
    if (settings.enableFallbackMock) {
      // Placeholder mode so the extension runs cleanly without a real API key
      const mock = targetLines.map((line) => `[Chưa đặt API Key] ${line}`);
      return { ok: true, translations: mock, mode: "placeholder" };
    }
    return {
      ok: false,
      error: "Chưa cấu hình API Key trong Settings của popup extension.",
    };
  }

  try {
    const translations = await translateBatchOpenAI(settings, contextLines, targetLines);
    return { ok: true, translations, mode: "openai-compatible" };
  } catch (err) {
    return {
      ok: false,
      error: err?.message || "Gọi API dịch thất bại",
    };
  }
}

async function handleCompanionTranscribe({ pageUrl, mediaUrl }) {
  const settings = await getSettings();
  const baseUrl = settings.companionUrl.replace(/\/+$/, "");
  const endpoint = `${baseUrl}/transcribe-url`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url: mediaUrl || pageUrl,
      page_url: pageUrl,
      language: "ja",
    }),
  });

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

  return false;
});
