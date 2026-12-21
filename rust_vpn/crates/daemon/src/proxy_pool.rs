use crate::config::{country_meta, ProxyNode};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpStream;
use tokio::sync::Semaphore;

#[derive(Deserialize)]
struct ProxyScrapeResp {
    proxies: Vec<ProxyScrapeItem>,
}

#[derive(Deserialize)]
struct ProxyScrapeItem {
    protocol: String,
    ip: String,
    port: u16,
    #[serde(default)]
    alive: bool,
    #[serde(default)]
    ip_data: Option<ProxyScrapeIpData>,
}

#[derive(Deserialize)]
struct ProxyScrapeIpData {
    #[serde(rename = "countryCode")]
    country_code: Option<String>,
}

#[derive(Deserialize)]
struct GeoNodeResp {
    data: Vec<GeoNodeItem>,
}

#[derive(Deserialize)]
struct GeoNodeItem {
    ip: String,
    port: String,
    country: Option<String>,
    protocols: Vec<String>,
}

#[derive(Clone)]
struct Candidate {
    protocol: String,
    host: String,
    port: u16,
    claimed_country: String,
    source: String,
}

/// 2-Stage Rust Tokio Turbo Scanner:
/// Stage 1: Blasts up to 240 parallel raw TCP handshakes with a strict 950ms cutoff to eliminate dead/slow nodes in < 1s.
/// Stage 2: Runs parallel HTTPS tunnel checks (`https://1.1.1.1/cdn-cgi/trace`) on the fastest TCP survivors,
///          verifies real exit country (`loc=`), and rejects any node slower than 2500ms.
pub async fn scan_and_verify_proxies(
    target_country: Option<String>,
    max_verify: usize,
) -> Result<Vec<ProxyNode>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("RustVPN/0.2")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    // Fetch multiple fresh proxy feeds concurrently
    let ps_url = "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&timeout=2500";
    let gn_url = "https://proxylist.geonode.com/api/proxy-list?limit=200&page=1&sort_by=speed&sort_type=asc";
    let mono_socks5 = "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt";
    let mono_http = "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt";

    let (ps_res, gn_res, ms5_res, mht_res) = tokio::join!(
        client.get(ps_url).send(),
        client.get(gn_url).send(),
        client.get(mono_socks5).send(),
        client.get(mono_http).send(),
    );

    let filter_cc = target_country
        .as_deref()
        .map(|s| s.trim().to_uppercase())
        .filter(|s| s.len() == 2);

    if let Ok(resp) = ps_res {
        if let Ok(parsed) = resp.json::<ProxyScrapeResp>().await {
            for item in parsed.proxies {
                let proto = item.protocol.to_lowercase();
                if !matches!(proto.as_str(), "http" | "https" | "socks5") {
                    continue;
                }
                let cc = item
                    .ip_data
                    .and_then(|d| d.country_code)
                    .unwrap_or_else(|| "ZZ".into())
                    .to_uppercase();
                if let Some(ref f) = filter_cc {
                    if &cc != f {
                        continue;
                    }
                }
                let key = format!("{proto}://{}:{}", item.ip, item.port);
                if seen.insert(key) {
                    candidates.push(Candidate {
                        protocol: proto,
                        host: item.ip,
                        port: item.port,
                        claimed_country: cc,
                        source: if item.alive { "proxyscrape-live".into() } else { "proxyscrape".into() },
                    });
                }
            }
        }
    }

    if let Ok(resp) = gn_res {
        if let Ok(parsed) = resp.json::<GeoNodeResp>().await {
            for item in parsed.data {
                let Ok(port) = item.port.parse::<u16>() else {
                    continue;
                };
                let proto = if item.protocols.iter().any(|p| p.eq_ignore_ascii_case("socks5")) {
                    "socks5".to_string()
                } else if item.protocols.iter().any(|p| p.eq_ignore_ascii_case("https")) {
                    "https".to_string()
                } else if item.protocols.iter().any(|p| p.eq_ignore_ascii_case("http")) {
                    "http".to_string()
                } else {
                    continue;
                };
                let cc = item.country.unwrap_or_else(|| "ZZ".into()).to_uppercase();
                if let Some(ref f) = filter_cc {
                    if &cc != f {
                        continue;
                    }
                }
                let key = format!("{proto}://{}:{port}", item.ip);
                if seen.insert(key) {
                    candidates.push(Candidate {
                        protocol: proto,
                        host: item.ip,
                        port,
                        claimed_country: cc,
                        source: "geonode".into(),
                    });
                }
            }
        }
    }

    // Add curated GitHub proxy feeds when not restricting to a single pre-tagged country
    if filter_cc.is_none() {
        for (res, proto) in [(ms5_res, "socks5"), (mht_res, "http")] {
            if let Ok(resp) = res {
                if let Ok(text) = resp.text().await {
                    for line in text.lines().take(120) {
                        let line = line.trim();
                        if let Some((h, p)) = line.rsplit_once(':') {
                            if let Ok(port) = p.parse::<u16>() {
                                let key = format!("{proto}://{h}:{port}");
                                if seen.insert(key) {
                                    candidates.push(Candidate {
                                        protocol: proto.to_string(),
                                        host: h.to_string(),
                                        port,
                                        claimed_country: "ZZ".into(),
                                        source: "monosans".into(),
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Prioritize low-latency Asian/US/EU regions & balance per-country quota so we get diverse fast countries
    candidates.sort_by_key(|c| {
        let region_pri = match c.claimed_country.as_str() {
            "SG" | "HK" | "TW" | "JP" | "KR" | "TH" | "MY" | "ID" => 0,
            "US" | "DE" | "NL" | "GB" | "FR" | "CA" | "AU" | "IN" => 1,
            "ZZ" => 2,
            _ => 3,
        };
        let proto_pri = match c.protocol.as_str() {
            "socks5" => 0,
            "https" => 1,
            _ => 2,
        };
        (region_pri, proto_pri)
    });

    // Cap per claimed country (except ZZ) to ensure wide country diversity in Stage 1
    let mut per_cc: HashMap<String, usize> = HashMap::new();
    let mut stage1_pool = Vec::with_capacity(320);
    for c in candidates {
        let cap = if c.claimed_country == "ZZ" { 80 } else { 18 };
        let entry = per_cc.entry(c.claimed_country.clone()).or_insert(0);
        if *entry < cap {
            *entry += 1;
            stage1_pool.push(c);
            if stage1_pool.len() >= 320 {
                break;
            }
        }
    }

    // =========================================================================
    // STAGE 1: Ultra-fast parallel raw TCP ping race (<= 950ms cutoff, 160 concurrent)
    // =========================================================================
    let tcp_sem = Arc::new(Semaphore::new(160));
    let mut tcp_handles = Vec::with_capacity(stage1_pool.len());

    for cand in stage1_pool {
        let permit = tcp_sem.clone().acquire_owned().await.unwrap();
        tcp_handles.push(tokio::spawn(async move {
            let _permit = permit;
            let t0 = Instant::now();
            let res = tokio::time::timeout(
                Duration::from_millis(950),
                TcpStream::connect((cand.host.as_str(), cand.port)),
            )
            .await;
            match res {
                Ok(Ok(_stream)) => Some((t0.elapsed().as_millis() as u32, cand)),
                _ => None,
            }
        }));
    }

    let mut tcp_survivors = Vec::new();
    for h in tcp_handles {
        if let Ok(Some(item)) = h.await {
            tcp_survivors.push(item);
        }
    }
    tcp_survivors.sort_by_key(|(tcp_ms, _)| *tcp_ms);

    let stage2_limit = max_verify.clamp(40, 140);
    tcp_survivors.truncate(stage2_limit);

    // =========================================================================
    // STAGE 2: Real HTTPS tunnel verification + real exit country & strict <= 2500ms cutoff
    // =========================================================================
    let verify_sem = Arc::new(Semaphore::new(64));
    let mut verify_handles = Vec::with_capacity(tcp_survivors.len());

    for (_tcp_ms, cand) in tcp_survivors {
        let permit = verify_sem.clone().acquire_owned().await.unwrap();
        let fcc = filter_cc.clone();
        verify_handles.push(tokio::spawn(async move {
            let _permit = permit;
            let node = verify_single_proxy(cand).await?;
            if let Some(ref f) = fcc {
                if &node.country != f {
                    return None;
                }
            }
            Some(node)
        }));
    }

    let mut verified = Vec::new();
    for h in verify_handles {
        if let Ok(Some(node)) = h.await {
            verified.push(node);
        }
    }

    verified.sort_by_key(|n| n.latency_ms.unwrap_or(9999));
    Ok(verified)
}

async fn verify_single_proxy(cand: Candidate) -> Option<ProxyNode> {
    let scheme = match cand.protocol.as_str() {
        "socks5" => "socks5h",
        "socks4" => "socks4",
        _ => "http",
    };
    let proxy_url = format!("{scheme}://{}:{}", cand.host, cand.port);
    let proxy = reqwest::Proxy::all(&proxy_url).ok()?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(Duration::from_millis(2500))
        .connect_timeout(Duration::from_millis(1200))
        .danger_accept_invalid_certs(true)
        .build()
        .ok()?;

    let t0 = Instant::now();
    let resp = client
        .get("https://1.1.1.1/cdn-cgi/trace")
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.text().await.ok()?;
    let rtt = t0.elapsed().as_millis() as u32;
    if rtt > 2500 {
        return None;
    }

    let mut exit_ip = None;
    let mut real_loc = None;
    for line in body.lines() {
        if let Some(v) = line.strip_prefix("ip=") {
            exit_ip = Some(v.trim().to_string());
        } else if let Some(v) = line.strip_prefix("loc=") {
            real_loc = Some(v.trim().to_uppercase());
        }
    }

    let cc = real_loc
        .filter(|s| s.len() == 2 && s != "XX")
        .unwrap_or(cand.claimed_country);
    let (cname, flag) = country_meta(&cc);

    Some(ProxyNode {
        id: format!("{}://{}:{}", cand.protocol, cand.host, cand.port),
        protocol: cand.protocol,
        host: cand.host,
        port: cand.port,
        country: cc,
        country_name: cname.to_string(),
        flag: flag.to_string(),
        latency_ms: Some(rtt),
        alive: true,
        exit_ip,
        username: None,
        password: None,
        source: cand.source,
    })
}
