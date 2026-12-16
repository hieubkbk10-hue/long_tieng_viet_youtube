# CSS X-Ray, Ruler & Eyedropper Pro

Tiện ích Chrome (Manifest V3, không cần build) giúp soi CSS trực quan theo phong cách Figma, đo khoảng cách giữa 2 phần tử bằng pixel, gợi ý class Tailwind CSS v4 gần nhất và hút màu màn hình chỉ 1 chạm.

## Tính năng chính

1. **CSS X-Ray Inspector (`Alt+Shift+I`)**
   - Rê chuột vào bất kỳ phần tử nào để xem trực quan **Box Model** (Content xanh dương, Padding xanh ngọc, Margin hổ phách).
   - Thẻ thông số Light Mode nổi theo chuột hiển thị: thẻ/class, kích thước `W × H px`, Font (`family · size · weight · line-height`), mã màu chữ/nền `#HEX`, `padding/margin`, `border-radius` và **Gợi ý class Tailwind CSS gần nhất**.
2. **Thước đo khoảng cách kiểu Figma (Click để khóa → Rê sang phần tử thứ 2)**
   - Click vào phần tử đầu tiên để khóa viền xanh đậm.
   - Rê chuột sang phần tử thứ 2 (cùng cấp hoặc lồng nhau) để hiển thị ngay các đường đo khoảng cách ngang/dọc theo `px`.
   - Thanh công cụ nổi 1 chạm khi đang khóa: **Copy Tailwind** · **Copy CSS** · **Copy #HEX** · **↑ Cha** · **Esc thoát**.
3. **Hút màu Eyedropper (`Alt+Shift+K`)**
   - Dùng API `EyeDropper` gốc của Chrome/Edge ngay từ Popup.
   - Tự động tìm **mã màu Tailwind gần nhất** (ví dụ `#2563EB → blue-600`, `#1E293B → slate-800`) và hỗ trợ chép 1 chạm `#HEX`, `RGB`, `HSL`, `Tailwind`.
   - Lưu lịch sử **12 màu hút gần nhất** trong `chrome.storage.local`.

## Cài đặt vào Chrome / Edge

1. Mở `chrome://extensions/` (hoặc `edge://extensions/`).
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Bấm **Tải tiện ích đã giải nén (Load unpacked)** và chọn thư mục `E:\stondy\extension\css_xray`.
4. Ghim **CSS X-Ray Pro** lên thanh công cụ và dùng ngay!

## Kiểm thử

```bash
node --test tests/core.test.mjs
```
