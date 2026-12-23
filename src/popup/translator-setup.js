"use strict";
const button = document.getElementById("prepare");
const status = document.getElementById("status");
let translator;
// Only this visible document owns the translator; closing it releases the session.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.target !== "browser-translator-page" || msg.type !== "BROWSER_TRANSLATE_BATCH") return false;
  if (!translator) {
    sendResponse({ ok: false, error: "Bộ dịch chưa sẵn sàng; bấm tải và kiểm tra trong tab thiết lập." });
    return false;
  }
  (async () => {
    const translations = [];
    for (const line of msg.targetLines || []) {
      let timer;
      try {
        translations.push(await Promise.race([
          translator.translate(String(line)),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Dịch quá thời gian chờ")), 15000); })
        ]));
      } finally { clearTimeout(timer); }
    }
    return translations;
  })().then(translations => sendResponse({ ok: true, translations }),
    err => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
button.addEventListener("click", async () => {
  if (!globalThis.Translator?.create) {
    status.textContent = "Trình duyệt không cung cấp Translator API.";
    return;
  }
  if (translator) { translator.destroy(); translator = null; }
  button.disabled = true;
  status.textContent = "Đang khởi tạo ja → vi…";
  let createTimer;
  let readyTimer;
  let sampleTimer;
  let rejectCreateTimeout;
  let timeoutMessage = "";
  const controller = new AbortController();
  try {
    // A completed download should be followed by session creation. Do not let
    // a stuck browser component keep every subtitle batch waiting for minutes.
    const createTimeout = new Promise((_, reject) => {
      rejectCreateTimeout = reject;
      createTimer = setTimeout(() => {
        timeoutMessage = "Quá 180 giây mà trình duyệt chưa hoàn tất tải/khởi tạo. Hãy khởi động lại trình duyệt hoặc cấu hình provider dự phòng.";
        reject(new Error(timeoutMessage));
        controller.abort();
      }, 180000);
    });

    // Start directly in the click handler to retain transient user activation.
    const pending = Translator.create({
      sourceLanguage: "ja", targetLanguage: "vi",
      signal: controller.signal,
      monitor(m) {
        m.addEventListener("downloadprogress", e => {
          const loaded = Number(e.loaded) || 0;
          const total = Number(e.total) || 0;
          const percent = Math.max(0, Math.min(100, total > 0 ? loaded / total * 100 : loaded * 100));
          const completed = total > 0 ? loaded >= total : loaded >= 1;
          if (completed) {
            status.textContent = "Đã tải gói dịch 100%; đang khởi tạo bộ dịch trên thiết bị…";
            if (!readyTimer) {
              readyTimer = setTimeout(() => {
                timeoutMessage = "Gói dịch đã tải 100% nhưng trình duyệt không hoàn tất khởi tạo sau 45 giây. Đã hủy để chuyển sang provider dự phòng; có thể thử khởi động lại trình duyệt.";
                rejectCreateTimeout?.(new Error(timeoutMessage));
                controller.abort();
              }, 45000);
            }
          } else {
            status.textContent = "Đang tải gói dịch: " + Math.round(percent) + "%";
          }
        });
      }
    });

    const candidate = await Promise.race([pending, createTimeout]);
    clearTimeout(createTimer);
    clearTimeout(readyTimer);
    status.textContent = "Đã nạp mô hình; đang kiểm tra bản dịch mẫu…";
    const sample = await Promise.race([
      candidate.translate("こんにちは"),
      new Promise((_, reject) => {
        sampleTimer = setTimeout(() => reject(new Error("Model đã nạp nhưng dịch thử quá 15 giây.")), 15000);
      })
    ]);
    if (!sample?.trim()) throw new Error("Bộ dịch trả kết quả rỗng.");
    translator = candidate;
    status.textContent = "Đã kiểm tra thành công: " + sample + ". Giữ tab này mở để dịch phụ đề.";
  } catch (e) {
    controller.abort();
    status.textContent = timeoutMessage
      ? "Lỗi: " + timeoutMessage
      : "Lỗi: " + (e?.name || "") + " " + (e?.message || e);
  } finally {
    clearTimeout(createTimer);
    clearTimeout(readyTimer);
    clearTimeout(sampleTimer);
    button.disabled = false;
  }
});
