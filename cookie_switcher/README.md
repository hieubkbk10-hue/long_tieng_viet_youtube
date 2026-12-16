# Cookie, Storage & Multi-Account Switcher Pro (MV3)

Tiện ích Chrome Manifest V3 giao diện **Pure Light Mode (Refactoring UI)** giúp kiểm tra, chỉnh sửa `Cookies`, `localStorage`, `sessionStorage`, tự động giải mã **JWT** và **chuyển đổi tài khoản 1-click** theo từng tên miền mà không cần đăng xuất/đăng nhập lại.

## Tính năng chính

- **Chuyển tài khoản 1-click (Profile Snapshots)**:
  - Chụp trọn vẹn phiên đăng nhập của tên miền hiện tại (`Cookies` + `localStorage` + `sessionStorage`) dưới tên hồ sơ (VD: `Admin`, `User A`, `Staging`).
  - Đổi tài khoản tức thì trong ~0.5 giây: tự động dọn sạch dữ liệu cũ, khôi phục hồ sơ đã chọn và tải lại tab.
  - Hỗ trợ cập nhật lại snapshot, xóa hồ sơ, đếm số hồ sơ và hiển thị thời gian lưu.
- **Trình kiểm tra 3-Tab hợp nhất (`Cookies` · `localStorage` · `sessionStorage`)**:
  - Lọc trực tiếp theo `key` hoặc `value`, hiển thị số lượng mục trên từng tab.
  - Thêm, sửa (modal gọn ngay trong popup), xóa, sao chép giá trị, xuất/nhập JSON và xóa toàn bộ tab (có thanh xác nhận chống bấm nhầm).
- **Tự động phát hiện & giải mã JWT**:
  - Mọi giá trị có dạng JWT (`eyJ...` hoặc `Bearer eyJ...`) tự động gắn nhãn `JWT`.
  - Nhấn vào nhãn `JWT` để xem ngay `Header`, `Payload`, trạng thái `Còn hạn` / `Hết hạn` và sao chép Payload 1-click.
- **Copy Cookie Header 1-click**:
  - Tạo sẵn chuỗi `k1=v1; k2=v2` dán thẳng vào `curl` hoặc Postman.
- **Phím tắt nhanh**: `Alt + Shift + C`.

## Cài đặt vào Chrome (Zero-Build)

1. Mở trình duyệt Chrome và truy cập `chrome://extensions`.
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Nhấn **Tải tiện ích đã giải nén (Load unpacked)**.
4. Chọn thư mục `E:\stondy\extension\cookie_switcher`.
5. Ghim biểu tượng **Cookie Switcher** lên thanh công cụ và sử dụng ngay.

## Chạy kiểm thử

```bash
cd E:\stondy\extension\cookie_switcher
node scripts/generate-icons.mjs
node --test tests/core.test.mjs
```
