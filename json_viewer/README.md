# JSON Viewer, Converter & Diff Pro

Extension Manifest V3 Pure Light Mode dành cho Dev làm việc với API JSON hàng ngày — 100% chạy offline trên máy, không theo dõi.

## Tính năng chính

- **Tự động định dạng trang API JSON**: Mở bất kỳ endpoint trả về `application/json` (hoặc tệp `.json` cục bộ) sẽ tự hiển thị giao diện cây sáng gọn, tìm kiếm key/value kèm bộ đếm khớp, gập/mở toàn bộ cây (tuyệt đối không can thiệp trang HTML thường).
- **1-Click Copy JSONPath & Value**: Rê chuột lên mọi nhánh/trường để sao chép chính xác đường dẫn `$.data.users[0].email` hoặc giá trị JSON.
- **Chuyển đổi tức thì JSON → TypeScript & Zod**: Suy luận đệ quy nested interface, mảng đồng nhất/hỗn hợp, trường `optional` (`?` / `.optional()`) và `nullable` (`| null` / `.nullable()`), cho phép đổi tên kiểu gốc, copy hoặc tải file `.ts`.
- **JSON Studio & Deep JSON Diff**: So sánh 2 payload API (A vs B), lọc riêng nhóm **Thêm / Xóa / Thay đổi**, đổi chỗ `A ↔ B` và copy JSONPath từng điểm khác biệt.

## Cài đặt vào Chrome / Edge / Brave

1. Mở `chrome://extensions` và bật **Developer mode**.
2. Chọn **Load unpacked** → trỏ tới thư mục `json_viewer`.
3. Ghim biểu tượng lên thanh công cụ để dán nhanh JSON hoặc mở JSON Studio.

## Kiểm thử

```bash
node --test tests/core.test.mjs
```
