mod downloader;
mod models;
mod util;

use crate::downloader::{execute_download_task, run_fetch_page_api, run_probe_api};
use crate::models::{
    AppState, DownloadRequest, FetchPageRequest, ProbeRequest, TaskHandle, TaskStatus,
};
use crate::util::{default_download_dir, find_binary, reveal_in_explorer, unix_secs};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::RwLock;

const DEFAULT_ADDR: &str = "127.0.0.1:47821";
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;

#[tokio::main]
async fn main() {
    let addr = std::env::var("STREAMVAULT_ADDR").unwrap_or_else(|_| DEFAULT_ADDR.to_string());
    let download_dir = default_download_dir();
    let _ = std::fs::create_dir_all(&download_dir);

    let ffmpeg_path = find_binary("ffmpeg");
    let ytdlp_path = find_binary("yt-dlp");

    let client = reqwest::Client::builder()
        .pool_max_idle_per_host(16)
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .expect("Failed to initialize HTTP client");

    let state = Arc::new(AppState {
        client,
        download_dir: download_dir.clone(),
        ffmpeg_path: ffmpeg_path.clone(),
        ytdlp_path: ytdlp_path.clone(),
        tasks: RwLock::new(HashMap::new()),
        task_counter: AtomicU64::new(1),
    });

    let listener = TcpListener::bind(&addr)
        .await
        .unwrap_or_else(|e| panic!("Không thể mở cổng {}: {}", addr, e));

    println!("============================================================");
    println!("  StreamVault Rust Turbo Engine v1.0.0");
    println!("  Listening : http://{}", addr);
    println!("  Save dir  : {}", download_dir.display());
    println!(
        "  FFmpeg    : {}",
        ffmpeg_path
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "Không tìm thấy (chưa thể ghép DASH)".to_string())
    );
    println!(
        "  yt-dlp    : {}",
        ytdlp_path
            .as_ref()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "Chưa cài (tùy chọn cho YouTube cipher)".to_string())
    );
    println!("============================================================");

    loop {
        match listener.accept().await {
            Ok((stream, _peer)) => {
                let state = Arc::clone(&state);
                tokio::spawn(async move {
                    if let Err(err) = handle_connection(stream, state).await {
                        eprintln!("[warn] connection error: {}", err);
                    }
                });
            }
            Err(err) => {
                eprintln!("[error] accept failed: {}", err);
            }
        }
    }
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

async fn read_http_request(stream: &mut TcpStream) -> Result<Option<HttpRequest>, String> {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 4096];
    let header_end;

    loop {
        let n = stream
            .read(&mut temp)
            .await
            .map_err(|e| format!("read error: {}", e))?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(None);
            }
            return Err("unexpected EOF while reading headers".to_string());
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = find_header_end(&buf) {
            header_end = pos;
            break;
        }
        if buf.len() > 64 * 1024 {
            return Err("headers too large".to_string());
        }
    }

    let head_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = head_str.lines();
    let req_line = lines.next().ok_or("empty request line")?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().ok_or("missing method")?.to_string();
    let raw_target = parts.next().ok_or("missing path")?;
    let path = raw_target
        .split('?')
        .next()
        .unwrap_or(raw_target)
        .to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);

    if content_length > MAX_BODY_BYTES {
        return Err("request body too large".to_string());
    }

    let body_start = header_end + 4;
    let mut body = Vec::with_capacity(content_length);
    if buf.len() > body_start {
        body.extend_from_slice(&buf[body_start..]);
    }

    while body.len() < content_length {
        let n = stream
            .read(&mut temp)
            .await
            .map_err(|e| format!("body read error: {}", e))?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&temp[..n]);
    }
    body.truncate(content_length);

    Ok(Some(HttpRequest {
        method,
        path,
        headers,
        body,
    }))
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn allowed_cors_origin(origin: Option<&str>) -> Option<String> {
    let origin = origin?.trim();
    if origin.starts_with("chrome-extension://")
        || origin.starts_with("moz-extension://")
        || origin.starts_with("http://127.0.0.1")
        || origin.starts_with("http://localhost")
    {
        Some(origin.to_string())
    } else {
        None
    }
}

async fn write_json(
    stream: &mut TcpStream,
    status_code: u16,
    reason: &str,
    cors_origin: Option<&str>,
    payload: &serde_json::Value,
) -> Result<(), String> {
    let body = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    let mut resp = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n",
        status_code,
        reason,
        body.len()
    );
    if let Some(origin) = cors_origin {
        resp.push_str(&format!(
            "Access-Control-Allow-Origin: {}\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nVary: Origin\r\n",
            origin
        ));
    }
    resp.push_str("\r\n");

    stream
        .write_all(resp.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.write_all(&body).await.map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())
}

async fn write_preflight(stream: &mut TcpStream, cors_origin: Option<&str>) -> Result<(), String> {
    let mut resp =
        String::from("HTTP/1.1 204 No Content\r\nConnection: close\r\nContent-Length: 0\r\n");
    if let Some(origin) = cors_origin {
        resp.push_str(&format!(
            "Access-Control-Allow-Origin: {}\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Max-Age: 600\r\nVary: Origin\r\n",
            origin
        ));
    }
    resp.push_str("\r\n");
    stream
        .write_all(resp.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    stream.flush().await.map_err(|e| e.to_string())
}

async fn handle_connection(mut stream: TcpStream, state: Arc<AppState>) -> Result<(), String> {
    let Some(req) = read_http_request(&mut stream).await? else {
        return Ok(());
    };

    let origin_hdr = req.headers.get("origin").map(String::as_str);
    let cors = allowed_cors_origin(origin_hdr);

    if req.method == "OPTIONS" {
        return write_preflight(&mut stream, cors.as_deref()).await;
    }

    // Reject browser requests from arbitrary external websites
    if origin_hdr.is_some() && cors.is_none() {
        return write_json(
            &mut stream,
            403,
            "Forbidden",
            None,
            &serde_json::json!({ "ok": false, "error": "Origin không được phép" }),
        )
        .await;
    }

    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/health") => {
            let active_count = {
                let tasks = state.tasks.read().await;
                let mut count = 0usize;
                for t in tasks.values() {
                    let st = t.status.read().await;
                    if matches!(*st, TaskStatus::Queued | TaskStatus::Downloading | TaskStatus::Muxing)
                    {
                        count += 1;
                    }
                }
                count
            };
            write_json(
                &mut stream,
                200,
                "OK",
                cors.as_deref(),
                &serde_json::json!({
                    "ok": true,
                    "version": "1.0.0",
                    "engine": "rust-tokio",
                    "ffmpeg": state.ffmpeg_path.is_some(),
                    "ytdlp": state.ytdlp_path.is_some(),
                    "download_dir": state.download_dir.to_string_lossy(),
                    "active_tasks": active_count
                }),
            )
            .await
        }

        ("GET", "/api/tasks") => {
            let handles: Vec<Arc<TaskHandle>> = {
                let map = state.tasks.read().await;
                map.values().cloned().collect()
            };
            let mut snapshots = Vec::with_capacity(handles.len());
            for h in handles {
                snapshots.push(h.snapshot().await);
            }
            snapshots.sort_by(|a, b| b.created_at.cmp(&a.created_at).then(b.id.cmp(&a.id)));
            write_json(
                &mut stream,
                200,
                "OK",
                cors.as_deref(),
                &serde_json::json!({ "ok": true, "tasks": snapshots }),
            )
            .await
        }

        ("POST", "/api/download") => {
            let parsed: Result<DownloadRequest, _> = serde_json::from_slice(&req.body);
            match parsed {
                Ok(dl_req) => {
                    let seq = state.task_counter.fetch_add(1, Ordering::Relaxed);
                    let id = format!("dl_{}_{}", unix_secs(), seq);
                    let handle = Arc::new(TaskHandle::new(id.clone(), &dl_req, unix_secs()));
                    state
                        .tasks
                        .write()
                        .await
                        .insert(id.clone(), Arc::clone(&handle));

                    let st_clone = Arc::clone(&state);
                    let h_clone = Arc::clone(&handle);
                    tokio::spawn(async move {
                        execute_download_task(st_clone, h_clone, dl_req).await;
                    });

                    write_json(
                        &mut stream,
                        200,
                        "OK",
                        cors.as_deref(),
                        &serde_json::json!({ "ok": true, "id": id, "status": "queued" }),
                    )
                    .await
                }
                Err(e) => {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        cors.as_deref(),
                        &serde_json::json!({ "ok": false, "error": format!("Dữ liệu không hợp lệ: {}", e) }),
                    )
                    .await
                }
            }
        }

        ("POST", "/api/fetch-page") => {
            let parsed: Result<FetchPageRequest, _> = serde_json::from_slice(&req.body);
            match parsed {
                Ok(fetch_req) => match run_fetch_page_api(Arc::clone(&state), fetch_req).await {
                    Ok(data) => {
                        write_json(
                            &mut stream,
                            200,
                            "OK",
                            cors.as_deref(),
                            &serde_json::json!({ "ok": true, "data": data }),
                        )
                        .await
                    }
                    Err(e) => {
                        write_json(
                            &mut stream,
                            400,
                            "Bad Request",
                            cors.as_deref(),
                            &serde_json::json!({ "ok": false, "error": e }),
                        )
                        .await
                    }
                },
                Err(e) => {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        cors.as_deref(),
                        &serde_json::json!({ "ok": false, "error": format!("JSON lỗi: {}", e) }),
                    )
                    .await
                }
            }
        }

        ("POST", "/api/probe") => {
            let parsed: Result<ProbeRequest, _> = serde_json::from_slice(&req.body);
            match parsed {
                Ok(probe_req) => match run_probe_api(Arc::clone(&state), probe_req).await {
                    Ok(data) => {
                        write_json(
                            &mut stream,
                            200,
                            "OK",
                            cors.as_deref(),
                            &serde_json::json!({ "ok": true, "data": data }),
                        )
                        .await
                    }
                    Err(e) => {
                        write_json(
                            &mut stream,
                            400,
                            "Bad Request",
                            cors.as_deref(),
                            &serde_json::json!({ "ok": false, "error": e }),
                        )
                        .await
                    }
                },
                Err(e) => {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        cors.as_deref(),
                        &serde_json::json!({ "ok": false, "error": format!("JSON lỗi: {}", e) }),
                    )
                    .await
                }
            }
        }

        ("POST", "/api/tasks/clear") => {
            let mut tasks = state.tasks.write().await;
            let mut to_remove = Vec::new();
            for (k, v) in tasks.iter() {
                let st = v.status.read().await;
                if matches!(*st, TaskStatus::Done | TaskStatus::Error | TaskStatus::Cancelled) {
                    to_remove.push(k.clone());
                }
            }
            for k in to_remove {
                tasks.remove(&k);
            }
            write_json(
                &mut stream,
                200,
                "OK",
                cors.as_deref(),
                &serde_json::json!({ "ok": true }),
            )
            .await
        }

        ("POST", path) if path.starts_with("/api/tasks/") && path.ends_with("/cancel") => {
            let id = path
                .trim_start_matches("/api/tasks/")
                .trim_end_matches("/cancel");
            let task_opt = state.tasks.read().await.get(id).cloned();
            if let Some(task) = task_opt {
                task.cancel();
                write_json(
                    &mut stream,
                    200,
                    "OK",
                    cors.as_deref(),
                    &serde_json::json!({ "ok": true }),
                )
                .await
            } else {
                write_json(
                    &mut stream,
                    404,
                    "Not Found",
                    cors.as_deref(),
                    &serde_json::json!({ "ok": false, "error": "Không tìm thấy tác vụ" }),
                )
                .await
            }
        }

        ("POST", path) if path.starts_with("/api/tasks/") && path.ends_with("/open") => {
            let id = path
                .trim_start_matches("/api/tasks/")
                .trim_end_matches("/open");
            let task_opt = state.tasks.read().await.get(id).cloned();
            if let Some(task) = task_opt {
                let out = task.output_path.read().await.clone();
                if let Some(p) = out {
                    match reveal_in_explorer(&PathBuf::from(p)) {
                        Ok(()) => {
                            write_json(
                                &mut stream,
                                200,
                                "OK",
                                cors.as_deref(),
                                &serde_json::json!({ "ok": true }),
                            )
                            .await
                        }
                        Err(e) => {
                            write_json(
                                &mut stream,
                                400,
                                "Bad Request",
                                cors.as_deref(),
                                &serde_json::json!({ "ok": false, "error": e }),
                            )
                            .await
                        }
                    }
                } else {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        cors.as_deref(),
                        &serde_json::json!({ "ok": false, "error": "Tệp chưa tải xong" }),
                    )
                    .await
                }
            } else {
                write_json(
                    &mut stream,
                    404,
                    "Not Found",
                    cors.as_deref(),
                    &serde_json::json!({ "ok": false, "error": "Không tìm thấy tác vụ" }),
                )
                .await
            }
        }

        _ => {
            write_json(
                &mut stream,
                404,
                "Not Found",
                cors.as_deref(),
                &serde_json::json!({ "ok": false, "error": "Endpoint không tồn tại" }),
            )
            .await
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::util::{sanitize_ext, sanitize_filename, validate_http_url};

    #[test]
    fn test_sanitize_filename() {
        assert_eq!(sanitize_filename("  Video: Test/1? *HD*  ", 100), "Video Test 1 HD");
        assert_eq!(sanitize_filename("...", 100), "streamvault_video");
    }

    #[test]
    fn test_sanitize_ext() {
        assert_eq!(sanitize_ext(".MP4"), "mp4");
        assert_eq!(sanitize_ext("webm"), "webm");
        assert_eq!(sanitize_ext("exe"), "mp4");
    }

    #[test]
    fn test_validate_http_url() {
        assert!(validate_http_url("https://example.com/v.mp4").is_ok());
        assert!(validate_http_url("file:///C:/Windows/win.ini").is_err());
    }

    #[test]
    fn test_cors_allowlist() {
        assert!(allowed_cors_origin(Some("chrome-extension://abcdef")).is_some());
        assert!(allowed_cors_origin(Some("http://127.0.0.1:47821")).is_some());
        assert!(allowed_cors_origin(Some("https://evil.example.com")).is_none());
    }
}
