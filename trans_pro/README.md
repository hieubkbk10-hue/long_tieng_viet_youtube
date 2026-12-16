# TransPro — Dịch Song Ngữ, Ô Chat & Phụ Đề YouTube (Manifest V3)

Chrome Extension thay thế Google Dịch theo chuẩn **Pure Light Mode (Refactoring UI)** — miễn phí 100% không cần API key, có tùy chọn cắm API AI (**Gemini / OpenAI / DeepSeek**) cho văn phong chuyên sâu.

## 6 tính năng siêu tiện lợi

1. **Dịch Song Ngữ Toàn Trang (`Alt+Shift+T`) — Giữ nguyên Code**:
   - Chèn dòng tiếng Việt êm mắt ngay dưới từng đoạn gốc, tự né `<code>`, `<pre>`, tên hàm/biến và URL trên GitHub, Docs, StackOverflow.
   - Dịch cuốn chiếu theo vùng màn hình (`IntersectionObserver`) + gom lô siêu tốc, 1-click đổi **Gốc · Song ngữ · Chỉ dịch** (`Alt+Shift+Y`) và ghim **Tự dịch web này** theo domain.
2. **Gõ tiếng Việt + `Space` 3 lần (hoặc `Alt+Enter`) → Thành tiếng Anh ngay trong ô chat**:
   - Hoạt động trên `<input>`, `<textarea>` và `contenteditable` (GitHub, Slack, Discord, Gmail, ChatGPT, Notion...) — giữ nguyên `Ctrl+Z` hoàn tác.
3. **Trỏ chuột + nhấn `Alt` dịch ngay cả đoạn (khỏi bôi đen)**:
   - Rê chuột vào bất kỳ đoạn văn nào rồi bấm thả phím `Alt` để bật/tắt dịch song ngữ ngay bên dưới đoạn đó.
4. **Bôi đen dịch tức thì + Sổ Từ Vựng**:
   - Tự đảo chiều `Anh ⇄ Việt`, hiện phiên âm, nghĩa từ điển, loa đọc chuẩn **1.0x** & chậm **0.7x**, Copy 1-click, lưu **Sổ Từ Vựng** và xuất CSV.
5. **Phụ đề Song Ngữ YouTube 0-Click**:
   - Tự hiện phụ đề 2 dòng Anh + Việt ngay trên trình phát YouTube; bấm vào từ tiếng Anh bất kỳ sẽ tự dừng video & tra nghĩa tức thì.
6. **Khung dịch nhanh trong Popup & Tùy chọn AI**:
   - Gõ trực tiếp trong Popup để dịch nhanh không cần mở tab `translate.google.com`.

## Cài đặt vào Chrome / Edge / Brave

1. Mở `chrome://extensions` (bật **Developer mode**).
2. Chọn **Load unpacked** → trỏ tới thư mục `E:\stondy\extension\trans_pro`.
3. Ghim icon **TransPro** lên thanh công cụ và trải nghiệm ngay!

## Kiểm thử

```bash
node --test tests/core.test.mjs
```
