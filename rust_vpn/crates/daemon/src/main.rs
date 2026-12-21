mod api;
mod config;
mod local_proxy;
mod proxy_pool;
mod warp;
mod wireguard;

use api::{AppState, API_PORT, PROXY_PORT};
use config::PersistentConfig;
use local_proxy::{ActiveRoute, TrafficStats};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::RwLock;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "rust_vpn_daemon=info".into()),
        )
        .init();

    let cfg = PersistentConfig::load();
    let route = Arc::new(RwLock::new(ActiveRoute::Direct));
    let stats = Arc::new(TrafficStats::new());

    if let Err(e) = local_proxy::start_local_proxy(PROXY_PORT, route.clone(), stats.clone()).await {
        tracing::error!("Fatal proxy startup error: {e}");
        std::process::exit(1);
    }

    let state = Arc::new(AppState {
        started_at: Instant::now(),
        config: RwLock::new(cfg),
        route,
        active_meta: RwLock::new(None),
        scanned_nodes: RwLock::new(Vec::new()),
        stats,
    });

    let app = api::router(state);
    let addr = format!("127.0.0.1:{API_PORT}");
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            tracing::error!("Không bind được API tại {addr}: {e}");
            std::process::exit(1);
        }
    };

    tracing::info!("==================================================");
    tracing::info!("  RustVPN Daemon v{} ready!", env!("CARGO_PKG_VERSION"));
    tracing::info!("  Control API : http://127.0.0.1:{API_PORT}");
    tracing::info!("  Local Proxy : 127.0.0.1:{PROXY_PORT} (HTTP/SOCKS5)");
    tracing::info!("  Zero Admin  : Userspace WireGuard + WARP + Scanner");
    tracing::info!("==================================================");

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
            tracing::info!("RustVPN Daemon shutting down cleanly...");
        })
        .await
        .expect("API server error");
}
