# 🦀 RustVPN — Extension VPN Đa Quốc Gia & Cloudflare WARP viết bằng Rust

Extension VPN siêu nhẹ (Hybrid **Rust WASM** + **Rust Native Userspace WireGuard**), không P2P như Urban VPN, không cần quyền Admin, chỉ đổi IP riêng trong trình duyệt Chrome/Edge.

## Kiến trúc 2 lớp bằng Rust

1. **Lõi `core-wasm` (`extension/wasm/rust_vpn_wasm.wasm`)** — chạy trực tiếp trong trình duyệt (chế độ **WASM Standalone**):
   - Phân tích & kiểm tra file WireGuard `.conf`
   - Phân tích hàng loạt danh sách proxy (`SOCKS5` / `HTTPS` / `HTTP`)
   - Sinh script PAC hỗ trợ **Split Tunneling** (chỉ VPN theo tên miền hoặc bỏ qua site VN, luôn giữ `localhost`/LAN trực tiếp)
   - Xếp hạng & gom nhóm proxy đa quốc gia
   - Chặn rò rỉ IP WebRTC (`chrome.privacy`)

2. **Lõi `rust_vpn_daemon.exe` (~8–15MB RAM, không cần quyền Admin)** — mở khóa sức mạnh đầy đủ:
   - **Cloudflare WARP miễn phí 1-click**: Tự đăng ký khóa X25519 với Cloudflare WARP API và mở tunnel WireGuard userspace (`boringtun` + `smoltcp`), vượt chặn ISP cực nhanh *(lưu ý: WARP luôn định tuyến Anycast gần nhất, không chọn quốc gia)*.
   - **WireGuard `.conf` đa quốc gia (ProtonVPN Free, Mullvad, VPS...)**: Tải file `.conf` miễn phí từ [account.protonvpn.com](https://account.protonvpn.com) (*Downloads → WireGuard*) với các server Mỹ, Nhật, Hà Lan, Romania, Ba Lan không giới hạn data rồi nhập thẳng vào tab **WireGuard**.
   - **Rust Tokio Turbo Proxy Scanner**: Quét & kiểm chứng song song hàng trăm proxy đa quốc gia bằng kết nối HTTPS thật tới `1.1.1.1/cdn-cgi/trace`, đo ping thật & xác nhận đúng mã quốc gia đầu ra (`loc=`).
   - **Local Unified Proxy (`127.0.0.1:17891`)**: Tự động nhận cả HTTP CONNECT lẫn SOCKS5, theo dõi lưu lượng TX/RX theo thời gian thực.

## Hướng dẫn cài đặt & sử dụng

### 1. Cài Extension vào Chrome / Edge
1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
3. Bấm **Load unpacked** → chọn thư mục `rust_vpn/extension`.

### 2. Chạy Rust Native Daemon (khuyên dùng để mở khóa WireGuard + WARP + Turbo Scanner)
Chạy PowerShell tại thư mục `rust_vpn`:
```powershell
.\start-daemon.ps1
```
*(Nếu muốn build lại từ mã nguồn Rust: chạy `.\build.ps1`.)*
