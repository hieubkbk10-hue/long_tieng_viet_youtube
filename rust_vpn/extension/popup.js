import { renderFlagSvg } from "./flags.js";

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

function pingClass(ms) {
  if (ms == null) return "ping-slow";
  if (ms < 350) return "ping-fast";
  if (ms < 900) return "ping-mid";
  return "ping-slow";
}

function renderHero() {
  const st = bootstrap.state;
  const hero = $("heroCard");
  const engineBadge = $("engineBadge");
  const pillLabel = engineBadge.querySelector(".pill-label");
  const stateTag = $("stateTag");

  if (bootstrap.daemonOnline) {
    engineBadge.className = "status-pill pill-green";
    pillLabel.textContent = "Rust Engine";
    $("daemonHelpBox").innerHTML =
      "<b>Rust Native Daemon</b> đang chạy tại <code>127.0.0.1:17891</code> — WireGuard, WARP &amp; Turbo Scanner đã sẵn sàng.";
  } else {
    engineBadge.className = "status-pill pill-amber";
    pillLabel.textContent = "WASM Mode";
  }

  if (st.connected && st.activeTarget) {
    hero.classList.add("connected");
    const t = st.activeTarget;
    stateTag.textContent = "● Đang bảo vệ";
    stateTag.className = "state-tag state-on";
    $("connStatus").innerHTML = `${renderFlagSvg(t.country)}<span style="overflow:hidden;text-overflow:ellipsis">${t.label}</span>`;
    $("connSub").textContent = `${t.endpoint} · ${st.engineMode === "daemon" ? "Rust Engine" : "WASM Proxy"}`;
    $("warpBtn").textContent = t.kind === "warp" ? "Đang bật" : "Bật WARP";
  } else {
    hero.classList.remove("connected");
    stateTag.textContent = "○ Đang tắt";
    stateTag.className = "state-tag state-off";
    $("connStatus").textContent = "Chưa kết nối VPN";
    $("connSub").textContent = "Bấm nút nguồn hoặc chọn quốc gia bên dưới";
    $("warpBtn").textContent = "Bật WARP";
  }

  if (st.lastIpInfo) {
    const ip = st.lastIpInfo;
    const warpNote = ip.warp === "on" ? " · WARP" : "";
    const rttNote = ip.latency_ms ? ` · ${ip.latency_ms}ms` : "";
    $("ipBadge").textContent = `${ip.ip} (${ip.country}${warpNote}${rttNote})`;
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
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">${q ? "Không tìm thấy quốc gia phù hợp" : "Chưa có danh sách node"}</div>
        <div class="empty-desc">${
          q
            ? "Thử xóa từ khóa tìm kiếm hoặc quét lại danh sách mới."
            : "Quét và lọc các node HTTPS/SOCKS5 đang sống theo từng quốc gia."
        }</div>
        <button class="btn-soft empty-scan-btn" type="button">Quét node ngay</button>
      </div>`;
    container.querySelector(".empty-scan-btn")?.addEventListener("click", triggerScan);
    return;
  }

  container.innerHTML = "";
  for (const g of filtered) {
    const best = g.nodes[0];
    const card = document.createElement("div");
    card.className = "country-card";

    const pingHtml =
      g.best_latency_ms != null
        ? `<span class="ping-pill ${pingClass(g.best_latency_ms)}">${g.best_latency_ms}ms</span>`
        : "";
    card.innerHTML = `
      <div class="country-head">
        <div class="c-left">
          ${renderFlagSvg(g.country)}
          <div>
            <div class="c-name">${g.country_name} <span class="c-meta">(${g.country})</span></div>
            <div class="c-meta">${g.count} node · ${best.protocol.toUpperCase()}</div>
          </div>
        </div>
        <div class="c-right">
          ${pingHtml}
          <button class="btn-soft connect-best" type="button">Kết nối</button>
        </div>
      </div>
      <div class="node-sublist"></div>
    `;

    card.querySelector(".country-head").addEventListener("click", (e) => {
      if (e.target.closest(".connect-best")) return;
      card.classList.toggle("open");
    });

    card.querySelector(".connect-best").addEventListener("click", async () => {
      await connectProxyNode(best, g.nodes.slice(1, 4));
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
          ${
            node.latency_ms != null
              ? `<span class="ping-pill ${pingClass(node.latency_ms)}">${node.latency_ms}ms</span>`
              : ""
          }
          <button class="btn-secondary btn-sm" type="button">Dùng</button>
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
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">Chưa có hồ sơ WireGuard</div>
        <div class="empty-desc">Dán hoặc chọn file <code>.conf</code> ở trên để kết nối đa quốc gia tốc độ cao.</div>
      </div>`;
    return;
  }
  const activeId = bootstrap.state.connected ? bootstrap.state.activeTarget?.id : null;
  list.innerHTML = "";
  for (const p of profiles) {
    const isActive = activeId === p.id;
    const card = document.createElement("div");
    card.className = `item-card ${isActive ? "active-item" : ""}`;
    card.innerHTML = `
      <div class="c-left" style="min-width:0">
        ${renderFlagSvg(p.country)}
        <div style="min-width:0">
          <div class="c-name">${p.name} <span class="c-meta">(${p.country})</span></div>
          <div class="c-meta">${p.provider} · ${p.endpoint}</div>
        </div>
      </div>
      <div class="c-right">
        <button class="btn-soft wg-conn" type="button">${isActive ? "Đang bật" : "Kết nối"}</button>
        <button class="btn-danger-ghost wg-del" type="button" title="Xóa hồ sơ">Xóa</button>
      </div>
    `;
    card.querySelector(".wg-conn").addEventListener("click", async () => {
      try {
        showToast(`Đang khởi tạo WireGuard ${p.name}...`);
        await sendBg({ type: "CONNECT_WIREGUARD", id: p.id });
        await loadBootstrap();
        showToast(`Đã kết nối WireGuard ${p.name}.`);
        refreshIpQuiet();
      } catch (e) {
        showToast(e.message, true);
      }
    });
    card.querySelector(".wg-del").addEventListener("click", async () => {
      try {
        await sendBg({ type: "DELETE_WG_CONF", id: p.id });
        await loadBootstrap();
        showToast("Đã xóa hồ sơ WireGuard.");
      } catch (e) {
        showToast(e.message, true);
      }
    });
    list.appendChild(card);
  }
}

function renderCustomProxies() {
  const list = $("customList");
  const items = bootstrap.profiles?.custom_proxies?.length
    ? bootstrap.profiles.custom_proxies
    : bootstrap.state.customProxies || [];
  if (!items.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">Chưa có proxy cá nhân</div>
        <div class="empty-desc">Nhập SOCKS5/HTTPS/HTTP ở trên để dùng ngay ở cả chế độ WASM lẫn Daemon.</div>
      </div>`;
    return;
  }
  const activeId = bootstrap.state.connected ? bootstrap.state.activeTarget?.id : null;
  list.innerHTML = "";
  for (const n of items) {
    const card = document.createElement("div");
    card.className = `item-card ${activeId === n.id ? "active-item" : ""}`;
    card.innerHTML = `
      <div class="c-left" style="min-width:0">
        ${renderFlagSvg(n.country)}
        <div style="min-width:0">
          <div class="c-name">${n.country} <span class="proto-tag">${n.protocol}</span></div>
          <div class="node-endpoint">${n.host}:${n.port}</div>
        </div>
      </div>
      <div class="c-right">
        <button class="btn-soft p-conn" type="button">Kết nối</button>
        <button class="btn-danger-ghost p-del" type="button" title="Xóa proxy">Xóa</button>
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

async function connectProxyNode(node, fallbacks = []) {
  try {
    showToast(`Đang kết nối ${node.country_name || node.country} (${node.host}:${node.port})...`);
    await sendBg({ type: "CONNECT_PROXY_NODE", node, fallbacks });
    await loadBootstrap();
    showToast(`Đã kết nối tới ${node.country_name || node.country}.`);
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
  } catch {
    $("ipBadge").textContent = "Không kiểm tra được IP";
  }
}

async function triggerScan() {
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
        ? `Rust Turbo đã xác thực ${res.count} node HTTPS/SOCKS5 đang sống.`
        : `Đã tải ${res.count} node (bật Rust Daemon để đo ping & IP thật).`
    );
  } catch (e) {
    showToast(e.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Quét node";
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
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.remove("active");
      b.setAttribute("aria-selected", "false");
    });
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    btn.setAttribute("aria-selected", "true");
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
      showToast("Cloudflare WARP đã bật.");
      refreshIpQuiet();
    } else if (allCountryGroups.length && allCountryGroups[0].nodes.length) {
      await connectProxyNode(allCountryGroups[0].nodes[0]);
    } else {
      showToast("Hãy bấm 'Quét node' hoặc bật Rust Daemon để dùng WARP.", true);
    }
  } catch (e) {
    showToast(e.message, true);
  }
});

$("warpBtn").addEventListener("click", async () => {
  try {
    $("warpBtn").disabled = true;
    showToast("Đang khởi tạo Cloudflare WARP bằng Rust...");
    await sendBg({ type: "CONNECT_WARP" });
    await loadBootstrap();
    showToast("Cloudflare WARP đang hoạt động.");
    refreshIpQuiet();
  } catch (e) {
    showToast(e.message, true);
  } finally {
    $("warpBtn").disabled = false;
  }
});

$("refreshIpBtn").addEventListener("click", refreshIpQuiet);
$("engineBadge").addEventListener("click", async () => {
  await loadBootstrap();
  if (bootstrap.daemonOnline) {
    showToast("Rust Native Engine đang hoạt động (127.0.0.1:17891).");
  } else {
    showToast("Rust Engine chưa chạy — chạy install-engine.ps1 1 lần để tự khởi động ngầm.", true);
  }
});
$("countrySearch").addEventListener("input", renderCountryList);
$("scanBtn").addEventListener("click", triggerScan);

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
    showToast("Đã lưu hồ sơ WireGuard thành công.");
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
    showToast(`Rust WASM đã phân tích & lưu ${res.added} proxy.`);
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
    showToast("Đã cập nhật luật Split Tunneling & WebRTC.");
  } catch (e) {
    showToast(e.message, true);
  }
});

loadBootstrap()
  .then(() => {
    if (!bootstrap?.state?.lastIpInfo) refreshIpQuiet();
    if (!allCountryGroups.length) triggerScan();
  })
  .catch((e) => showToast(`Lỗi khởi tạo: ${e.message}`, true));
