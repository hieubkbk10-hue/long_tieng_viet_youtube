use crate::config::WireGuardProfile;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use boringtun::noise::{Tunn, TunnResult};
use boringtun::x25519::{PublicKey, StaticSecret};
use smoltcp::iface::{Config as SmolConfig, Interface, SocketHandle, SocketSet};
use smoltcp::phy::{Device, DeviceCapabilities, Medium, RxToken, TxToken};
use smoltcp::socket::dns::{self, GetQueryResultError};
use smoltcp::socket::tcp::{self, State as TcpState};
use smoltcp::time::Instant as SmolInstant;
use smoltcp::wire::{DnsQueryType, HardwareAddress, IpAddress, IpCidr, Ipv4Address};
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::{mpsc, oneshot};

// ============================================================================
// In-memory Virtual IP Device bridging BoringTun <-> smoltcp
// ============================================================================

struct WgVirtualDevice {
    rx_queue: VecDeque<Vec<u8>>,
    tx_queue: VecDeque<Vec<u8>>,
    mtu: usize,
}

impl WgVirtualDevice {
    fn new(mtu: usize) -> Self {
        Self {
            rx_queue: VecDeque::with_capacity(256),
            tx_queue: VecDeque::with_capacity(256),
            mtu,
        }
    }
}

struct MemRxToken(Vec<u8>);

impl RxToken for MemRxToken {
    fn consume<R, F>(mut self, f: F) -> R
    where
        F: FnOnce(&mut [u8]) -> R,
    {
        f(&mut self.0)
    }
}

struct MemTxToken<'a>(&'a mut VecDeque<Vec<u8>>);

impl<'a> TxToken for MemTxToken<'a> {
    fn consume<R, F>(self, len: usize, f: F) -> R
    where
        F: FnOnce(&mut [u8]) -> R,
    {
        let mut buf = vec![0u8; len];
        let r = f(&mut buf);
        self.0.push_back(buf);
        r
    }
}

impl Device for WgVirtualDevice {
    type RxToken<'a> = MemRxToken where Self: 'a;
    type TxToken<'a> = MemTxToken<'a> where Self: 'a;

    fn receive(&mut self, _timestamp: SmolInstant) -> Option<(Self::RxToken<'_>, Self::TxToken<'_>)> {
        let pkt = self.rx_queue.pop_front()?;
        Some((MemRxToken(pkt), MemTxToken(&mut self.tx_queue)))
    }

    fn transmit(&mut self, _timestamp: SmolInstant) -> Option<Self::TxToken<'_>> {
        Some(MemTxToken(&mut self.tx_queue))
    }

    fn capabilities(&self) -> DeviceCapabilities {
        let mut caps = DeviceCapabilities::default();
        caps.medium = Medium::Ip;
        caps.max_transmission_unit = self.mtu;
        caps
    }
}

// ============================================================================
// Public Handle to the Userspace WireGuard Tunnel
// ============================================================================

enum TunnelCmd {
    ResolveDns {
        hostname: String,
        reply: oneshot::Sender<Result<Ipv4Addr, String>>,
    },
    OpenTcp {
        target_ip: Ipv4Addr,
        target_port: u16,
        client_to_wg: mpsc::Receiver<Vec<u8>>,
        wg_to_client: mpsc::Sender<Vec<u8>>,
        connected_tx: oneshot::Sender<Result<(), String>>,
    },
    Shutdown,
}

#[derive(Clone)]
pub struct WireGuardTunnel {
    cmd_tx: mpsc::Sender<TunnelCmd>,
    pub profile: WireGuardProfile,
    handshake_ok: Arc<AtomicBool>,
    rx_packets: Arc<AtomicU64>,
    tx_packets: Arc<AtomicU64>,
}

impl WireGuardTunnel {
    pub fn is_handshake_ready(&self) -> bool {
        self.handshake_ok.load(Ordering::Relaxed)
    }

    pub fn stats(&self) -> (u64, u64) {
        (
            self.tx_packets.load(Ordering::Relaxed),
            self.rx_packets.load(Ordering::Relaxed),
        )
    }

    pub async fn shutdown(&self) {
        let _ = self.cmd_tx.send(TunnelCmd::Shutdown).await;
    }

    /// Starts a pure-Rust userspace WireGuard tunnel (BoringTun + smoltcp). No Admin rights needed.
    pub async fn start(profile: WireGuardProfile) -> Result<Self, String> {
        let priv_bytes = decode_key32(&profile.private_key, "PrivateKey")?;
        let pub_bytes = decode_key32(&profile.peer_public_key, "PublicKey")?;
        let psk = match &profile.preshared_key {
            Some(s) if !s.trim().is_empty() => Some(decode_key32(s, "PresharedKey")?),
            _ => None,
        };

        let local_ip = parse_ipv4_cidr(&profile.address_v4)?;
        let dns_server = profile
            .dns
            .iter()
            .find_map(|d| d.trim().parse::<Ipv4Addr>().ok())
            .unwrap_or(Ipv4Addr::new(1, 1, 1, 1));

        // Resolve endpoint address (prefer IPv4 UDP)
        let endpoint_addrs: Vec<SocketAddr> = tokio::net::lookup_host(&profile.endpoint)
            .await
            .map_err(|e| format!("Không phân giải được endpoint {}: {e}", profile.endpoint))?
            .collect();
        let peer_addr = endpoint_addrs
            .iter()
            .find(|a| a.is_ipv4())
            .or_else(|| endpoint_addrs.first())
            .copied()
            .ok_or_else(|| format!("Không tìm thấy IP cho endpoint {}", profile.endpoint))?;

        let bind_addr = if peer_addr.is_ipv4() {
            "0.0.0.0:0"
        } else {
            "[::]:0"
        };
        let udp = UdpSocket::bind(bind_addr)
            .await
            .map_err(|e| format!("Không mở được UDP socket: {e}"))?;
        udp.connect(peer_addr)
            .await
            .map_err(|e| format!("Không kết nối được UDP tới {peer_addr}: {e}"))?;

        let tunn = Tunn::new(
            StaticSecret::from(priv_bytes),
            PublicKey::from(pub_bytes),
            psk,
            Some(profile.persistent_keepalive.max(15)),
            rand::random::<u32>() & 0x00ff_ffff,
            None,
        )
        .map_err(|e| format!("Lỗi khởi tạo BoringTun: {e}"))?;

        let (cmd_tx, cmd_rx) = mpsc::channel(256);
        let handshake_ok = Arc::new(AtomicBool::new(false));
        let rx_packets = Arc::new(AtomicU64::new(0));
        let tx_packets = Arc::new(AtomicU64::new(0));

        let hs_clone = handshake_ok.clone();
        let rx_clone = rx_packets.clone();
        let tx_clone = tx_packets.clone();
        let mtu = profile.mtu.clamp(1200, 1420) as usize;
        let reserved = profile.reserved;

        tokio::spawn(async move {
            run_tunnel_loop(
                udp,
                tunn,
                local_ip,
                dns_server,
                mtu,
                reserved,
                cmd_rx,
                hs_clone,
                tx_clone,
                rx_clone,
            )
            .await;
        });

        Ok(Self {
            cmd_tx,
            profile,
            handshake_ok,
            rx_packets,
            tx_packets,
        })
    }

    pub async fn resolve_ipv4(&self, host: &str) -> Result<Ipv4Addr, String> {
        if let Ok(ip) = host.parse::<Ipv4Addr>() {
            return Ok(ip);
        }
        let (tx, rx) = oneshot::channel();
        self.cmd_tx
            .send(TunnelCmd::ResolveDns {
                hostname: host.to_string(),
                reply: tx,
            })
            .await
            .map_err(|_| "WireGuard tunnel đã dừng".to_string())?;

        match tokio::time::timeout(Duration::from_secs(6), rx).await {
            Ok(Ok(Ok(ip))) => Ok(ip),
            _ => {
                // Fallback to OS resolver if tunnel DNS timed out (e.g., slow handshake)
                let addrs = tokio::net::lookup_host((host, 80))
                    .await
                    .map_err(|e| format!("Không phân giải được DNS cho {host}: {e}"))?;
                for a in addrs {
                    if let IpAddr::V4(v4) = a.ip() {
                        return Ok(v4);
                    }
                }
                Err(format!("Không tìm thấy bản ghi IPv4 cho {host}"))
            }
        }
    }

    /// Bridges an incoming browser TcpStream directly into the WireGuard tunnel to `host:port`.
    pub async fn bridge_tcp(
        &self,
        mut client: TcpStream,
        host: &str,
        port: u16,
        bytes_tx: Arc<AtomicU64>,
        bytes_rx: Arc<AtomicU64>,
    ) -> Result<(), String> {
        let target_ip = self.resolve_ipv4(host).await?;
        let (c2w_tx, c2w_rx) = mpsc::channel::<Vec<u8>>(64);
        let (w2c_tx, mut w2c_rx) = mpsc::channel::<Vec<u8>>(64);
        let (conn_tx, conn_rx) = oneshot::channel();

        self.cmd_tx
            .send(TunnelCmd::OpenTcp {
                target_ip,
                target_port: port,
                client_to_wg: c2w_rx,
                wg_to_client: w2c_tx,
                connected_tx: conn_tx,
            })
            .await
            .map_err(|_| "WireGuard tunnel không hoạt động".to_string())?;

        match tokio::time::timeout(Duration::from_secs(12), conn_rx).await {
            Ok(Ok(Ok(()))) => {}
            Ok(Ok(Err(e))) => return Err(e),
            _ => return Err(format!("Hết thời gian kết nối TCP qua WireGuard tới {host}:{port}")),
        }

        let (mut cr, mut cw) = client.split();
        let tx_counter = bytes_tx;
        let rx_counter = bytes_rx;

        let upload = async {
            let mut buf = vec![0u8; 32768];
            loop {
                match cr.read(&mut buf).await {
                    Ok(0) => break,
                    Ok(n) => {
                        tx_counter.fetch_add(n as u64, Ordering::Relaxed);
                        if c2w_tx.send(buf[..n].to_vec()).await.is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        };

        let download = async {
            while let Some(chunk) = w2c_rx.recv().await {
                rx_counter.fetch_add(chunk.len() as u64, Ordering::Relaxed);
                if cw.write_all(&chunk).await.is_err() {
                    break;
                }
            }
            let _ = cw.shutdown().await;
        };

        tokio::select! {
            _ = upload => {},
            _ = download => {},
        }
        Ok(())
    }
}

struct ActiveTcpConn {
    handle: SocketHandle,
    from_client: mpsc::Receiver<Vec<u8>>,
    to_client: mpsc::Sender<Vec<u8>>,
    pending_write: VecDeque<u8>,
    connected_tx: Option<oneshot::Sender<Result<(), String>>>,
    client_eof: bool,
    created_at: Instant,
}

struct PendingDns {
    query: dns::QueryHandle,
    reply: oneshot::Sender<Result<Ipv4Addr, String>>,
    created_at: Instant,
}

#[allow(clippy::too_many_arguments)]
async fn run_tunnel_loop(
    udp: UdpSocket,
    mut tunn: Tunn,
    local_ip: Ipv4Addr,
    dns_server: Ipv4Addr,
    mtu: usize,
    reserved: Option<[u8; 3]>,
    mut cmd_rx: mpsc::Receiver<TunnelCmd>,
    handshake_ok: Arc<AtomicBool>,
    tx_packets: Arc<AtomicU64>,
    rx_packets: Arc<AtomicU64>,
) {
    let start = Instant::now();
    let now_smol = |s: Instant| SmolInstant::from_millis(s.elapsed().as_millis() as i64);

    let mut device = WgVirtualDevice::new(mtu);
    let mut iface = Interface::new(
        SmolConfig::new(HardwareAddress::Ip),
        &mut device,
        now_smol(start),
    );
    iface.update_ip_addrs(|addrs| {
        let _ = addrs.push(IpCidr::new(
            IpAddress::Ipv4(Ipv4Address::from(local_ip)),
            32,
        ));
    });
    let _ = iface
        .routes_mut()
        .add_default_ipv4_route(Ipv4Address::new(0, 0, 0, 1));

    let mut sockets = SocketSet::new(vec![]);
    let dns_servers = [IpAddress::Ipv4(Ipv4Address::from(dns_server))];
    let dns_queries: Vec<_> = (0..16).map(|_| None).collect();
    let dns_socket = dns::Socket::new(&dns_servers, dns_queries);
    let dns_handle = sockets.add(dns_socket);

    let mut active_conns: HashMap<SocketHandle, ActiveTcpConn> = HashMap::new();
    let mut pending_dns: Vec<PendingDns> = Vec::new();
    let mut next_ephemeral_port: u16 = 40000;

    let mut udp_buf = vec![0u8; 65536];
    let mut wg_scratch = vec![0u8; 65536];

    // Proactively kick off WireGuard handshake right away
    match tunn.format_handshake_initiation(&mut wg_scratch, false) {
        TunnResult::WriteToNetwork(pkt) => {
            apply_reserved_out(pkt, reserved);
            let _ = udp.send(pkt).await;
            tx_packets.fetch_add(1, Ordering::Relaxed);
        }
        _ => {}
    }

    let mut timer_tick = tokio::time::interval(Duration::from_millis(200));
    let mut poll_tick = tokio::time::interval(Duration::from_millis(1));

    loop {
        tokio::select! {
            recv = udp.recv(&mut udp_buf) => {
                if let Ok(n) = recv {
                    if n > 0 {
                        rx_packets.fetch_add(1, Ordering::Relaxed);
                        let pkt = &mut udp_buf[..n];
                        clear_reserved_in(pkt, reserved);
                        let mut res = tunn.decapsulate(None, pkt, &mut wg_scratch);
                        loop {
                            match res {
                                TunnResult::WriteToNetwork(resp) => {
                                    apply_reserved_out(resp, reserved);
                                    let _ = udp.send(resp).await;
                                    tx_packets.fetch_add(1, Ordering::Relaxed);
                                    handshake_ok.store(true, Ordering::Relaxed);
                                    // Flush any queued packets in BoringTun
                                    res = tunn.decapsulate(None, &[], &mut wg_scratch);
                                }
                                TunnResult::WriteToTunnelV4(ip_pkt, _) => {
                                    handshake_ok.store(true, Ordering::Relaxed);
                                    device.rx_queue.push_back(ip_pkt.to_vec());
                                    break;
                                }
                                TunnResult::WriteToTunnelV6(_, _) => {
                                    handshake_ok.store(true, Ordering::Relaxed);
                                    break;
                                }
                                TunnResult::Done | TunnResult::Err(_) => break,
                            }
                        }
                    }
                }
            }

            cmd = cmd_rx.recv() => {
                match cmd {
                    Some(TunnelCmd::Shutdown) | None => break,
                    Some(TunnelCmd::ResolveDns { hostname, reply }) => {
                        let sock = sockets.get_mut::<dns::Socket>(dns_handle);
                        match sock.start_query(iface.context(), &hostname, DnsQueryType::A) {
                            Ok(qh) => {
                                pending_dns.push(PendingDns {
                                    query: qh,
                                    reply,
                                    created_at: Instant::now(),
                                });
                            }
                            Err(e) => {
                                let _ = reply.send(Err(format!("DNS start_query lỗi: {e:?}")));
                            }
                        }
                    }
                    Some(TunnelCmd::OpenTcp {
                        target_ip,
                        target_port,
                        client_to_wg,
                        wg_to_client,
                        connected_tx,
                    }) => {
                        let rx_buf = tcp::SocketBuffer::new(vec![0u8; 262144]);
                        let tx_buf = tcp::SocketBuffer::new(vec![0u8; 262144]);
                        let mut sock = tcp::Socket::new(rx_buf, tx_buf);
                        sock.set_timeout(Some(smoltcp::time::Duration::from_secs(30)));
                        sock.set_keep_alive(Some(smoltcp::time::Duration::from_secs(15)));

                        let local_port = next_ephemeral_port;
                        next_ephemeral_port = if next_ephemeral_port >= 64000 { 40000 } else { next_ephemeral_port + 1 };

                        let remote = (IpAddress::Ipv4(Ipv4Address::from(target_ip)), target_port);
                        if let Err(e) = sock.connect(iface.context(), remote, local_port) {
                            let _ = connected_tx.send(Err(format!("smoltcp connect lỗi: {e:?}")));
                        } else {
                            let handle = sockets.add(sock);
                            active_conns.insert(handle, ActiveTcpConn {
                                handle,
                                from_client: client_to_wg,
                                to_client: wg_to_client,
                                pending_write: VecDeque::new(),
                                connected_tx: Some(connected_tx),
                                client_eof: false,
                                created_at: Instant::now(),
                            });
                        }
                    }
                }
            }

            _ = timer_tick.tick() => {
                match tunn.update_timers(&mut wg_scratch) {
                    TunnResult::WriteToNetwork(pkt) => {
                        apply_reserved_out(pkt, reserved);
                        let _ = udp.send(pkt).await;
                        tx_packets.fetch_add(1, Ordering::Relaxed);
                    }
                    _ => {}
                }
            }

            _ = poll_tick.tick() => {}
        }

        // 1. Poll smoltcp stack
        let ts = now_smol(start);
        iface.poll(ts, &mut device, &mut sockets);

        // 2. Check pending DNS queries
        {
            let dns_sock = sockets.get_mut::<dns::Socket>(dns_handle);
            let mut i = 0;
            while i < pending_dns.len() {
                let done = match dns_sock.get_query_result(pending_dns[i].query) {
                    Ok(addrs) => {
                        let ip = addrs.iter().find_map(|a| match a {
                            IpAddress::Ipv4(v4) => Some(Ipv4Addr::from(*v4)),
                            _ => None,
                        });
                        let item = pending_dns.remove(i);
                        match ip {
                            Some(v4) => {
                                let _ = item.reply.send(Ok(v4));
                            }
                            None => {
                                let _ = item.reply.send(Err("Không có kết quả DNS IPv4".into()));
                            }
                        }
                        true
                    }
                    Err(GetQueryResultError::Pending) => {
                        if pending_dns[i].created_at.elapsed() > Duration::from_secs(5) {
                            let item = pending_dns.remove(i);
                            dns_sock.cancel_query(item.query);
                            let _ = item.reply.send(Err("DNS timeout".into()));
                            true
                        } else {
                            false
                        }
                    }
                    Err(GetQueryResultError::Failed) => {
                        let item = pending_dns.remove(i);
                        let _ = item.reply.send(Err("DNS query thất bại".into()));
                        true
                    }
                };
                if !done {
                    i += 1;
                }
            }
        }

        // 3. Pump all active virtual TCP sockets
        let mut to_remove = Vec::new();
        for (handle, conn) in active_conns.iter_mut() {
            let sock = sockets.get_mut::<tcp::Socket>(*handle);

            // Notify once TCP handshake succeeds
            if let Some(tx) = conn.connected_tx.take() {
                match sock.state() {
                    TcpState::Established => {
                        let _ = tx.send(Ok(()));
                    }
                    TcpState::Closed | TcpState::Closing | TcpState::TimeWait => {
                        let _ = tx.send(Err("Kết nối TCP bị từ chối hoặc đóng sớm".into()));
                        to_remove.push(*handle);
                        continue;
                    }
                    _ => {
                        if conn.created_at.elapsed() > Duration::from_secs(10) {
                            let _ = tx.send(Err("Quá thời gian chờ TCP handshake qua WireGuard".into()));
                            sock.abort();
                            to_remove.push(*handle);
                            continue;
                        }
                        conn.connected_tx = Some(tx);
                    }
                }
            }

            // Pull data from browser channel into pending_write
            if !conn.client_eof && conn.pending_write.len() < 131072 {
                loop {
                    match conn.from_client.try_recv() {
                        Ok(data) => {
                            conn.pending_write.extend(data);
                            if conn.pending_write.len() >= 131072 {
                                break;
                            }
                        }
                        Err(mpsc::error::TryRecvError::Empty) => break,
                        Err(mpsc::error::TryRecvError::Disconnected) => {
                            conn.client_eof = true;
                            break;
                        }
                    }
                }
            }

            // Send pending_write into smoltcp socket
            if sock.can_send() && !conn.pending_write.is_empty() {
                let (s1, _) = conn.pending_write.as_slices();
                if let Ok(sent) = sock.send_slice(s1) {
                    conn.pending_write.drain(..sent);
                }
            }
            if conn.client_eof && conn.pending_write.is_empty() && sock.state() == TcpState::Established {
                sock.close();
            }

            // Read from smoltcp socket and forward to browser channel
            while sock.can_recv() {
                let mut tmp = [0u8; 32768];
                match sock.recv_slice(&mut tmp) {
                    Ok(n) if n > 0 => {
                        if conn.to_client.try_send(tmp[..n].to_vec()).is_err() {
                            // Backpressure or closed client
                            break;
                        }
                    }
                    _ => break,
                }
            }

            if matches!(sock.state(), TcpState::Closed | TcpState::TimeWait) {
                to_remove.push(*handle);
            }
        }

        for h in to_remove {
            active_conns.remove(&h);
            sockets.remove(h);
        }

        // 4. Poll again if sockets generated outgoing packets, then encapsulate & send over UDP
        iface.poll(now_smol(start), &mut device, &mut sockets);
        while let Some(ip_pkt) = device.tx_queue.pop_front() {
            match tunn.encapsulate(&ip_pkt, &mut wg_scratch) {
                TunnResult::WriteToNetwork(wg_pkt) => {
                    apply_reserved_out(wg_pkt, reserved);
                    let _ = udp.send(wg_pkt).await;
                    tx_packets.fetch_add(1, Ordering::Relaxed);
                }
                _ => {}
            }
        }
    }
}

fn apply_reserved_out(pkt: &mut [u8], reserved: Option<[u8; 3]>) {
    if let Some(r) = reserved {
        if pkt.len() >= 4 {
            pkt[1] = r[0];
            pkt[2] = r[1];
            pkt[3] = r[2];
        }
    }
}

fn clear_reserved_in(pkt: &mut [u8], reserved: Option<[u8; 3]>) {
    if reserved.is_some() && pkt.len() >= 4 {
        pkt[1] = 0;
        pkt[2] = 0;
        pkt[3] = 0;
    }
}

fn decode_key32(b64: &str, label: &str) -> Result<[u8; 32], String> {
    let bytes = B64
        .decode(b64.trim())
        .map_err(|e| format!("{label} không phải Base64 hợp lệ: {e}"))?;
    let arr: [u8; 32] = bytes
        .try_into()
        .map_err(|_| format!("{label} phải dài đúng 32 bytes"))?;
    Ok(arr)
}

fn parse_ipv4_cidr(addr: &str) -> Result<Ipv4Addr, String> {
    let ip_part = addr.split('/').next().unwrap_or(addr).trim();
    ip_part
        .parse::<Ipv4Addr>()
        .map_err(|e| format!("Địa chỉ IPv4 '{addr}' không hợp lệ: {e}"))
}
