use crate::config::{country_meta, parse_wireguard_conf, PersistentConfig, ProxyNode, WireGuardProfile};
use crate::local_proxy::{ActiveRoute, TrafficStats};
use crate::proxy_pool;
use crate::warp;
use crate::wireguard::WireGuardTunnel;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;
use tower_http::cors::{Any, CorsLayer};

pub const API_PORT: u16 = 17890;
pub const PROXY_PORT: u16 = 17891;

pub struct AppState {
    pub started_at: Instant,
    pub config: RwLock<PersistentConfig>,
    pub route: Arc<RwLock<ActiveRoute>>,
    pub active_meta: RwLock<Option<ActiveConnectionInfo>>,
    pub scanned_nodes: RwLock<Vec<ProxyNode>>,
    pub stats: Arc<TrafficStats>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveConnectionInfo {
    pub kind: String, // "warp" | "wireguard" | "proxy"
    pub id: String,
    pub label: String,
    pub country: String,
    pub flag: String,
    pub endpoint: String,
    pub connected_since_secs: u64,
}

#[derive(Serialize)]
struct ApiOk<T: Serialize> {
    ok: bool,
    data: T,
}

#[derive(Serialize)]
struct ApiErr {
    ok: bool,
    error: String,
}

fn ok<T: Serialize>(data: T) -> (StatusCode, Json<ApiOk<T>>) {
    (StatusCode::OK, Json(ApiOk { ok: true, data }))
}

fn err(code: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<ApiErr>) {
    (
        code,
        Json(ApiErr {
            ok: false,
            error: msg.into(),
        }),
    )
}

pub fn router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/health", get(get_health))
        .route("/ip", get(get_exit_ip))
        .route("/warp/register", post(post_warp_register))
        .route("/warp/connect", post(post_warp_connect))
        .route("/profiles", get(get_profiles))
        .route("/profiles/wireguard", post(post_add_wireguard))
        .route("/profiles/wireguard/{id}", delete(delete_wireguard))
        .route("/profiles/proxy", post(post_add_proxy))
        .route("/profiles/proxy/{id}", delete(delete_proxy))
        .route("/scan", post(post_scan_proxies))
        .route("/nodes", get(get_nodes))
        .route("/connect", post(post_connect))
        .route("/disconnect", post(post_disconnect))
        .layer(cors)
        .with_state(state)
}

#[derive(Serialize)]
struct HealthResp {
    version: &'static str,
    uptime_secs: u64,
    proxy_host: &'static str,
    proxy_port: u16,
    connected: bool,
    active: Option<ActiveConnectionInfo>,
    wg_handshake_ready: bool,
    bytes_tx: u64,
    bytes_rx: u64,
    active_conns: u64,
    has_warp_profile: bool,
    scanned_count: usize,
}

async fn get_health(State(st): State<Arc<AppState>>) -> impl axum::response::IntoResponse {
    let route = st.route.read().await;
    let (connected, wg_ready) = match &*route {
        ActiveRoute::Direct => (false, false),
        ActiveRoute::WireGuard(wg) => (true, wg.is_handshake_ready()),
        ActiveRoute::UpstreamPool(_) => (true, false),
    };
    let active = st.active_meta.read().await.clone();
    let cfg = st.config.read().await;
    let scanned_count = st.scanned_nodes.read().await.len();

    ok(HealthResp {
        version: env!("CARGO_PKG_VERSION"),
        uptime_secs: st.started_at.elapsed().as_secs(),
        proxy_host: "127.0.0.1",
        proxy_port: PROXY_PORT,
        connected,
        active,
        wg_handshake_ready: wg_ready,
        bytes_tx: st.stats.bytes_tx.load(Ordering::Relaxed),
        bytes_rx: st.stats.bytes_rx.load(Ordering::Relaxed),
        active_conns: st.stats.active_conns.load(Ordering::Relaxed),
        has_warp_profile: cfg.warp_profile.is_some(),
        scanned_count,
    })
}

#[derive(Serialize)]
struct ExitIpResp {
    ip: String,
    country: String,
    country_name: String,
    flag: String,
    warp: String,
    colo: String,
    latency_ms: u32,
    via_proxy: bool,
}

async fn get_exit_ip(State(st): State<Arc<AppState>>) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let via_proxy = !matches!(*st.route.read().await, ActiveRoute::Direct);
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(9));
    if via_proxy {
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{PROXY_PORT}"))
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        builder = builder.proxy(proxy);
    }
    let client = builder
        .build()
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let t0 = Instant::now();
    let resp = client
        .get("https://1.1.1.1/cdn-cgi/trace")
        .send()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, format!("Không kiểm tra được IP đầu ra: {e}")))?;
    let body = resp
        .text()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e.to_string()))?;
    let latency_ms = t0.elapsed().as_millis() as u32;

    let mut ip = String::new();
    let mut country = String::from("ZZ");
    let mut warp_state = String::from("off");
    let mut colo = String::new();
    for line in body.lines() {
        if let Some(v) = line.strip_prefix("ip=") {
            ip = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("loc=") {
            country = v.trim().to_uppercase();
        } else if let Some(v) = line.strip_prefix("warp=") {
            warp_state = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("colo=") {
            colo = v.trim().to_string();
        }
    }
    let (cname, flag) = country_meta(&country);
    Ok(ok(ExitIpResp {
        ip,
        country,
        country_name: cname.to_string(),
        flag: flag.to_string(),
        warp: warp_state,
        colo,
        latency_ms,
        via_proxy,
    }))
}

async fn post_warp_register(
    State(st): State<Arc<AppState>>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let profile = warp::register_warp_free()
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
    {
        let mut cfg = st.config.write().await;
        cfg.warp_profile = Some(profile.clone());
        let _ = cfg.save();
    }
    Ok(ok(profile))
}

async fn post_warp_connect(
    State(st): State<Arc<AppState>>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let profile = {
        let existing = st.config.read().await.warp_profile.clone();
        match existing {
            Some(p) => p,
            None => {
                let p = warp::register_warp_free()
                    .await
                    .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
                let mut cfg = st.config.write().await;
                cfg.warp_profile = Some(p.clone());
                let _ = cfg.save();
                p
            }
        }
    };

    activate_wireguard(&st, profile, "warp")
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))
        .map(ok)
}

#[derive(Serialize)]
struct ProfilesResp {
    warp_profile: Option<WireGuardProfile>,
    wireguard_profiles: Vec<WireGuardProfile>,
    custom_proxies: Vec<ProxyNode>,
}

async fn get_profiles(State(st): State<Arc<AppState>>) -> impl axum::response::IntoResponse {
    let cfg = st.config.read().await;
    ok(ProfilesResp {
        warp_profile: cfg.warp_profile.clone(),
        wireguard_profiles: cfg.wireguard_profiles.clone(),
        custom_proxies: cfg.custom_proxies.clone(),
    })
}

#[derive(Deserialize)]
struct AddWgReq {
    conf_text: String,
    name: Option<String>,
    country: Option<String>,
}

async fn post_add_wireguard(
    State(st): State<Arc<AppState>>,
    Json(req): Json<AddWgReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let mut profile = parse_wireguard_conf(&req.conf_text, req.name.as_deref())
        .map_err(|e| err(StatusCode::BAD_REQUEST, e))?;
    if let Some(cc) = req.country {
        if cc.trim().len() == 2 {
            profile.country = cc.trim().to_uppercase();
        }
    }
    {
        let mut cfg = st.config.write().await;
        cfg.wireguard_profiles.push(profile.clone());
        let _ = cfg.save();
    }
    Ok(ok(profile))
}

async fn delete_wireguard(
    State(st): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl axum::response::IntoResponse {
    let mut cfg = st.config.write().await;
    cfg.wireguard_profiles.retain(|p| p.id != id);
    let _ = cfg.save();
    ok(serde_json::json!({ "deleted": id }))
}

#[derive(Deserialize)]
struct AddProxyReq {
    protocol: String,
    host: String,
    port: u16,
    country: Option<String>,
    username: Option<String>,
    password: Option<String>,
}

async fn post_add_proxy(
    State(st): State<Arc<AppState>>,
    Json(req): Json<AddProxyReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let proto = req.protocol.trim().to_lowercase();
    if !matches!(proto.as_str(), "http" | "https" | "socks5") {
        return Err(err(StatusCode::BAD_REQUEST, "Protocol phải là http, https hoặc socks5"));
    }
    let cc = req
        .country
        .unwrap_or_else(|| "ZZ".into())
        .trim()
        .to_uppercase();
    let (cname, flag) = country_meta(&cc);
    let node = ProxyNode {
        id: format!("custom-{}", uuid::Uuid::new_v4().simple()),
        protocol: proto,
        host: req.host.trim().to_string(),
        port: req.port,
        country: cc,
        country_name: cname.to_string(),
        flag: flag.to_string(),
        latency_ms: None,
        alive: true,
        exit_ip: None,
        username: req.username.filter(|s| !s.is_empty()),
        password: req.password.filter(|s| !s.is_empty()),
        source: "custom".into(),
    };
    {
        let mut cfg = st.config.write().await;
        cfg.custom_proxies.push(node.clone());
        let _ = cfg.save();
    }
    Ok(ok(node))
}

async fn delete_proxy(
    State(st): State<Arc<AppState>>,
    Path(id): Path<String>,
) -> impl axum::response::IntoResponse {
    let mut cfg = st.config.write().await;
    cfg.custom_proxies.retain(|p| p.id != id);
    let _ = cfg.save();
    ok(serde_json::json!({ "deleted": id }))
}

#[derive(Deserialize)]
struct ScanQuery {
    country: Option<String>,
    limit: Option<usize>,
}

async fn post_scan_proxies(
    State(st): State<Arc<AppState>>,
    Query(q): Query<ScanQuery>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    let nodes = proxy_pool::scan_and_verify_proxies(q.country, q.limit.unwrap_or(120))
        .await
        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
    {
        let mut cache = st.scanned_nodes.write().await;
        *cache = nodes.clone();
    }
    Ok(ok(nodes))
}

async fn get_nodes(State(st): State<Arc<AppState>>) -> impl axum::response::IntoResponse {
    let nodes = st.scanned_nodes.read().await.clone();
    ok(nodes)
}

#[derive(Deserialize)]
struct ConnectReq {
    kind: String, // "warp" | "wireguard" | "proxy" | "node"
    id: Option<String>,
    node: Option<ProxyNode>,
    #[serde(default)]
    fallbacks: Vec<ProxyNode>,
}

async fn post_connect(
    State(st): State<Arc<AppState>>,
    Json(req): Json<ConnectReq>,
) -> Result<impl axum::response::IntoResponse, (StatusCode, Json<ApiErr>)> {
    match req.kind.as_str() {
        "warp" => {
            let existing = st.config.read().await.warp_profile.clone();
            let profile = match existing {
                Some(p) => p,
                None => {
                    let p = warp::register_warp_free()
                        .await
                        .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
                    let mut cfg = st.config.write().await;
                    cfg.warp_profile = Some(p.clone());
                    let _ = cfg.save();
                    p
                }
            };
            let info = activate_wireguard(&st, profile, "warp")
                .await
                .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
            Ok(ok(info))
        }
        "wireguard" => {
            let id = req
                .id
                .ok_or_else(|| err(StatusCode::BAD_REQUEST, "Thiếu WireGuard profile id"))?;
            let profile = st
                .config
                .read()
                .await
                .wireguard_profiles
                .iter()
                .find(|p| p.id == id)
                .cloned()
                .ok_or_else(|| err(StatusCode::NOT_FOUND, "Không tìm thấy profile WireGuard"))?;
            let info = activate_wireguard(&st, profile, "wireguard")
                .await
                .map_err(|e| err(StatusCode::BAD_GATEWAY, e))?;
            Ok(ok(info))
        }
        "proxy" | "node" => {
            let node = if let Some(n) = req.node {
                n
            } else {
                let id = req
                    .id
                    .ok_or_else(|| err(StatusCode::BAD_REQUEST, "Thiếu proxy node id"))?;
                let from_custom = st
                    .config
                    .read()
                    .await
                    .custom_proxies
                    .iter()
                    .find(|p| p.id == id)
                    .cloned();
                match from_custom {
                    Some(n) => n,
                    None => st
                        .scanned_nodes
                        .read()
                        .await
                        .iter()
                        .find(|p| p.id == id)
                        .cloned()
                        .ok_or_else(|| err(StatusCode::NOT_FOUND, "Không tìm thấy proxy node"))?,
                }
            };
            let mut pool = vec![node.clone()];
            for fb in req.fallbacks {
                if fb.id != node.id && pool.len() < 4 {
                    pool.push(fb);
                }
            }
            // Also supplement from scanned cache of same country for instant failover
            if pool.len() < 4 {
                let scanned = st.scanned_nodes.read().await;
                for cand in scanned.iter().filter(|n| n.country == node.country && n.id != node.id) {
                    if !pool.iter().any(|x| x.id == cand.id) {
                        pool.push(cand.clone());
                        if pool.len() >= 4 {
                            break;
                        }
                    }
                }
            }
            let info = activate_proxy_pool(&st, pool).await;
            Ok(ok(info))
        }
        _ => Err(err(StatusCode::BAD_REQUEST, "Loại kết nối không hợp lệ")),
    }
}

async fn post_disconnect(State(st): State<Arc<AppState>>) -> impl axum::response::IntoResponse {
    stop_current_route(&st).await;
    ok(serde_json::json!({ "connected": false }))
}

async fn stop_current_route(st: &AppState) {
    let prev = {
        let mut guard = st.route.write().await;
        std::mem::replace(&mut *guard, ActiveRoute::Direct)
    };
    if let ActiveRoute::WireGuard(wg) = prev {
        wg.shutdown().await;
    }
    *st.active_meta.write().await = None;
}

async fn activate_wireguard(
    st: &AppState,
    profile: WireGuardProfile,
    kind: &str,
) -> Result<ActiveConnectionInfo, String> {
    stop_current_route(st).await;
    let (_, flag) = country_meta(&profile.country);
    let info = ActiveConnectionInfo {
        kind: kind.to_string(),
        id: profile.id.clone(),
        label: profile.name.clone(),
        country: profile.country.clone(),
        flag: flag.to_string(),
        endpoint: profile.endpoint.clone(),
        connected_since_secs: st.started_at.elapsed().as_secs(),
    };
    let tunnel = WireGuardTunnel::start(profile).await?;
    *st.route.write().await = ActiveRoute::WireGuard(tunnel);
    *st.active_meta.write().await = Some(info.clone());
    Ok(info)
}

async fn activate_proxy_pool(st: &AppState, pool: Vec<ProxyNode>) -> ActiveConnectionInfo {
    stop_current_route(st).await;
    let node = &pool[0];
    let (cname, flag) = country_meta(&node.country);
    let backup_note = if pool.len() > 1 {
        format!(" · +{} dự phòng", pool.len() - 1)
    } else {
        String::new()
    };
    let info = ActiveConnectionInfo {
        kind: "proxy".to_string(),
        id: node.id.clone(),
        label: format!("{} ({}{})", cname, node.protocol.to_uppercase(), backup_note),
        country: node.country.clone(),
        flag: if node.flag.is_empty() { flag.to_string() } else { node.flag.clone() },
        endpoint: format!("{}:{}", node.host, node.port),
        connected_since_secs: st.started_at.elapsed().as_secs(),
    };
    *st.route.write().await = ActiveRoute::UpstreamPool(pool);
    *st.active_meta.write().await = Some(info.clone());
    info
}
