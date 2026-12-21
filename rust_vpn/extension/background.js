import {
  initWasm,
  wasmGeneratePacScript,
  wasmParseProxyText,
  wasmParseWireGuard,
  wasmRankAndGroupNodes,
} from "./wasm-bridge.js";

const DAEMON_API = "http://127.0.0.1:17890";
const DAEMON_PROXY_HOST = "127.0.0.1";
const DAEMON_PROXY_PORT = 17891;

const DEFAULT_STATE = {
  connected: false,
  engineMode: "standalone", // "daemon" | "standalone"
  activeTarget: null,
  splitMode: "global", // "global" | "bypass_list" | "only_list"
  splitDomains: ["*.vn", "zalo.me", "shopee.vn"],
  webrtcGuard: true,
  failClosed: false,
  standaloneNodes: [],
  customProxies: [],
  lastIpInfo: null,
};

async function getState() {
  const stored = await chrome.storage.local.get("rustvpn_state");
  return { ...DEFAULT_STATE, ...(stored.rustvpn_state || {}) };
}

async function setState(patch) {
  const cur = await getState();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ rustvpn_state: next });
  return next;
}

async function daemonFetch(path, options = {}, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const method = (options.method || "GET").toUpperCase();
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const resp = await fetch(`${DAEMON_API}${path}`, {
      ...options,
      method,
      signal: controller.signal,
      headers,
    });
    const json = await resp.json().catch(() => ({ ok: false, error: `HTTP ${resp.status}` }));
    if (!resp.ok || !json.ok) {
      throw new Error(json.error || `Daemon HTTP ${resp.status}`);
    }
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

async function checkDaemonHealth() {
  try {
    const data = await daemonFetch("/health", { method: "GET" }, 1500);
    return { online: true, health: data };
  } catch {
    return { online: false, health: null };
  }
}

async function applyWebRtcPolicy(enableGuard) {
  if (!chrome.privacy?.network?.webRTCIPHandlingPolicy) return;
  try {
    await chrome.privacy.network.webRTCIPHandlingPolicy.set({
      value: enableGuard ? "disable_non_proxied_udp" : "default",
    });
  } catch (err) {
    console.warn("WebRTC policy error:", err);
  }
}

async function updateBadge(connected, country = "") {
  if (!connected) {
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const text = (country && country !== "ZZ" ? country : "ON").slice(0, 4).toUpperCase();
  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
}

async function applyBrowserProxy(state, proxyType, host, port) {
  const pacScript = await wasmGeneratePacScript({
    proxy_type: proxyType,
    host,
    port,
    mode: state.splitMode || "global",
    domains: state.splitDomains || [],
    fail_closed: Boolean(state.failClosed),
  });

  await chrome.proxy.settings.set({
    value: {
      mode: "pac_script",
      pacScript: { data: pacScript },
    },
    scope: "regular",
  });

  await applyWebRtcPolicy(Boolean(state.webrtcGuard));
}

async function clearBrowserProxy() {
  await chrome.proxy.settings.clear({ scope: "regular" });
  await applyWebRtcPolicy(false);
}

async function fetchStandaloneProxies(countryFilter = "") {
  const nodes = [];
  const seen = new Set();

  // 1. ProxyScrape v4 JSON
  try {
    const resp = await fetch(
      "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&timeout=4000"
    );
    if (resp.ok) {
      const data = await resp.json();
      for (const item of data.proxies || []) {
        const proto = (item.protocol || "").toLowerCase();
        if (!["http", "https", "socks5"].includes(proto)) continue;
        const cc = (item.ip_data?.countryCode || "ZZ").toUpperCase();
        if (countryFilter && cc !== countryFilter.toUpperCase()) continue;
        const id = `${proto}://${item.ip}:${item.port}`;
        if (seen.has(id)) continue;
        seen.add(id);
        nodes.push({
          id,
          protocol: proto,
          host: item.ip,
          port: Number(item.port),
          country: cc,
          country_name: "",
          flag: "",
          latency_ms: item.average_timeout ? Math.round(item.average_timeout) : null,
          alive: Boolean(item.alive),
          username: null,
          password: null,
          source: "proxyscrape",
        });
      }
    }
  } catch (e) {
    console.warn("ProxyScrape fetch failed:", e);
  }

  // 2. GeoNode fallback
  if (nodes.length < 20) {
    try {
      const resp = await fetch(
        "https://proxylist.geonode.com/api/proxy-list?limit=100&page=1&sort_by=lastChecked&sort_type=desc"
      );
      if (resp.ok) {
        const data = await resp.json();
        for (const item of data.data || []) {
          const protos = (item.protocols || []).map((p) => p.toLowerCase());
          const proto = protos.includes("socks5")
            ? "socks5"
            : protos.includes("https")
            ? "https"
            : protos.includes("http")
            ? "http"
            : null;
          if (!proto) continue;
          const cc = (item.country || "ZZ").toUpperCase();
          if (countryFilter && cc !== countryFilter.toUpperCase()) continue;
          const port = Number(item.port);
          const id = `${proto}://${item.ip}:${port}`;
          if (seen.has(id) || !port) continue;
          seen.add(id);
          nodes.push({
            id,
            protocol: proto,
            host: item.ip,
            port,
            country: cc,
            country_name: "",
            flag: "",
            latency_ms: item.latency ? Math.round(item.latency) : null,
            alive: true,
            username: null,
            password: null,
            source: "geonode",
          });
        }
      }
    } catch (e) {
      console.warn("GeoNode fetch failed:", e);
    }
  }

  return nodes.slice(0, 200);
}

async function checkBrowserExitIp() {
  const t0 = performance.now();
  const resp = await fetch("https://1.1.1.1/cdn-cgi/trace", { cache: "no-store" });
  const text = await resp.text();
  const latency_ms = Math.round(performance.now() - t0);
  const map = {};
  for (const line of text.split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return {
    ip: map.ip || "?",
    country: (map.loc || "ZZ").toUpperCase(),
    warp: map.warp || "off",
    colo: map.colo || "",
    latency_ms,
  };
}

// ============================================================================
// Lifecycle & Message Router
// ============================================================================

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await initWasm();
  } catch (e) {
    console.error("WASM init onInstalled failed:", e);
  }
  const st = await getState();
  await updateBadge(st.connected, st.activeTarget?.country || "");
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  handleMessage(msg)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});

async function handleMessage(msg) {
  await initWasm();

  switch (msg.type) {
    case "GET_BOOTSTRAP": {
      const state = await getState();
      const daemon = await checkDaemonHealth();
      let profiles = { warp_profile: null, wireguard_profiles: [], custom_proxies: state.customProxies || [] };
      let nodes = state.standaloneNodes || [];

      if (daemon.online) {
        try {
          profiles = await daemonFetch("/profiles", { method: "GET" }, 2500);
          // Only trust Rust-verified daemon nodes when daemon is online (never stale 8000ms standalone cache)
          nodes = await daemonFetch("/nodes", { method: "GET" }, 2500);
        } catch {
          nodes = [];
        }
      }

      const grouped = await wasmRankAndGroupNodes(nodes);
      return {
        state,
        daemonOnline: daemon.online,
        daemonHealth: daemon.health,
        profiles,
        groupedNodes: grouped,
        rawNodesCount: nodes.length,
        wasmActive: true,
      };
    }

    case "CONNECT_WARP": {
      const daemon = await checkDaemonHealth();
      if (!daemon.online) {
        throw new Error("Cần bật Rust Native Daemon (start-daemon.ps1) để chạy WireGuard Cloudflare WARP.");
      }
      const info = await daemonFetch("/warp/connect", { method: "POST" }, 18000);
      const state = await setState({
        connected: true,
        engineMode: "daemon",
        activeTarget: {
          kind: "warp",
          id: info.id,
          label: info.label,
          country: "CF",
          flag: "☁️",
          endpoint: info.endpoint,
          host: DAEMON_PROXY_HOST,
          port: DAEMON_PROXY_PORT,
          protocol: "http",
        },
      });
      await applyBrowserProxy(state, "PROXY", DAEMON_PROXY_HOST, DAEMON_PROXY_PORT);
      await updateBadge(true, "WARP");
      return { state, info };
    }

    case "CONNECT_WIREGUARD": {
      const daemon = await checkDaemonHealth();
      if (!daemon.online) {
        throw new Error("Cần bật Rust Native Daemon (start-daemon.ps1) để kết nối WireGuard .conf.");
      }
      const info = await daemonFetch(
        "/connect",
        { method: "POST", body: JSON.stringify({ kind: "wireguard", id: msg.id }) },
        15000
      );
      const state = await setState({
        connected: true,
        engineMode: "daemon",
        activeTarget: {
          kind: "wireguard",
          id: info.id,
          label: info.label,
          country: info.country,
          flag: info.flag,
          endpoint: info.endpoint,
          host: DAEMON_PROXY_HOST,
          port: DAEMON_PROXY_PORT,
          protocol: "http",
        },
      });
      await applyBrowserProxy(state, "PROXY", DAEMON_PROXY_HOST, DAEMON_PROXY_PORT);
      await updateBadge(true, info.country || "WG");
      return { state, info };
    }

    case "CONNECT_PROXY_NODE": {
      const node = msg.node;
      const fallbacks = msg.fallbacks || [];
      const daemon = await checkDaemonHealth();
      if (daemon.online) {
        const info = await daemonFetch(
          "/connect",
          { method: "POST", body: JSON.stringify({ kind: "node", node, fallbacks }) },
          10000
        );
        const state = await setState({
          connected: true,
          engineMode: "daemon",
          activeTarget: {
            kind: "proxy",
            id: node.id,
            label: info.label || `${node.country_name || node.country} (${node.protocol.toUpperCase()})`,
            country: node.country,
            flag: node.flag || "",
            endpoint: `${node.host}:${node.port}`,
            host: DAEMON_PROXY_HOST,
            port: DAEMON_PROXY_PORT,
            protocol: "http",
          },
        });
        await applyBrowserProxy(state, "PROXY", DAEMON_PROXY_HOST, DAEMON_PROXY_PORT);
        await updateBadge(true, node.country);
        return { state, info, engine: "daemon" };
      } else {
        // Pure Standalone WASM Extension mode!
        const pacType =
          node.protocol === "socks5" ? "SOCKS5" : node.protocol === "https" ? "HTTPS" : "PROXY";
        const state = await setState({
          connected: true,
          engineMode: "standalone",
          activeTarget: {
            kind: "proxy",
            id: node.id,
            label: `${node.country_name || node.country} (${node.protocol.toUpperCase()})`,
            country: node.country,
            flag: node.flag || "🌐",
            endpoint: `${node.host}:${node.port}`,
            host: node.host,
            port: node.port,
            protocol: node.protocol,
          },
        });
        await applyBrowserProxy(state, pacType, node.host, node.port);
        await updateBadge(true, node.country);
        return { state, engine: "standalone" };
      }
    }

    case "DISCONNECT": {
      await clearBrowserProxy();
      const daemon = await checkDaemonHealth();
      if (daemon.online) {
        await daemonFetch("/disconnect", { method: "POST" }, 3000).catch(() => {});
      }
      const state = await setState({ connected: false, activeTarget: null });
      await updateBadge(false);
      return { state };
    }

    case "SCAN_NODES": {
      const country = (msg.country || "").trim().toUpperCase();
      const daemon = await checkDaemonHealth();
      if (daemon.online) {
        const qs = new URLSearchParams();
        if (country) qs.set("country", country);
        qs.set("limit", "120");
        const nodes = await daemonFetch(`/scan?${qs.toString()}`, { method: "POST" }, 45000);
        const grouped = await wasmRankAndGroupNodes(nodes);
        return { mode: "daemon_verified", groupedNodes: grouped, count: nodes.length };
      } else {
        const nodes = await fetchStandaloneProxies(country);
        await setState({ standaloneNodes: nodes });
        const grouped = await wasmRankAndGroupNodes(nodes);
        return { mode: "standalone_raw", groupedNodes: grouped, count: nodes.length };
      }
    }

    case "IMPORT_WG_CONF": {
      // First validate via Rust WASM right inside the browser!
      const parsed = await wasmParseWireGuard(msg.conf_text, msg.name || "");
      const daemon = await checkDaemonHealth();
      if (!daemon.online) {
        throw new Error(
          `File WireGuard hợp lệ (${parsed.provider} · ${parsed.endpoint}), nhưng cần bật Rust Daemon (start-daemon.ps1) để lưu và kết nối.`
        );
      }
      const saved = await daemonFetch(
        "/profiles/wireguard",
        {
          method: "POST",
          body: JSON.stringify({
            conf_text: msg.conf_text,
            name: msg.name || parsed.name,
            country: msg.country || parsed.country,
          }),
        },
        5000
      );
      return saved;
    }

    case "DELETE_WG_CONF": {
      return await daemonFetch(`/profiles/wireguard/${encodeURIComponent(msg.id)}`, {
        method: "DELETE",
      });
    }

    case "ADD_CUSTOM_PROXY": {
      const parsedList = await wasmParseProxyText(
        msg.raw_text,
        msg.default_protocol || "socks5",
        msg.country || "ZZ"
      );
      if (!parsedList.length) {
        throw new Error("Không tìm thấy proxy hợp lệ (định dạng: host:port hoặc socks5://user:pass@host:port)");
      }
      const state = await getState();
      const merged = [...(state.customProxies || [])];
      const daemon = await checkDaemonHealth();

      for (const n of parsedList) {
        if (!merged.some((x) => x.id === n.id)) {
          merged.push(n);
        }
        if (daemon.online) {
          await daemonFetch(
            "/profiles/proxy",
            {
              method: "POST",
              body: JSON.stringify({
                protocol: n.protocol,
                host: n.host,
                port: n.port,
                country: n.country,
                username: n.username,
                password: n.password,
              }),
            },
            3000
          ).catch(() => {});
        }
      }
      await setState({ customProxies: merged });
      return { added: parsedList.length, customProxies: merged };
    }

    case "DELETE_CUSTOM_PROXY": {
      const state = await getState();
      const next = (state.customProxies || []).filter((p) => p.id !== msg.id);
      await setState({ customProxies: next });
      const daemon = await checkDaemonHealth();
      if (daemon.online) {
        await daemonFetch(`/profiles/proxy/${encodeURIComponent(msg.id)}`, {
          method: "DELETE",
        }).catch(() => {});
      }
      return { customProxies: next };
    }

    case "UPDATE_SETTINGS": {
      const state = await setState({
        splitMode: msg.splitMode,
        splitDomains: msg.splitDomains,
        webrtcGuard: msg.webrtcGuard,
        failClosed: msg.failClosed,
      });
      if (state.connected && state.activeTarget) {
        const pacType =
          state.engineMode === "daemon"
            ? "PROXY"
            : state.activeTarget.protocol === "socks5"
            ? "SOCKS5"
            : state.activeTarget.protocol === "https"
            ? "HTTPS"
            : "PROXY";
        await applyBrowserProxy(state, pacType, state.activeTarget.host, state.activeTarget.port);
      }
      return { state };
    }

    case "CHECK_IP": {
      const daemon = await checkDaemonHealth();
      let info;
      if (daemon.online) {
        try {
          info = await daemonFetch("/ip", { method: "GET" }, 10000);
        } catch {
          info = await checkBrowserExitIp();
        }
      } else {
        info = await checkBrowserExitIp();
      }
      await setState({ lastIpInfo: info });
      return info;
    }

    default:
      throw new Error(`Lệnh không hỗ trợ: ${msg.type}`);
  }
}
