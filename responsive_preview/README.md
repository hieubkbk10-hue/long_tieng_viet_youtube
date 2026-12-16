# Responsive Breakpoint & Sync-Scroll Preview

Tiện ích Chrome (Manifest V3, zero-build) giúp kiểm tra giao diện Responsive đồng thời trên **3 màn hình Mobile · Tablet · Desktop** có đồng bộ cuộn theo thời gian thực, kèm **Nhãn Tailwind Breakpoint nổi** ngay trên trang web đang mở.

## Tính năng chính

1. **Responsive Multi-Device Studio (`Alt+Shift+R`)**
   - Mở trang web hiện tại song song trên 3 khung nhìn thực tế: **Mobile (`390 × 844`)**, **Tablet (`768 × 1024`)**, **Desktop (`1440 × 900`)** hoặc **2K (`2560 × 1440`)**.
   - **Tự động mở khóa iframe tạm thời**: Đăng ký quy tắc MV3 `declarativeNetRequest` chỉ gỡ `X-Frame-Options` & `Content-Security-Policy` cho `sub_frame` phát sinh từ Studio, và tự động hủy bỏ ngay khi đóng Studio.
   - **Đồng bộ cuộn & Đồng bộ click (Sync Scroll / Sync Click)**: Cuộn trên Mobile tự động đồng bộ tỷ lệ cuộn mượt mà sang Tablet và Desktop theo thời gian thực.
   - **Thanh công cụ gọn gàng (Pure Light Mode)**: Đổi URL hàng loạt, bật/tắt từng thiết bị, Xoay ngang/dọc, Zoom (`Auto Fit` / `50%` / `75%` / `100%`), Preset kích thước (`iPhone 15 · iPad · Laptop · 2K`) và Reload tất cả.
2. **Nhãn Breakpoint nổi trên trang (`Alt+Shift+B`)**
   - Hiển thị viên thuốc góc dưới phải với kích thước `W × H px` và nhãn Tailwind Breakpoint (`xs` / `sm` / `md` / `lg` / `xl` / `2xl`) cập nhật tức thì khi kéo cửa sổ.
   - Bấm vào nhãn để xoay qua 4 góc màn hình hoặc bấm `×` để đóng.
3. **Popup khởi chạy nhanh**
   - Nút mở Studio 3 màn hình 1-click, công tắc bật/tắt nhãn Breakpoint và 4 preset mở nhanh cặp thiết bị.

## Cài đặt trên Chrome / Edge

1. Mở `chrome://extensions/` (hoặc `edge://extensions/`).
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc phải trên.
3. Nhấn **Tải tiện ích đã giải nén (Load unpacked)** và chọn thư mục `E:\stondy\extension\responsive_preview`.

## Kiểm thử (Node.js)

```powershell
node scripts/generate-icons.mjs
node --test tests/core.test.mjs
```
