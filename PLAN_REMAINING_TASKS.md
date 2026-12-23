Worked for 50s

### JP-BLOCK-SUBS — Toàn bộ hạng mục còn tồn đọng

Dựa trên trạng thái code hiện tại, tài liệu kế hoạch và kết quả kiểm thử các phiên trước, dự án đã có nhiều thành phần nền tảng nhưng chưa hoàn thiện được luồng prefetch audio → ASR → dịch → đồng bộ phụ đề một cách ổn định trong thực tế.

Cần phân biệt ba trạng thái:

* 🔴 Chưa triển khai: Chưa có đầy đủ chức năng.

* 🟠 Đã triển khai một phần: Có code nhưng còn thiếu hoặc chưa hoàn thiện.

* 🟡 Chờ kiểm chứng: Có code nhưng chưa được kiểm thử thực tế đầy đủ.

### 1\. Nhóm lõi Prefetch Audio/Video

Đây là nhóm quan trọng nhất, quyết định mục tiêu chính của extension.

| Hạng mục                                              | Trạng thái |
| ----------------------------------------------------- | ---------- |
| Tự động phát hiện nguồn audio/video                   | 🟠         |
| Trích xuất audio từ HLS/DASH                          | 🔴         |
| Tích hợp yt-dlp và FFmpeg                             | 🔴         |
| Tải audio trước khi video phát đến đoạn tương ứng     | 🔴         |
| Rolling prefetch theo tiến trình xem                  | 🔴         |
| Quản lý hàng đợi xử lý audio                          | 🟠         |
| Theo dõi thời điểm phụ đề đã xử lý xong (ready_until) | 🟠         |
| Ưu tiên xử lý khi người dùng tua video                | 🟠         |
| Hủy tác vụ không còn cần thiết khi chuyển video       | 🟠         |
| Tự động chuyển sang realtime khi prefetch thất bại    | 🟡         |
| Dọn audio/video tạm sau khi xử lý                     | 🟠         |
| Xử lý nguồn audio có URL hết hạn                      | 🟠         |
| Xử lý video dài 1–3 giờ                               | 🟡         |
| Kiểm thử prefetch trên website thực tế                | 🟡         |

### Kết quả cuối cùng cần đạt

Luồng xử lý mục tiêu

Phát hiện video đang xem

Trích xuất audio trước

ASR tiếng Nhật + timestamp

Dịch Nhật → Việt

Cache và đồng bộ phụ đề

Phụ đề xuất hiện đúng lúc thoại

Hiện tại chưa có bằng chứng kiểm thử xác nhận toàn bộ chuỗi trên hoạt động liên tục mà không gây trễ phụ đề.

### 2\. Nhóm Companion Server

| Hạng mục                             | Trạng thái |
| ------------------------------------ | ---------- |
| Backend trích xuất audio/video       | 🔴         |
| Tích hợp yt-dlp                      | 🔴         |
| Tích hợp FFmpeg                      | 🔴         |
| API nhận URL video                   | 🟠         |
| API trả kết quả ASR có timestamp     | 🟠         |
| API xử lý theo từng đoạn audio       | 🔴         |
| API quản lý trạng thái job           | 🔴         |
| API hủy job                          | 🔴         |
| Quản lý file tạm và dung lượng ổ đĩa | 🔴         |
| Tự động khởi động server             | 🔴         |
| Kết nối extension với server thực tế | 🟡         |
| Kiểm thử backend trên Ubuntu         | 🟡         |
| Kiểm thử backend trên Windows        | 🟡         |

Extension đã có phần client kết nối Companion Server, nhưng chưa thể xem là một hệ thống prefetch hoàn chỉnh chỉ vì đã có client.

### 3\. Nhóm ASR — Nhận dạng tiếng Nhật

### 3.1. Sherpa-ONNX / ReazonSpeech

| Hạng mục                                    | Trạng thái |
| ------------------------------------------- | ---------- |
| Khởi tạo model thực tế                      | 🟡         |
| Xác nhận bản sửa lỗi khởi tạo trùng stream  | 🟡         |
| VAD phát hiện giọng nói liên tục            | 🟡         |
| Xử lý câu nói vượt ranh giới chunk          | 🟡         |
| Flush và drain khi dừng capture             | 🟡         |
| Reset timestamp khi bắt đầu phiên mới       | 🟡         |
| Kiểm tra mất câu thoại ngắn                 | 🟡         |
| Kiểm tra nhận nhầm nhạc nền thành lời thoại | 🟡         |
| Benchmark độ chính xác tiếng Nhật           | 🔴         |
| Benchmark tốc độ trên CPU                   | 🔴         |

### 3.2. Whisper / Transformers.js

| Hạng mục                                | Trạng thái |
| --------------------------------------- | ---------- |
| Chạy Whisper thực tế trong extension    | 🟡         |
| Chạy WebGPU trên Windows                | 🟡         |
| Fallback sang WASM khi GPU không hỗ trợ | 🟡         |
| Tải và lưu model thành công             | 🟡         |
| Chuyển đổi model khi đang sử dụng       | 🟡         |
| Giải phóng RAM/VRAM sau khi đổi model   | 🟡         |
| Benchmark các model tiếng Nhật          | 🔴         |
| Đánh giá độ chính xác timestamp         | 🔴         |

### 3.3. Groq Whisper API (Deferred, chưa làm bây giờ)

| Hạng mục                     | Trạng thái |
| ---------------------------- | ---------- |
| Tích hợp API                 | 🟠         |
| Gọi API bằng key thật        | 🟡         |
| Kiểm tra quota và rate limit | 🟡         |
| Retry khi API lỗi            | 🟡         |
| Kiểm tra timestamp thực tế   | 🟡         |
| Đánh giá chi phí và tốc độ   | 🔴         |

### 4\. Nhóm dịch Nhật → Việt

### 4.1. Các nhà cung cấp API

| Hạng mục                                 | Trạng thái |
| ---------------------------------------- | ---------- |
| OpenAI-compatible API                    | 🟠         |
| OpenAI API                               | 🟡         |
| Groq API                                 | 🟡         |
| Gemini API                               | 🟡         |
| Ollama chạy local                        | 🟡         |
| LM Studio hoặc server tương thích OpenAI | 🟡         |
| Kiểm tra API key ngay trong popup        | 🔴         |
| Kiểm tra model có tồn tại                | 🔴         |
| Tự động retry khi API lỗi                | 🟡         |
| Tự động chuyển provider khi hết quota    | 🔴         |
| Theo dõi token và chi phí                | 🔴         |

### 4.2. Dịch bằng trình duyệt

Đã bổ sung cơ chế thử sử dụng Translator API của trình duyệt, nhưng còn các điểm chưa xác minh:

* 🟡 Chrome có hỗ trợ dịch Nhật → Việt trên máy thực tế hay không.

* 🟡 Edge có hỗ trợ cặp ngôn ngữ này hay không.

* 🟡 API có hoạt động trong offscreen document của extension hay không.

* 🟡 Việc tải language pack và yêu cầu tương tác người dùng.

* 🟡 Fallback tự động khi API chính thất bại.

* 🟡 Xử lý khi trình duyệt không hỗ trợ Translator API.

* 🟡 Chất lượng dịch hội thoại tiếng Nhật thực tế.

Chưa thể khẳng định Chrome/Edge Translator đã hoạt động như một backend dịch dự phòng.

### 4.3. Chất lượng dịch

* 🔴 Dịch có ngữ cảnh nhiều câu liên tiếp.

* 🔴 Duy trì nhất quán tên nhân vật.

* 🔴 Duy trì nhất quán thuật ngữ.

* 🔴 Xử lý đại từ nhân xưng theo ngữ cảnh.

* 🔴 Xử lý tiếng Nhật lược bỏ chủ ngữ.

* 🔴 Xử lý tiếng lóng, kính ngữ và cách nói tự nhiên.

* 🔴 Phân biệt lời thoại với tiếng hát, âm thanh nền.

* 🔴 Kiểm soát độ dài bản dịch để hiển thị vừa phụ đề.

* 🔴 Benchmark chất lượng giữa các provider.

### 5\. Nhóm đồng bộ phụ đề và timestamp

| Hạng mục                                           | Trạng thái |
| -------------------------------------------------- | ---------- |
| Đồng bộ phụ đề với video thực tế                   | 🟡         |
| Đồng bộ timestamp từ ASR                           | 🟡         |
| Xử lý độ lệch giữa audio tải về và video đang phát | 🟠         |
| Xử lý khi tua tiến hoặc tua lùi                    | 🟡         |
| Xử lý thay đổi tốc độ phát                         | 🟡         |
| Xử lý pause/resume                                 | 🟡         |
| Xử lý chuyển tập phim                              | 🟡         |
| Xử lý chuyển video trong SPA                       | 🟡         |
| Xử lý quảng cáo chen giữa video                    | 🟠         |
| Xử lý audio có intro khác với video                | 🟠         |
| Đo độ lệch timestamp thực tế                       | 🔴         |
| Tự động hiệu chỉnh độ lệch                         | 🔴         |
| Đảm bảo phụ đề luôn được chuẩn bị trước            | 🔴         |

### Chỉ tiêu cần kiểm chứng

| Chỉ tiêu            | Mục tiêu đề xuất               |
| ------------------- | ------------------------------ |
| Độ lệch phụ đề      | Dưới 300 ms khi nguồn cho phép |
| Phụ đề xuất hiện    | Trước hoặc đúng lúc thoại      |
| Khoảng đệm prefetch | 30–120 giây                    |
| Sau khi tua         | Ưu tiên xử lý vị trí mới       |
| Khi mất kết nối     | Giữ phụ đề đã cache            |
| Khi dịch thất bại   | Không làm gián đoạn video      |

Đây là mục tiêu nghiệm thu, chưa phải kết quả đã đo được.

### 6\. Nhóm hỗ trợ website và nguồn video

Chưa có ma trận kiểm thử đầy đủ theo từng loại website và giao thức.

| Nguồn video                             | Trạng thái                  |
| --------------------------------------- | --------------------------- |
| Website test KissKH                     | 🟡 Chưa xác nhận E2E        |
| YouTube                                 | 🟡                          |
| HTML5 video thông thường                | 🟡                          |
| MP4 trực tiếp                           | 🟡                          |
| HLS .m3u8                               | 🔴 Prefetch chưa hoàn chỉnh |
| DASH .mpd                               | 🔴 Prefetch chưa hoàn chỉnh |
| Video dùng blob:                        | 🟠                          |
| Video có nhiều audio track              | 🔴                          |
| Video có audio Nhật và audio lồng tiếng | 🔴                          |
| Video yêu cầu đăng nhập                 | 🟡                          |
| Website thay đổi URL khi chuyển tập     | 🟡                          |
| Website sử dụng player iframe           | 🟡                          |
| Website có phụ đề gốc                   | 🟡                          |
| Video không có phụ đề gốc               | 🟡                          |

Đối với nội dung được bảo vệ DRM, cần xác định rõ giới hạn hỗ trợ; không mặc định rằng extension có thể truy cập hoặc trích xuất được audio.

### 7\. Nhóm WebGPU và tối ưu phần cứng

### Ubuntu — môi trường phát triển CPU

* 🟡 Kiểm thử ASR bằng CPU thực tế.

* 🟡 Kiểm thử WASM fallback.

* 🔴 Benchmark tốc độ xử lý audio.

* 🔴 Đo mức sử dụng CPU và RAM.

* 🔴 Tối ưu số worker và số tác vụ đồng thời.

* 🔴 Kiểm tra tốc độ xử lý có nhanh hơn tốc độ phát video hay không.

### Windows — môi trường sử dụng GPU

* 🔴 Kiểm thử WebGPU thực tế trên Windows.

* 🔴 Kiểm thử Chrome và Edge.

* 🔴 Xác định GPU và khả năng tương thích model.

* 🔴 Benchmark GPU so với CPU.

* 🔴 Kiểm tra mức sử dụng VRAM.

* 🔴 Kiểm tra model có thực sự chạy trên GPU.

* 🔴 Kiểm tra fallback khi GPU hết bộ nhớ.

* 🔴 Tận dụng GPU cho Companion Server nếu phù hợp.

* 🔴 Kiểm tra tương thích đường dẫn và tiến trình Windows.

Windows hiện là khoảng trống kiểm thử lớn nhất về phần cứng.

### 8\. Nhóm giao diện và trải nghiệm người dùng

### 8.1. Popup

* 🟡 Kiểm tra toàn bộ lựa chọn ASR model.

* 🟡 Kiểm tra trạng thái tải model.

* 🟡 Kiểm tra preload model.

* 🟡 Kiểm tra xóa cache model.

* 🟡 Kiểm tra cấu hình provider dịch mới.

* 🟡 Kiểm tra lưu và khôi phục cấu hình.

* 🔴 Hiển thị trạng thái kết nối Companion Server.

* 🔴 Hiển thị tiến độ prefetch.

* 🔴 Hiển thị lượng phụ đề đã chuẩn bị trước.

* 🔴 Hiển thị lỗi có hướng xử lý cụ thể.

### 8.2. Overlay phụ đề

* 🟡 Chế độ song ngữ Nhật–Việt.

* 🟡 Chế độ chỉ tiếng Nhật.

* 🟡 Chuyển đổi chế độ khi video đang phát.

* 🟡 Điều chỉnh font chữ và nền.

* 🟡 Điều chỉnh vị trí phụ đề.

* 🟡 Hoạt động khi fullscreen.

* 🟡 Hoạt động khi thay đổi kích thước player.

* 🟡 Không che nút điều khiển video.

* 🟡 Không bị CSS của website làm hỏng.

* 🟡 Không ảnh hưởng thao tác chuột và bàn phím.

### 8.3. Transcript Sidebar

* 🟡 Hiển thị transcript đầy đủ.

* 🟡 Đồng bộ dòng đang phát.

* 🟡 Click câu để tua video.

* 🟡 Export SRT song ngữ.

* 🔴 Export VTT hoàn chỉnh.

* 🔴 Tìm kiếm trong transcript.

* 🔴 Hiển thị trạng thái câu đang chờ dịch.

### 9\. Nhóm tính năng học tiếng Nhật

| Hạng mục                                | Trạng thái |
| --------------------------------------- | ---------- |
| Light DOM cho phụ đề                    | 🟡         |
| Tương thích Yomitan                     | 🟡         |
| Tương thích 10ten Japanese Reader       | 🟡         |
| Tương thích Mazii                       | 🟡         |
| Hover-to-pause                          | 🟡         |
| Tự phát lại sau khi tra từ              | 🟡         |
| Không xung đột phím tắt với từ điển     | 🟡         |
| Tạo Furigana tự động                    | 🔴         |
| Tích hợp tokenizer tiếng Nhật           | 🔴         |
| Sinh cách đọc Kanji                     | 🔴         |
| Hiển thị Ruby/Furigana đúng từ          | 🟠         |
| Chế độ Furigana khi hover               | 🟠         |
| Kiểm tra Furigana với extension từ điển | 🟡         |

Phần Furigana hiện mới có nền tảng hiển thị; chưa hoàn chỉnh pipeline tạo cách đọc tiếng Nhật.

### 10\. Nhóm Cache và lưu trữ

| Hạng mục                                | Trạng thái |
| --------------------------------------- | ---------- |
| Cache bản dịch theo video               | 🟡         |
| Cache theo model dịch                   | 🟡         |
| Không lưu placeholder vào cache         | 🟡         |
| Cache transcript ASR                    | 🟠         |
| Cache kết quả prefetch                  | 🟠         |
| Tái sử dụng cache khi mở lại video      | 🟡         |
| Phân biệt cache theo provider/model     | 🟡         |
| Vô hiệu hóa cache khi thay đổi cấu hình | 🟠         |
| Quản lý giới hạn dung lượng             | 🔴         |
| Tự động dọn cache cũ                    | 🔴         |
| Chống trùng lặp tác vụ dịch             | 🟠         |
| Chống ghi cache sai khi chuyển video    | 🟡         |
| Giao diện quản lý cache                 | 🟠         |

### 11\. Nhóm hiệu năng và độ ổn định

* 🔴 Benchmark end-to-end từ audio đến phụ đề.

* 🔴 Đo thời gian khởi động model.

* 🔴 Đo thời gian ASR trên mỗi phút audio.

* 🔴 Đo thời gian dịch mỗi block.

* 🔴 Đo tốc độ prefetch tổng thể.

* 🔴 Đo RAM, CPU và VRAM.

* 🔴 Kiểm thử video dài nhiều giờ.

* 🔴 Kiểm thử nhiều tab video đồng thời.

* 🟡 Kiểm thử khi mất mạng.

* 🟡 Kiểm thử khi API trả lỗi.

* 🟡 Kiểm thử khi service worker bị Chrome dừng.

* 🟡 Kiểm thử khi offscreen document bị đóng.

* 🟡 Kiểm thử khi model tải bị gián đoạn.

* 🔴 Kiểm tra memory leak sau nhiều phiên xem.

### 12\. Nhóm kiểm thử E2E

Đây là nhóm còn thiếu bằng chứng xác nhận nhiều nhất.

| Luồng kiểm thử               | Kết quả hiện tại        |
| ---------------------------- | ----------------------- |
| Load extension vào Chrome    | Đã từng thực hiện       |
| Kiểm tra cú pháp JavaScript  | PASS                    |
| Kiểm tra manifest            | PASS ở phiên trước      |
| git diff --check             | PASS ở phiên trước      |
| ASR thực tế với audio Nhật   | Chưa xác nhận đầy đủ    |
| Sherpa sau bản sửa lỗi       | Chưa xác nhận           |
| WebGPU trên Windows          | Chưa test               |
| Groq ASR API                 | Chưa test bằng key thật |
| Dịch bằng API thật           | Chưa xác nhận           |
| Browser Translator fallback  | Chưa test               |
| Prefetch HLS/DASH            | Chưa hoàn thành         |
| Companion Server             | Chưa test               |
| Đồng bộ phụ đề trên KissKH   | Chưa xác nhận E2E       |
| Song ngữ Nhật–Việt           | Chưa xác nhận đầy đủ    |
| Chỉ phụ đề tiếng Nhật        | Chưa xác nhận đầy đủ    |
| Tua video và phục hồi phụ đề | Chưa xác nhận           |
| Chuyển tập và tự động xử lý  | Chưa xác nhận           |
| Chạy liên tục video dài      | Chưa test               |

Không có cơ sở để đánh dấu toàn bộ extension PASS E2E ở thời điểm hiện tại.

### 13\. Nhóm tài liệu và triển khai

* 🟠 Cập nhật README theo kiến trúc prefetch mới.

* 🟠 Đồng bộ tài liệu với trạng thái code thực tế.

* 🔴 Hướng dẫn cài Companion Server trên Ubuntu.

* 🔴 Hướng dẫn cài Companion Server trên Windows.

* 🔴 Hướng dẫn cấu hình GPU.

* 🟠 Hướng dẫn cấu hình từng API dịch.

* 🔴 Hướng dẫn sử dụng chế độ offline.

* 🔴 Tài liệu xử lý lỗi thường gặp.

* 🔴 Quy trình kiểm thử và tiêu chí nghiệm thu.

* 🟠 Kiểm tra giấy phép và khả năng tái sử dụng code từ repo tham khảo.

### 14\. Nhóm vệ sinh workspace

Hiện vẫn còn tài nguyên kiểm thử và thay đổi chưa được xử lý dứt điểm.

| Tài nguyên                 | Trạng thái              |
| -------------------------- | ----------------------- |
| .tmp-e2e.html              | Còn tồn tại             |
| .tmp-e2e.js                | Còn tồn tại             |
| Các ảnh .e2e-*.png         | Còn tồn tại             |
| Các ảnh .tmp-*.png         | Còn tồn tại             |
| Tab test và tài nguyên tạm | Cần kiểm tra            |
| Thay đổi chưa commit       | Giữ nguyên theo yêu cầu |
| Chrome session người dùng  | Đang chạy               |

Các file tạm cần xác định đúng nguồn gốc trước khi xóa, tránh xóa nhầm tài nguyên có sẵn.

### 15\. Tổng hợp theo mức độ ưu tiên

P0

Hoàn thành mục tiêu cốt lõi

* Prefetch audio/video.

* Companion Server.

* ASR có timestamp.

* Dịch Nhật–Việt thực tế.

* Đồng bộ phụ đề không trễ.

* E2E trên website thật.

P1

Ổn định và tối ưu

* Windows GPU/WebGPU.

* Browser Translator fallback.

* Rolling prefetch.

* Tua video và chuyển tập.

* Cache và quản lý tài nguyên.

* Benchmark hiệu năng.

P2

Hoàn thiện trải nghiệm

* Furigana tự động.

* Tương thích extension từ điển.

* Transcript Sidebar.

* Export phụ đề.

* Hiển thị tiến độ xử lý.

* Quản lý model và API.

P3

Hoàn thiện sản phẩm

* Tài liệu cài đặt.

* Kiểm thử đa nền tảng.

* Benchmark và báo cáo.

* Dọn tài nguyên tạm.

* Kiểm thử hồi quy.

### 16\. Thứ tự triển khai đề xuất

| Bước | Công việc                                  | Ưu tiên    |
| ---- | ------------------------------------------ | ---------- |
| 1    | Kiểm tra và sửa ASR hiện tại               | Cao nhất   |
| 2    | Xác nhận dịch bằng API và browser fallback | Cao nhất   |
| 3    | Hoàn thiện Companion Server                | Cao nhất   |
| 4    | Tích hợp trích xuất audio HLS/DASH         | Cao nhất   |
| 5    | Xây dựng rolling prefetch                  | Cao nhất   |
| 6    | Đồng bộ timestamp và cache                 | Cao nhất   |
| 7    | E2E trên website thực tế                   | Cao nhất   |
| 8    | Kiểm thử Windows GPU                       | Cao        |
| 9    | Benchmark và tối ưu hiệu năng              | Cao        |
| 10   | Hoàn thiện Furigana và từ điển             | Trung bình |
| 11   | Hoàn thiện UI và quản lý cache             | Trung bình |
| 12   | Kiểm thử hồi quy và tài liệu               | Cuối cùng  |

Kết luận: Phần còn thiếu quan trọng nhất không phải giao diện hay bổ sung thêm model, mà là hoàn thiện và kiểm chứng pipeline prefetch thực tế. Nếu pipeline này chưa hoạt động ổn định thì extension vẫn chủ yếu là công cụ hiển thị, dịch phụ đề và nhận dạng audio realtime, chưa đạt mục tiêu sản phẩm ban đầu.
