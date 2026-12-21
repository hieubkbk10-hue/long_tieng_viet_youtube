// Crisp offline vector SVG flags (28x20) — renders sharply on Windows Chrome (where flag emojis break)

function h3(c1, c2, c3) {
  return `<rect width="28" height="6.67" fill="${c1}"/><rect y="6.67" width="28" height="6.67" fill="${c2}"/><rect y="13.34" width="28" height="6.66" fill="${c3}"/>`;
}

function v3(c1, c2, c3) {
  return `<rect width="9.33" height="20" fill="${c1}"/><rect x="9.33" width="9.34" height="20" fill="${c2}"/><rect x="18.67" width="9.33" height="20" fill="${c3}"/>`;
}

function h2(c1, c2) {
  return `<rect width="28" height="10" fill="${c1}"/><rect y="10" width="28" height="10" fill="${c2}"/>`;
}

function nordic(bg, cross, inner = null) {
  let out = `<rect width="28" height="20" fill="${bg}"/><rect x="8" width="4" height="20" fill="${cross}"/><rect y="8" width="28" height="4" fill="${cross}"/>`;
  if (inner) {
    out += `<rect x="9" width="2" height="20" fill="${inner}"/><rect y="9" width="28" height="2" fill="${inner}"/>`;
  }
  return out;
}

const FLAGS = {
  US: `<rect width="28" height="20" fill="#fff"/>
       <path d="M0 0h28v1.54H0zm0 3.08h28v1.54H0zm0 3.08h28v1.54H0zm0 3.08h28v1.54H0zm0 3.08h28v1.54H0zm0 3.08h28v1.54H0zm0 3.08h28V20H0z" fill="#b22234"/>
       <rect width="12" height="10.8" fill="#3c3b6e"/>
       <g fill="#fff"><circle cx="2.5" cy="2.3" r=".7"/><circle cx="5.5" cy="2.3" r=".7"/><circle cx="8.5" cy="2.3" r=".7"/><circle cx="4" cy="4.4" r=".7"/><circle cx="7" cy="4.4" r=".7"/><circle cx="10" cy="4.4" r=".7"/><circle cx="2.5" cy="6.5" r=".7"/><circle cx="5.5" cy="6.5" r=".7"/><circle cx="8.5" cy="6.5" r=".7"/><circle cx="4" cy="8.6" r=".7"/><circle cx="7" cy="8.6" r=".7"/><circle cx="10" cy="8.6" r=".7"/></g>`,
  JP: `<rect width="28" height="20" fill="#fff"/><circle cx="14" cy="10" r="5.5" fill="#bc002d"/>`,
  SG: `${h2("#ef3340", "#fff")}<circle cx="7" cy="5" r="3" fill="#fff"/><circle cx="8.3" cy="5" r="2.5" fill="#ef3340"/><circle cx="9.8" cy="3.6" r=".55" fill="#fff"/><circle cx="11.2" cy="4.6" r=".55" fill="#fff"/><circle cx="10.7" cy="6.2" r=".55" fill="#fff"/><circle cx="8.9" cy="6.2" r=".55" fill="#fff"/><circle cx="8.4" cy="4.6" r=".55" fill="#fff"/>`,
  DE: h3("#111827", "#dd0000", "#ffce00"),
  NL: h3("#ae1c28", "#fff", "#21468b"),
  FR: v3("#002395", "#fff", "#ed2939"),
  IT: v3("#009246", "#fff", "#ce2b37"),
  RO: v3("#002b7f", "#fcd116", "#ce1126"),
  BE: v3("#111827", "#fae042", "#ed2939"),
  IE: v3("#169b62", "#fff", "#ff883e"),
  PE: v3("#d91023", "#fff", "#d91023"),
  NG: v3("#008751", "#fff", "#008751"),
  MX: `${v3("#006847", "#fff", "#ce1126")}<circle cx="14" cy="10" r="2" fill="#8b5a2b"/>`,
  GB: `<rect width="28" height="20" fill="#012169"/>
       <path d="M0 0l28 20M28 0L0 20" stroke="#fff" stroke-width="3.6"/>
       <path d="M0 0l28 20M28 0L0 20" stroke="#c8102e" stroke-width="1.6"/>
       <path d="M14 0v20M0 10h28" stroke="#fff" stroke-width="5.6"/>
       <path d="M14 0v20M0 10h28" stroke="#c8102e" stroke-width="3.2"/>`,
  UK: null, // alias GB
  KR: `<rect width="28" height="20" fill="#fff"/>
       <path d="M14 5.5a4.5 4.5 0 0 1 0 9a2.25 2.25 0 0 1 0-4.5a2.25 2.25 0 0 0 0-4.5z" fill="#cd2e3a"/>
       <path d="M14 14.5a4.5 4.5 0 0 1 0-9a2.25 2.25 0 0 1 0 4.5a2.25 2.25 0 0 0 0 4.5z" fill="#0047a0"/>
       <path d="M4.5 5l3-2.5M5.5 6.3l3-2.5M20.5 2.5l3 2.5M19.5 3.8l3 2.5M4.5 15l3 2.5M20.5 17.5l3-2.5" stroke="#111827" stroke-width="1.1"/>`,
  CA: `<rect width="28" height="20" fill="#fff"/><rect width="7" height="20" fill="#d80621"/><rect x="21" width="7" height="20" fill="#d80621"/><path d="M14 4.5l1.2 3.2 2.5-.8-.8 2.3 1.9 1.2-1.9 1.1.4 1.6-2.8-.4v2.8h-1v-2.8l-2.8.4.4-1.6-1.9-1.1 1.9-1.2-.8-2.3 2.5.8z" fill="#d80621"/>`,
  AU: `<rect width="28" height="20" fill="#00008b"/>
       <rect width="13" height="10" fill="#012169"/>
       <path d="M0 0l13 10M13 0L0 10" stroke="#fff" stroke-width="1.8"/><path d="M6.5 0v10M0 5h13" stroke="#fff" stroke-width="2.6"/><path d="M6.5 0v10M0 5h13" stroke="#c8102e" stroke-width="1.4"/>
       <g fill="#fff"><circle cx="6.5" cy="14.5" r="1.5"/><circle cx="21" cy="5.5" r="1"/><circle cx="23.5" cy="9.5" r=".9"/><circle cx="19" cy="11" r="1"/><circle cx="21" cy="15.5" r="1.1"/></g>`,
  NZ: `<rect width="28" height="20" fill="#00247d"/><rect width="13" height="10" fill="#012169"/><path d="M6.5 0v10M0 5h13" stroke="#fff" stroke-width="2.4"/><path d="M6.5 0v10M0 5h13" stroke="#cc142b" stroke-width="1.3"/><g fill="#cc142b" stroke="#fff" stroke-width=".4"><circle cx="21" cy="5" r="1.1"/><circle cx="24" cy="9" r="1"/><circle cx="18.5" cy="9.5" r="1"/><circle cx="21" cy="15" r="1.2"/></g>`,
  VN: `<rect width="28" height="20" fill="#da251d"/><polygon points="14,4.2 15.5,8.8 20.3,8.8 16.4,11.6 17.9,16.2 14,13.4 10.1,16.2 11.6,11.6 7.7,8.8 12.5,8.8" fill="#ffde00"/>`,
  HK: `<rect width="28" height="20" fill="#de2910"/><g fill="#fff"><circle cx="14" cy="7" r="2"/><circle cx="16.8" cy="9.3" r="2"/><circle cx="15.7" cy="12.6" r="2"/><circle cx="12.3" cy="12.6" r="2"/><circle cx="11.2" cy="9.3" r="2"/></g><circle cx="14" cy="10" r="1.2" fill="#de2910"/>`,
  TW: `<rect width="28" height="20" fill="#fe0000"/><rect width="14" height="10" fill="#000095"/><circle cx="7" cy="5" r="2.7" fill="#fff"/>`,
  TH: `<rect width="28" height="20" fill="#a51931"/><rect y="3.3" width="28" height="13.4" fill="#f4f5f8"/><rect y="6.6" width="28" height="6.8" fill="#2d2a4a"/>`,
  ID: h2("#ce1126", "#fff"),
  PL: h2("#fff", "#dc143c"),
  UA: h2("#0057b7", "#ffd700"),
  RU: h3("#fff", "#0039a6", "#d52b1e"),
  BG: h3("#fff", "#00966e", "#d62612"),
  HU: h3("#cd2a3e", "#fff", "#436f4d"),
  AT: h3("#ed2939", "#fff", "#ed2939"),
  LU: h3("#ef3340", "#fff", "#00a3e0"),
  EE: h3("#0072ce", "#111827", "#fff"),
  LT: h3("#fdb913", "#006a44", "#c1272d"),
  LV: `<rect width="28" height="20" fill="#9e3039"/><rect y="8" width="28" height="4" fill="#fff"/>`,
  IN: `${h3("#ff9933", "#fff", "#138808")}<circle cx="14" cy="10" r="2.2" fill="none" stroke="#000080" stroke-width=".9"/>`,
  ES: `<rect width="28" height="20" fill="#aa151b"/><rect y="5" width="28" height="10" fill="#f1bf00"/><rect x="6" y="7.5" width="3" height="5" rx=".6" fill="#aa151b"/>`,
  PT: `<rect width="11" height="20" fill="#006600"/><rect x="11" width="17" height="20" fill="#ff0000"/><circle cx="11" cy="10" r="3.4" fill="#ffcc00"/>`,
  CH: `<rect width="28" height="20" fill="#d52b1e"/><rect x="12" y="4.5" width="4" height="11" fill="#fff"/><rect x="8.5" y="8" width="11" height="4" fill="#fff"/>`,
  SE: nordic("#006aa7", "#fecc00"),
  FI: nordic("#fff", "#003580"),
  DK: nordic("#c60c30", "#fff"),
  NO: nordic("#ba0c2f", "#fff", "#00205b"),
  CZ: `${h2("#fff", "#d7141a")}<polygon points="0,0 13,10 0,20" fill="#11457e"/>`,
  SK: `${h3("#fff", "#0b4ea2", "#ee1c25")}<rect x="5" y="6.5" width="4.5" height="6" rx="1.5" fill="#ee1c25" stroke="#fff" stroke-width=".6"/>`,
  RS: h3("#c6363c", "#0c4076", "#fff"),
  HR: h3("#ff0000", "#fff", "#171796"),
  GR: `<rect width="28" height="20" fill="#0d5eaf"/><path d="M0 2.2h28v2.2H0zm0 4.4h28v2.2H0zm0 4.4h28v2.2H0zm0 4.4h28v2.2H0z" fill="#fff"/><rect width="10" height="11" fill="#0d5eaf"/><rect x="4" width="2" height="11" fill="#fff"/><rect y="4.5" width="10" height="2" fill="#fff"/>`,
  BR: `<rect width="28" height="20" fill="#009c3b"/><polygon points="14,2.5 25,10 14,17.5 3,10" fill="#ffdf00"/><circle cx="14" cy="10" r="3.8" fill="#002776"/>`,
  AR: `${h3("#74acdf", "#fff", "#74acdf")}<circle cx="14" cy="10" r="2" fill="#f6b40e"/>`,
  CL: `<rect width="28" height="10" fill="#fff"/><rect y="10" width="28" height="10" fill="#d52b1e"/><rect width="10" height="10" fill="#0039a6"/><circle cx="5" cy="5" r="1.8" fill="#fff"/>`,
  CO: `<rect width="28" height="10" fill="#fcd116"/><rect y="10" width="28" height="5" fill="#003893"/><rect y="15" width="28" height="5" fill="#ce1126"/>`,
  EC: `<rect width="28" height="10" fill="#ffdd00"/><rect y="10" width="28" height="5" fill="#034ea2"/><rect y="15" width="28" height="5" fill="#ed1c24"/><circle cx="14" cy="10" r="2" fill="#8b5a2b"/>`,
  TR: `<rect width="28" height="20" fill="#e30a17"/><circle cx="11.5" cy="10" r="4.3" fill="#fff"/><circle cx="12.8" cy="10" r="3.4" fill="#e30a17"/><circle cx="16.5" cy="10" r="1.2" fill="#fff"/>`,
  MY: `<rect width="28" height="20" fill="#fff"/><path d="M0 0h28v2H0zm0 4h28v2H0zm0 4h28v2H0zm0 4h28v2H0zm0 4h28v2H0z" fill="#cc0001"/><rect width="14" height="11" fill="#010066"/><circle cx="6.5" cy="5.5" r="3" fill="#ffcc00"/><circle cx="7.7" cy="5.5" r="2.4" fill="#010066"/>`,
  PH: `<rect width="28" height="10" fill="#0038a8"/><rect y="10" width="28" height="10" fill="#ce1126"/><polygon points="0,0 11,10 0,20" fill="#fff"/><circle cx="4.2" cy="10" r="2" fill="#fcd116"/>`,
  BD: `<rect width="28" height="20" fill="#006a4e"/><circle cx="12.5" cy="10" r="4.8" fill="#f42a41"/>`,
  PK: `<rect width="28" height="20" fill="#01411c"/><rect width="7" height="20" fill="#fff"/><circle cx="17.5" cy="10" r="4" fill="#fff"/><circle cx="18.8" cy="9.2" r="3.3" fill="#01411c"/>`,
  AE: `<rect width="28" height="6.67" fill="#00732f"/><rect y="6.67" width="28" height="6.67" fill="#fff"/><rect y="13.34" width="28" height="6.66" fill="#111827"/><rect width="7" height="20" fill="#ff0000"/>`,
  IL: `<rect width="28" height="20" fill="#fff"/><rect y="2.5" width="28" height="2.4" fill="#0038b8"/><rect y="15.1" width="28" height="2.4" fill="#0038b8"/><polygon points="14,6.4 17,12 11,12" fill="none" stroke="#0038b8" stroke-width="1"/><polygon points="14,13.6 17,8 11,8" fill="none" stroke="#0038b8" stroke-width="1"/>`,
  ZA: `<rect width="28" height="10" fill="#e03c31"/><rect y="10" width="28" height="10" fill="#001489"/><path d="M0 0l12 10L0 20" fill="#111827"/><path d="M0 0l12 10L0 20M12 10h16" fill="none" stroke="#fff" stroke-width="5"/><path d="M0 0l12 10L0 20M12 10h16" fill="none" stroke="#007749" stroke-width="3"/>`,
  EG: `${h3("#ce1126", "#fff", "#111827")}<circle cx="14" cy="10" r="1.6" fill="#c09300"/>`,
  LY: `${h3("#e70013", "#111827", "#239e46")}<circle cx="14" cy="10" r="2" fill="#fff"/><circle cx="14.7" cy="10" r="1.6" fill="#111827"/>`,
  MA: `<rect width="28" height="20" fill="#c1272d"/><circle cx="14" cy="10" r="3.4" fill="none" stroke="#006233" stroke-width="1.3"/>`,
  KZ: `<rect width="28" height="20" fill="#00afca"/><circle cx="14" cy="10" r="3.2" fill="#fec50c"/>`,
  KH: `<rect width="28" height="20" fill="#032ea1"/><rect y="5" width="28" height="10" fill="#e00025"/><rect x="10.5" y="8" width="7" height="5" fill="#fff"/>`,
  CF: `<rect width="28" height="20" fill="#f97316"/><path d="M9.5 13.5h9.5a3 3 0 0 0 .3-6 4.4 4.4 0 0 0-8.4-1.1A3.2 3.2 0 0 0 9.5 13.5z" fill="#fff"/>`,
};
FLAGS.UK = FLAGS.GB;

export function renderFlagSvg(code) {
  const cc = (code || "ZZ").toUpperCase();
  const body = FLAGS[cc];
  if (body) {
    return `<span class="flag-box" title="${cc}"><svg viewBox="0 0 28 20" width="28" height="20" aria-hidden="true">${body}</svg></span>`;
  }
  return `<span class="flag-box flag-fallback" title="${cc}">${cc.slice(0, 2)}</span>`;
}
