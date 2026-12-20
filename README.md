# JP Block Subs (Chrome / Edge Extension — Manifest V3)

Extension hiển thị phụ đề **tiếng Nhật + tiếng Việt tĩnh nguyên khối 2–3 dòng** trên mọi trang web có `<video>`, tự gộp câu trọn nghĩa theo dấu câu Nhật, đồng bộ chính xác bằng `requestVideoFrameCallback` + Binary Search, và hỗ trợ dịch trước (batch pre-fetch) có ngữ cảnh cùng bộ nhớ đệm `IndexedDB`.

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

1. Giải nén `extension.zip` vào một thư mục trên máy.
2. Mở Chrome hoặc Edge và truy cập `chrome://extensions` (hoặc `edge://extensions`).
3. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
4. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `jp-block-subs` (nơi chứa `manifest.json`).
5. *(Tùy chọn)* Nếu muốn dùng cho file `.mp4` / `.mkv` mở trực tiếp trên máy (`file://`), bấm **Details** của extension và bật **Allow access to file URLs**.

## Cấu hình API dịch (không dùng key thật mặc định)

Mở popup extension → **Cài đặt API dịch & Companion Server**:
- **OpenAI-compatible Base URL**: mặc định `https://api.openai.com/v1` (có thể trỏ sang proxy local như `http://127.0.0.1:1234/v1` hoặc `FreeLLMAPI`).
- **API Key**: mặc định là biến placeholder `YOUR_API_KEY_HERE`. Khi chưa điền key thật, extension sẽ ở chế độ text mẫu để bạn test giao diện & timing mượt mà mà không báo lỗi.
- **Model**: mặc định `gpt-4o-mini`.
- **Companion Server URL**: mặc định `http://127.0.0.1:8000` (endpoint `POST /transcribe-url` nhận `{ url, page_url, language }` và trả về mảng `[{ startTime, endTime, text }]` hoặc `{ cues: [...] }`).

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
