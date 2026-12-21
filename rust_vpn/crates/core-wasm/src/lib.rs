use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::slice;

// ============================================================================
// Linear Memory ABI for zero-dependency Chrome MV3 WebAssembly
// ============================================================================

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len);
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe {
        let _ = Vec::from_raw_parts(ptr, 0, len);
    }
}

/// Packs `(ptr, len)` into a single `u64` `(ptr << 32) | len` so JS reads both in one return value.
fn write_output(json: String) -> u64 {
    let bytes = json.into_bytes();
    let len = bytes.len();
    let ptr = alloc(len);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, len);
    }
    ((ptr as u64) << 32) | (len as u64)
}

fn read_input(ptr: *const u8, len: usize) -> Result<String, String> {
    if ptr.is_null() && len > 0 {
        return Err("Null input pointer".to_string());
    }
    let slice = unsafe { slice::from_raw_parts(ptr, len) };
    String::from_utf8(slice.to_vec()).map_err(|e| format!("Invalid UTF-8 input: {e}"))
}

#[derive(Serialize)]
struct WasmResult<T: Serialize> {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    data: Option<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn ok_json<T: Serialize>(data: T) -> u64 {
    let res = WasmResult {
        ok: true,
        data: Some(data),
        error: None,
    };
    write_output(serde_json::to_string(&res).unwrap_or_else(|_| r#"{"ok":false,"error":"serialize"}"#.into()))
}

fn err_json(msg: impl Into<String>) -> u64 {
    let res: WasmResult<()> = WasmResult {
        ok: false,
        data: None,
        error: Some(msg.into()),
    };
    write_output(serde_json::to_string(&res).unwrap_or_else(|_| r#"{"ok":false,"error":"serialize"}"#.into()))
}

// ============================================================================
// 1. WireGuard .conf Parser & Validator (ProtonVPN Free, WARP, Mullvad, VPS)
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WireGuardConfig {
    pub name: String,
    pub country: String,
    pub provider: String,
    pub private_key: String,
    pub address_v4: String,
    pub address_v6: Option<String>,
    pub dns: Vec<String>,
    pub mtu: u16,
    pub peer_public_key: String,
    pub preshared_key: Option<String>,
    pub endpoint: String,
    pub allowed_ips: Vec<String>,
    pub persistent_keepalive: u16,
}

#[derive(Deserialize)]
struct ParseWgInput {
    text: String,
    name_hint: Option<String>,
}

#[no_mangle]
pub extern "C" fn parse_wireguard_conf(ptr: *const u8, len: usize) -> u64 {
    let raw = match read_input(ptr, len) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let req: ParseWgInput = match serde_json::from_str(&raw) {
        Ok(r) => r,
        Err(e) => return err_json(format!("JSON không hợp lệ: {e}")),
    };
    match parse_wg_inner(&req.text, req.name_hint.as_deref()) {
        Ok(cfg) => ok_json(cfg),
        Err(e) => err_json(e),
    }
}

fn is_valid_wg_key(key: &str) -> bool {
    let k = key.trim();
    k.len() == 44 && k.ends_with('=') && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '+' || c == '/' || c == '=')
}

fn parse_wg_inner(text: &str, name_hint: Option<&str>) -> Result<WireGuardConfig, String> {
    let mut section = String::new();
    let mut private_key = String::new();
    let mut address_v4 = String::new();
    let mut address_v6 = None;
    let mut dns = Vec::new();
    let mut mtu: u16 = 1280;
    let mut peer_public_key = String::new();
    let mut preshared_key = None;
    let mut endpoint = String::new();
    let mut allowed_ips = Vec::new();
    let mut persistent_keepalive: u16 = 25;
    let mut detected_name = name_hint.unwrap_or("").trim().to_string();
    let mut detected_country = String::new();
    let mut provider = "Custom WireGuard".to_string();

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('#') {
            let lower = line.to_lowercase();
            if lower.contains("proton") {
                provider = "ProtonVPN".to_string();
            } else if lower.contains("cloudflare") || lower.contains("warp") {
                provider = "Cloudflare WARP".to_string();
            } else if lower.contains("mullvad") {
                provider = "Mullvad".to_string();
            }
            if detected_country.is_empty() {
                if let Some(cc) = extract_country_from_hint(line) {
                    detected_country = cc;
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
                dns = val.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
            }
            ("interface", "mtu") => {
                if let Ok(parsed) = val.parse::<u16>() {
                    mtu = parsed.clamp(1200, 1500);
                }
            }
            ("peer", "publickey") => peer_public_key = val.to_string(),
            ("peer", "presharedkey") => {
                if !val.is_empty() {
                    preshared_key = Some(val.to_string());
                }
            }
            ("peer", "endpoint") => endpoint = val.to_string(),
            ("peer", "allowedips") => {
                allowed_ips = val.split(',').map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect();
            }
            ("peer", "persistentkeepalive") => {
                if let Ok(k) = val.parse::<u16>() {
                    persistent_keepalive = k;
                }
            }
            _ => {}
        }
    }

    if !is_valid_wg_key(&private_key) {
        return Err("Thiếu hoặc sai định dạng PrivateKey trong [Interface] (cần khóa Base64 44 ký tự).".into());
    }
    if !is_valid_wg_key(&peer_public_key) {
        return Err("Thiếu hoặc sai định dạng PublicKey trong [Peer].".into());
    }
    if address_v4.is_empty() {
        return Err("Thiếu địa chỉ IPv4 (Address) trong [Interface].".into());
    }
    if endpoint.is_empty() || !endpoint.contains(':') {
        return Err("Thiếu hoặc sai định dạng Endpoint (ví dụ: 1.2.3.4:51820) trong [Peer].".into());
    }

    if endpoint.to_lowercase().contains("cloudflareclient.com") {
        provider = "Cloudflare WARP".to_string();
    }
    if detected_country.is_empty() {
        if let Some(cc) = extract_country_from_hint(&detected_name) {
            detected_country = cc;
        } else {
            detected_country = "ZZ".to_string();
        }
    }
    if detected_name.is_empty() {
        detected_name = format!("{} ({})", provider, endpoint.split(':').next().unwrap_or("WG"));
    }
    if dns.is_empty() {
        dns.push("1.1.1.1".to_string());
    }
    if allowed_ips.is_empty() {
        allowed_ips.push("0.0.0.0/0".to_string());
    }

    Ok(WireGuardConfig {
        name: detected_name,
        country: detected_country,
        provider,
        private_key,
        address_v4,
        address_v6,
        dns,
        mtu,
        peer_public_key,
        preshared_key,
        endpoint,
        allowed_ips,
        persistent_keepalive,
    })
}

fn extract_country_from_hint(s: &str) -> Option<String> {
    let upper = s.to_uppercase();
    let known = [
        ("US", &["US-", "US_", "UNITED STATES", "USA", "NEW YORK", "LOS ANGELES", "MIAMI"][..]),
        ("JP", &["JP-", "JP_", "JAPAN", "TOKYO", "OSAKA"][..]),
        ("NL", &["NL-", "NL_", "NETHERLANDS", "AMSTERDAM"][..]),
        ("SG", &["SG-", "SG_", "SINGAPORE"][..]),
        ("DE", &["DE-", "DE_", "GERMANY", "FRANKFURT"][..]),
        ("GB", &["GB-", "UK-", "UK_", "UNITED KINGDOM", "LONDON"][..]),
        ("FR", &["FR-", "FR_", "FRANCE", "PARIS"][..]),
        ("KR", &["KR-", "KR_", "KOREA", "SEOUL"][..]),
        ("CA", &["CA-", "CA_", "CANADA", "TORONTO"][..]),
        ("AU", &["AU-", "AU_", "AUSTRALIA", "SYDNEY"][..]),
        ("RO", &["RO-", "RO_", "ROMANIA"][..]),
        ("PL", &["PL-", "PL_", "POLAND"][..]),
        ("HK", &["HK-", "HK_", "HONG KONG"][..]),
        ("TW", &["TW-", "TW_", "TAIWAN"][..]),
        ("VN", &["VN-", "VN_", "VIETNAM"][..]),
    ];
    for (code, patterns) in known {
        for pat in patterns {
            if upper.contains(pat) {
                return Some(code.to_string());
            }
        }
    }
    None
}

// ============================================================================
// 2. Proxy Text Parser & Deduplicator
// ============================================================================

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProxyNode {
    pub id: String,
    pub protocol: String, // "http", "https", "socks5", "socks4", "wireguard"
    pub host: String,
    pub port: u16,
    pub country: String,
    pub country_name: String,
    pub flag: String,
    pub latency_ms: Option<u32>,
    pub alive: bool,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub source: String,
}

#[derive(Deserialize)]
struct ParseProxyInput {
    text: String,
    default_protocol: Option<String>,
    default_country: Option<String>,
}

#[no_mangle]
pub extern "C" fn parse_proxy_text(ptr: *const u8, len: usize) -> u64 {
    let raw = match read_input(ptr, len) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let req: ParseProxyInput = match serde_json::from_str(&raw) {
        Ok(r) => r,
        Err(e) => return err_json(format!("JSON không hợp lệ: {e}")),
    };

    let def_proto = req.default_protocol.unwrap_or_else(|| "http".to_string()).to_lowercase();
    let def_cc = req.default_country.unwrap_or_else(|| "ZZ".to_string()).to_uppercase();
    let mut seen = HashSet::new();
    let mut nodes = Vec::new();

    for raw_line in req.text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with("//") {
            continue;
        }
        let (proto, rest) = if let Some((p, r)) = line.split_once("://") {
            (p.to_lowercase(), r)
        } else {
            (def_proto.clone(), line)
        };
        let proto = match proto.as_str() {
            "http" | "https" | "socks5" | "socks4" => proto,
            _ => continue,
        };

        let (auth, hostport) = if let Some((a, hp)) = rest.rsplit_once('@') {
            (Some(a), hp)
        } else {
            (None, rest)
        };
        let hostport = hostport.split('/').next().unwrap_or(hostport).trim();
        let Some((host, port_str)) = hostport.rsplit_once(':') else {
            continue;
        };
        let host = host.trim().trim_matches(|c| c == '[' || c == ']');
        let Ok(port) = port_str.trim().parse::<u16>() else {
            continue;
        };
        if host.is_empty() || port == 0 {
            continue;
        }

        let key = format!("{proto}://{host}:{port}");
        if !seen.insert(key.clone()) {
            continue;
        }

        let (username, password) = match auth.and_then(|a| a.split_once(':')) {
            Some((u, p)) => (Some(u.to_string()), Some(p.to_string())),
            None => (None, None),
        };

        let (cname, flag) = country_meta(&def_cc);
        nodes.push(ProxyNode {
            id: key,
            protocol: proto,
            host: host.to_string(),
            port,
            country: def_cc.clone(),
            country_name: cname.to_string(),
            flag: flag.to_string(),
            latency_ms: None,
            alive: true,
            username,
            password,
            source: "manual".to_string(),
        });
    }

    ok_json(nodes)
}

// ============================================================================
// 3. PAC Script Generator with Split Tunneling & LAN/Daemon Protection
// ============================================================================

#[derive(Deserialize)]
struct PacConfig {
    proxy_type: String, // "PROXY" | "HTTPS" | "SOCKS5" | "SOCKS"
    host: String,
    port: u16,
    mode: String, // "global" | "bypass_list" | "only_list"
    domains: Vec<String>,
    #[serde(default)]
    fail_closed: bool,
}

#[no_mangle]
pub extern "C" fn generate_pac_script(ptr: *const u8, len: usize) -> u64 {
    let raw = match read_input(ptr, len) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let cfg: PacConfig = match serde_json::from_str(&raw) {
        Ok(c) => c,
        Err(e) => return err_json(format!("PAC JSON lỗi: {e}")),
    };

    let ptype = match cfg.proxy_type.to_uppercase().as_str() {
        "SOCKS5" | "SOCKS" => "SOCKS5",
        "HTTPS" => "HTTPS",
        _ => "PROXY",
    };

    let clean_domains: Vec<String> = cfg
        .domains
        .iter()
        .map(|d| d.trim().to_lowercase())
        .filter(|d| !d.is_empty() && !d.starts_with('#'))
        .map(|d| d.trim_start_matches("http://").trim_start_matches("https://").split('/').next().unwrap_or("").to_string())
        .filter(|d| !d.is_empty())
        .collect();

    let domains_json = serde_json::to_string(&clean_domains).unwrap_or_else(|_| "[]".into());
    let fallback = if cfg.fail_closed { "" } else { "; DIRECT" };
    let proxy_directive = format!("{} {}:{}{}", ptype, cfg.host, cfg.port, fallback);
    let mode = match cfg.mode.as_str() {
        "bypass_list" => "bypass_list",
        "only_list" => "only_list",
        _ => "global",
    };

    let pac = format!(
        r#"function FindProxyForURL(url, host) {{
  var h = (host || "").toLowerCase();
  if (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    isPlainHostName(h) ||
    shExpMatch(h, "127.*") ||
    shExpMatch(h, "10.*") ||
    shExpMatch(h, "192.168.*") ||
    shExpMatch(h, "172.16.*") ||
    shExpMatch(h, "172.17.*") ||
    shExpMatch(h, "172.18.*") ||
    shExpMatch(h, "172.19.*") ||
    shExpMatch(h, "172.2?.*") ||
    shExpMatch(h, "172.30.*") ||
    shExpMatch(h, "172.31.*") ||
    shExpMatch(h, "*.local")
  ) {{
    return "DIRECT";
  }}

  var PROXY_STR = {proxy_str};
  var MODE = {mode_str};
  var RULES = {rules_json};

  function matchesRule(hostName, rule) {{
    if (!rule) return false;
    if (rule.indexOf("*") !== -1) {{
      return shExpMatch(hostName, rule);
    }}
    if (hostName === rule) return true;
    var suffix = "." + rule;
    return hostName.length > suffix.length && hostName.slice(-suffix.length) === suffix;
  }}

  if (MODE === "global") {{
    return PROXY_STR;
  }}

  var matched = false;
  for (var i = 0; i < RULES.length; i++) {{
    if (matchesRule(h, RULES[i])) {{
      matched = true;
      break;
    }}
  }}

  if (MODE === "bypass_list") {{
    return matched ? "DIRECT" : PROXY_STR;
  }}
  if (MODE === "only_list") {{
    return matched ? PROXY_STR : "DIRECT";
  }}
  return PROXY_STR;
}}"#,
        proxy_str = serde_json::to_string(&proxy_directive).unwrap(),
        mode_str = serde_json::to_string(mode).unwrap(),
        rules_json = domains_json,
    );

    ok_json(pac)
}

// ============================================================================
// 4. Country Ranking & Grouping
// ============================================================================

#[derive(Serialize)]
struct CountryGroup {
    country: String,
    country_name: String,
    flag: String,
    best_latency_ms: Option<u32>,
    count: usize,
    nodes: Vec<ProxyNode>,
}

#[no_mangle]
pub extern "C" fn rank_and_group_nodes(ptr: *const u8, len: usize) -> u64 {
    let raw = match read_input(ptr, len) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let mut nodes: Vec<ProxyNode> = match serde_json::from_str(&raw) {
        Ok(n) => n,
        Err(e) => return err_json(format!("Danh sách node JSON lỗi: {e}")),
    };

    for n in &mut nodes {
        let cc = n.country.trim().to_uppercase();
        let (cname, flag) = country_meta(&cc);
        n.country = if cc.is_empty() { "ZZ".into() } else { cc };
        if n.country_name.is_empty() {
            n.country_name = cname.to_string();
        }
        if n.flag.is_empty() {
            n.flag = flag.to_string();
        }
    }

    let mut groups: BTreeMap<String, Vec<ProxyNode>> = BTreeMap::new();
    for n in nodes {
        groups.entry(n.country.clone()).or_default().push(n);
    }

    let mut out: Vec<CountryGroup> = groups
        .into_iter()
        .map(|(cc, mut list)| {
            list.sort_by_key(|n| {
                let alive_rank = if n.alive { 0 } else { 1 };
                let proto_rank = match n.protocol.as_str() {
                    "wireguard" => 0,
                    "socks5" => 1,
                    "https" => 2,
                    "http" => 3,
                    _ => 4,
                };
                let lat = n.latency_ms.unwrap_or(9999);
                (alive_rank, proto_rank, lat)
            });
            let best_latency_ms = list.iter().filter(|n| n.alive).filter_map(|n| n.latency_ms).min();
            let (cname, flag) = country_meta(&cc);
            CountryGroup {
                country: cc,
                country_name: cname.to_string(),
                flag: flag.to_string(),
                best_latency_ms,
                count: list.len(),
                nodes: list,
            }
        })
        .collect();

    out.sort_by_key(|g| (g.best_latency_ms.unwrap_or(9999), std::cmp::Reverse(g.count)));
    ok_json(out)
}

fn country_meta(cc: &str) -> (&'static str, &'static str) {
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
