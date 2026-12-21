const $ = (id) => document.getElementById(id);

let bootstrap = null;
let allCountryGroups = [];

function sendBg(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, (resp) => {
      if (chrome.runtime.lastError) {
        return reject(new Error(chrome.runtime.lastError.message));
      }
      if (!resp || !resp.ok) {
        return reject(new Error(resp?.error || "Lỗi không xác định"));
      }
      resolve(resp.data);
    });
  });
}

let toastTimer = null;
function showToast(text, isErr = false) {
  const el = $("toast");
  el.textContent = text;
  el.className = isErr ? "toast err" : "toast";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 4200);
}

function fmtBytes(n) {
  if (!n || n < 1024) return `${n || 0} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function renderHero() {
  const st = bootstrap.state;
  const hero = $("heroCard");
  const engineBadge = $("engineBadge");

  if (bootstrap.daemonOnline) {
    engineBadge.textContent = "⚡ Rust Engine ON";
    engineBadge.className = "pill pill-ok";
    $("daemonHelpBox").innerHTML = "✅ <b>Rust Native Daemon</b> đang chạy tại <code>127.0.0.1:17891</code> (WireGuard + WARP + Turbo Scanner sẵn sàng).";
  } else {
    engineBadge.textContent = "🧩 WASM Standalone";
    engineBadge.className = "pill pill-warn";
  }

  if (st.connected && st.activeTarget) {
    hero.classList.add("connected");
    const t = st.activeTarget;
    $("connStatus").textContent = `${t.flag || "🛡️"} Đã kết nối · ${t.label}`;
    $("connSub").textContent = `${t.endpoint} · ${st.engineMode === "daemon" ? "Rust Engine" : "WASM Proxy"}`;
    $("warpBtn").textContent = t.kind === "warp" ? "Đang bật" : "Bật WARP";
  } else {
    hero.classList.remove("connected");
    $("connStatus").textContent = "Chưa kết nối";
    $("connSub").textContent = "Chọn quốc gia, WireGuard .conf hoặc bật Cloudflare WARP";
    $("warpBtn").textContent = "Bật WARP";
  }

  if (st.lastIpInfo) {
    const ip = st.lastIpInfo;
    $("ipBadge").textContent = `IP: ${ip.ip} (${ip.country}${ip.warp === "on" ? " · WARP" : ""})`;
  }

  if (bootstrap.daemonOnline && bootstrap.daemonHealth) {
    const h = bootstrap.daemonHealth;
    $("trafficBadge").textContent = `↑${fmtBytes(h.bytes_tx)} · ↓${fmtBytes(h.bytes_rx)}`;
    $("trafficBadge").classList.remove("hidden");
  } else {
    $("trafficBadge").classList.add("hidden");
  }
}

function renderCountryList() {
  const container = $("countryList");
  const q = $("countrySearch").value.trim().toLowerCase();
  const filtered = allCountryGroups.filter(
    (g) =>
      !q ||
      g.country.toLowerCase().includes(q) ||
      g.country_name.toLowerCase().includes(q)
  );

  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">Chưa có danh sách node.<br/>Bấm <b>Quét node</b> ở trên để tải &amp; lọc proxy sống theo quốc gia!</div>`;
    return;
  }

  container.innerHTML = "";
  for (const g of filtered) {
    const best = g.nodes[0];
    const card = document.createElement("div");
    card.className = "country-card";

    const pingHtml = g.best_latency_ms != null ? `<span class="ping">${g.best_latency_ms}ms</span>` : "";
    card.innerHTML = `
      <div class="country-head">
        <div class="c-left">
          <span class="c-flag">${g.flag}</span>
          <div>
            <div class="c-name">${g.country_name} (${g.country})</div>
            <div class="c-meta">${g.count} node · tốt nhất: ${best.protocol.toUpperCase()}</div>
          </div>
        </div>
        <div class="c-right">
          ${pingHtml}
          <button class="btn-xs connect-best">Kết nối</button>
        </div>
      </div>
      <div class="node-sublist"></div>
    `;

    card.querySelector(".country-head").addEventListener("click", (e) => {
      if (e.target.closest(".connect-best")) return;
      card.classList.toggle("open");
    });

    card.querySelector(".connect-best").addEventListener("click", async () => {
      await connectProxyNode(best);
    });

    const sub = card.querySelector(".node-sublist");
    for (const node of g.nodes.slice(0, 6)) {
      const row = document.createElement("div");
      row.className = "node-row";
      row.innerHTML = `
        <div>
          <span class="proto-tag">${node.protocol}</span>
          <span class="node-endpoint">${node.host}:${node.port}</span>
        </div>
        <div class="c-right">
          ${node.latency_ms != null ? `<span class="ping">${node.latency_ms}ms</span>` : ""}
          <button class="btn-xs">Dùng</button>
        </div>
      `;
      row.querySelector("button").addEventListener("click", () => connectProxyNode(node));
      sub.appendChild(row);
    }

    container.appendChild(card);
  }
}

function renderWgList() {
  const list = $("wgList");
  const profiles = bootstrap.profiles?.wireguard_profiles || [];
  if (!profiles.length) {
    list.innerHTML = `<div class="empty-state">Chưa có profile WireGuard nào.<br/>Nhập file <code>.conf</code> của ProtonVPN Free hoặc VPS để đổi quốc gia tốc độ cao!</div>`;
    return;
  }
  const activeId = bootstrap.state.connected ? bootstrap.state.activeTarget?.id : null;
  list.innerHTML = "";
  for (const p of profiles) {
    const card = document.createElement("div");
    card.className = `item-card ${activeId === p.id ? "active-item" : ""}`;
    card.innerHTML = `
      <div>
        <div class="c-name">${p.name} (${p.country})</div>
        <div class="c-meta">${p.provider} · ${p.endpoint}</div>
      </div>
      <div class="c-right">
        <button class="btn-xs wg-conn">${activeId === p.id ? "Đang bật" : "Kết nối"}</button>
        <button class="btn-xs danger wg-del">✕</button>
      </div>
    `;
    card.querySelector(".wg-conn").addEventListener("click", async () => {
      try {
        showToast(`Đang khởi tạo WireGuard ${p.name}...`);
        await sendBg({ type: "CONNECT_WIREGUARD", id: p.id });
        await loadBootstrap();
        showToast(`Đã kết nối WireGuard ${p.name}!`);
        refreshIpQuiet();
      } catch (e) {
        showToast(e.message, true);
      }
    });
    card.querySelector(".wg-del").addEventListener("click", async () => {
      try {
        await sendBg({ type: "DELETE_WG_CONF", id: p.id });
        await loadBootstrap();
        showToast("Đã xóa profile WireGuard.");
      } catch (e) {
        showToast(e.message, true);
      }
    });
    list.appendChild(card);
  }
}

function renderCustomProxies() {
  const list = $("customList");
  const items =
    bootstrap.profiles?.custom_proxies?.length
      ? bootstrap.profiles.custom_proxies
      : bootstrap.state.customProxies || [];
  if (!items.length) {
    list.innerHTML = `<div class="empty-state">Chưa có proxy cá nhân nào.</div>`;
    return;
  }
  const activeId = bootstrap.state.connected ? bootstrap.state.activeTarget?.id : null;
  list.innerHTML = "";
  for (const n of items) {
    const card = document.createElement("div");
    card.className = `item-card ${activeId === n.id ? "active-item" : ""}`;
    card.innerHTML = `
      <div>
        <div class="c-name">${n.flag || "🌐"} ${n.country} · <span class="proto-tag">${n.protocol}</span></div>
        <div class="node-endpoint">${n.host}:${n.port}</div>
      </div>
      <div class="c-right">
        <button class="btn-xs p-conn">Kết nối</button>
        <button class="btn-xs danger p-del">✕</button>
      </div>
    `;
    card.querySelector(".p-conn").addEventListener("click", () => connectProxyNode(n));
    card.querySelector(".p-del").addEventListener("click", async () => {
      await sendBg({ type: "DELETE_CUSTOM_PROXY", id: n.id });
      await loadBootstrap();
    });
    list.appendChild(card);
  }
}

function renderRules() {
  const st = bootstrap.state;
  $("splitMode").value = st.splitMode || "global";
  $("splitDomains").value = (st.splitDomains || []).join("\n");
  $("webrtcGuard").checked = Boolean(st.webrtcGuard);
  $("failClosed").checked = Boolean(st.failClosed);
}

async function connectProxyNode(node) {
  try {
    showToast(`Đang kết nối ${node.flag || ""} ${node.country} (${node.host}:${node.port})...`);
    await sendBg({ type: "CONNECT_PROXY_NODE", node });
    await loadBootstrap();
    showToast(`Đã kết nối tới ${node.country_name || node.country}!`);
    refreshIpQuiet();
  } catch (e) {
    showToast(e.message, true);
  }
}

async function refreshIpQuiet() {
  try {
    $("ipBadge").textContent = "Đang kiểm tra IP...";
    const info = await sendBg({ type: "CHECK_IP" });
    bootstrap.state.lastIpInfo = info;
    renderHero();
  } catch (e) {
    $("ipBadge").textContent = "IP: Không kiểm tra được";
  }
}

async function loadBootstrap() {
  bootstrap = await sendBg({ type: "GET_BOOTSTRAP" });
  allCountryGroups = bootstrap.groupedNodes || [];
  renderHero();
  renderCountryList();
  renderWgList();
  renderCustomProxies();
  renderRules();
}

// ============================================================================
// Event Bindings
// ============================================================================

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    $(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

$("powerBtn").addEventListener("click", async () => {
  if (!bootstrap) return;
  try {
    if (bootstrap.state.connected) {
      await sendBg({ type: "DISCONNECT" });
      await loadBootstrap();
      showToast("Đã ngắt kết nối VPN — trở về mạng trực tiếp.");
      refreshIpQuiet();
    } else if (bootstrap.daemonOnline) {
      showToast("Đang bật Cloudflare WARP (Rust WireGuard)...");
      await sendBg({ type: "CONNECT_WARP" });
      await loadBootstrap();
      showToast("Cloudflare WARP đã bật!");
      refreshIpQuiet();
    } else if (allCountryGroups.length && allCountryGroups[0].nodes.length) {
      await connectProxyNode(allCountryGroups[0].nodes[0]);
    } else {
      showToast("Hãy bấm 'Quét node' hoặc bật Rust Daemon để dùng WARP!", true);
    }
  } catch (e) {
    showToast(e.message, true);
  }
});

$("warpBtn").addEventListener("click", async () => {
  try {
    $("warpBtn").disabled = true;
    showToast("Đang đăng ký / khởi tạo Cloudflare WARP bằng Rust...");
    await sendBg({ type: "CONNECT_WARP" });
    await loadBootstrap();
    showToast("Cloudflare WARP đang hoạt động!");
    refreshIpQuiet();
  } catch (e) {
    showToast(e.message, true);
  } finally {
    $("warpBtn").disabled = false;
  }
});

$("refreshIpBtn").addEventListener("click", refreshIpQuiet);
$("countrySearch").addEventListener("input", renderCountryList);

$("scanBtn").addEventListener("click", async () => {
  const btn = $("scanBtn");
  btn.disabled = true;
  btn.textContent = "Đang quét...";
  try {
    const q = $("countrySearch").value.trim();
    const cc = q.length === 2 ? q.toUpperCase() : "";
    const res = await sendBg({ type: "SCAN_NODES", country: cc });
    allCountryGroups = res.groupedNodes || [];
    renderCountryList();
    showToast(
      res.mode === "daemon_verified"
        ? `Rust Turbo đã kiểm chứng ${res.count} node HTTPS/SOCKS5 sống!`
        : `Đã tải ${res.count} node qua Rust WASM (bật Daemon để đo ping & IP thật).`
    );
  } catch (e) {
    showToast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Quét node";
  }
});

$("wgFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  $("wgConfText").value = text;
  if (!$("wgName").value.trim()) {
    $("wgName").value = file.name.replace(/\.conf$/i, "");
  }
});

$("saveWgBtn").addEventListener("click", async () => {
  const conf_text = $("wgConfText").value.trim();
  if (!conf_text) return showToast("Hãy dán hoặc chọn file WireGuard .conf trước.", true);
  try {
    await sendBg({
      type: "IMPORT_WG_CONF",
      conf_text,
      name: $("wgName").value.trim(),
      country: $("wgCountry").value.trim().toUpperCase(),
    });
    $("wgConfText").value = "";
    $("wgName").value = "";
    $("wgCountry").value = "";
    await loadBootstrap();
    showToast("Đã lưu profile WireGuard thành công!");
  } catch (e) {
    showToast(e.message, true);
  }
});

$("addCustomBtn").addEventListener("click", async () => {
  const raw_text = $("customText").value.trim();
  if (!raw_text) return showToast("Nhập ít nhất 1 proxy (host:port).", true);
  try {
    const res = await sendBg({
      type: "ADD_CUSTOM_PROXY",
      raw_text,
      default_protocol: $("customProto").value,
      country: $("customCountry").value.trim().toUpperCase() || "ZZ",
    });
    $("customText").value = "";
    await loadBootstrap();
    showToast(`Rust WASM đã phân tích & lưu ${res.added} proxy!`);
  } catch (e) {
    showToast(e.message, true);
  }
});

$("presetVnBtn").addEventListener("click", () => {
  const cur = $("splitDomains").value.trim();
  const add = ["*.vn", "zalo.me", "shopee.vn", "tiki.vn", "vietcombank.com.vn"];
  const set = new Set([...(cur ? cur.split("\n") : []), ...add]);
  $("splitDomains").value = [...set].join("\n");
});

$("presetAiBtn").addEventListener("click", () => {
  const cur = $("splitDomains").value.trim();
  const add = ["*.openai.com", "chatgpt.com", "*.claude.ai", "*.reddit.com", "*.netflix.com"];
  const set = new Set([...(cur ? cur.split("\n") : []), ...add]);
  $("splitDomains").value = [...set].join("\n");
});

$("saveRulesBtn").addEventListener("click", async () => {
  const splitDomains = $("splitDomains")
    .value.split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    await sendBg({
      type: "UPDATE_SETTINGS",
      splitMode: $("splitMode").value,
      splitDomains,
      webrtcGuard: $("webrtcGuard").checked,
      failClosed: $("failClosed").checked,
    });
    await loadBootstrap();
    showToast("Đã cập nhật luật Split Tunneling & WebRTC!");
  } catch (e) {
    showToast(e.message, true);
  }
});

// Boot
loadBootstrap()
  .then(() => {
    if (!bootstrap?.state?.lastIpInfo) refreshIpQuiet();
  })
  .catch((e) => showToast(`Lỗi khởi tạo: ${e.message}`, true));
