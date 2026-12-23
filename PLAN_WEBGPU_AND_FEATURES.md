# Kế hoạch nâng cấp JP Block Subs (WebGPU + Full Features)

> **Workspace:** `D:\jp-block-subs` (Chrome/Edge Extension Manifest V3 — Vanilla JS, không cần bundler nếu giữ nguyên cấu trúc hoặc chỉ đóng gói riêng worker WebGPU).
> **Mục tiêu:** Chạy ASR tiếng Nhật **100% trên trình duyệt qua WebGPU** (có UI chuyển model), tương thích hoàn toàn với **extension từ điển ngoài** (Yomitan, 10ten, Mazii, Rikaikun...), bổ sung **Furigana**, **Realtime Tab Audio Fallback**, và vá triệt để các điểm còn thiếu từ bản v1.0.0.

---

## 1. Tổng quan trạng thái hiện tại vs. Mục tiêu

| Hạng mục | Hiện tại (v1.0.0) | Mục tiêu kế hoạch này |
| :--- | :--- | :--- |
| **Nguồn phụ đề** | Network intercept (`fetch`/`XHR`), `textTracks`, kéo thả `.srt/.vtt/.ass/.json/.xml` | Giữ nguyên + thêm **WebGPU ASR (zero-server)** + **Realtime Tab Audio (`tabCapture`)** |
| **Chọn model ASR** | Chưa có (chỉ gọi `/transcribe-url` tới Companion Server) | **UI Switch Model ngay trong Popup** (Groq API / WebGPU Kotoba-Whisper v2.0 / Whisper-small / Whisper-base / Companion Server) |
| **Tương tác extension từ điển** | Nằm trong **Shadow DOM (`mode: "open"`)** — nhiều extension từ điển không xuyên qua tốt | Chế độ **Light DOM (HTML bình thường)** có namespace CSS chặt chẽ để Yomitan/10ten/Mazii quét text trực tiếp + hover-to-pause |
| **Furigana** | Chưa có | Thẻ `<ruby>` tiếng Nhật bật/tắt bằng nút/phím tắt `F`, hỗ trợ cả Kanji theo cấp độ hoặc hover |
| **Anki** | Không cần | **Bỏ qua** (giữ gọn nhẹ) |
| **Cache dịch (`IndexedDB`)** | Key `${videoKey}::${blockId}` (dễ dính bản mock khi đổi API Key/model) | Key kèm **`modelName` & bỏ qua không cache bản placeholder** |
| **Cập nhật `leadTimeSec`** | Đổi xong phải tải lại trang/sub mới có tác dụng | **Re-merge trực tiếp `rawCues` ngay lập tức** khi chỉnh slider |

---

## 2. Giai đoạn 1 — Vá lõi & Tương thích Extension từ điển (Ưu tiên cao nhất)

### 2.1. Chuyển lớp hiển thị phụ đề sang HTML bình thường (Light DOM)
Các extension tra từ phổ biến (Yomitan, 10ten Japanese Reader, Mazii, Rikaikun...) dùng `document.caretRangeFromPoint` hoặc `TreeWalker` trên DOM chính. Shadow DOM thường làm chúng mất vị trí chữ hoặc không nhận sự kiện `mousemove`.

* **Thay đổi trong `src/content/overlay.js`:**
  * Chuyển `#jp-block-subs-host` từ `attachShadow({ mode: "open" })` sang **render trực tiếp HTML thường** (tùy chọn `useShadowDom: false` mặc định, có thể bật lại trong Settings nếu trang web bị xung đột CSS nặng).
  * Tạo lớp CSS cô lập bằng tiền tố `#jp-block-subs-host .jbs-*` và `all: revert` / reset cục bộ cho `.jbs-card`, `.jbs-jp-line`, `.jbs-vi-line`, `.jbs-sidebar`.
  * Đảm bảo `.jbs-jp-line` dùng thẻ `<span>` phẳng, `user-select: text`, `pointer-events: auto`, **không chặn `mousemove` / `mousedown` / `selectionchange`** để extension từ điển bắt ký tự chính xác từng chữ.
* **Hover-to-Pause thông minh:**
  * Thêm tuỳ chọn **Tự tạm dừng khi di chuột vào dòng tiếng Nhật** (`.jbs-jp-line` `mouseenter` -> `video.pause()`, `mouseleave` -> `video.play()` chỉ khi chính extension là bên đã pause).
  * Khi phím tắt (như `A/S/D/R/V/T/F`) được nhấn lúc đang mở popup từ điển hoặc focus vào input, giữ nguyên cơ chế bỏ qua.

### 2.2. Sửa lỗi `IndexedDB` cache & cập nhật `leadTimeSec` tức thì
* **`src/core/db.js`:**
  * Đổi key lưu cache thành `${videoKey}::${modelName}::${blockId}`.
  * Trong `overlay.js` / `translator.js`: **không gọi `saveTranslation()`** khi kết quả trả về có `mode === "placeholder"` (`[Chưa đặt API Key]`).
* **`src/content/overlay.js`:**
  * Lưu thêm `state.rawCues` gốc trong bộ nhớ.
  * Khi `chrome.storage.onChanged` báo `leadTimeSec` thay đổi -> chạy lại `ns.merger.mergeIntoSentenceBlocks(state.rawCues, { leadTimeSec })`, giữ lại bản dịch đã cache nếu `jpText` khớp, rồi gọi `syncCtrl.setBlocks()` và `renderActiveBlock()` ngay lập tức.

---

## 3. Giai đoạn 2 — Tích hợp ASR chạy thẳng trên trình duyệt (WebGPU) + UI Switch Model

### 3.1. Kiến trúc MV3 Offscreen Document cho WebGPU
Trong Manifest V3, Service Worker không chạy bền được với tác vụ nặng và không có DOM/WebGPU ổn định. Giải pháp chuẩn là dùng **`offscreen` document** + **Web Worker** chạy `@huggingface/transformers` (ONNX Runtime WebGPU, tự fallback WASM nếu máy không hỗ trợ WebGPU).

```text
Popup (Chọn model & bấm Bắt đầu ASR)
   │
   ▼
src/background/service-worker.js  ──► Quản lý vòng đời offscreen.html
   │
   ▼
src/offscreen/offscreen.html + offscreen.js  ──► Thu audio tab / decode audio file
   │
   ▼
src/offscreen/asr-worker.js (Transformers.js + WebGPU)
   │  Trả về mảng { startTime, endTime, text } theo chunk
   ▼
service-worker.js ──► gửi LOAD_COMPANION_CUES / APPEND_ASR_CUES ──► overlay.js
```

### 3.2. Cập nhật `manifest.json`
* Thêm quyền `"offscreen"` và `"tabCapture"` vào `"permissions"`.
* Thêm `"content_security_policy"`:
  ```json
  "content_security_policy": {
    "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"
  }
  ```

### 3.3. Danh sách Model hỗ trợ trong UI Switch Model
Trong `src/popup/popup.html` & `popup.js`, thêm mục **Nguồn / Model ASR** (lưu trong `chrome.storage.local`):

| ID Model | Nhãn hiển thị trên UI | Chạy ở đâu | Ghi chú sử dụng |
| :--- | :--- | :--- | :--- |
| `webgpu-kotoba-v2` | **Kotoba-Whisper v2.0 (WebGPU)** | Trình duyệt (local) | Chính xác tiếng Nhật nhất, có dấu câu `。！？`, tải nặng lần đầu (`elkalb/kotoba-whisper-v2.0-ONNX` hoặc bản tương đương `q4f16`). |
| `webgpu-whisper-small` | **Whisper Small (WebGPU/WASM)** | Trình duyệt (local) | Nhẹ hơn, phù hợp máy VRAM thấp, hỗ trợ Nhật + Anh. |
| `webgpu-whisper-base` | **Whisper Base (Nhanh / Nhẹ)** | Trình duyệt (local) | Khởi động nhanh nhất, dùng khi máy yếu hoặc test nhanh. |
| `groq-whisper-turbo` | **Groq Whisper v3 Turbo (API)** | Cloud API | Miễn phí có quota (2h/giờ), cực nhanh, không tốn VRAM. |
| `companion-local` | **Companion Server (Local URL)** | Local FastAPI | Giữ tương thích với server `yt-dlp` nếu sau này muốn pre-load cả video dài. |

### 3.4. UI quản lý Model trong Popup (`src/popup/popup.html`)
* Dropdown **Chọn Engine / Model ASR**.
* Thanh trạng thái tải model: `Chưa tải` / `Đang tải X%` / `Đã sẵn sàng (WebGPU)` / `Fallback WASM`.
* Nút **`Tải trước model`** & **`Xóa cache model`** (giải phóng bộ nhớ trình duyệt).
* Nút **`Bắt đầu nghe tab (Realtime)`** (dùng `tabCapture` đẩy audio chunk 5–10s vào worker) và **`Nạp file audio/video cục bộ`** để chạy ASR trước khi xem.
* Tự động hiện cảnh báo nếu thiết bị không có `navigator.gpu` và chuyển sang `WASM` hoặc gợi ý dùng Groq API.

---

## 4. Giai đoạn 3 — Furigana (không dùng Anki)

* **Mục tiêu:** Hiển thị `<ruby>漢字<rt>かんじ</rt></ruby>` gọn nhẹ, **vẫn tương thích 100% với extension từ điển ngoài**.
* **Triển khai:**
  * Thêm tuỳ chọn **Furigana** trong `overlay.js` + nút **`FG`** trên thanh mini controls + phím tắt **`F`**.
  * Lưu ý quan trọng để **không làm hỏng Yomitan/10ten**: các extension từ điển đọc tốt `<ruby><rb>漢字</rb><rt>かんじ</rt></ruby>` hoặc `<ruby>漢字<rt>かんじ</rt></ruby>` miễn là không chèn thẻ lạ xen giữa các ký tự trong cùng một từ.
  * Cách cấp dữ liệu đọc (`reading`):
    * **Cách 1 (Ưu tiên nhẹ, không cần tải từ điển 30MB):** Gửi kèm yêu cầu tùy chọn hoặc dùng `kuromoji` chạy lazy trong worker khi người dùng bật Furigana.
    * **Chế độ hiển thị:** `Tắt` / `Luôn hiện` / `Chỉ hiện khi di chuột vào câu`.

---

## 5. Giai đoạn 4 — Các tính năng học tập bổ sung (Hoàn thiện trải nghiệm)

1. **Realtime Tab Audio Fallback (`tabCapture`):**
   * Thu luồng audio từ tab hiện tại qua `chrome.tabCapture.getMediaStreamId()`.
   * Cắt chunk 6–8 giây (có overlap 1 giây để không cắt ngang chữ Nhật).
   * Đẩy sang `asr-worker.js` hoặc `groq-whisper-turbo`, sau đó gọi `APPEND_ASR_CUES` ở `overlay.js` để nối mượt vào `state.blocks` và tự động dịch trước phần vừa nhận.
2. **Tùy chỉnh giao diện phụ đề trong Popup:**
   * Cỡ chữ Nhật (`jpFontSize`), cỡ chữ Việt (`viFontSize`), độ mờ nền (`bgOpacity`), vị trí dưới đáy (`bottomOffsetPx`).
3. **Export phụ đề đã gộp & dịch:**
   * Nút xuất `.srt` / `.vtt` song ngữ Nhật–Việt từ mảng `state.blocks` hiện tại ngay trong Transcript Sidebar.

---

## 6. Cấu trúc file dự kiến sau khi hoàn thành

```text
D:\jp-block-subs\
├── manifest.json                 # Thêm permissions: offscreen, tabCapture + CSP wasm-unsafe-eval
├── PLAN_WEBGPU_AND_FEATURES.md   # File kế hoạch này
├── src/
│   ├── background/
│   │   └── service-worker.js     # Quản lý Offscreen Document, Groq Whisper API, dịch OpenAI-compatible
│   ├── offscreen/
│   │   ├── offscreen.html        # Trang ẩn chạy tabCapture AudioContext + Web Worker
│   │   ├── offscreen.js          # Cắt chunk audio PCM 16kHz -> gửi sang worker
│   │   └── asr-worker.js         # Transformers.js (WebGPU/WASM) + switch model + progress events
│   ├── content/
│   │   ├── interceptor.js        # (Giữ nguyên) Hook fetch/XHR
│   │   ├── overlay.js            # Light DOM cho từ điển ngoài, Furigana, hover-to-pause, APPEND_ASR_CUES
│   │   └── overlay.css           # Scoped #jp-block-subs-host (an toàn khi không dùng Shadow DOM)
│   ├── core/
│   │   ├── db.js                 # Sửa key kèm modelName, không cache placeholder
│   │   ├── merger.js             # (Giữ nguyên) Gộp câu 2-3 dòng + leadTimeSec
│   │   ├── parsers.js            # (Giữ nguyên) SRT/VTT/ASS/JSON3/XML
│   │   ├── sync.js               # (Giữ nguyên) rVFC + Binary Search + Loop
│   │   ├── translator.js         # Bỏ qua lưu DB khi mode=placeholder
│   │   └── videoFinder.js        # (Giữ nguyên)
│   └── popup/
│       ├── popup.html            # Thêm UI Switch Model ASR, progress bar, Furigana, Hover-pause
│       ├── popup.css
│       └── popup.js
```

---

## 7. Thứ tự thực hiện khuyến nghị

1. **Bước 1:** Chuyển `overlay.js` + `overlay.css` sang **Light DOM** + thêm **hover-to-pause** + sửa cache `db.js` & re-merge `leadTimeSec` tức thì.
2. **Bước 2:** Thêm **UI Switch Model ASR** vào Popup + tích hợp **`groq-whisper-turbo`** trong `service-worker.js` (test nhanh được ngay không cần build).
3. **Bước 3:** Dựng **`src/offscreen/`** (`offscreen.html`, `offscreen.js`, `asr-worker.js`) chạy **WebGPU** với `Transformers.js` và nối `tabCapture`.
4. **Bước 4:** Bổ sung **Furigana (`<ruby>`)** + tuỳ chỉnh cỡ chữ/nền + xuất `.srt` song ngữ.

---

## 8. Trạng thái triển khai thực tế (cập nhật 2026-12-21)

> Bảng này đối chiếu với code trong repo; không coi mô tả mục tiêu cũ ở trên là bằng chứng tính năng đã hoàn tất.

| Hạng mục | Trạng thái | Ghi chú |
| --- | --- | --- |
| Light DOM + CSS namespace | Hoàn tất trong code | `useShadowDom: false` mặc định; có nhánh Shadow DOM dự phòng. |
| Hover-to-pause | Hoàn tất trong code | Chỉ resume video nếu chính extension đã pause khi hover. |
| Cache dịch theo model + bỏ placeholder | Hoàn tất trong code | DB key chứa model; không lưu `[Chưa đặt API Key]`. |
| Re-merge khi đổi lead-time | Hoàn tất trong code | `rawCues` được giữ và merge lại khi storage thay đổi. |
| Popup chọn model + preload/cache | Hoàn tất trong code | Transformers.js và ReazonSpeech sherpa-onnx có worker riêng. |
| WebGPU/WASM fallback | Hoàn tất trong code | Cần kiểm thử theo GPU/driver/browser thực tế. |
| Realtime tabCapture | Hoàn tất trong code | PCM 16 kHz qua offscreen document. |
| Groq Whisper realtime | Đã triển khai, chờ E2E | Gửi WAV 16 kHz theo chunk 10 giây (khớp mức billing tối thiểu); cần Groq API Key và xác nhận quota/timestamp thực tế. |
| Companion Server client | Hoàn tất phía extension | Backend FastAPI không nằm trong repo này. |
| Tuỳ chỉnh font/nền/vị trí | Hoàn tất trong code | Lưu qua `chrome.storage.local`. |
| Export phụ đề song ngữ SRT | Hoàn tất trong code | Nút Export .srt trong Transcript Sidebar. |
| Furigana: tạo reading/kana | Chưa hoàn tất | UI chỉ bật chế độ hiển thị ruby khi dữ liệu đã có; chưa tích hợp Kuromoji/từ điển để sinh `<ruby><rt>`. |
| ASR VAD continuity/recall | Đã sửa, chờ E2E | Không flush ở ranh giới chunk; luôn gửi final marker khi stop Sherpa kể cả khi transport buffer rỗng; drain segments rồi reset VAD để sample timeline của capture kế tiếp bắt đầu từ 0. `segment.start` là absolute sample index trong VAD stream; threshold 0.38, silence 0.8s, min speech 0.12s. Cần benchmark hội thoại thật để cân bằng recall và false positives. |

### Ghi chú kiểm thử
- Các kiểm tra cú pháp JavaScript, JSON manifest và `git diff --check` đã chạy qua sau các thay đổi ngày 2026-12-21.
- Groq API chưa được gọi thật trong môi trường này vì cần API Key của người dùng.
- Thay đổi VAD mới chưa được xác nhận bằng phiên nghe live trên Chrome sau khi chuyển workspace sang Ubuntu; không đánh dấu E2E pass cho bản patch này.
- Không tự động commit; giữ thay đổi trong working tree để người dùng review.
