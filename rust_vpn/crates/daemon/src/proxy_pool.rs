use crate::config::{country_meta, ProxyNode};
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};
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

/// Fetches candidate multi-country proxies from public feeds and verifies them in parallel
/// by routing a real request to Cloudflare `/cdn-cgi/trace` to measure true RTT & exit country!
pub async fn scan_and_verify_proxies(
    target_country: Option<String>,
    max_verify: usize,
) -> Result<Vec<ProxyNode>, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("RustVPN/0.1")
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let mut candidates = Vec::new();
    let mut seen = HashSet::new();

    // 1. Fetch ProxyScrape v4 JSON + GeoNode in parallel
    let ps_url = "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&timeout=4000";
    let gn_url = "https://proxylist.geonode.com/api/proxy-list?limit=150&page=1&sort_by=lastChecked&sort_type=desc";

    let (ps_res, gn_res) = tokio::join!(client.get(ps_url).send(), client.get(gn_url).send());

    if let Ok(resp) = ps_res {
        if let Ok(parsed) = resp.json::<ProxyScrapeResp>().await {
            for item in parsed.proxies {
                let proto = item.protocol.to_lowercase();
                if !matches!(proto.as_str(), "http" | "https" | "socks5" | "socks4") {
                    continue;
                }
                let cc = item
                    .ip_data
                    .and_then(|d| d.country_code)
                    .unwrap_or_else(|| "ZZ".into())
                    .to_uppercase();
                if let Some(ref filter) = target_country {
                    if !filter.is_empty() && cc != filter.to_uppercase() {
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
                if let Some(ref filter) = target_country {
                    if !filter.is_empty() && cc != filter.to_uppercase() {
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

    // Prioritize diverse countries + socks5/https first so user gets multi-country variety fast
    candidates.sort_by_key(|c| {
        let proto_pri = match c.protocol.as_str() {
            "socks5" => 0,
            "https" => 1,
            "http" => 2,
            _ => 3,
        };
        let popular_pri = match c.claimed_country.as_str() {
            "US" | "JP" | "SG" | "DE" | "GB" | "NL" | "FR" | "KR" | "CA" | "HK" | "TW" => 0,
            _ => 1,
        };
        (popular_pri, proto_pri)
    });

    let limit = max_verify.clamp(20, 220);
    candidates.truncate(limit);

    // Parallel verification with bounded concurrency (48 simultaneous checks)
    let sem = Arc::new(Semaphore::new(48));
    let mut handles = Vec::with_capacity(candidates.len());

    for cand in candidates {
        let permit = sem.clone().acquire_owned().await.unwrap();
        handles.push(tokio::spawn(async move {
            let _permit = permit;
            verify_single_proxy(cand).await
        }));
    }

    let mut verified = Vec::new();
    for h in handles {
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
        .timeout(Duration::from_millis(3800))
        .connect_timeout(Duration::from_millis(2500))
        .danger_accept_invalid_certs(true)
        .build()
        .ok()?;

    let t0 = Instant::now();
    // Use HTTPS to verify the proxy truly supports CONNECT / TLS tunneling (required for modern web!)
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
