use crate::config::ProxyNode;
use crate::wireguard::WireGuardTunnel;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use std::net::{Ipv4Addr, Ipv6Addr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

#[derive(Clone)]
pub enum ActiveRoute {
    Direct,
    WireGuard(WireGuardTunnel),
    /// Primary node + backup nodes in the same country for automatic Rust failover
    UpstreamPool(Vec<ProxyNode>),
}

pub struct TrafficStats {
    pub bytes_tx: Arc<AtomicU64>,
    pub bytes_rx: Arc<AtomicU64>,
    pub active_conns: Arc<AtomicU64>,
}

impl TrafficStats {
    pub fn new() -> Self {
        Self {
            bytes_tx: Arc::new(AtomicU64::new(0)),
            bytes_rx: Arc::new(AtomicU64::new(0)),
            active_conns: Arc::new(AtomicU64::new(0)),
        }
    }
}

/// Starts a unified local HTTP/HTTPS CONNECT + SOCKS5 proxy server on `127.0.0.1:port`.
pub async fn start_local_proxy(
    port: u16,
    route: Arc<RwLock<ActiveRoute>>,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .await
        .map_err(|e| format!("Không bind được cổng proxy 127.0.0.1:{port}: {e}"))?;

    tracing::info!("Local unified HTTP/SOCKS5 proxy listening on 127.0.0.1:{port}");

    tokio::spawn(async move {
        loop {
            match listener.accept().await {
                Ok((stream, _peer)) => {
                    let route_clone = route.clone();
                    let stats_clone = stats.clone();
                    tokio::spawn(async move {
                        let _ = stream.set_nodelay(true);
                        stats_clone.active_conns.fetch_add(1, Ordering::Relaxed);
                        let _ = handle_client(stream, route_clone, stats_clone.clone()).await;
                        stats_clone.active_conns.fetch_sub(1, Ordering::Relaxed);
                    });
                }
                Err(e) => {
                    tracing::warn!("Proxy accept error: {e}");
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
            }
        }
    });

    Ok(())
}

async fn handle_client(
    stream: TcpStream,
    route: Arc<RwLock<ActiveRoute>>,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    let mut first = [0u8; 1];
    stream
        .peek(&mut first)
        .await
        .map_err(|e| format!("peek error: {e}"))?;

    if first[0] == 0x05 {
        handle_socks5(stream, route, stats).await
    } else {
        handle_http(stream, route, stats).await
    }
}

// ============================================================================
// SOCKS5 Inbound Handler
// ============================================================================

async fn handle_socks5(
    mut client: TcpStream,
    route: Arc<RwLock<ActiveRoute>>,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    let mut head = [0u8; 2];
    client.read_exact(&mut head).await.map_err(|e| e.to_string())?;
    let nmethods = head[1] as usize;
    let mut methods = vec![0u8; nmethods];
    client.read_exact(&mut methods).await.map_err(|e| e.to_string())?;
    // No-auth reply
    client.write_all(&[0x05, 0x00]).await.map_err(|e| e.to_string())?;

    let mut req = [0u8; 4];
    client.read_exact(&mut req).await.map_err(|e| e.to_string())?;
    if req[1] != 0x01 {
        let _ = client.write_all(&[0x05, 0x07, 0x00, 0x01, 0, 0, 0, 0, 0, 0]).await;
        return Err("Only SOCKS5 CONNECT supported".into());
    }

    let host = match req[3] {
        0x01 => {
            let mut ip = [0u8; 4];
            client.read_exact(&mut ip).await.map_err(|e| e.to_string())?;
            Ipv4Addr::from(ip).to_string()
        }
        0x03 => {
            let mut len = [0u8; 1];
            client.read_exact(&mut len).await.map_err(|e| e.to_string())?;
            let mut dom = vec![0u8; len[0] as usize];
            client.read_exact(&mut dom).await.map_err(|e| e.to_string())?;
            String::from_utf8_lossy(&dom).to_string()
        }
        0x04 => {
            let mut ip = [0u8; 16];
            client.read_exact(&mut ip).await.map_err(|e| e.to_string())?;
            Ipv6Addr::from(ip).to_string()
        }
        _ => return Err("Unsupported SOCKS5 ATYP".into()),
    };

    let mut port_bytes = [0u8; 2];
    client.read_exact(&mut port_bytes).await.map_err(|e| e.to_string())?;
    let port = u16::from_be_bytes(port_bytes);

    let active = route.read().await.clone();
    match active {
        ActiveRoute::WireGuard(wg) => {
            // Reply success and bridge via WireGuard userspace stack
            client
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await
                .map_err(|e| e.to_string())?;
            wg.bridge_tcp(client, &host, port, stats.bytes_tx.clone(), stats.bytes_rx.clone())
                .await
        }
        ActiveRoute::UpstreamPool(pool) => {
            let upstream = connect_via_pool(&pool, &host, port).await?;
            client
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await
                .map_err(|e| e.to_string())?;
            relay_streams(client, upstream, stats).await
        }
        ActiveRoute::Direct => {
            let upstream = TcpStream::connect((host.as_str(), port))
                .await
                .map_err(|e| e.to_string())?;
            client
                .write_all(&[0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0])
                .await
                .map_err(|e| e.to_string())?;
            relay_streams(client, upstream, stats).await
        }
    }
}

// ============================================================================
// HTTP / HTTPS CONNECT Inbound Handler
// ============================================================================

async fn handle_http(
    client: TcpStream,
    route: Arc<RwLock<ActiveRoute>>,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    let mut reader = BufReader::new(client);
    let mut request_line = String::new();
    let n = reader
        .read_line(&mut request_line)
        .await
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Ok(());
    }

    let parts: Vec<&str> = request_line.split_whitespace().collect();
    if parts.len() < 3 {
        return Err("Invalid HTTP request".into());
    }
    let method = parts[0];
    let target = parts[1];
    let version = parts[2];

    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        let read = reader.read_line(&mut line).await.map_err(|e| e.to_string())?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        headers.push(line);
    }

    let mut client = reader.into_inner();
    let active = route.read().await.clone();

    if method.eq_ignore_ascii_case("CONNECT") {
        let (host, port) = parse_host_port(target, 443)?;
        match active {
            ActiveRoute::WireGuard(wg) => {
                client
                    .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                    .await
                    .map_err(|e| e.to_string())?;
                wg.bridge_tcp(client, &host, port, stats.bytes_tx.clone(), stats.bytes_rx.clone())
                    .await
            }
            ActiveRoute::UpstreamPool(pool) => {
                match connect_via_pool(&pool, &host, port).await {
                    Ok(upstream) => {
                        client
                            .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                            .await
                            .map_err(|e| e.to_string())?;
                        relay_streams(client, upstream, stats).await
                    }
                    Err(e) => {
                        let _ = client.write_all(b"HTTP/1.1 502 Bad Gateway\r\n\r\n").await;
                        Err(e)
                    }
                }
            }
            ActiveRoute::Direct => {
                let upstream = TcpStream::connect((host.as_str(), port))
                    .await
                    .map_err(|e| e.to_string())?;
                client
                    .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                    .await
                    .map_err(|e| e.to_string())?;
                relay_streams(client, upstream, stats).await
            }
        }
    } else {
        // Plain HTTP proxy request: GET http://example.com/path HTTP/1.1
        let (host, port, path) = parse_http_url(target, &headers)?;
        let mut raw_req = format!("{method} {path} {version}\r\n");
        for h in headers {
            if !h.to_lowercase().starts_with("proxy-connection:")
                && !h.to_lowercase().starts_with("proxy-authorization:")
            {
                raw_req.push_str(&h);
            }
        }
        raw_req.push_str("\r\n");

        match active {
            ActiveRoute::WireGuard(wg) => {
                // Inject initial HTTP request into a pipe or send via a tiny duplex helper
                let target_ip = wg.resolve_ipv4(&host).await?;
                let _ = target_ip;
                // Bridge using a local loopback pair? Simpler: write request after connecting via wg helper!
                bridge_http_over_wg(&wg, client, &host, port, raw_req.into_bytes(), stats).await
            }
            ActiveRoute::UpstreamPool(pool) => {
                let mut upstream = connect_via_pool(&pool, &host, port).await?;
                upstream
                    .write_all(raw_req.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
                relay_streams(client, upstream, stats).await
            }
            ActiveRoute::Direct => {
                let mut upstream = TcpStream::connect((host.as_str(), port))
                    .await
                    .map_err(|e| e.to_string())?;
                upstream
                    .write_all(raw_req.as_bytes())
                    .await
                    .map_err(|e| e.to_string())?;
                relay_streams(client, upstream, stats).await
            }
        }
    }
}

async fn bridge_http_over_wg(
    wg: &WireGuardTunnel,
    client: TcpStream,
    host: &str,
    port: u16,
    initial_req: Vec<u8>,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    // Use an ephemeral local TCP pair so we can prepend `initial_req` cleanly before streaming client body
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| e.to_string())?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;

    let feeder = tokio::spawn(async move {
        if let Ok(mut w) = TcpStream::connect(addr).await {
            let _ = w.write_all(&initial_req).await;
            let mut c = client;
            let _ = tokio::io::copy_bidirectional(&mut c, &mut w).await;
        }
    });

    let (srv, _) = listener.accept().await.map_err(|e| e.to_string())?;
    let res = wg
        .bridge_tcp(srv, host, port, stats.bytes_tx.clone(), stats.bytes_rx.clone())
        .await;
    feeder.abort();
    res
}

// ============================================================================
// Outbound Upstream Proxy Connector (HTTP CONNECT / SOCKS5)
// ============================================================================

/// Tries primary node first; if it fails or times out, automatically fails over to backup nodes in the pool.
async fn connect_via_pool(
    pool: &[ProxyNode],
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, String> {
    let mut last_err = String::from("Không có proxy khả dụng");
    for node in pool.iter().take(4) {
        match connect_via_upstream(node, target_host, target_port).await {
            Ok(stream) => return Ok(stream),
            Err(e) => last_err = e,
        }
    }
    Err(last_err)
}

async fn connect_via_upstream(
    node: &ProxyNode,
    target_host: &str,
    target_port: u16,
) -> Result<TcpStream, String> {
    let mut stream = tokio::time::timeout(
        Duration::from_millis(3200),
        TcpStream::connect((node.host.as_str(), node.port)),
    )
    .await
    .map_err(|_| "Timeout kết nối tới proxy upstream".to_string())?
    .map_err(|e| format!("Không kết nối được proxy {}:{}: {e}", node.host, node.port))?;
    let _ = stream.set_nodelay(true);

    if node.protocol.eq_ignore_ascii_case("socks5") {
        let has_auth = node.username.as_deref().map(|s| !s.is_empty()).unwrap_or(false);
        if has_auth {
            stream.write_all(&[0x05, 0x02, 0x00, 0x02]).await.map_err(|e| e.to_string())?;
        } else {
            stream.write_all(&[0x05, 0x01, 0x00]).await.map_err(|e| e.to_string())?;
        }
        let mut resp = [0u8; 2];
        stream.read_exact(&mut resp).await.map_err(|e| e.to_string())?;
        if resp[0] != 0x05 {
            return Err("Upstream không phải SOCKS5".into());
        }
        if resp[1] == 0x02 {
            let u = node.username.as_deref().unwrap_or("").as_bytes();
            let p = node.password.as_deref().unwrap_or("").as_bytes();
            let mut auth = Vec::with_capacity(3 + u.len() + p.len());
            auth.push(0x01);
            auth.push(u.len() as u8);
            auth.extend_from_slice(u);
            auth.push(p.len() as u8);
            auth.extend_from_slice(p);
            stream.write_all(&auth).await.map_err(|e| e.to_string())?;
            let mut aresp = [0u8; 2];
            stream.read_exact(&mut aresp).await.map_err(|e| e.to_string())?;
            if aresp[1] != 0x00 {
                return Err("Xác thực SOCKS5 thất bại".into());
            }
        } else if resp[1] != 0x00 {
            return Err("SOCKS5 từ chối phương thức xác thực".into());
        }

        let host_bytes = target_host.as_bytes();
        let mut req = Vec::with_capacity(7 + host_bytes.len());
        req.extend_from_slice(&[0x05, 0x01, 0x00, 0x03, host_bytes.len() as u8]);
        req.extend_from_slice(host_bytes);
        req.extend_from_slice(&target_port.to_be_bytes());
        stream.write_all(&req).await.map_err(|e| e.to_string())?;

        let mut head = [0u8; 4];
        stream.read_exact(&mut head).await.map_err(|e| e.to_string())?;
        if head[1] != 0x00 {
            return Err(format!("SOCKS5 CONNECT thất bại (code {})", head[1]));
        }
        match head[3] {
            0x01 => {
                let mut skip = [0u8; 6];
                stream.read_exact(&mut skip).await.map_err(|e| e.to_string())?;
            }
            0x03 => {
                let mut l = [0u8; 1];
                stream.read_exact(&mut l).await.map_err(|e| e.to_string())?;
                let mut skip = vec![0u8; l[0] as usize + 2];
                stream.read_exact(&mut skip).await.map_err(|e| e.to_string())?;
            }
            0x04 => {
                let mut skip = [0u8; 18];
                stream.read_exact(&mut skip).await.map_err(|e| e.to_string())?;
            }
            _ => {}
        }
        Ok(stream)
    } else {
        // HTTP / HTTPS CONNECT tunnel
        let mut req = format!(
            "CONNECT {target_host}:{target_port} HTTP/1.1\r\nHost: {target_host}:{target_port}\r\nProxy-Connection: keep-alive\r\n"
        );
        if let (Some(u), Some(p)) = (&node.username, &node.password) {
            if !u.is_empty() {
                let token = B64.encode(format!("{u}:{p}"));
                req.push_str(&format!("Proxy-Authorization: Basic {token}\r\n"));
            }
        }
        req.push_str("\r\n");
        stream.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;

        let mut reader = BufReader::new(stream);
        let mut status = String::new();
        reader.read_line(&mut status).await.map_err(|e| e.to_string())?;
        if !status.contains(" 200 ") {
            return Err(format!("Upstream proxy từ chối CONNECT: {}", status.trim()));
        }
        loop {
            let mut line = String::new();
            let n = reader.read_line(&mut line).await.map_err(|e| e.to_string())?;
            if n == 0 || line == "\r\n" || line == "\n" {
                break;
            }
        }
        Ok(reader.into_inner())
    }
}

async fn relay_streams(
    mut a: TcpStream,
    mut b: TcpStream,
    stats: Arc<TrafficStats>,
) -> Result<(), String> {
    let (tx, rx) = tokio::io::copy_bidirectional(&mut a, &mut b)
        .await
        .map_err(|e| e.to_string())?;
    stats.bytes_tx.fetch_add(tx, Ordering::Relaxed);
    stats.bytes_rx.fetch_add(rx, Ordering::Relaxed);
    Ok(())
}

fn parse_host_port(target: &str, default_port: u16) -> Result<(String, u16), String> {
    if let Some((h, p)) = target.rsplit_once(':') {
        let port = p.parse::<u16>().unwrap_or(default_port);
        Ok((h.trim_matches(|c| c == '[' || c == ']').to_string(), port))
    } else {
        Ok((target.to_string(), default_port))
    }
}

fn parse_http_url(target: &str, headers: &[String]) -> Result<(String, u16, String), String> {
    if let Some(rest) = target.strip_prefix("http://") {
        let (hp, path) = match rest.find('/') {
            Some(idx) => (&rest[..idx], &rest[idx..]),
            None => (rest, "/"),
        };
        let (h, p) = parse_host_port(hp, 80)?;
        return Ok((h, p, path.to_string()));
    }
    for h in headers {
        if let Some(val) = h.to_lowercase().strip_prefix("host:") {
            let (host, port) = parse_host_port(val.trim(), 80)?;
            return Ok((host, port, target.to_string()));
        }
    }
    Err("Không xác định được Host cho HTTP request".into())
}
