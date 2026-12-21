use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WireGuardProfile {
    pub id: String,
    pub name: String,
    pub country: String,
    pub provider: String,
    pub private_key: String,
    pub address_v4: String,
    #[serde(default)]
    pub address_v6: Option<String>,
    #[serde(default)]
    pub dns: Vec<String>,
    #[serde(default = "default_mtu")]
    pub mtu: u16,
    pub peer_public_key: String,
    #[serde(default)]
    pub preshared_key: Option<String>,
    pub endpoint: String,
    #[serde(default = "default_keepalive")]
    pub persistent_keepalive: u16,
    /// Optional 3-byte Cloudflare WARP client_id reserved header bytes
    #[serde(default)]
    pub reserved: Option<[u8; 3]>,
}

fn default_mtu() -> u16 {
    1280
}

fn default_keepalive() -> u16 {
    25
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProxyNode {
    pub id: String,
    pub protocol: String, // "http" | "https" | "socks5" | "socks4"
    pub host: String,
    pub port: u16,
    pub country: String,
    pub country_name: String,
    pub flag: String,
    pub latency_ms: Option<u32>,
    pub alive: bool,
    #[serde(default)]
    pub exit_ip: Option<String>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersistentConfig {
    pub warp_profile: Option<WireGuardProfile>,
    pub wireguard_profiles: Vec<WireGuardProfile>,
    pub custom_proxies: Vec<ProxyNode>,
}

impl PersistentConfig {
    pub fn config_path() -> PathBuf {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("."));
        base.join("RustVPN").join("config.json")
    }

    pub fn load() -> Self {
        let path = Self::config_path();
        match fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        let path = Self::config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục config: {e}"))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Lỗi serialize config: {e}"))?;
        fs::write(&path, json).map_err(|e| format!("Không ghi được config: {e}"))?;
        Ok(())
    }
}

pub fn country_meta(cc: &str) -> (&'static str, &'static str) {
    match cc {
        "US" => ("Hoa Kỳ", "🇺🇸"),
        "JP" => ("Nhật Bản", "🇯🇵"),
        "SG" => ("Singapore", "🇸🇬"),
        "DE" => ("Đức", "🇩🇪"),
        "GB" | "UK" => ("Anh", "🇬🇧"),
        "NL" => ("Hà Lan", "🇳🇱"),
        "FR" => ("Pháp", "🇫🇷"),
        "KR" => ("Hàn Quốc", "🇰🇷"),
        "CA" => ("Canada", "🇨🇦"),
        "AU" => ("Úc", "🇦🇺"),
        "HK" => ("Hồng Kông", "🇭🇰"),
        "TW" => ("Đài Loan", "🇹🇼"),
        "VN" => ("Việt Nam", "🇻🇳"),
        "IN" => ("Ấn Độ", "🇮🇳"),
        "BR" => ("Brazil", "🇧🇷"),
        "RO" => ("Romania", "🇷🇴"),
        "PL" => ("Ba Lan", "🇵🇱"),
        "CH" => ("Thụy Sĩ", "🇨🇭"),
        "SE" => ("Thụy Điển", "🇸🇪"),
        "FI" => ("Phần Lan", "🇫🇮"),
        "IT" => ("Ý", "🇮🇹"),
        "ES" => ("Tây Ban Nha", "🇪🇸"),
        "ID" => ("Indonesia", "🇮🇩"),
        "TH" => ("Thái Lan", "🇹🇭"),
        "MY" => ("Malaysia", "🇲🇾"),
        "PH" => ("Philippines", "🇵🇭"),
        "RU" => ("Nga", "🇷🇺"),
        "UA" => ("Ukraine", "🇺🇦"),
        "TR" => ("Thổ Nhĩ Kỳ", "🇹🇷"),
        "MX" => ("Mexico", "🇲🇽"),
        "CL" => ("Chile", "🇨🇱"),
        "AR" => ("Argentina", "🇦🇷"),
        "CO" => ("Colombia", "🇨🇴"),
        "EC" => ("Ecuador", "🇪🇨"),
        "PE" => ("Peru", "🇵🇪"),
        "CZ" => ("Cộng hòa Séc", "🇨🇿"),
        "HU" => ("Hungary", "🇭🇺"),
        "NO" => ("Na Uy", "🇳🇴"),
        "DK" => ("Đan Mạch", "🇩🇰"),
        "BE" => ("Bỉ", "🇧🇪"),
        "AT" => ("Áo", "🇦🇹"),
        "IE" => ("Ireland", "🇮🇪"),
        "PT" => ("Bồ Đào Nha", "🇵🇹"),
        "GR" => ("Hy Lạp", "🇬🇷"),
        "BG" => ("Bulgaria", "🇧🇬"),
        "SK" => ("Slovakia", "🇸🇰"),
        "HR" => ("Croatia", "🇭🇷"),
        "RS" => ("Serbia", "🇷🇸"),
        "LT" => ("Litva", "🇱🇹"),
        "LV" => ("Latvia", "🇱🇻"),
        "EE" => ("Estonia", "🇪🇪"),
        "NZ" => ("New Zealand", "🇳🇿"),
        "ZA" => ("Nam Phi", "🇿🇦"),
        "AE" => ("UAE", "🇦🇪"),
        "IL" => ("Israel", "🇮🇱"),
        "BD" => ("Bangladesh", "🇧🇩"),
        "PK" => ("Pakistan", "🇵🇰"),
        "KH" => ("Campuchia", "🇰🇭"),
        "LA" => ("Lào", "🇱🇦"),
        "MM" => ("Myanmar", "🇲🇲"),
        "KZ" => ("Kazakhstan", "🇰🇿"),
        "EG" => ("Ai Cập", "🇪🇬"),
        "LY" => ("Libya", "🇱🇾"),
        "MA" => ("Ma-rốc", "🇲🇦"),
        "NG" => ("Nigeria", "🇳🇬"),
        "CF" => ("Cloudflare WARP", "☁️"),
        _ => ("Quốc tế", "🌐"),
    }
}

pub fn parse_wireguard_conf(text: &str, name_hint: Option<&str>) -> Result<WireGuardProfile, String> {
    let mut section = String::new();
    let mut private_key = String::new();
    let mut address_v4 = String::new();
    let mut address_v6 = None;
    let mut dns = Vec::new();
    let mut mtu: u16 = 1280;
    let mut peer_public_key = String::new();
    let mut preshared_key = None;
    let mut endpoint = String::new();
    let mut persistent_keepalive: u16 = 25;
    let mut name = name_hint.unwrap_or("").trim().to_string();
    let mut country = String::new();
    let mut provider = "Custom WireGuard".to_string();

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            let low = line.to_lowercase();
            if low.contains("proton") {
                provider = "ProtonVPN".to_string();
            } else if low.contains("cloudflare") || low.contains("warp") {
                provider = "Cloudflare WARP".to_string();
            } else if low.contains("mullvad") {
                provider = "Mullvad".to_string();
            }
            if country.is_empty() {
                if let Some(cc) = guess_country(line) {
                    country = cc;
                }
            }
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_lowercase();
            continue;
        }
        let Some((k, v)) = line.split_once('=') else {
            continue;
        };
        let key = k.trim().to_lowercase();
        let val = v.trim();
        match (section.as_str(), key.as_str()) {
            ("interface", "privatekey") => private_key = val.to_string(),
            ("interface", "address") => {
                for item in val.split(',') {
                    let ip = item.trim();
                    if ip.contains(':') {
                        address_v6 = Some(ip.to_string());
                    } else if !ip.is_empty() {
                        address_v4 = ip.to_string();
                    }
                }
            }
            ("interface", "dns") => {
                dns = val
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect();
            }
            ("interface", "mtu") => {
                if let Ok(m) = val.parse::<u16>() {
                    mtu = m.clamp(1200, 1500);
                }
            }
            ("peer", "publickey") => peer_public_key = val.to_string(),
            ("peer", "presharedkey") => {
                if !val.is_empty() {
                    preshared_key = Some(val.to_string());
                }
            }
            ("peer", "endpoint") => endpoint = val.to_string(),
            ("peer", "persistentkeepalive") => {
                if let Ok(k) = val.parse::<u16>() {
                    persistent_keepalive = k;
                }
            }
            _ => {}
        }
    }

    if private_key.len() != 44 || peer_public_key.len() != 44 {
        return Err("PrivateKey hoặc PublicKey WireGuard không hợp lệ (phải là Base64 44 ký tự).".into());
    }
    if address_v4.is_empty() {
        return Err("Thiếu IPv4 Address trong [Interface].".into());
    }
    if endpoint.is_empty() || !endpoint.contains(':') {
        return Err("Thiếu Endpoint (host:port) trong [Peer].".into());
    }
    if endpoint.to_lowercase().contains("cloudflareclient.com") {
        provider = "Cloudflare WARP".to_string();
    }
    if country.is_empty() {
        country = guess_country(&name).unwrap_or_else(|| "ZZ".to_string());
    }
    if name.is_empty() {
        name = format!("{} - {}", provider, endpoint.split(':').next().unwrap_or("WG"));
    }
    if dns.is_empty() {
        dns.push("1.1.1.1".to_string());
    }

    Ok(WireGuardProfile {
        id: format!("wg-{}", uuid::Uuid::new_v4().simple()),
        name,
        country,
        provider,
        private_key,
        address_v4,
        address_v6,
        dns,
        mtu,
        peer_public_key,
        preshared_key,
        endpoint,
        persistent_keepalive,
        reserved: None,
    })
}

fn guess_country(s: &str) -> Option<String> {
    let u = s.to_uppercase();
    let table = [
        ("US", &["US-", "US_", "UNITED STATES", "USA", "MIAMI", "NEW YORK"][..]),
        ("JP", &["JP-", "JP_", "JAPAN", "TOKYO"][..]),
        ("NL", &["NL-", "NL_", "NETHERLANDS", "AMSTERDAM"][..]),
        ("SG", &["SG-", "SG_", "SINGAPORE"][..]),
        ("DE", &["DE-", "DE_", "GERMANY", "FRANKFURT"][..]),
        ("GB", &["GB-", "UK-", "UK_", "UNITED KINGDOM", "LONDON"][..]),
        ("FR", &["FR-", "FR_", "FRANCE", "PARIS"][..]),
        ("KR", &["KR-", "KR_", "KOREA", "SEOUL"][..]),
        ("RO", &["RO-", "RO_", "ROMANIA"][..]),
        ("PL", &["PL-", "PL_", "POLAND"][..]),
        ("CA", &["CA-", "CA_", "CANADA"][..]),
        ("AU", &["AU-", "AU_", "AUSTRALIA"][..]),
    ];
    for (cc, pats) in table {
        if pats.iter().any(|p| u.contains(p)) {
            return Some(cc.to_string());
        }
    }
    None
}
