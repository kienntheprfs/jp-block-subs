# JP-BLOCK-SUBS — Remaining plan (hợp nhất)

Nguồn: PLAN_REMAINING_TASKS.md và PLAN_WEBGPU_AND_FEATURES.md. Bản này hợp nhất backlog, không thay thế bằng chứng kiểm thử. Hai file gốc giữ nguyên để đối chiếu lịch sử. Trạng thái dựa trên tài liệu hiện có, chưa phải kiểm chứng code mới nhất.

## Quy ước
- Mỗi ID là một công việc duy nhất; các nhóm khác chỉ tham chiếu ID.
- Trạng thái triển khai: Chưa / Một phần / Có code / Chưa rõ.
- Kiểm thử: Chưa / Một phần / PASS / FAIL / Bị chặn. Chỉ PASS khi có bằng chứng thực tế.
- P0: pipeline cốt lõi; P1: ổn định, hiệu năng; P2: trải nghiệm; P3: hoàn thiện.
- Không reset, commit, push hoặc ghi đè thay đổi hiện có. Ubuntu CPU là môi trường chính; tương thích Windows và tận dụng GPU khi có.

## G01 — Browser-native audio extraction (P0); Companion Server tùy chọn (P2)
- G01.01 [Một phần] Đã xác minh HLS master/media playlist, audio rendition theo GROUP-ID, ưu tiên Japanese track và AAC; E2E thêm KissKH HLS VOD MPEG-TS segment thật. MP4 file đơn cũng decode qua AudioContext; DASH/iframe/blob media URL trực tiếp và HLS mã hóa vẫn chưa hỗ trợ.
- G01.02 [Một phần] Đã chạy fMP4 audio rendition riêng (init segment + byte range, AAC) và MPEG-TS clear single-program AAC qua `extractTsAac` trên KissKH; không tải video khi có audio rendition. TS PSI/PES phức tạp, codec ngoài AAC, DRM/encrypted chưa xác minh. Không thêm thư viện bên thứ ba.
- G01.03 [Một phần] AudioContext.decodeAudioData → mono PCM 16 kHz đã chạy E2E với Apple fMP4 HLS, MP4/WAV fixture và AAC trích từ MPEG-TS KissKH trên Chromium Linux. Chưa xác minh Edge/Chrome stable Windows, WebCodecs hay codec khác.
- G01.04 [Một phần] Có host permission, Range fetch, xử lý hủy/URL lỗi; E2E KissKH bắt media URL từ interceptor dù player dùng blob URL. DRM/encrypted bị chặn khỏi realtime fallback. HLS live/playlist refresh, signed URL hết hạn, iframe và cookie theo website chưa E2E.
- G01.05 [Một phần, P2, tùy chọn] Companion Server: hoàn thiện API URL/job/hủy, yt-dlp/FFmpeg, quản lý file tạm và kết nối Ubuntu/Windows nếu cần cho nguồn hợp lệ browser không xử lý được. Không là dependency hay điều kiện nghiệm thu HLS/extension; không tự gửi URL/cookie ra server. Đánh giá GPU native theo G07.03.

## G02 — Rolling prefetch & scheduling (P0)
- G02.01 [Một phần] Cue stream theo chunk ASR 30 giây; có startAtSec, readyUntilSec và rolling HLS window 30–120 giây, tự tiếp tục khi còn 45 giây. E2E fixture 10 giây (10 → 17,984 giây) và KissKH thật: 2 cửa sổ 120 giây nối tiếp tới giây 240; seek thật từ ~80s tới 320s đã tạo cue mới bắt đầu tại ~344s trong lúc job còn chạy. Chưa soak toàn tập/seek nhiều lần.
- G02.02 [Một phần] Đổi video/SPA hủy job; jobId + storage.session chặn cue/progress cũ, kể cả SW restart. E2E KissKH xác nhận seek từ ~80s tới 320s phát lệnh restart và cue mới được thêm từ vùng 320s; job tiếp tục tới khoảng 440s. Chưa stress-test seek hai chiều/seek liên tiếp và SW restart.
- G02.03 [Một phần] Có nhánh fallback tabCapture và UI trạng thái; prefetch không pause video. Chưa E2E fallback tabCapture với activeTab grant từ thao tác người dùng thật.
- G02.04 [Một phần] HLS generator test synthetic VOD 3 giờ, xử lý segment tuần tự; MP4 file đơn giới hạn buffer 128 MB; tối đa 2 offline jobs. Chưa E2E 1–3 giờ thật, nhiều tab đồng thời hoặc mạng ngắt/tiếp tục.

## G03 — ASR engines & timestamp (P0)
- G03.01 [Một phần] Đã chạy model `wasm-reazonspeech-k2-v2` trên audio tiếng Nhật thật từ KissKH, tạo cue trong hai cửa sổ tới giây 240. Chưa kiểm định nội dung/độ chính xác CER, câu ngắn, nhạc và timestamp drift.
- G03.02 [Một phần] Đã E2E chạy ASR local trong offscreen worker cho một tab; cue streaming không còn đợi dịch. Chưa benchmark WASM/WebGPU Windows, GPU/VRAM hoặc multi-tab soak.
- G03.03 [Một phần] Groq-compatible endpoint, multipart WAV, timestamp và retry đã chạy E2E với mock API; chưa có key thật để kiểm quota/chi phí/tốc độ.
- G03.04 [Một phần] Có benchmark harness CER, timestamp drift và real-time factor; chưa có tập audio/reference chuẩn và kết quả chạy các engine thật.

## G04 — Translation providers & fallback (P0)

- Quyết định: mặc định ưu tiên Translator API tích hợp Chrome/Edge (ja → vi), xử lý cục bộ; provider API/local chỉ là fallback theo cấu hình. Không giả định mọi phiên bản Chrome/Edge hỗ trợ cặp ngôn ngữ hoặc cho phép tạo translator trong offscreen. Nếu browser không khả dụng, thử provider đã cấu hình; không tự gửi dữ liệu ra ngoài khi chưa cấu hình. Không dùng bản dịch giả để nghiệm thu. G04.03 và E2E vẫn cần xác minh trên trình duyệt thực tế.
- G04.01 [Một phần] Popup đã có đủ OpenAI-compatible, OpenAI, Groq, Gemini, Ollama, LM Studio và browser Translator; có preset LM Studio. Kiểm tra key/model với API thật còn thiếu.
- G04.02 [Một phần] Retry 429/502/503/504, Retry-After, abort và fallback browser đã có test. Đã thêm danh sách fallback tối đa 4 provider theo thứ tự, mỗi provider dùng endpoint/key riêng; 3 unit test pass, chưa E2E API thật.
- G04.03 [Một phần, BLOCKED BY BROWSER] Popup gọi `Translator.create()` trong user gesture và giữ instance ở setup tab. Chrome for Testing 159/Linux: progress 100%, nhưng session không resolve; watchdog 45s hủy đúng hạn. Đối chứng thêm trên `https://example.com` với click thật: cùng hiện tượng 100% rồi pending ít nhất 50s, loại trừ riêng extension-origin/relay. Internals còn `en-ja/en-vi = Installing`, Components còn TranslateKit + 2 packs `0.0.0.0 / Up-to-date`, Local State `translate_kit_binary_path` rỗng. Không có policy chặn Translator API/component updates và không tồn tại flag `translation-api` trong 698 Chrome flags của build này. Đã bấm Check for update cả 3 component, không thay đổi. Chromium source xác nhận callback tạo translator phải chờ main TranslateKit component ghi binary path; nguyên nhân updater không hoàn tất chưa xác định. Chrome stable/Edge Windows chưa test.
- G04.04 [Một phần] Prompt đã bổ sung context, đại từ lược, tên riêng, thuật ngữ, kính ngữ/tiếng lóng và lời hát; theo dõi token + latency. Chưa tính chi phí theo bảng giá model và chưa có giới hạn độ dài phụ đề/kiểm định bản dịch.
- G04.05 [Một phần] Có harness chrF, latency, request và token theo provider; chưa có output tham chiếu/response từ provider thật.

## G05 — Subtitle synchronization (P0)
- G05.01 [Một phần] Timestamp offset được giữ xuyên MP4/HLS seek; Apple fMP4 E2E seek từ 7s cho cue 7.3s. Intro/ad timeline và offset tự hiệu chỉnh chưa xử lý.
- G05.02 [Một phần] SPA video swap/rebind và cancel phiên cũ đã E2E pass; seek từ 80s→320s đã E2E một chiều, timeline vẫn giữ cue cũ và nhận cue mới ở vị trí seek. Trên KissKH thật đã xác minh pause→playbackRate 1.25×→resume và khôi phục 1×; fullscreen, seek hai chiều/seek liên tiếp chưa E2E.
- G05.03 [Một phần] Đã xác nhận Japanese subtitle card render trên KissKH ở 415.6s (rect 641×112px). Sau patch `translationDisplay`, E2E Chrome thật xác nhận tại ~119.5s câu Nhật `そう思ってた`, dòng Việt `Chưa có bản dịch`, class `vi-line error` và tooltip chứa nguyên nhân browser/provider. Đã dùng mediaTime của requestVideoFrameCallback và có unit test chọn block/offset; chưa đo drift thực tế để xác nhận <300 ms.

## G06 — Cache & resource management (P1)
- G06.01 [Có code] Xác minh cache dịch theo video/provider/model, không cache placeholder; vô hiệu hóa khi cấu hình ảnh hưởng kết quả thay đổi.
- G06.02 [Một phần] Cache ASR/prefetch, tái sử dụng khi mở lại video; chống trùng job và ghi sai phiên.
- G06.03 [Chưa] Giới hạn dung lượng, tự dọn cache cũ và UI quản lý cache; tài nguyên file tạm backend thuộc G01.03.

## G07 — CPU/GPU & performance (P1)
- G07.01 [Chưa] Ubuntu CPU: benchmark tốc độ ASR, RAM/CPU, số worker; xác định tốc độ so với thời gian phát và prefetch.
- G07.02 [Chưa] Windows Chrome/Edge: xác minh WebGPU thực sự chạy GPU, model tương thích, VRAM, fallback WASM/OOM; benchmark CPU vs GPU.
- G07.03 [Chưa, P2, tùy chọn] Đánh giá GPU cho Companion Server trên Windows nếu cần; kiểm tra đường dẫn và tiến trình đa nền tảng. Không chặn pipeline browser.
- G07.04 [Chưa] Đo end-to-end, model startup, ASR/phút audio, dịch/block, tốc độ prefetch, tài nguyên và memory leak qua nhiều phiên.

## G08 — UI/UX & transcript (P2)
- G08.01 [Có code] Xác minh popup chọn model, preload/xóa cache, lưu cấu hình; tùy chỉnh font/nền/vị trí.
- G08.02 [Chưa] Hiển thị trạng thái nguồn/prefetch, lượng phụ đề sẵn có, fallback và lỗi có hướng xử lý; trạng thái server chỉ khi bật backend tùy chọn.
- G08.03 [Một phần] Đã E2E toggle `VI`: dòng Việt chuyển display block→none (height 18.8→0) rồi bật lại block, xác minh chế độ Nhật-only/song ngữ về mặt hiển thị. Chưa có bản dịch thật để xác minh nội dung song ngữ; fullscreen, resize, CSS website, tránh che controls/cản thao tác chưa E2E.
- G08.04 [Có code] Xác minh transcript đầy đủ, dòng đang phát, click để seek, export SRT; bổ sung VTT, tìm kiếm và trạng thái chờ dịch.

## G09 — Furigana & dictionary integration (P2)
- G09.01 [Có code] Xác minh Light DOM/CSS namespace, Shadow DOM dự phòng và hover-to-pause/resume với Yomitan, 10ten, Mazii; không xung đột phím tắt.
- G09.02 [Một phần] Tạo reading bằng tokenizer tiếng Nhật (ví dụ Kuromoji), sinh ruby/furigana; chế độ tắt/luôn/hover, kiểm tra tương thích từ điển.

## G10 — E2E, regression & documentation (P1–P3)
- G10.01 [Chưa] Ma trận E2E cho G01–G05: KissKH, YouTube, HTML5/MP4, HLS/DASH, blob, iframe, nhiều audio track, đăng nhập, SPA, có/không sub; ghi rõ giới hạn DRM.
- G10.02 [Chưa] Hồi quy G06–G09; video dài, nhiều tab, mất mạng, API lỗi, service worker/offscreen dừng, tải model gián đoạn. Ghi môi trường, kết quả, lỗi và bằng chứng; không đánh PASS nếu chưa chạy.
- G10.03 [Một phần] README hướng dẫn extension độc lập, HLS, giới hạn nguồn, GPU, API dịch, offline, xử lý lỗi, tiêu chí nghiệm thu; Companion Ubuntu/Windows là mục tùy chọn; rà giấy phép repo tham khảo.
- G10.04 [Chưa] Dọn tài nguyên test do mình tạo sau khi xác minh nguồn gốc; không xóa file có sẵn, không đóng Chrome của người dùng.

## Incremental verification — 2026-12-23 (browser-first)
- Mặc định cài mới: browser Translator API ja → vi; provider đã chọn và danh sách fallback chỉ chạy khi browser thất bại. Giữ cấu hình đã lưu; tắt mock mặc định. Timeout API browser để không chặn fallback vô hạn.
- `npm test`: 30/30 PASS; `git diff --check` PASS.
- KissKH Chromium GUI/CDP: video phát đến 45s, tự prefetch; chưa có subtitle. Browser báo chưa tải pack ja→vi; thao tác tải trong popup đạt 100% nhưng vẫn pending sau 120s. Không coi là tải thành công. API fallback chưa có key. Chưa xác minh Edge/Windows, dịch thật, overlay, drift và E2E hoàn chỉnh. P0 chưa đạt.

## Thứ tự thực hiện
1. G01.01–04: xác minh và xây dựng đường HLS → PCM ngay trong extension, không cần server; kiểm thử nguồn thực tế được phép.
2. G03.01–02, G04.01–03: xác minh ASR và dịch, bao gồm fallback trình duyệt khi hỗ trợ.
3. G02 → G05: rolling prefetch, seek, đồng bộ; G02.03 realtime fallback khi không thể prefetch, không chặn phát.
4. G10.01: E2E browser-only trên website thật; sửa lỗi và kiểm thử lại. Không dùng server để thay thế tiêu chí này.
5. G06, G07.01–02, G07.04: cache, ổn định, CPU Ubuntu và GPU Windows/WebGPU.
6. G08, G09: trải nghiệm và học tiếng Nhật.
7. G01.05, G07.03: Companion Server/GPU native tùy chọn P2, chỉ khi có nhu cầu và người dùng bật; không chặn P0.
8. G10.02–04: hồi quy, tài liệu, vệ sinh. Kiểm thử theo từng bước, không đợi đến cuối.

## Tiêu chí nghiệm thu cốt lõi
- Extension chạy độc lập, không cài hoặc bật Companion Server: phát hiện HLS → tải audio trước → decode → ASR timestamp → dịch → cache → hiển thị đúng thời điểm trên nguồn được hỗ trợ. Ghi rõ nguồn, codec, quyền và giới hạn đã kiểm chứng; không mặc định mọi HLS đều khả thi.
- Seek/chuyển tập không dùng kết quả phiên cũ; fallback không làm gián đoạn video.
- Đo buffer, độ lệch, tốc độ và tài nguyên trên môi trường thực tế; ghi rõ phần bị chặn.
- Không coi có code hoặc kiểm tra cú pháp là E2E PASS.


## Verification update — 2026-12-22
- `npm test`: 20/20 unit tests pass (HLS parser/seek/byte-range/3h manifest, PCM chunking/limits, retry, timestamp, sync, translator metrics, benchmark harness).
- Chromium extension E2E: video detection, prefetch panel, APPEND_ASR_CUES, SPA replacement/cancel, storage.session relay after worker-map loss, stale job rejection and progress relay pass.
- Real Apple fMP4 HLS E2E: fetched real master/audio playlist and byte-range init+AAC segments; browser decoded PCM, mocked Groq endpoint returned a cue at 7.3s after seeking to 7s; job completed and panel closed.
- MP4 single-file E2E: browser decoded WAV payload served as an MP4 URL; mocked Groq returned cue at 2.3s after startAtSec=2. This validates the decode/offset path, not a representative compressed MP4 codec.
- Not yet verified: real Japanese ASR model output, real translation API/provider quality, Translator API language-pack creation (Chromium returned `downloadable` then create failed for ja→vi), Windows/Edge GPU, 1–3h real media, multi-tab soak, playback drift <300ms, and full website matrix.


## Incremental verification — 2026-12-22 (extensionless HLS)
- Bổ sung nhận diện HLS theo MIME ở fetch/XHR và tái sử dụng response playlist cho URL không có đuôi .m3u8; không coi audio segment là playlist.
- `npm test`: 29/29 PASS, gồm test interceptor và tái sử dụng playlist response; `git diff --check` PASS. Đây là unit test, chưa phải E2E website.
- Chưa xác minh KissKH: kết nối Chrome DevTools qua tk-GemBridge báo Connection failed; Ubuntu không có display :1 trong phiên shell. Chưa chạy ASR/dịch thật hay xác nhận GPU. P0 vẫn chưa hoàn tất.

## Incremental verification — 2026-12-22 (rolling/fallback)
- npm test: 27/27 pass; git diff --check pass.
- Chromium Linux isolated profile: Apple fMP4 audio segments, mock Groq, rolling window 10s → 17.984s; continuation triggered by simulated timeupdate in extension world; 2 subtitle blocks, panel closed. Not a real playback drift measurement.
- Browser Translator ja→vi, real ASR/provider quality, Windows/Edge GPU, real long-video/multi-tab and full P0 acceptance remain unverified.

## Incremental verification — 2026-12-23 (browser translator)
- Chrome for Testing 159: ja→vi API exposed; availability=downloadable, progress=100%, create pending >180s even in a dedicated extension tab. Not a successful translation. Root cause inside browser/component updater not established.
- Setup now opens a persistent extension tab (not ephemeral popup), tests an actual translation before reporting ready, aborts timed-out creation. Offscreen create also aborts on timeout.
- Browser-first fallback now accepts explicitly configured primary API key as well as independent fallback entries; no key means no remote request. No placeholder translation is cached.
- npm test 31/31 pass; KissKH episode 10 played 0–45s, prefetch reached ASR 60s, translation blocked by browser pack not ready and no API key. No end-to-end Vietnamese subtitle verified. Edge/Windows not tested. P0 remains open.

## Browser component investigation — 2026-12-23
- Chrome translation internals: en-ja and en-vi remain Installing; components page reports TranslateKit and both packs version 0.0.0.0. Manual Check for update was triggered on all three components, no change. Local State confirms `translate_kit_binary_path` is empty while pack registration flags are true. `chrome://policy` has no Translator/component-update blocking policy; `chrome://flags` has no `translation-api` entry. Component updater error histograms do not show a TranslateKit error sample. Under Chromium source, `Translator.create()` waits for TranslateKit `ComponentReady` to set the binary path; this callback has not occurred. Exact updater/network/server cause remains unresolved.
- Browser translation now uses the user-activated setup tab as session owner, rather than creating a second offscreen session. Keep the tab open while translating. Fallback remains available when setup is not ready.
- Automated checks now 45/45 pass (relay, setup watchdog, placeholder rejection, video ResizeObserver/layout retry, independent ASR cue ACK, and translation display state); `git diff --check` passes. Live Chrome E2E after extension reload verifies the error UI on KissKH: Japanese cue rendered, Vietnamese line=`Chưa có bản dịch`, class=`vi-line error`, tooltip carries the actual missing-translator/provider reason. On Chrome 159 the real setup flow reaches 100%, then the 45s post-download watchdog fires with intended fallback guidance. The same 100%-then-pending behavior reproduces on normal HTTPS page `example.com` for at least 50s. TranslateKit and en-ja/en-vi remain Installing; components show version 0.0.0.0 / Up-to-date and `translate_kit_binary_path` stays empty. No real browser translation verified.
- Real E2E on the exact KissKH episode-10 URL: a clean new tab is required after extension reload (a reused tab retained a stale isolated-world overlay). Player played normally (`readyState=4`, duration 1429.9s); overlay mounted. Offline HLS→ASR prefetch completed two 120s windows without tabCapture fallback: window 1 `{ok:true,count:8,moreAvailable:true,readyUntilSec:120}`, auto-continuation and window 2 `{ok:true,count:5,moreAvailable:true,readyUntilSec:240}`; timeline merged 12 Japanese cues through 240s. A real seek from ~80s to 320s restarted prefetch and appended new cues from ~344s, continuing toward ~440s while preserving prior cues. At ~119.5s the visible card displayed Japanese `そう思ってた` and Vietnamese error `Chưa có bản dịch` with `vi-line error` + reason tooltip. On the same player, pause/playbackRate 1.25×/resume and restore 1× passed; VI toggle hid the Vietnamese line then restored bilingual layout. These tests do not establish full-episode coverage, subtitle drift, or Vietnamese translation output. Translation remains blocked: Chrome Translator session does not initialize (also reproduced on normal HTTPS origin) and profile has no real provider API key; `enableFallbackMock=true` is only a test placeholder rejected before cache/UI. No Vietnamese subtitle verified.
