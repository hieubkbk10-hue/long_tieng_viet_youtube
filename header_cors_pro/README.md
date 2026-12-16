# Header, CORS & Local Redirect Pro

Tiện ích Chrome (Manifest V3, zero-build, thuần `declarativeNetRequest`) giúp lập trình viên mở khóa CORS 1-click, chèn Request Header và chuyển hướng URL staging/production về Localhost ngay trên trình duyệt — không tracking, không tiêu tốn tài nguyên nền.

## Tính năng chính

1. **Bypass CORS 1-Click**
   - Công tắc bật/tắt tức thì kèm chọn phạm vi **Toàn cục** hoặc **Chỉ domain hiện tại**.
   - Tự động đặt `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers: *`, `Access-Control-Allow-Credentials: true` và gỡ header xung đột `Cross-Origin-Resource-Policy`.
2. **Custom Request Headers & Quick Presets**
   - Thêm, bật/tắt, xóa nhanh các Request Header (`Authorization`, `X-API-Key`, `X-Custom-Header`, ...) kèm bộ lọc domain tùy chọn.
   - 3 nút tạo mẫu nhanh 1-click: `+ Bearer Token`, `+ JSON Content-Type`, `+ No-Cache`.
3. **Local Redirect Rules (Wildcard → MV3 Regex)**
   - Chuyển hướng linh hoạt bằng ký tự đại diện `*`, ví dụ:
     - `https://staging.example.com/api/*` → `http://localhost:3000/api/*`
     - `https://cdn.app.vn/assets/app.js` → `http://localhost:5173/src/main.js`
4. **Pause/Resume, Live Badge & Export/Import JSON**
   - Nút tạm dừng toàn cục trên thanh tiêu đề, hiển thị số luật đang chạy (`CORS`, `3`, `OFF`) trên icon trình duyệt và xuất/nhập tệp JSON chia sẻ nhanh cho team.

## Cài đặt trên Chrome / Edge

1. Mở `chrome://extensions/` (hoặc `edge://extensions/`).
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc phải trên.
3. Nhấn **Tải tiện ích đã giải nén (Load unpacked)** và chọn thư mục `E:\stondy\extension\header_cors_pro`.

## Kiểm thử (Node.js)

```powershell
node scripts/generate-icons.mjs
node --test tests/core.test.mjs
```
