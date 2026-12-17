use std::path::{Path, PathBuf};

pub fn validate_http_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("Chỉ hỗ trợ URL http:// hoặc https://".to_string());
    }
    if trimmed.len() > 8192 {
        return Err("URL quá dài".to_string());
    }
    Ok(())
}

pub fn sanitize_filename(raw: &str, max_chars: usize) -> String {
    let mut cleaned = String::with_capacity(raw.len().min(max_chars));
    let mut last_was_space = false;

    for ch in raw.chars() {
        let forbidden = matches!(
            ch,
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\0'..='\x1f'
        );
        let mapped = if forbidden { ' ' } else { ch };
        if mapped.is_whitespace() {
            if !last_was_space && !cleaned.is_empty() {
                cleaned.push(' ');
                last_was_space = true;
            }
        } else {
            cleaned.push(mapped);
            last_was_space = false;
        }
        if cleaned.chars().count() >= max_chars {
            break;
        }
    }

    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() {
        "streamvault_video".to_string()
    } else {
        trimmed
    }
}

pub fn sanitize_ext(raw: &str) -> String {
    let ext: String = raw
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase();

    match ext.as_str() {
        "mp4" | "webm" | "mkv" | "m4a" | "mp3" | "opus" | "mov" | "flv" => ext,
        _ => "mp4".to_string(),
    }
}

pub fn unique_output_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let candidate = dir.join(format!("{}.{}", stem, ext));
    if !candidate.exists() {
        return candidate;
    }
    for i in 1..=999 {
        let next = dir.join(format!("{} ({}).{}", stem, i, ext));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{}_{}.{}", stem, unix_secs(), ext))
}

pub fn default_download_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("STREAMVAULT_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home).join("Downloads").join("StreamVault")
}

pub fn find_binary(name: &str) -> Option<PathBuf> {
    let candidates: Vec<String> = if cfg!(windows) {
        vec![format!("{}.exe", name), name.to_string()]
    } else {
        vec![name.to_string()]
    };

    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for cand in &candidates {
                let full = dir.join(cand);
                if full.is_file() {
                    return Some(full);
                }
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for cand in &candidates {
                let full = dir.join(cand);
                if full.is_file() {
                    return Some(full);
                }
            }
        }
    }

    None
}

pub fn unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn reveal_in_explorer(path: &Path) -> Result<(), String> {
    if !path.exists() {
        return Err("Tệp không còn tồn tại trên đĩa".to_string());
    }
    #[cfg(windows)]
    {
        let arg = format!("/select,{}", path.display());
        std::process::Command::new("explorer.exe")
            .arg(arg)
            .spawn()
            .map_err(|e| format!("Không mở được Explorer: {}", e))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let parent = path.parent().unwrap_or(path);
        std::process::Command::new("open")
            .arg(parent)
            .spawn()
            .map_err(|e| format!("Không mở được thư mục: {}", e))?;
        Ok(())
    }
}
