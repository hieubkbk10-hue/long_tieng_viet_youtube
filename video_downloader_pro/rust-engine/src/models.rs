use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Queued,
    Downloading,
    Muxing,
    Done,
    Error,
    Cancelled,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DownloadRequest {
    pub title: String,
    #[serde(default = "default_platform")]
    pub platform: String,
    #[serde(default)]
    pub quality: String,
    #[serde(default)]
    pub video_url: Option<String>,
    #[serde(default)]
    pub audio_url: Option<String>,
    #[serde(default)]
    pub page_url: Option<String>,
    #[serde(default)]
    pub format_id: Option<String>,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub cookie: Option<String>,
    #[serde(default = "default_ext")]
    pub ext: String,
    #[serde(default = "default_connections")]
    pub connections: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ProbeRequest {
    pub url: String,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub cookie: Option<String>,
    #[serde(default)]
    pub use_ytdlp: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FetchPageRequest {
    pub url: String,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub cookie: Option<String>,
}

fn default_platform() -> String {
    "generic".to_string()
}

fn default_ext() -> String {
    "mp4".to_string()
}

fn default_connections() -> usize {
    6
}

#[derive(Debug, Clone, Serialize)]
pub struct TaskSnapshot {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub quality: String,
    pub status: TaskStatus,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub speed_bps: u64,
    pub eta_secs: Option<u64>,
    pub output_path: Option<String>,
    pub file_name: Option<String>,
    pub error: Option<String>,
    pub created_at: u64,
}

pub struct TaskHandle {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub quality: String,
    pub created_at: u64,
    pub status: RwLock<TaskStatus>,
    pub downloaded_bytes: AtomicU64,
    pub total_bytes: AtomicU64,
    pub speed_bps: AtomicU64,
    pub custom_percent: RwLock<Option<f64>>,
    pub output_path: RwLock<Option<String>>,
    pub file_name: RwLock<Option<String>>,
    pub error: RwLock<Option<String>>,
    pub cancelled: AtomicBool,
}

impl TaskHandle {
    pub fn new(id: String, req: &DownloadRequest, created_at: u64) -> Self {
        Self {
            id,
            title: req.title.clone(),
            platform: req.platform.clone(),
            quality: req.quality.clone(),
            created_at,
            status: RwLock::new(TaskStatus::Queued),
            downloaded_bytes: AtomicU64::new(0),
            total_bytes: AtomicU64::new(0),
            speed_bps: AtomicU64::new(0),
            custom_percent: RwLock::new(None),
            output_path: RwLock::new(None),
            file_name: RwLock::new(None),
            error: RwLock::new(None),
            cancelled: AtomicBool::new(false),
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }

    pub async fn snapshot(&self) -> TaskSnapshot {
        let status = self.status.read().await.clone();
        let dl = self.downloaded_bytes.load(Ordering::Relaxed);
        let total = self.total_bytes.load(Ordering::Relaxed);
        let speed = self.speed_bps.load(Ordering::Relaxed);
        let custom_pct = *self.custom_percent.read().await;

        let percent = if status == TaskStatus::Done {
            100.0
        } else if let Some(p) = custom_pct {
            p.clamp(0.0, 100.0)
        } else if total > 0 {
            ((dl as f64 / total as f64) * 100.0).clamp(0.0, 99.9)
        } else {
            0.0
        };

        let eta_secs = if status == TaskStatus::Downloading && speed > 0 && total > dl {
            Some((total - dl) / speed)
        } else {
            None
        };

        TaskSnapshot {
            id: self.id.clone(),
            title: self.title.clone(),
            platform: self.platform.clone(),
            quality: self.quality.clone(),
            status,
            downloaded_bytes: dl,
            total_bytes: total,
            percent: (percent * 10.0).round() / 10.0,
            speed_bps: speed,
            eta_secs,
            output_path: self.output_path.read().await.clone(),
            file_name: self.file_name.read().await.clone(),
            error: self.error.read().await.clone(),
            created_at: self.created_at,
        }
    }
}

pub struct AppState {
    pub client: reqwest::Client,
    pub download_dir: PathBuf,
    pub ffmpeg_path: Option<PathBuf>,
    pub ytdlp_path: Option<PathBuf>,
    pub tasks: RwLock<HashMap<String, Arc<TaskHandle>>>,
    pub task_counter: AtomicU64,
}
