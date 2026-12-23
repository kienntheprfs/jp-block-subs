# JP Block Subs (Chrome / Edge Extension — Manifest V3)

Extension hiển thị phụ đề **tiếng Nhật + tiếng Việt tĩnh nguyên khối 2–3 dòng** trên mọi trang web có `<video>`, tự gộp câu trọn nghĩa theo dấu câu Nhật, đồng bộ chính xác bằng `requestVideoFrameCallback` + Binary Search, và hỗ trợ dịch trước (batch pre-fetch) có ngữ cảnh cùng bộ nhớ đệm `IndexedDB`.

## Tính năng hiện có (v1.0.0)

### 1. Phát hiện video & hiển thị trên mọi trang
- Chạy trên `<all_urls>` với `all_frames: true` (hỗ trợ cả `<video>` nằm trong `<iframe>` khác domain).
- Tự động tìm video chính bằng `MutationObserver` theo diện tích, trạng thái đang phát và `readyState` (`src/core/videoFinder.js`).
- Hỗ trợ **Fullscreen**: tự chuyển container phụ đề vào `document.fullscreenElement` khi phóng to và gắn lại khi thoát.
- Cô lập hoàn toàn giao diện trong **Shadow DOM** để không bị CSS của website gốc làm hỏng layout (`src/content/overlay.css`).

### 2. Lấy & đọc phụ đề đa nguồn
- **Bắt network tự động** ở `world: "MAIN"` (`src/content/interceptor.js`): hook `window.fetch` và `XMLHttpRequest` để bắt các response chứa `.vtt`, `.srt`, `.ass`, `.ssa`, `.dfxp`, `.ttml`, `timedtext`, subtitle/caption/transcript, đồng thời ghi nhận URL media (`.m3u8`, `.mpd`, `.mp4`, `.webm`).
- **Quét `video.textTracks`** có sẵn trên thẻ `<video>`.
- **Kéo thả trực tiếp** file `.srt`, `.vtt`, `.ass`, `.ssa`, `.json`, `.xml` vào trang web hoặc chọn file từ popup.
- **Bộ parser đa định dạng** (`src/core/parsers.js`): hỗ trợ SRT, VTT, ASS/SSA, YouTube JSON3 và XML timedtext.
- **Kết nối Companion Server (tùy chọn)**: nút **Pre-load (ASR)** trên popup gửi `POST /transcribe-url` tới server bên ngoài để bóc phụ đề khi trang web không có sẵn phụ đề.

### 3. Gộp câu tiếng Nhật 2–3 dòng & đồng bộ chính xác
- **Khử trùng lặp rolling caption** (kiểu phụ đề tự động YouTube) bằng `appendWithoutOverlap` (`src/core/merger.js`).
- **Gộp câu thành block 2–3 dòng trọn nghĩa** theo dấu câu tiếng Nhật (`。！？!?…』」`), dấu ngắt mệnh đề (`、,`), giới hạn ký tự (`minChars: 24`, `maxChars: 88`) và khoảng nghỉ (`softPauseSec: 0.45`, `hardPauseSec: 0.9`).
- **Lead-time & lấp gap ngắn** (`leadTimeSec: 0.35`, `bridgeGapSec: 0.6`) để phụ đề hiện sớm trước lời nói và không bị chớp tắt giữa hai câu liền kề.
- **Đồng bộ mượt** bằng `requestVideoFrameCallback` (fallback sang `requestAnimationFrame`) kết hợp **Binary Search** `O(log n)`, chỉ cập nhật UI khi thực sự đổi block (`src/core/sync.js`).

### 4. Dịch trước (Pre-fetch) & bộ nhớ đệm
- **Hàng đợi ưu tiên theo vị trí xem** (`src/core/translator.js`): dịch theo **batch 8 câu** kèm **2 câu trước làm ngữ cảnh chỉ-đọc**, ưu tiên lấp trước **32 câu** phía trước `activeIndex`; khi tua video sẽ tự đẩy cửa sổ quanh vị trí mới lên đầu hàng đợi.
- **Định tuyến qua Background Service Worker** (`src/background/service-worker.js`) để tránh lỗi CORS, hỗ trợ mọi API chuẩn **OpenAI-compatible** (`POST /chat/completions`).
- **Chế độ placeholder an toàn**: mặc định dùng `YOUR_API_KEY_HERE`; khi chưa nhập key thật có thể bật text mẫu để test giao diện và timing mà không báo lỗi.
- **Cache trong `IndexedDB`** (`src/core/db.js`) theo hash của video/đường dẫn + nội dung, kèm nút **Xóa cache** và **Thử dịch lại**.

### 5. Giao diện, Transcript Sidebar & điều khiển học tập
- **Khối phụ đề tĩnh neo cạnh dưới**, nền mờ tối dễ đọc, có thanh mini-control tự mờ khi không di chuột vào (`-10s`, `-5s`, `‹ Câu`, `↺`, `Câu ›`, `Loop`, `+5s`, `+10s`, `VI`, `List`, `−0.5s`, `+0.5s`, và badge `● +N` báo số câu đã dịch sẵn phía trước).
- **Transcript Sidebar** đóng/mở được: liệt kê toàn bộ block đã gộp kèm timestamp, chấm trạng thái dịch (vàng/xanh), tự cuộn theo câu đang phát; click vào câu nào là nhảy video tới đúng giây đó.
- **Chỉnh độ lệch offset** theo bước `±0.5s` và nút reset về `0.0s`.

### 6. Popup quản lý & cài đặt
- Công tắc bật/tắt extension.
- Hiển thị trạng thái phát hiện video, nguồn phụ đề đang dùng và tiến độ dịch (`đã dịch / tổng câu`).
- Các nút nhanh: **Hiện / Ẩn VI**, **Transcript**, chỉnh **Offset** (`−0.5s` / `0.0s` / `+0.5s`), **Nạp file phụ đề**, **Pre-load (ASR)** (tự khóa nút khi đang xử lý, timeout 180s), **Thử dịch lại**.
- Mục cài đặt lưu vào `chrome.storage.local`: **OpenAI-compatible Base URL**, **API Key**, **Model**, **Companion Server URL**, **Lead-time (giây)**, bật/tắt text mẫu khi chưa có key, **Lưu cài đặt** và **Xóa cache**.

### Chưa có trong v1.0.0
- Backend FastAPI `companion/main.py` (extension hiện mới có phần client gọi `POST /transcribe-url`).
- Thu âm tab trực tiếp qua `chrome.tabCapture` (Tầng 3).
- Furigana `<ruby>`, hover-to-pause tra từ/Hán Việt và kết nối AnkiConnect.

## Cấu trúc thư mục

```text
jp-block-subs/
├── manifest.json
├── assets/
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
├── src/
│   ├── background/
│   │   └── service-worker.js      # Định tuyến API dịch (tránh CORS) & gọi Companion Server
│   ├── content/
│   │   ├── interceptor.js         # world: "MAIN" - chặn fetch/XHR bắt VTT/SRT/ASS/JSON3/XML
│   │   ├── overlay.js             # Controller gắn Shadow DOM, kéo thả file, phím tắt, sidebar
│   │   └── overlay.css            # Giao diện tĩnh 2–3 dòng & Transcript Sidebar cô lập CSS
│   ├── core/
│   │   ├── parsers.js             # Parse SRT, VTT, ASS, YouTube JSON3, XML timedtext
│   │   ├── merger.js              # Khử trùng rolling caption + gộp câu 2–3 dòng + lead-time
│   │   ├── db.js                  # Cache bản dịch trong IndexedDB theo video hash
│   │   ├── translator.js          # Priority Queue pre-fetch batch 8 câu + 2 câu ngữ cảnh
│   │   ├── sync.js                # rVFC/rAF + Binary Search O(log n) + chế độ Loop 1 câu
│   │   └── videoFinder.js         # MutationObserver tìm <video> chính + xử lý Fullscreen
│   └── popup/
│       ├── popup.html
│       ├── popup.css
│       └── popup.js
└── README.md
```

## Hướng dẫn cài đặt

1. Giải nén `extension.zip` vào một thư mục trên máy (hoặc mở trực tiếp thư mục dự án).
2. Mở Chrome hoặc Edge và truy cập `chrome://extensions` (hoặc `edge://extensions`).
3. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
4. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `jp-block-subs` (nơi chứa `manifest.json`).
5. *(Tùy chọn)* Nếu muốn dùng cho file `.mp4` / `.mkv` mở trực tiếp trên máy (`file://`), bấm **Details** của extension và bật **Allow access to file URLs**.

## Các model ASR & công nghệ tương ứng

| Model trong Dropdown | Mã (`value`) | Runtime / Thư viện | Phần cứng ưu tiên | Cơ chế xử lý audio | Cache / Lưu trữ |
|---|---|---|---|---|---|
| **Kotoba-Whisper v2.2** *(mặc định)* | `webgpu-kotoba-v2.2` | **Transformers.js** + **ONNX Runtime** (`q8` → `fp16` → `fp32`) | **WebGPU** (fallback WASM CPU) | Chunk cố định 20s / stride 4s (trong `asr-worker.js`) | Cache API của trình duyệt |
| **Whisper Large v3 Turbo** | `webgpu-whisper-large-v3-turbo` | **Transformers.js** + **ONNX Runtime** (`q8` → `q4` → `fp16`) | **WebGPU** (fallback WASM CPU) | Chunk cố định 20s / stride 4s | Cache API của trình duyệt |
| **Whisper Small** | `webgpu-whisper-small` | **Transformers.js** + **ONNX Runtime** (`fp16` → `q8` → `fp32`) | **WebGPU** / **WASM** | Chunk cố định 20s / stride 4s | Cache API của trình duyệt |
| **Whisper Base** | `webgpu-whisper-base` | **Transformers.js** + **ONNX Runtime** (`fp16` → `q8` → `fp32`) | **WebGPU** / **WASM** | Chunk cố định 20s / stride 4s | Cache API của trình duyệt |
| **ReazonSpeech K2 v2** *(Zipformer Transducer)* | `wasm-reazonspeech-k2-v2` | **sherpa-onnx** (Emscripten **WASM**) + **Silero VAD** (`int8.onnx`) | **CPU (WASM SIMD)** | Lọc khoảng lặng theo cửa sổ **512 samples (32ms @ 16kHz)** rồi mới cắt câu giải mã | Cache API (`sherpa-reazonspeech-v1`) + Emscripten Virtual FS |
| **Groq Whisper v3 Turbo** | `groq-whisper-turbo` | **REST API** (Groq Cloud) | **Cloud GPU** | Gửi audio lên API bằng Groq API Key | Không tốn dung lượng máy |
| **Companion Server** | `companion-local` | **FastAPI** local (`http://127.0.0.1:8000/transcribe-url`) | **GPU/CPU máy local** | Gửi URL/media sang server local xử lý | Quản lý bởi server local |

**Điểm khác biệt cốt lõi:**
- **4 model Whisper / Kotoba** dùng chung `vendor/transformers.min.js` + `src/offscreen/asr-worker.js` (chạy trực tiếp không cần thêm file runtime, hỗ trợ **WebGPU**).
- **ReazonSpeech K2 v2** dùng kiến trúc **Zipformer/k2** nên cần worker riêng `src/offscreen/sherpa-worker.js` + bộ runtime `sherpa-onnx` WASM đặt sẵn trong `vendor/sherpa/` (tối ưu cho CPU, cắt câu theo giọng nói thật bằng Silero VAD nên ít bị hallucination khi gặp nhạc nền).

### Cơ chế tải & cài đặt runtime `sherpa-onnx` WASM (cho ReazonSpeech K2 v2)
- **Runtime (`.js`, `.wasm`)** được đóng gói sẵn trong `vendor/sherpa/` (do Manifest V3 CSP `script-src 'self' 'wasm-unsafe-eval'` chặn chạy script từ domain ngoài):
  - `sherpa-onnx-asr.js` (54.8 KB)
  - `sherpa-onnx-vad.js` (13.2 KB)
  - `sherpa-onnx-wasm-main-vad-asr.js` (85.1 KB)
  - `sherpa-onnx-wasm-main-vad-asr.wasm` (~14.4 MB)
- **Model (`.onnx`, `tokens.txt`)** được **tự động tải từ Hugging Face CDN** về **Cache API** (`sherpa-reazonspeech-v1`) khi người dùng chọn `ReazonSpeech K2 v2` và bấm **Tải trước model** hoặc **Bắt đầu nghe audio tab** (không cần chép tay model):
  - ReazonSpeech K2 v2 (`csukuangfj/sherpa-onnx-zipformer-ja-reazonspeech-2024-08-01`)
  - Silero VAD (`csukuangfj/vad/resolve/main/silero_vad.onnx`)
- **Lệnh PowerShell tải lại runtime khi cần cập nhật** (chỉ trích xuất 2 file runtime `.js`/`.wasm` từ gói nhẹ nhất `whisper-tiny-en-silero-vad`, không dùng model tiếng Anh bên trong):
  ```powershell
  $dest = "D:\jp-block-subs\vendor\sherpa"
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  curl.exe -L -sS --fail -o "$dest\sherpa-onnx-asr.js" "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/master/wasm/asr/sherpa-onnx-asr.js"
  curl.exe -L -sS --fail -o "$dest\sherpa-onnx-vad.js" "https://raw.githubusercontent.com/k2-fsa/sherpa-onnx/master/wasm/vad/sherpa-onnx-vad.js"

  $rel = Invoke-RestMethod "https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/latest"
  $asset = $rel.assets | Where-Object { $_.name -match "wasm-.*-vad-asr-whisper-tiny-en-silero-vad\.tar\.bz2$" } | Select-Object -First 1
  $tmp = Join-Path $env:TEMP $asset.name
  curl.exe -L -sS --fail -o $tmp $asset.browser_download_url
  $extractDir = Join-Path $env:TEMP "sherpa-wasm-extract"
  Remove-Item -Recurse -Force $extractDir -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
  tar.exe -xf $tmp -C $extractDir
  Get-ChildItem -Path $extractDir -Recurse -File |
    Where-Object { $_.Name -match "sherpa-onnx-wasm-main-vad-asr\.(js|wasm)$" } |
    Copy-Item -Destination $dest -Force
  ```

## Phân biệt Server dịch và Companion Server (ASR)

Hai server này đảm nhiệm **hai nhiệm vụ khác nhau** (bạn có thể chạy tách rời hoặc gộp chung vào một app FastAPI):

| Thành phần | Mục đích | Endpoint | Khi nào cần |
| --- | --- | --- | --- |
| **Server dịch** (`OpenAI-compatible Base URL`) | Dịch chữ **Nhật → Việt** theo batch 8 câu + 2 câu ngữ cảnh | `POST /chat/completions` | Khi muốn dịch phụ đề thật sang tiếng Việt (dùng OpenAI, Gemini OpenAI-compatible, Ollama, llama.cpp, hoặc proxy local như FreeLLMAPI) |
| **Companion Server** (`Companion Server URL`) | Tải audio (`yt-dlp`) và chạy **ASR tiếng Nhật** (`faster-whisper` / `ReazonSpeech`) để tạo phụ đề gốc | `POST /transcribe-url` | Chỉ khi trang web **không có sẵn phụ đề**. Nếu đã có phụ đề YouTube hoặc nạp file `.srt`/`.vtt` thì không cần bật |

## Chọn ASR Engine và Prefetch Audio

Menu ASR Engine bao gồm Companion Server; mặc định cài mới là ReazonSpeech K2 v2 WASM. Prefetch Audio tạm dừng video trong khi tải media, nhận dạng có timestamp và dịch; tiến trình và nút hủy xuất hiện trên video. Khi hủy, video đang phát trước đó được phát lại. URL media trực tiếp cần được phát hiện trước; HLS/DASH không được hỗ trợ bởi bộ giải mã offline này. Cần cấu hình API dịch hợp lệ để hoàn tất. Không coi Companion Server là đã triển khai hoặc kiểm thử đầy đủ.

## Trạng thái kiểm thử Companion Server

Companion Server tạm thời chưa nằm trong phạm vi E2E. Client hỗ trợ endpoint `POST /transcribe-url` tại URL cấu hình (mặc định `http://127.0.0.1:8000`); repository hiện không đóng gói server FastAPI. Nếu không có server lắng nghe, lựa chọn Companion sẽ báo lỗi kết nối. Không coi luồng này là đã PASS; cần triển khai và kiểm thử riêng khi có server. Ưu tiên kiểm thử các engine ASR chạy trong extension.

## Cấu hình chi tiết trong Popup

Mở popup extension → **Cài đặt API dịch & Companion Server**:
- **OpenAI-compatible Base URL**: mặc định `https://api.openai.com/v1` (có thể trỏ sang proxy local như `http://127.0.0.1:1234/v1` hoặc `FreeLLMAPI`).
- **API Key**: mặc định là biến placeholder `YOUR_API_KEY_HERE`. Khi chưa điền key thật, extension có thể hiện text mẫu để test giao diện & timing.
- **Model**: mặc định `gpt-4o-mini`.
- **Companion Server URL**: mặc định `http://127.0.0.1:8000` (tự chuẩn hóa `http://` và bỏ dấu `/` thừa). Hợp đồng API:
  - Request: `POST /transcribe-url` với body `{ "url": "...", "page_url": "...", "language": "ja" }`
  - Response: mảng `[{ "startTime": 0.0, "endTime": 2.5, "text": "..." }]` hoặc `{ "cues": [...] }`
- **Lead-time hiện sớm (giây)**: mặc định `0.35`.

## Phím tắt toàn cục (tự bỏ qua khi đang gõ trong ô input)

| Phím | Chức năng |
| --- | --- |
| `←` / `→` | Tua lùi / tới **5 giây** |
| `J` / `L` hoặc `Shift+←` / `Shift+→` | Tua lùi / tới **10 giây** |
| `A` / `S` / `D` | Câu trước / Nghe lại câu hiện tại / Câu sau |
| `R` | Bật/Tắt **Lặp 1 câu** (shadowing) |
| `V` | Ẩn/Hiện dòng tiếng Việt |
| `T` | Đóng/Mở **Transcript Sidebar** |

Bạn cũng có thể **kéo thả trực tiếp** file `.srt`, `.vtt`, `.ass` vào bất kỳ trang video nào.

## Xử lý sự cố thường gặp

- **Bấm `Pre-load (ASR)` báo không kết nối được Companion Server (`Failed to fetch`)**:
  - Extension hiện chỉ đóng gói phần client. Hãy chắc chắn bạn đã dựng và chạy Companion Server FastAPI có endpoint `POST /transcribe-url` tại đúng địa chỉ trong **Companion Server URL** (mặc định `http://127.0.0.1:8000`).
  - Nếu chạy ở máy khác qua LAN/Tailscale, kiểm tra lại IP/port và tường lửa.
- **Đã cập nhật code extension nhưng không thấy thay đổi**:
  - Vào `chrome://extensions` → bấm **Reload** ở thẻ **JP Block Subs**, rồi tải lại (F5) tab video.
