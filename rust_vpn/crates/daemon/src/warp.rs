use crate::config::WireGuardProfile;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use boringtun::x25519::{PublicKey, StaticSecret};
use chrono::Utc;
use rand::rngs::OsRng;
use serde::Deserialize;
use std::time::Duration;

#[derive(Deserialize)]
struct WarpRegResponse {
    config: WarpConfigData,
}

#[derive(Deserialize)]
struct WarpConfigData {
    client_id: Option<String>,
    interface: WarpInterface,
    peers: Vec<WarpPeer>,
}

#[derive(Deserialize)]
struct WarpInterface {
    addresses: WarpAddresses,
}

#[derive(Deserialize)]
struct WarpAddresses {
    v4: String,
    v6: Option<String>,
}

#[derive(Deserialize)]
struct WarpPeer {
    public_key: String,
    endpoint: WarpEndpoint,
}

#[derive(Deserialize)]
struct WarpEndpoint {
    v4: Option<String>,
    host: Option<String>,
}

/// Registers a free Cloudflare WARP WireGuard profile using Cloudflare's public device registration API.
pub async fn register_warp_free() -> Result<WireGuardProfile, String> {
    let secret = StaticSecret::random_from_rng(OsRng);
    let public = PublicKey::from(&secret);
    let priv_b64 = B64.encode(secret.to_bytes());
    let pub_b64 = B64.encode(public.as_bytes());
    let tos = Utc::now().format("%Y-%m-%dT%H:%M:%S.000Z").to_string();

    let payload = serde_json::json!({
        "key": pub_b64,
        "install_id": "",
        "fcm_token": "",
        "tos": tos,
        "locale": "en_US",
        "type": "Android",
        "model": "PC"
    });

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let endpoints = [
        ("https://api.cloudflareclient.com/v0a4005/reg", "a-6.30-4005"),
        ("https://api.cloudflareclient.com/v0a2158/reg", "a-6.10-2158"),
    ];

    let mut last_err = String::from("Không thể kết nối Cloudflare WARP API");

    for (url, cf_ver) in endpoints {
        let resp = client
            .post(url)
            .header("Content-Type", "application/json; charset=UTF-8")
            .header("Accept", "application/json")
            .header("User-Agent", "okhttp/3.12.1")
            .header("CF-Client-Version", cf_ver)
            .json(&payload)
            .send()
            .await;

        match resp {
            Ok(r) if r.status().is_success() => {
                let data: WarpRegResponse = r
                    .json()
                    .await
                    .map_err(|e| format!("Lỗi đọc phản hồi WARP: {e}"))?;
                let peer = data
                    .config
                    .peers
                    .first()
                    .ok_or_else(|| "WARP không trả về peer endpoint".to_string())?;

                // Prefer direct IPv4 endpoint (e.g. 162.159.192.1:2408) or host
                let raw_ep = peer
                    .endpoint
                    .v4
                    .clone()
                    .or_else(|| peer.endpoint.host.clone())
                    .unwrap_or_else(|| "162.159.192.1:2408".to_string());
                let endpoint = if raw_ep.ends_with(":0") {
                    raw_ep.replace(":0", ":2408")
                } else if !raw_ep.contains(':') {
                    format!("{raw_ep}:2408")
                } else {
                    raw_ep
                };

                let reserved = data.config.client_id.as_deref().and_then(|cid| {
                    let bytes = B64.decode(cid.trim()).ok()?;
                    if bytes.len() >= 3 {
                        Some([bytes[0], bytes[1], bytes[2]])
                    } else {
                        None
                    }
                });

                let addr_v4 = if data.config.interface.addresses.v4.contains('/') {
                    data.config.interface.addresses.v4.clone()
                } else {
                    format!("{}/32", data.config.interface.addresses.v4)
                };

                return Ok(WireGuardProfile {
                    id: "cloudflare-warp-free".to_string(),
                    name: "Cloudflare WARP (Miễn phí - Siêu tốc)".to_string(),
                    country: "CF".to_string(),
                    provider: "Cloudflare WARP".to_string(),
                    private_key: priv_b64,
                    address_v4: addr_v4,
                    address_v6: data.config.interface.addresses.v6,
                    dns: vec!["1.1.1.1".to_string(), "1.0.0.1".to_string()],
                    mtu: 1280,
                    peer_public_key: peer.public_key.clone(),
                    preshared_key: None,
                    endpoint,
                    persistent_keepalive: 25,
                    reserved,
                });
            }
            Ok(r) => {
                last_err = format!("Cloudflare WARP trả về HTTP {}", r.status());
            }
            Err(e) => {
                last_err = format!("Lỗi gọi Cloudflare WARP: {e}");
            }
        }
    }

    Err(last_err)
}
