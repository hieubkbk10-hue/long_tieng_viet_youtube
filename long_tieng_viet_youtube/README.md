# Lồng Tiếng Việt cho YouTube (v1.2.0)

Tiện ích trình duyệt (Edge / Chrome / Cốc Cốc): mở video YouTube hoặc **YouTube Shorts** nước ngoài là tự động dịch & lồng tiếng Việt tự nhiên, tự nhận diện nhạc để bỏ qua và giữ nguyên âm thanh gốc.

## Cài đặt (1 phút)
1. Mở `edge://extensions` (hoặc `chrome://extensions`).
2. Bật **Developer mode / Chế độ nhà phát triển**.
3. Bấm **Load unpacked / Tải tiện ích đã giải nén** → chọn thư mục này.
4. Mở Popup tiện ích để dán **API Key** từ `https://free-api.vitrasau.info.vn/admin` (tuỳ chọn — nếu chưa có key tiện ích vẫn tự dùng Google Dịch miễn phí).

## Tính năng mới (v1.2.0)
- **Tích hợp AI Pool Gateway (`https://free-api.vitrasau.info.vn/api/v1`)**:
  - Hỗ trợ chuẩn OpenAI `POST /api/v1/chat/completions` và `GET /api/v1/models` với Bearer Token từ `/admin` (model mặc định `default` → `@cf/openai/gpt-oss-120b` xoay vòng Cloudflare Workers AI / Groq).
  - Dịch văn nói tiếng Việt tự nhiên, ngắn gọn khớp nhịp đọc video và tự gắn cờ bỏ qua lời bài hát.
  - Có nút **Kiểm tra & Tải model** ngay trong Popup, tự động fallback mượt sang Google Dịch khi chưa nhập key hoặc server bận.
- **Lồng tiếng YouTube Shorts (`/shorts/`) hoàn chỉnh**:
  - Tự nhận diện đúng reel & `<video>` đang hiển thị khi cuộn lướt nhiều Shorts liên tiếp.
  - Gắn nút **VI** và **⚙** ngay trên thanh thao tác bên phải của Shorts (có fallback nổi nếu YouTube đổi bố cục).
  - Tự kích hoạt module phụ đề nội bộ của Shorts player + fallback đọc `captionTracks` qua `/youtubei/v1/player`.
  - Xử lý mượt việc **auto-loop** của Shorts (quay về 0s tự đọc lại từ đầu).
- **Tự nhận diện nhạc để bỏ qua (Music Guard 3 lớp)**:
  - **Cấp Video**: Tự nhận diện MV / Bài hát (`musicVideoType`, danh mục `Music`, kênh `- Topic` / `VEVO`, tiêu đề MV/Lyrics/Karaoke, tỉ lệ câu có `♪`) để tự động bỏ qua toàn bài (vẫn bấm `♪ Nhạc` để ép đọc thủ công nếu muốn).
  - **Cấp Câu & AI**: Bỏ qua các câu chứa `♪`/`♫` (không xóa nốt nhạc rồi đọc lời hát), tag âm thanh đa ngôn ngữ, âm ngân nga lặp (`la la la`, `oh oh oh`), và các dòng lời bài hát do AI API gắn cờ bỏ qua.
  - **Nhả âm gốc 100%**: Khi video đi qua đoạn nhạc bị bỏ qua hoặc khoảng nghỉ nhạc dài, tự động trả âm lượng video gốc về 100% thay vì bị ghìm nhỏ.

## Phím tắt & Thao tác nhanh
- **Alt + V** hoặc nút **VI** trên trình phát (`/watch` và `/shorts/`): Bật / Tắt lồng tiếng.
- Biểu tượng **⚙** cạnh nút **VI**: Mở nhanh bảng cài đặt âm lượng, giọng đọc, bật/tắt AI API, lọc nhạc và dịch lại video.
