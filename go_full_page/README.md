# GoFullPage Pro — Chrome Extension (Manifest V3)

Extension chụp màn hình toàn trang web & chỉnh sửa chuyên sâu, **100% miễn phí, không paywall, không watermark, chạy hoàn toàn cục bộ trên máy (offline/private)**, không cần bước build.

## Tính năng nổi bật

- **5 chế độ chụp linh hoạt** (từ Popup, chuột phải hoặc phím tắt):
  1. **Toàn trang (`Alt+Shift+P`)**: Tự cuộn từ đầu đến cuối, tự ẩn header/navbar/nút chat `sticky`/`fixed` bị lặp, chờ ảnh `lazy-load`, có nút **Hủy** (hoặc nhấn `Esc`) giữa chừng, tự tránh lỗi giới hạn tốc độ của Chrome.
  2. **Vùng nhìn thấy (`Alt+Shift+V`)**: Chụp tức thì màn hình đang xem.
  3. **Kéo chọn vùng (`Alt+Shift+S`)**: Khung cắt trực quan có kéo chỉnh 4 góc, hiển thị kích thước px, hỗ trợ **Chụp & Sửa / Copy nhanh / Tải PNG** ngay trên trang.
  4. **Chọn phần tử DOM (`Alt+Shift+E`)**: Rê chuột chọn từng khối DOM (dùng phím `↑ / ↓` để mở rộng lên phần tử cha/con); tự động cuộn chụp trọn vẹn cả các phần tử cao hơn màn hình.
  5. **Khung cuộn nội bộ (SPA / Dashboard)**: Chụp trọn vẹn các panel có thanh cuộn riêng bên trong Notion, Admin Dashboard, Web App mà GoFullPage thường bó tay.
- **Trình chỉnh sửa (Editor Studio) đầy đủ miễn phí**:
  - **Cắt ảnh (Crop)** với tỷ lệ Tự do / 16:9 / 4:3 / 1:1.
  - **Ghi chú vector** (Hoàn tác/Làm lại `Ctrl+Z / Ctrl+Y`, chọn di chuyển & xóa): Mũi tên, Khung chữ nhật, Elip, Bút vẽ tự do, Bút nhớ dòng (Highlight), Chèn chữ, Số thứ tự bước (`1, 2, 3...`).
  - **Che mờ bảo mật (Blur / Pixelate & Che đen đặc)**: Che nhanh email, số điện thoại, API key, giá tiền.
  - **Đẹp hóa ảnh (Beautify / Mockup)**: Khung cửa sổ trình duyệt macOS (Sáng/Tối kèm thanh URL), 10 nền màu & Gradient, Padding, Bo góc, Đổ bóng.
- **Xuất đa định dạng chuyên nghiệp**:
  - **Copy 1-click vào Clipboard (`Ctrl+C`)**
  - **PNG / JPG / WebP** (tùy chỉnh chất lượng)
  - **Xuất PDF không watermark**: Tự cắt nhiều trang **A4 / US Letter** (Dọc/Ngang, chỉnh lề, in kèm URL & số trang) hoặc **1 trang liền mạch**.
  - **Chia nhỏ ảnh siêu dài**: Tách ảnh thành nhiều phần PNG đều nhau để gửi Zalo/Messenger/Slack không bị nén mờ.
- **Lịch sử cục bộ (IndexedDB)**: Tự động lưu các ảnh đã chụp kèm tìm kiếm theo tiêu đề/domain.

## Cách cài đặt vào Chrome / Edge / Brave

1. Mở trình duyệt và truy cập: `chrome://extensions` (hoặc `edge://extensions`).
2. Bật công tắc **Developer mode (Chế độ dành cho nhà phát triển)** ở góc trên bên phải.
3. Bấm nút **Load unpacked (Tải tiện ích đã giải nén)**.
4. Chọn thư mục: `E:\stondy\extension\go_full_page`.
5. Ghim biểu tượng **GoFullPage Pro** lên thanh công cụ Chrome và sử dụng ngay!

## Kiểm thử tự động

```bash
node --test tests/core.test.mjs
```
