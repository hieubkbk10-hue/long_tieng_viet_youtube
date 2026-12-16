# Quick Form Filler Pro (VN & Global)

Extension Manifest V3 Pure Light Mode giúp Dev & QA điền toàn bộ form test chỉ với 1 click (hỗ trợ chuẩn dữ liệu Việt Nam & Global EN, tương thích hoàn hảo React / Vue / Next.js).

## Tính năng chính

- **1-click điền toàn bộ Form (`Alt+Shift+F`)**: Tự nhận diện ngữ nghĩa nhãn tiếng Việt & tiếng Anh (`Họ và tên`, `Email`, `SĐT 09x/03x/08x`, `CCCD 12 số`, `Mã số thuế`, `Địa chỉ`, `Ngày sinh`, `Mật khẩu & Xác nhận mật khẩu`, `Số tiền`, `Select`, `Checkbox`, `Radio`, `Textarea`).
- **Tương thích React / Vue / Next.js**: Dùng Native Value Setter (`HTMLInputElement.prototype.value`) kết hợp phát chuẩn sự kiện `input`, `change`, `blur`.
- **Bộ nút Dev nhanh**: `Điền + Gửi thử`, `Xóa trắng`, `Hiện / Ẩn mật khẩu`, cùng menu chuột phải **Điền nhanh 1 trường**.
- **Lưu mẫu theo từng trang (Form Snapshots)**: Chụp lại trạng thái form hiện tại theo domain (vd: *Checkout VIP*, *Lead B2B*) để tái sử dụng trong 1 click.

## Cài đặt vào Chrome / Edge / Brave

1. Mở `chrome://extensions` và bật **Developer mode**.
2. Chọn **Load unpacked** → trỏ tới thư mục `quick_form_filler`.
3. Ghim biểu tượng lên thanh công cụ và bấm `Alt+Shift+F` khi test form.

## Kiểm thử

```bash
node --test tests/core.test.mjs
```
