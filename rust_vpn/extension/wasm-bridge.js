// Zero-dependency Chrome MV3 WebAssembly bridge for `crates/core-wasm` (Rust)

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

let wasmExports = null;
let wasmInitPromise = null;

export async function initWasm() {
  if (wasmExports) return wasmExports;
  if (wasmInitPromise) return wasmInitPromise;

  wasmInitPromise = (async () => {
    const url = chrome.runtime.getURL("wasm/rust_vpn_wasm.wasm");
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Không tải được module Rust WASM (${resp.status})`);
    }
    const bytes = await resp.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    wasmExports = instance.exports;
    return wasmExports;
  })();

  try {
    return await wasmInitPromise;
  } catch (err) {
    wasmInitPromise = null;
    throw err;
  }
}

async function callWasmJson(fnName, payload) {
  const exports = await initWasm();
  const inputBytes = encoder.encode(JSON.stringify(payload));
  const inPtr = exports.alloc(inputBytes.length);
  const mem = new Uint8Array(exports.memory.buffer);
  mem.set(inputBytes, inPtr);

  let packed;
  try {
    packed = exports[fnName](inPtr, inputBytes.length);
  } finally {
    exports.dealloc(inPtr, inputBytes.length);
  }

  // packed is u64 (BigInt in JS): upper 32 bits = ptr, lower 32 bits = len
  const outPtr = Number(packed >> 32n);
  const outLen = Number(packed & 0xffffffffn);

  const freshMem = new Uint8Array(exports.memory.buffer);
  const outStr = decoder.decode(freshMem.subarray(outPtr, outPtr + outLen));
  exports.dealloc(outPtr, outLen);

  const parsed = JSON.parse(outStr);
  if (!parsed.ok) {
    throw new Error(parsed.error || `Rust WASM error in ${fnName}`);
  }
  return parsed.data;
}

export async function wasmParseWireGuard(text, nameHint = "") {
  return callWasmJson("parse_wireguard_conf", { text, name_hint: nameHint });
}

export async function wasmParseProxyText(text, defaultProtocol = "http", defaultCountry = "ZZ") {
  return callWasmJson("parse_proxy_text", {
    text,
    default_protocol: defaultProtocol,
    default_country: defaultCountry,
  });
}

export async function wasmGeneratePacScript(config) {
  return callWasmJson("generate_pac_script", config);
}

export async function wasmRankAndGroupNodes(nodes) {
  return callWasmJson("rank_and_group_nodes", nodes);
}
