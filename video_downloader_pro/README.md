# StreamVault Pro — Fast Video Downloader (Chrome MV3 + Rust Turbo Engine)

Extension tải video trực quan theo chuẩn **Refactoring UI**, hỗ trợ **YouTube, Bilibili, Facebook (công khai & riêng tư) và TikTok**, kết hợp **Rust Turbo Engine** (`~3.6 MB`) giúp tải song song 6 luồng siêu nhanh và tự động ghép Video HD/4K + Âm thanh bằng FFmpeg không giảm chất lượng.

## Cấu trúc thư mục

- `manifest.json` — Chrome Extension Manifest V3
- `popup/` — Giao diện Popup chuẩn Refactoring UI (Cool Slate + Indigo-Cobalt, 3 tab: **Trang này**, **FB Riêng tư**, **Đang tải**)
- `background/service-worker.js` — Bộ lắng nghe luồng media thụ động + điều phối tải Rust / Trình duyệt
- `content/page-bridge.js` — Trích xuất trực tiếp từ tab đang mở (`ytInitialPlayerResponse`, Bilibili `__playinfo__`, Facebook Relay JSON, TikTok `__UNIVERSAL_DATA_FOR_REHYDRATION__`)
- `lib/parsers/` — 4 bộ parser cục bộ thuần JS cho YouTube, Bilibili, Facebook và TikTok
- `rust-engine/` — Động cơ tải viết bằng Rust (`Tokio` + `Reqwest/rustls` + ghép luồng `FFmpeg`)
- `icons/` — Bộ icon PNG 16/32/48/128px sinh bằng `scripts/generate-icons.mjs`

## Cách cài đặt & sử dụng

### 1. Cài Extension vào Chrome / Edge / Brave
1. Mở `chrome://extensions/`
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển)
3. Bấm **Load unpacked** → chọn thư mục `e:\stondy\extension\video_downloader_pro`

### 2. Bật Rust Turbo Engine (Khuyên dùng cho tải nhanh & ghép 1080p/4K)
- Chạy file `rust-engine\start-engine.bat` (bản release đã biên dịch sẵn tại `rust-engine\target\release\streamvault-engine.exe`).
- Mở lại popup Extension: badge phía trên sẽ chuyển sang màu xanh **`Rust Turbo`**.
- Video tải về tự động lưu tại `%USERPROFILE%\Downloads\StreamVault`.

> **Tùy chọn cho YouTube mã hóa Cipher:** Nếu gặp video YouTube ẩn link trực tiếp (signatureCipher), cài thêm `yt-dlp` bằng `winget install yt-dlp.yt-dlp` rồi mở lại `start-engine.bat` — Rust Engine tự động nhận diện và tải mượt.

### 3. Tải video Facebook riêng tư (bạn có quyền xem)
- **Cách 1 (Tự động):** Mở video Facebook khi đã đăng nhập → mở popup StreamVault → chọn chất lượng ở tab **Trang này** và bấm tải.
- **Cách 2 (Mã nguồn cục bộ):** Chuyển sang tab **FB Riêng tư** → bấm **Mở mã nguồn tab** (hoặc nhấn `Ctrl+U`, `Ctrl+A`, `Ctrl+C`) → dán vào ô phân tích. Toàn bộ quá trình chạy 100% cục bộ trên máy, không gửi dữ liệu ra máy chủ bên ngoài.

> **Lưu ý minh bạch:** Extension không vượt hoặc tự giải CAPTCHA hay cơ chế kiểm soát truy cập. Nếu nền tảng yêu cầu đăng nhập hoặc xác minh người dùng, hãy hoàn tất trực tiếp trên tab trình duyệt rồi bấm **Quét lại**.
