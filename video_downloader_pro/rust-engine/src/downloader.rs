use crate::models::{
    AppState, DownloadRequest, FetchPageRequest, ProbeRequest, TaskHandle, TaskStatus,
};
use crate::util::{sanitize_ext, sanitize_filename, unique_output_path, validate_http_url};
use futures_util::StreamExt;
use reqwest::header::{HeaderMap, HeaderValue, COOKIE, RANGE, REFERER, USER_AGENT};
use std::fs::OpenOptions;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

const DEFAULT_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MIN_PARALLEL_BYTES: u64 = 2 * 1024 * 1024; // 2 MB

#[derive(Debug, Clone)]
pub struct ProbeMeta {
    pub total_bytes: Option<u64>,
    pub accepts_ranges: bool,
    pub content_type: Option<String>,
}

fn build_headers(referer: Option<&str>, user_agent: Option<&str>, cookie: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    let ua = user_agent
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(DEFAULT_UA);
    if let Ok(v) = HeaderValue::from_str(ua) {
        headers.insert(USER_AGENT, v);
    }
    if let Some(ref_val) = referer.filter(|s| !s.trim().is_empty()) {
        if let Ok(v) = HeaderValue::from_str(ref_val) {
            headers.insert(REFERER, v);
        }
    }
    if let Some(ck) = cookie.filter(|s| !s.trim().is_empty()) {
        if let Ok(v) = HeaderValue::from_str(ck) {
            headers.insert(COOKIE, v);
        }
    }
    headers
}

pub async fn probe_url(
    client: &reqwest::Client,
    url: &str,
    headers: &HeaderMap,
) -> Result<ProbeMeta, String> {
    validate_http_url(url)?;

    let mut range_headers = headers.clone();
    range_headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));

    let resp = client
        .get(url)
        .headers(range_headers)
        .send()
        .await
        .map_err(|e| format!("Không thể kết nối tới nguồn video: {}", e))?;

    let status = resp.status();
    if status.as_u16() == 403 || status.as_u16() == 401 {
        return Err(format!(
            "Nguồn video từ chối truy cập ({}). Hãy quét lại trên tab đang mở hoặc đăng nhập trước.",
            status.as_u16()
        ));
    }

    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    if status.as_u16() == 206 {
        let total = resp
            .headers()
            .get(reqwest::header::CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(|cr| cr.rsplit('/').next())
            .and_then(|num| num.parse::<u64>().ok());
        return Ok(ProbeMeta {
            total_bytes: total,
            accepts_ranges: total.is_some(),
            content_type,
        });
    }

    if status.is_success() {
        let total = resp.content_length();
        let accepts = resp
            .headers()
            .get(reqwest::header::ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.eq_ignore_ascii_case("bytes"))
            .unwrap_or(false);
        return Ok(ProbeMeta {
            total_bytes: total,
            accepts_ranges: accepts && total.is_some(),
            content_type,
        });
    }

    Err(format!("Máy chủ trả về mã lỗi HTTP {}", status.as_u16()))
}

pub async fn run_probe_api(
    state: Arc<AppState>,
    req: ProbeRequest,
) -> Result<serde_json::Value, String> {
    validate_http_url(&req.url)?;

    if req.use_ytdlp {
        if let Some(ytdlp) = &state.ytdlp_path {
            let output = Command::new(ytdlp)
                .args([
                    "--dump-single-json",
                    "--no-playlist",
                    "--no-warnings",
                    &req.url,
                ])
                .output()
                .await
                .map_err(|e| format!("Lỗi chạy yt-dlp: {}", e))?;

            if output.status.success() {
                let raw = String::from_utf8_lossy(&output.stdout);
                let parsed: serde_json::Value = serde_json::from_str(&raw)
                    .map_err(|e| format!("Không đọc được dữ liệu yt-dlp: {}", e))?;
                return Ok(serde_json::json!({
                    "mode": "ytdlp",
                    "title": parsed.get("title").and_then(|v| v.as_str()).unwrap_or(""),
                    "uploader": parsed.get("uploader").and_then(|v| v.as_str()).unwrap_or(""),
                    "duration": parsed.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.0),
                    "thumbnail": parsed.get("thumbnail").and_then(|v| v.as_str()).unwrap_or(""),
                    "formats": parsed.get("formats").cloned().unwrap_or(serde_json::json!([]))
                }));
            }
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!("yt-dlp không đọc được link: {}", stderr.trim()));
        }
    }

    let headers = build_headers(
        req.referer.as_deref(),
        req.user_agent.as_deref(),
        req.cookie.as_deref(),
    );
    let meta = probe_url(&state.client, &req.url, &headers).await?;
    Ok(serde_json::json!({
        "mode": "http",
        "total_bytes": meta.total_bytes,
        "accepts_ranges": meta.accepts_ranges,
        "content_type": meta.content_type
    }))
}

pub async fn run_fetch_page_api(
    state: Arc<AppState>,
    req: FetchPageRequest,
) -> Result<serde_json::Value, String> {
    validate_http_url(&req.url)?;

    let mut headers = build_headers(
        Some("https://www.facebook.com/"),
        req.user_agent.as_deref(),
        req.cookie.as_deref(),
    );
    headers.insert(
        reqwest::header::ACCEPT,
        HeaderValue::from_static(
            "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        ),
    );
    headers.insert(
        reqwest::header::ACCEPT_LANGUAGE,
        HeaderValue::from_static("vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7"),
    );
    headers.insert(
        reqwest::header::HeaderName::from_static("sec-fetch-dest"),
        HeaderValue::from_static("document"),
    );
    headers.insert(
        reqwest::header::HeaderName::from_static("sec-fetch-mode"),
        HeaderValue::from_static("navigate"),
    );
    headers.insert(
        reqwest::header::HeaderName::from_static("sec-fetch-site"),
        HeaderValue::from_static("same-origin"),
    );

    let resp = state
        .client
        .get(&req.url)
        .headers(headers)
        .send()
        .await
        .map_err(|e| format!("Rust không kết nối được trang đích: {}", e))?;

    let status = resp.status().as_u16();
    let final_url = resp.url().to_string();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Lỗi đọc nội dung trang: {}", e))?;

    // Cap HTML body at 4 MB to stay ultra-light on memory
    let slice = if bytes.len() > 4 * 1024 * 1024 {
        &bytes[..4 * 1024 * 1024]
    } else {
        &bytes[..]
    };
    let html = String::from_utf8_lossy(slice).into_owned();

    Ok(serde_json::json!({
        "status": status,
        "final_url": final_url,
        "html": html
    }))
}

pub async fn execute_download_task(
    state: Arc<AppState>,
    task: Arc<TaskHandle>,
    req: DownloadRequest,
) {
    let speed_task = spawn_speed_monitor(Arc::clone(&task));
    let result = run_download_pipeline(Arc::clone(&state), Arc::clone(&task), req).await;
    speed_task.abort();
    task.speed_bps.store(0, Ordering::Relaxed);

    match result {
        Ok(final_path) => {
            if task.is_cancelled() {
                let _ = tokio::fs::remove_file(&final_path).await;
                *task.status.write().await = TaskStatus::Cancelled;
            } else {
                let fname = final_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.to_string());
                *task.output_path.write().await = Some(final_path.to_string_lossy().to_string());
                *task.file_name.write().await = fname;
                *task.status.write().await = TaskStatus::Done;
            }
        }
        Err(msg) => {
            if task.is_cancelled() {
                *task.status.write().await = TaskStatus::Cancelled;
            } else {
                *task.error.write().await = Some(msg);
                *task.status.write().await = TaskStatus::Error;
            }
        }
    }
}

fn spawn_speed_monitor(task: Arc<TaskHandle>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut last_bytes = 0u64;
        let mut last_time = Instant::now();
        loop {
            tokio::time::sleep(Duration::from_millis(450)).await;
            let now = Instant::now();
            let current = task.downloaded_bytes.load(Ordering::Relaxed);
            let dt = now.duration_since(last_time).as_secs_f64();
            if dt > 0.05 {
                let delta = current.saturating_sub(last_bytes);
                let speed = (delta as f64 / dt) as u64;
                task.speed_bps.store(speed, Ordering::Relaxed);
            }
            last_bytes = current;
            last_time = now;
        }
    })
}

async fn run_download_pipeline(
    state: Arc<AppState>,
    task: Arc<TaskHandle>,
    req: DownloadRequest,
) -> Result<PathBuf, String> {
    tokio::fs::create_dir_all(&state.download_dir)
        .await
        .map_err(|e| format!("Không tạo được thư mục lưu video: {}", e))?;

    let safe_stem = sanitize_filename(&req.title, 110);
    let safe_ext = sanitize_ext(&req.ext);
    let quality_suffix = if req.quality.trim().is_empty() {
        String::new()
    } else {
        format!(" [{}]", sanitize_filename(&req.quality, 24))
    };
    let final_path = unique_output_path(
        &state.download_dir,
        &format!("{}{}", safe_stem, quality_suffix),
        &safe_ext,
    );

    let video_url = req
        .video_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let audio_url = req
        .audio_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    // Fallback to yt-dlp when direct stream URL isn't exposed (e.g. YouTube encrypted cipher)
    if video_url.is_none() {
        let page_url = req
            .page_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "Thiếu URL luồng video để tải".to_string())?;
        return download_via_ytdlp(&state, &task, page_url, req.format_id.as_deref(), &final_path)
            .await;
    }

    let video_url = video_url.unwrap();
    let headers = build_headers(
        req.referer.as_deref(),
        req.user_agent.as_deref(),
        req.cookie.as_deref(),
    );
    let connections = req.connections.clamp(1, 8);

    *task.status.write().await = TaskStatus::Downloading;

    if let Some(audio_url) = audio_url {
        // DASH mode: download video & audio in parallel, then lossless mux with FFmpeg
        let ffmpeg = state.ffmpeg_path.as_ref().ok_or_else(|| {
            "Cần FFmpeg để ghép video HD + âm thanh (DASH). Hãy cài FFmpeg vào PATH.".to_string()
        })?;

        let (v_meta, a_meta) = tokio::try_join!(
            probe_url(&state.client, video_url, &headers),
            probe_url(&state.client, audio_url, &headers)
        )?;

        let total = v_meta.total_bytes.unwrap_or(0) + a_meta.total_bytes.unwrap_or(0);
        task.total_bytes.store(total, Ordering::Relaxed);

        let v_part = state
            .download_dir
            .join(format!(".{}_video.part", task.id));
        let a_part = state
            .download_dir
            .join(format!(".{}_audio.part", task.id));

        let dl_res = tokio::try_join!(
            download_stream_to_file(
                &state.client,
                video_url,
                &headers,
                &v_meta,
                &v_part,
                connections,
                Arc::clone(&task)
            ),
            download_stream_to_file(
                &state.client,
                audio_url,
                &headers,
                &a_meta,
                &a_part,
                connections.min(3),
                Arc::clone(&task)
            )
        );

        if let Err(err) = dl_res {
            let _ = tokio::fs::remove_file(&v_part).await;
            let _ = tokio::fs::remove_file(&a_part).await;
            return Err(err);
        }

        if task.is_cancelled() {
            let _ = tokio::fs::remove_file(&v_part).await;
            let _ = tokio::fs::remove_file(&a_part).await;
            return Err("Đã hủy tải".to_string());
        }

        *task.status.write().await = TaskStatus::Muxing;
        let mux_res = mux_with_ffmpeg(ffmpeg, &v_part, &a_part, &final_path).await;
        let _ = tokio::fs::remove_file(&v_part).await;
        let _ = tokio::fs::remove_file(&a_part).await;
        mux_res?;
        Ok(final_path)
    } else {
        // Progressive single stream mode
        let meta = probe_url(&state.client, video_url, &headers).await?;
        if let Some(total) = meta.total_bytes {
            task.total_bytes.store(total, Ordering::Relaxed);
        }

        let part_path = state.download_dir.join(format!(".{}.part", task.id));
        let res = download_stream_to_file(
            &state.client,
            video_url,
            &headers,
            &meta,
            &part_path,
            connections,
            Arc::clone(&task),
        )
        .await;

        if let Err(err) = res {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(err);
        }

        if task.is_cancelled() {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("Đã hủy tải".to_string());
        }

        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|e| format!("Không thể lưu tệp hoàn chỉnh: {}", e))?;

        Ok(final_path)
    }
}

async fn download_stream_to_file(
    client: &reqwest::Client,
    url: &str,
    headers: &HeaderMap,
    meta: &ProbeMeta,
    dest: &Path,
    connections: usize,
    task: Arc<TaskHandle>,
) -> Result<(), String> {
    if meta.accepts_ranges && connections > 1 {
        if let Some(total) = meta.total_bytes {
            if total >= MIN_PARALLEL_BYTES {
                return download_parallel_chunks(
                    client,
                    url,
                    headers,
                    total,
                    dest,
                    connections,
                    task,
                )
                .await;
            }
        }
    }

    download_single_stream(client, url, headers, dest, task).await
}

async fn download_single_stream(
    client: &reqwest::Client,
    url: &str,
    headers: &HeaderMap,
    dest: &Path,
    task: Arc<TaskHandle>,
) -> Result<(), String> {
    let resp = client
        .get(url)
        .headers(headers.clone())
        .send()
        .await
        .map_err(|e| format!("Lỗi kết nối tải xuống: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Máy chủ từ chối tải (HTTP {})", resp.status().as_u16()));
    }

    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|e| format!("Không tạo được file tạm: {}", e))?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if task.is_cancelled() {
            return Err("Đã hủy tải".to_string());
        }
        let chunk = chunk_res.map_err(|e| format!("Gián đoạn đường truyền: {}", e))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Lỗi ghi ổ đĩa: {}", e))?;
        task.downloaded_bytes
            .fetch_add(chunk.len() as u64, Ordering::Relaxed);
    }

    file.flush()
        .await
        .map_err(|e| format!("Lỗi hoàn tất ghi file: {}", e))?;
    Ok(())
}

async fn download_parallel_chunks(
    client: &reqwest::Client,
    url: &str,
    headers: &HeaderMap,
    total_bytes: u64,
    dest: &Path,
    connections: usize,
    task: Arc<TaskHandle>,
) -> Result<(), String> {
    let std_file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(dest)
        .map_err(|e| format!("Không tạo được file tạm đa luồng: {}", e))?;
    std_file
        .set_len(total_bytes)
        .map_err(|e| format!("Không cấp phát được dung lượng đĩa: {}", e))?;
    let shared_file = Arc::new(std_file);

    let chunk_size = total_bytes.div_ceil(connections as u64);
    let mut handles = Vec::with_capacity(connections);

    for idx in 0..connections {
        let start = idx as u64 * chunk_size;
        if start >= total_bytes {
            break;
        }
        let end = ((idx as u64 + 1) * chunk_size - 1).min(total_bytes - 1);

        let client = client.clone();
        let url = url.to_string();
        let mut range_headers = headers.clone();
        range_headers.insert(
            RANGE,
            HeaderValue::from_str(&format!("bytes={}-{}", start, end))
                .map_err(|e| e.to_string())?,
        );
        let file_ref = Arc::clone(&shared_file);
        let task_ref = Arc::clone(&task);

        handles.push(tokio::spawn(async move {
            let mut attempt = 0u8;
            let mut offset = start;

            loop {
                if task_ref.is_cancelled() {
                    return Err("Đã hủy tải".to_string());
                }

                let mut attempt_headers = range_headers.clone();
                if offset > start {
                    if let Ok(v) = HeaderValue::from_str(&format!("bytes={}-{}", offset, end)) {
                        attempt_headers.insert(RANGE, v);
                    }
                }

                let resp_res = client.get(&url).headers(attempt_headers).send().await;
                let resp = match resp_res {
                    Ok(r) if r.status().is_success() => r,
                    Ok(r) => {
                        attempt += 1;
                        if attempt >= 3 {
                            return Err(format!("Luồng {} gặp lỗi HTTP {}", idx + 1, r.status().as_u16()));
                        }
                        tokio::time::sleep(Duration::from_millis(400 * attempt as u64)).await;
                        continue;
                    }
                    Err(e) => {
                        attempt += 1;
                        if attempt >= 3 {
                            return Err(format!("Luồng {} mất kết nối: {}", idx + 1, e));
                        }
                        tokio::time::sleep(Duration::from_millis(400 * attempt as u64)).await;
                        continue;
                    }
                };

                let mut stream = resp.bytes_stream();
                let mut stream_err = None;
                while let Some(item) = stream.next().await {
                    if task_ref.is_cancelled() {
                        return Err("Đã hủy tải".to_string());
                    }
                    match item {
                        Ok(bytes) => {
                            let len = bytes.len() as u64;
                            let write_offset = offset;
                            let f = Arc::clone(&file_ref);
                            let written = tokio::task::spawn_blocking(move || {
                                write_all_at(&f, &bytes, write_offset)
                            })
                            .await
                            .map_err(|e| format!("Lỗi tác vụ ghi file: {}", e))?;
                            written.map_err(|e| format!("Lỗi ghi dữ liệu vào đĩa: {}", e))?;
                            offset += len;
                            task_ref.downloaded_bytes.fetch_add(len, Ordering::Relaxed);
                        }
                        Err(e) => {
                            stream_err = Some(e.to_string());
                            break;
                        }
                    }
                }

                if stream_err.is_none() || offset > end {
                    return Ok(());
                }
                attempt += 1;
                if attempt >= 3 {
                    return Err(format!(
                        "Luồng {} bị ngắt kết nối: {}",
                        idx + 1,
                        stream_err.unwrap_or_default()
                    ));
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }));
    }

    for h in handles {
        let res = h
            .await
            .map_err(|e| format!("Lỗi luồng tải song song: {}", e))?;
        res?;
    }

    Ok(())
}

#[cfg(windows)]
fn write_all_at(file: &std::fs::File, mut buf: &[u8], mut offset: u64) -> std::io::Result<()> {
    use std::os::windows::fs::FileExt;
    while !buf.is_empty() {
        let n = file.seek_write(buf, offset)?;
        if n == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::WriteZero,
                "failed to write chunk",
            ));
        }
        buf = &buf[n..];
        offset += n as u64;
    }
    Ok(())
}

#[cfg(unix)]
fn write_all_at(file: &std::fs::File, mut buf: &[u8], mut offset: u64) -> std::io::Result<()> {
    use std::os::unix::fs::FileExt;
    while !buf.is_empty() {
        let n = file.write_at(buf, offset)?;
        if n == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::WriteZero,
                "failed to write chunk",
            ));
        }
        buf = &buf[n..];
        offset += n as u64;
    }
    Ok(())
}

async fn mux_with_ffmpeg(
    ffmpeg: &Path,
    video_part: &Path,
    audio_part: &Path,
    final_path: &Path,
) -> Result<(), String> {
    let output = Command::new(ffmpeg)
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            &video_part.to_string_lossy(),
            "-i",
            &audio_part.to_string_lossy(),
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            &final_path.to_string_lossy(),
        ])
        .output()
        .await
        .map_err(|e| format!("Không chạy được FFmpeg: {}", e))?;

    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(format!("FFmpeg ghép luồng thất bại: {}", stderr.trim()))
    }
}

async fn download_via_ytdlp(
    state: &Arc<AppState>,
    task: &Arc<TaskHandle>,
    page_url: &str,
    format_id: Option<&str>,
    final_path: &Path,
) -> Result<PathBuf, String> {
    let ytdlp = state.ytdlp_path.as_ref().ok_or_else(|| {
        "Video này mã hóa luồng phát trực tiếp (YouTube Cipher). Cài yt-dlp (winget install yt-dlp.yt-dlp) rồi khởi động lại Rust Engine để tải tự động Full HD/4K.".to_string()
    })?;

    *task.status.write().await = TaskStatus::Downloading;

    let fmt = format_id
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("bv*+ba/b");

    let mut cmd = Command::new(ytdlp);
    cmd.args([
        "--newline",
        "--no-playlist",
        "-f",
        fmt,
        "--merge-output-format",
        "mp4",
        "-o",
        &final_path.to_string_lossy(),
        page_url,
    ]);
    if let Some(ffmpeg) = &state.ffmpeg_path {
        if let Some(dir) = ffmpeg.parent() {
            cmd.args(["--ffmpeg-location", &dir.to_string_lossy()]);
        }
    }
    cmd.stdout(std::process::Stdio::piped());
    cmd.stderr(std::process::Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Không chạy được yt-dlp: {}", e))?;

    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            if task.is_cancelled() {
                let _ = child.kill().await;
                return Err("Đã hủy tải".to_string());
            }
            if let Some(pct) = parse_ytdlp_percent(&line) {
                *task.custom_percent.write().await = Some(pct);
            }
            if line.contains("[Merger]") {
                *task.status.write().await = TaskStatus::Muxing;
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Lỗi theo dõi tiến trình yt-dlp: {}", e))?;

    if status.success() && final_path.exists() {
        Ok(final_path.to_path_buf())
    } else {
        Err("yt-dlp tải thất bại (có thể video yêu cầu đăng nhập hoặc xác minh người dùng)".to_string())
    }
}

fn parse_ytdlp_percent(line: &str) -> Option<f64> {
    if !line.contains("[download]") {
        return None;
    }
    for token in line.split_whitespace() {
        if let Some(num) = token.strip_suffix('%') {
            if let Ok(p) = num.parse::<f64>() {
                return Some(p);
            }
        }
    }
    None
}
