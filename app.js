/* CSV와 대화하기 — Google AI Studio(Gemini API) AI 데이터 분석가
 * 서버 없이 브라우저에서 CSV를 읽고, Gemini는 "답변 + 차트 계산식(JSON)"을 돌려주며,
 * 차트 숫자는 앱이 원본 데이터로 직접 계산합니다(환각 방지). */
const $ = (s) => document.querySelector(s);
const API = "https://generativelanguage.googleapis.com/v1beta/models/";
const PALETTE = ["#4338ca", "#0d9488", "#ea580c", "#db2777", "#2563eb", "#65a30d", "#9333ea", "#ca8a04", "#64748b"];
const qs = new URLSearchParams(location.search);

const state = {
  lang: qs.get("lang") || localStorage.getItem("cwc.lang") || "ko",
  key: localStorage.getItem("cwc.key") || "",
  model: localStorage.getItem("cwc.model") || "gemini-2.5-flash",
  ds: null,          // { name, cols:[{name,type,...}], rows:[[...]], demo:bool, csvText }
  chat: JSON.parse(localStorage.getItem("cwc.chat") || "[]"),
  report: JSON.parse(localStorage.getItem("cwc.report") || "null"),
  busy: false,
};
const t = (k) => I18N[state.lang][k] ?? k;
const esc = (s = "") => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const md = (s = "") => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\n/g, "<br>");
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 2800); }
const saveChat = () => { localStorage.setItem("cwc.chat", JSON.stringify(state.chat)); localStorage.setItem("cwc.report", JSON.stringify(state.report)); };

/* ---------- 한국어 조사(와/과, 는/은 …) ---------- */
function josa(w, pair) {
  w = String(w); const c = w.trim().slice(-1).charCodeAt(0);
  const jong = c >= 0xac00 && c <= 0xd7a3 ? (c - 0xac00) % 28 : /[013678]$/.test(w) ? 1 : 0;
  if (pair === "로/으로") return w + (jong && jong !== 8 ? "으로" : "로");
  const [a, b] = pair.split("/"); // 받침 없으면 a, 있으면 b
  return w + (jong ? b : a);
}

/* ---------- 숫자 포맷 ---------- */
function fmt(n) {
  if (n == null || !isFinite(n)) return "-";
  const a = Math.abs(n);
  if (state.lang === "ko") {
    if (a >= 1e8) return (n / 1e8).toFixed(a >= 1e10 ? 0 : 2).replace(/\.(\d*?)0+$/, (m, d) => (d ? "." + d : "")) + "억";
    if (a >= 1e6) return Math.round(n / 1e4).toLocaleString("ko-KR") + "만";
    if (a >= 1e4) return (n / 1e4).toFixed(2).replace(/\.(\d*?)0+$/, (m, d) => (d ? "." + d : "")) + "만";
    return (+n.toFixed(2)).toLocaleString("ko-KR");
  }
  if (a >= 1e9) return (n / 1e9).toFixed(2).replace(/\.(\d*?)0+$/, (m, d) => (d ? "." + d : "")) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(2).replace(/\.(\d*?)0+$/, (m, d) => (d ? "." + d : "")) + "M";
  if (a >= 1e4) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return (+n.toFixed(2)).toLocaleString("en-US");
}

/* ---------- CSV 파싱 & 열 타입 추론 ---------- */
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.slice(0, text.indexOf("\n") >>> 0 || 2000);
  const delim = [",", "\t", ";", "|"].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const toNum = (v) => {
  if (typeof v === "number") return v;
  const s = String(v ?? "").trim().replace(/[,\s₩$€£%원]/g, "");
  return s === "" || isNaN(+s) ? NaN : +s;
};
function profile(header, body) {
  return header.map((name, ci) => {
    const vals = body.map((r) => r[ci]).filter((v) => v !== "" && v != null);
    const nums = vals.map(toNum).filter((x) => !isNaN(x));
    const isDate = vals.length && vals.filter((v) => /^\d{4}[-./]\d{1,2}([-./]\d{1,2})?/.test(v)).length / vals.length > 0.9;
    const type = isDate ? "date" : vals.length && nums.length / vals.length >= 0.9 ? "num" : "text";
    const col = { name: name.trim() || `col${ci + 1}`, type, filled: vals.length };
    if (type === "num") {
      col.sum = nums.reduce((a, b) => a + b, 0); col.mean = col.sum / (nums.length || 1);
      col.min = Math.min(...nums); col.max = Math.max(...nums);
    } else {
      const cnt = {}; vals.forEach((v) => (cnt[v] = (cnt[v] || 0) + 1));
      col.unique = Object.keys(cnt).length;
      col.top = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 8);
      if (type === "date") { const s = [...vals].sort(); col.min = s[0]; col.max = s[s.length - 1]; }
    }
    return col;
  });
}
function loadText(text, name, demo = false) {
  const all = parseCSV(text);
  if (all.length < 2) throw new Error(t("parseFail"));
  const header = all[0], w = header.length;
  const rows = all.slice(1).map((r) => (r.length < w ? [...r, ...Array(w - r.length).fill("")] : r.slice(0, w)));
  const cols = profile(header, rows);
  rows.forEach((r) => cols.forEach((c, i) => { if (c.type === "num") r[i] = toNum(r[i]); }));
  state.ds = { name, cols, rows, demo, csvText: text };
  if (!demo && text.length < 1.5e6) localStorage.setItem("cwc.ds", JSON.stringify({ name, text }));
  else localStorage.setItem("cwc.ds", JSON.stringify({ name, demo: true }));
}

/* ---------- 질의 실행 엔진: Gemini가 만든 spec을 원본 데이터로 정확히 계산 ---------- */
function colIdx(name) {
  if (!name || !state.ds) return -1;
  const n = String(name).trim().toLowerCase();
  return state.ds.cols.findIndex((c) => c.name.toLowerCase() === n);
}
function applyFilters(rows, filters = []) {
  return rows.filter((r) => filters.every((f) => {
    const i = colIdx(f.column); if (i < 0) return true;
    const v = r[i], num = typeof v === "number" && !isNaN(toNum(f.value));
    const a = num ? v : String(v), b = num ? toNum(f.value) : String(f.value);
    switch (f.op) {
      case "eq": return a == b; case "ne": return a != b;
      case "gt": return a > b; case "lt": return a < b; case "gte": return a >= b; case "lte": return a <= b;
      case "contains": return String(v).toLowerCase().includes(String(f.value).toLowerCase());
      default: return true;
    }
  }));
}
function runSpec(spec) {
  const ds = state.ds; if (!ds || !spec || !spec.type || spec.type === "none") return null;
  const xi = colIdx(spec.x), yi = colIdx(spec.y);
  if (xi < 0) return null;
  const rows = applyFilters(ds.rows, spec.filters);
  if (spec.type === "scatter") {
    if (yi < 0) return null;
    const pts = rows.map((r) => [toNum(r[xi]), toNum(r[yi])]).filter(([a, b]) => isFinite(a) && isFinite(b)).slice(0, 2000);
    const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
    let sxy = 0, sxx = 0, syy = 0; pts.forEach(([a, b]) => { sxy += (a - mx) * (b - my); sxx += (a - mx) ** 2; syy += (b - my) ** 2; });
    const xs = pts.map((q) => q[0]), unit = 10 ** Math.floor(Math.log10((Math.max(...xs) - Math.min(...xs) || 1) / 4));
    return { type: "scatter", pts, r: sxy / Math.sqrt(sxx * syy || 1), slope: sxy / (sxx || 1), unit, mx, my, n, spec };
  }
  const agg = spec.agg && spec.agg !== "none" ? spec.agg : yi < 0 ? "count" : "sum";
  const groups = new Map();
  rows.forEach((r) => {
    const k = String(r[xi]); if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(yi < 0 ? 1 : toNum(r[yi]));
  });
  let items = [...groups].map(([label, arr]) => {
    const v = arr.filter((x) => !isNaN(x));
    const s = v.reduce((a, b) => a + b, 0);
    const value = agg === "count" ? arr.length : agg === "avg" ? s / (v.length || 1) : agg === "min" ? Math.min(...v) : agg === "max" ? Math.max(...v) : s;
    return { label, value };
  });
  const sort = spec.sort && spec.sort !== "none" ? spec.sort : spec.type === "line" ? "x_asc" : "y_desc";
  const natural = (a, b) => (isFinite(+a.label) && isFinite(+b.label) ? +a.label - +b.label : a.label.localeCompare(b.label, "ko"));
  items.sort(sort === "x_asc" ? natural : sort === "y_asc" ? (a, b) => a.value - b.value : (a, b) => b.value - a.value);
  const limit = Math.max(1, Math.min(spec.limit || (spec.type === "line" ? 120 : spec.type === "pie" ? 8 : 15), 200));
  if (spec.type === "pie" && items.length > limit) {
    const rest = items.slice(limit - 1).reduce((a, b) => a + b.value, 0);
    items = [...items.slice(0, limit - 1), { label: state.lang === "ko" ? "기타" : "Other", value: rest }];
  } else items = items.slice(0, limit);
  return { type: spec.type, items, agg, total: items.reduce((a, b) => a + b.value, 0), spec, n: rows.length };
}
const aggName = (a) => t({ sum: "sum", avg: "avgA", count: "count", min: "min", max: "max" }[a] || "sum");
function specText(spec, res) {
  if (!res) return "";
  const f = (spec.filters || []).map((x) => `${x.column} ${{ eq: "=", ne: "≠", gt: ">", lt: "<", gte: "≥", lte: "≤", contains: "∋" }[x.op] || x.op} ${x.value}`).join(" AND ");
  const core = res.type === "scatter" ? `${spec.x} × ${spec.y}` : `${res.agg.toUpperCase()}(${res.agg === "count" ? "*" : spec.y}) BY ${spec.x}`;
  return core + (f ? ` WHERE ${f}` : "") + (spec.limit ? ` LIMIT ${spec.limit}` : "");
}

/* ---------- SVG 차트 (의존성 없음) ---------- */
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((s) => m <= s) * p; }
function chartSVG(res) {
  if (!res) return "";
  const title = esc(res.spec.title || "");
  let svg = "";
  if (res.type === "bar") {
    const it = res.items, W = 560, rowH = 26, L = 120, H = it.length * rowH + 10;
    const max = Math.max(...it.map((d) => d.value), 0) || 1;
    svg = `<svg viewBox="0 0 ${W} ${H}">` + it.map((d, i) => {
      const w = Math.max(2, (d.value / max) * (W - L - 70)), y = 5 + i * rowH;
      return `<text x="${L - 8}" y="${y + 16}" text-anchor="end" class="ax">${esc(d.label.length > 16 ? d.label.slice(0, 15) + "…" : d.label)}</text>
        <rect x="${L}" y="${y + 3}" width="${w}" height="${rowH - 8}" rx="4" fill="${i === 0 && res.spec.sort !== "x_asc" ? "#4338ca" : "#818cf8"}"/>
        <text x="${L + w + 6}" y="${y + 16}" class="vl">${fmt(d.value)}</text>`;
    }).join("") + `</svg>`;
  } else if (res.type === "line") {
    const it = res.items, W = 560, H = 250, L = 52, R = 30, T = 14, B = 34;
    const max = niceMax(Math.max(...it.map((d) => d.value))), min = Math.min(0, ...it.map((d) => d.value));
    const X = (i) => L + (it.length === 1 ? (W - L - R) / 2 : (i / (it.length - 1)) * (W - L - R));
    const Y = (v) => T + (1 - (v - min) / (max - min || 1)) * (H - T - B);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((p) => { const v = min + (max - min) * p; return `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="gl"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${fmt(v)}</text>`; }).join("");
    const step = Math.ceil(it.length / 8);
    const xl = it.map((d, i) => ((i % step === 0 && it.length - 1 - i >= step * 0.6) || i === it.length - 1 ? `<text x="${X(i)}" y="${H - 12}" text-anchor="middle" class="ax">${esc(d.label.slice(-7))}</text>` : "")).join("");
    const pts = it.map((d, i) => `${X(i).toFixed(1)},${Y(d.value).toFixed(1)}`);
    const mi = it.reduce((b, d, i) => (d.value > it[b].value ? i : b), 0);
    svg = `<svg viewBox="0 0 ${W} ${H}">${grid}${xl}
      <path d="M${pts[0]} L${pts.join(" L")} L${X(it.length - 1)},${Y(min)} L${X(0)},${Y(min)}Z" fill="#6366f1" opacity=".12"/>
      <polyline points="${pts.join(" ")}" fill="none" stroke="#4338ca" stroke-width="2.5" stroke-linejoin="round"/>
      ${it.map((d, i) => `<circle cx="${X(i)}" cy="${Y(d.value)}" r="${i === mi ? 5 : 3}" fill="${i === mi ? "#ea580c" : "#4338ca"}"/>`).join("")}
      <text x="${X(mi)}" y="${Y(it[mi].value) - 10}" text-anchor="middle" class="vl">${fmt(it[mi].value)}</text></svg>`;
  } else if (res.type === "pie") {
    const R = 70, C = 2 * Math.PI * R, tot = res.total || 1; let off = 0;
    const arcs = res.items.map((d, i) => { const len = (d.value / tot) * C; const s = `<circle r="${R}" cx="100" cy="100" fill="none" stroke="${PALETTE[i % 9]}" stroke-width="36" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 100 100)"/>`; off += len; return s; }).join("");
    const lg = res.items.map((d, i) => `<g transform="translate(225 ${30 + i * 24})"><rect width="12" height="12" rx="3" fill="${PALETTE[i % 9]}"/><text x="20" y="11" class="vl">${esc(d.label.slice(0, 14))}</text><text x="190" y="11" class="ax">${Math.round((d.value / tot) * 100)}% · ${fmt(d.value)}</text></g>`).join("");
    svg = `<svg viewBox="0 0 560 ${Math.max(205, 40 + res.items.length * 24)}">${arcs}<text x="100" y="96" text-anchor="middle" class="ax">${aggName(res.agg)}</text><text x="100" y="116" text-anchor="middle" class="vl" style="font-size:14px">${fmt(tot)}</text>${lg}</svg>`;
  } else if (res.type === "scatter") {
    const W = 560, H = 260, L = 52, R = 16, T = 14, B = 34, p = res.pts;
    const xs = p.map((a) => a[0]), ys = p.map((a) => a[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const X = (v) => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R), Y = (v) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
    const grid = [0, 0.5, 1].map((q) => `<line x1="${L}" x2="${W - R}" y1="${Y(y0 + (y1 - y0) * q)}" y2="${Y(y0 + (y1 - y0) * q)}" class="gl"/><text x="${L - 6}" y="${Y(y0 + (y1 - y0) * q) + 4}" text-anchor="end" class="ax">${fmt(y0 + (y1 - y0) * q)}</text><text x="${X(x0 + (x1 - x0) * q)}" y="${H - 12}" text-anchor="middle" class="ax">${fmt(x0 + (x1 - x0) * q)}</text>`).join("");
    const ty = (x) => res.my + res.slope * (x - res.mx);
    svg = `<svg viewBox="0 0 ${W} ${H}">${grid}${p.map(([a, b]) => `<circle cx="${X(a).toFixed(1)}" cy="${Y(b).toFixed(1)}" r="3.2" fill="#4338ca" opacity=".55"/>`).join("")}
      <line x1="${X(x0)}" y1="${Y(ty(x0))}" x2="${X(x1)}" y2="${Y(ty(x1))}" stroke="#ea580c" stroke-width="2" stroke-dasharray="6 4"/>
      <text x="${W - R}" y="${T + 10}" text-anchor="end" class="vl">r = ${res.r.toFixed(2)} · n = ${res.n}</text>
      <text x="${(L + W) / 2}" y="${H}" text-anchor="middle" class="ax">${esc(res.spec.x)} →</text></svg>`;
  }
  return `<div class="chart">${title ? `<div class="ct">${title}</div>` : ""}${svg}</div>`;
}
function resultTable(res) {
  if (!res || res.type === "scatter") return "";
  return `<details><summary>${t("resultTable")} (${res.items.length})</summary><div class="tablewrap"><table class="tbl"><thead><tr><th>${esc(res.spec.x)}</th><th class="n">${aggName(res.agg)}(${esc(res.agg === "count" ? "*" : res.spec.y)})</th></tr></thead><tbody>${res.items.map((d) => `<tr><td>${esc(d.label)}</td><td class="n">${(+d.value.toFixed(2)).toLocaleString()}</td></tr>`).join("")}</tbody></table></div></details>`;
}

/* ---------- 키 없이도 동작하는 로컬 해설 (데모 · 오프라인) ---------- */
function describe(res) {
  const ko = state.lang === "ko";
  if (!res) return { answer: ko ? "해당 열을 찾지 못했습니다." : "Could not find those columns.", insights: [] };
  if (res.type === "scatter") {
    const r = res.r, s = Math.abs(r) >= 0.7 ? (ko ? "강한" : "strong") : Math.abs(r) >= 0.4 ? (ko ? "뚜렷한" : "moderate") : Math.abs(r) >= 0.2 ? (ko ? "약한" : "weak") : (ko ? "거의 없는" : "almost no");
    const dir = r >= 0 ? (ko ? "양의" : "positive") : (ko ? "음의" : "negative");
    return ko ? { answer: `**${josa(res.spec.x, "와/과")}** **${res.spec.y}** 사이에는 ${s} ${dir} 상관관계가 있습니다(상관계수 r = **${r.toFixed(2)}**, ${res.n}개 행).`, insights: [`${josa(res.spec.x, "가/이")} ${res.unit.toLocaleString()} 늘 때마다 ${josa(res.spec.y, "는/은")} 평균 ${Math.abs(res.slope * res.unit).toPrecision(2)}씩 ${res.slope >= 0 ? "높아집니다" : "낮아집니다"}(추세선 기준).`, "상관관계는 인과관계가 아닙니다. 다른 변수(지점·계절)의 영향도 함께 보세요."] }
      : { answer: `There is a ${s} ${dir} correlation between **${res.spec.x}** and **${res.spec.y}** (r = **${r.toFixed(2)}**, ${res.n} rows).`, insights: [`Every +${res.unit.toLocaleString()} in ${res.spec.x} goes with about ${(res.slope * res.unit).toPrecision(2)} change in ${res.spec.y} (trend line).`, "Correlation is not causation — check other variables (store, season) too."] };
  }
  const it = res.items, top = [...it].sort((a, b) => b.value - a.value), hi = top[0], lo = top[top.length - 1];
  const share = (d) => Math.round((d.value / (res.total || 1)) * 100);
  const A = aggName(res.agg), Y = res.agg === "count" ? (ko ? "건수" : "count") : res.spec.y;
  if (res.type === "line") {
    const a = it[0], b = it[it.length - 1], ch = ((b.value - a.value) / (Math.abs(a.value) || 1)) * 100;
    return ko ? { answer: `**${res.spec.x}**별 ${Y} ${josa(A, "는/은")} ${a.label} ${fmt(a.value)}에서 ${b.label} ${josa(fmt(b.value), "로/으로")}**${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%** 변했습니다. 최고점은 **${hi.label}(${fmt(hi.value)})**, 최저점은 ${lo.label}(${fmt(lo.value)})입니다.`, insights: [`최고점은 최저점의 ${(hi.value / (lo.value || 1)).toFixed(2)}배입니다.`, `전체 기간 평균은 ${fmt(res.total / it.length)}입니다.`] }
      : { answer: `${Y} ${A} by **${res.spec.x}** went from ${fmt(a.value)} (${a.label}) to ${fmt(b.value)} (${b.label}), **${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%**. Peak: **${hi.label} (${fmt(hi.value)})**, low: ${lo.label} (${fmt(lo.value)}).`, insights: [`The peak is ${(hi.value / (lo.value || 1)).toFixed(2)}× the low.`, `Average per period: ${fmt(res.total / it.length)}.`] };
  }
  const sec = top[1];
  const additive = res.agg === "sum" || res.agg === "count";
  return ko ? { answer: `${Y} ${A} 기준 1위는 **${hi.label}(${fmt(hi.value)})**${additive ? `${josa(fmt(hi.value), "로/으로").slice(fmt(hi.value).length)} 전체의 **${share(hi)}%**를 차지합니다` : "입니다"}.${sec ? ` 2위는 ${sec.label}(${fmt(sec.value)}), 최하위는 ${lo.label}(${fmt(lo.value)})입니다.` : ""}`, insights: [sec ? `1위와 2위의 차이는 ${fmt(hi.value - sec.value)}(${(((hi.value - sec.value) / (sec.value || 1)) * 100).toFixed(1)}%)입니다.` : "", `1위는 최하위의 ${(hi.value / (lo.value || 1)).toFixed(2)}배입니다.`].filter(Boolean) }
    : { answer: `By ${Y} ${A}, **${hi.label} (${fmt(hi.value)})** ranks first${additive ? `, **${share(hi)}%** of the total` : ""}.${sec ? ` Second is ${sec.label} (${fmt(sec.value)}); last is ${lo.label} (${fmt(lo.value)}).` : ""}`, insights: [sec ? `Gap between #1 and #2: ${fmt(hi.value - sec.value)} (${(((hi.value - sec.value) / (sec.value || 1)) * 100).toFixed(1)}%).` : "", `#1 is ${(hi.value / (lo.value || 1)).toFixed(2)}× the last.`].filter(Boolean) };
}

/* ---------- 샘플 데이터: 가상의 카페 체인 '달빛커피' 2026년 매출 ---------- */
const DEMO_COLS = {
  ko: { month: "월", store: "지점", category: "분류", units: "판매수량", revenue: "매출", rating: "평점" },
  en: { month: "month", store: "store", category: "category", units: "units", revenue: "revenue", rating: "rating" },
};
const DEMO_VALS = {
  ko: { stores: ["성수점", "해운대점", "판교점", "제주점"], cats: ["음료", "디저트", "원두"] },
  en: { stores: ["Seongsu", "Haeundae", "Pangyo", "Jeju"], cats: ["Drinks", "Dessert", "Beans"] },
};
function demoCSV(lang) {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const C = DEMO_COLS[lang], V = DEMO_VALS[lang];
  const scale = [1.25, 1.05, 0.95, 0.7], price = [5200, 6800, 18000], base = [2400, 900, 260];
  const lines = [[C.month, C.store, C.category, C.units, C.revenue, C.rating].join(",")];
  for (let m = 1; m <= 12; m++) for (let s = 0; s < 4; s++) for (let c = 0; c < 3; c++) {
    const season = c === 0 ? 1 + 0.35 * Math.sin(((m - 3) / 12) * 2 * Math.PI) : c === 2 ? 1 + 0.3 * Math.cos(((m - 1) / 12) * 2 * Math.PI) : 1 + (m === 12 ? 0.4 : 0);
    const tour = s === 1 && m >= 7 && m <= 8 ? 1.45 : s === 3 && (m === 4 || m === 10) ? 1.3 : 1;
    const units = Math.round(base[c] * scale[s] * season * tour * (0.88 + rnd() * 0.24) * (1 + m * 0.01));
    const rating = Math.min(4.95, 3.85 + units / (base[c] * 3.2) + rnd() * 0.3 + (s === 0 ? 0.12 : 0)).toFixed(2);
    lines.push([`2026-${String(m).padStart(2, "0")}`, V.stores[s], V.cats[c], units, units * price[c], rating].join(","));
  }
  return lines.join("\n");
}
// 추천 질문 = 질문 문장 + 계산식(spec). 키가 없으면 로컬 해설, 키가 있으면 Gemini가 답합니다.
function demoSuggestions() {
  const C = DEMO_COLS[state.ds?.lang || state.lang], V = DEMO_VALS[state.ds?.lang || state.lang];
  return [
    { id: "d1", ko: "지점별 총 매출 순위를 보여줘", en: "Rank stores by total revenue", kw: ["지점", "매장", "순위", "store", "rank"], spec: { type: "bar", x: C.store, y: C.revenue, agg: "sum", sort: "y_desc", title: `${C.store} × ${C.revenue}` } },
    { id: "d2", ko: "월별 매출 추이는 어때?", en: "How does revenue trend by month?", kw: ["월별", "추이", "트렌드", "month", "trend"], spec: { type: "line", x: C.month, y: C.revenue, agg: "sum", sort: "x_asc", title: `${C.month} × ${C.revenue}` } },
    { id: "d3", ko: "분류별 매출 비중은?", en: "Revenue share by category?", kw: ["분류", "비중", "카테고리", "category", "share"], spec: { type: "pie", x: C.category, y: C.revenue, agg: "sum", title: `${C.category} × ${C.revenue}` } },
    { id: "d4", ko: "판매수량과 평점은 관계가 있어?", en: "Are units and rating related?", kw: ["관계", "상관", "평점", "correl", "relat"], spec: { type: "scatter", x: C.units, y: C.rating, title: `${C.units} × ${C.rating}` } },
    { id: "d5", ko: "여름(6~8월) 음료가 가장 잘 팔린 지점은?", en: "Which store sold the most drinks in summer (Jun–Aug)?", kw: ["여름", "음료", "summer", "drink"], spec: { type: "bar", x: C.store, y: C.units, agg: "sum", sort: "y_desc", title: `${V.cats[0]} · 06~08`, filters: [{ column: C.category, op: "eq", value: V.cats[0] }, { column: C.month, op: "gte", value: "2026-06" }, { column: C.month, op: "lte", value: "2026-08" }] } },
    { id: "d6", ko: "지점별 평균 평점은?", en: "Average rating by store?", kw: ["평균", "평점", "만족", "average", "rating"], spec: { type: "bar", x: C.store, y: C.rating, agg: "avg", sort: "y_desc", title: `${C.store} × avg(${C.rating})` } },
  ];
}
function autoSuggestions() {
  const cs = state.ds.cols, n = state.ds.rows.length, num = cs.filter((c) => c.type === "num"), cat = cs.filter((c) => c.type === "text" && c.unique >= 2 && c.unique <= 40 && (c.unique < n * 0.8 || n < 6)).sort((a, b) => a.unique - b.unique), dt = cs.find((c) => c.type === "date");
  const ko = state.lang === "ko", out = [];
  if (cat[0] && num[0]) out.push({ q: ko ? `${cat[0].name}별 ${num[0].name} 합계 순위는?` : `Rank ${cat[0].name} by total ${num[0].name}`, spec: { type: "bar", x: cat[0].name, y: num[0].name, agg: "sum", sort: "y_desc" } });
  if (dt && num[0]) out.push({ q: ko ? `${dt.name}별 ${num[0].name} 추이는?` : `${num[0].name} trend by ${dt.name}`, spec: { type: "line", x: dt.name, y: num[0].name, agg: "sum", sort: "x_asc" } });
  if (cat[1] || cat[0]) { const c = cat[1] || cat[0]; out.push({ q: ko ? `${c.name} 구성 비율은?` : `Share of rows by ${c.name}`, spec: { type: "pie", x: c.name, agg: "count" } }); }
  if (num[1]) out.push({ q: ko ? `${josa(num[0].name, "와/과")} ${num[1].name}의 관계는?` : `Relationship between ${num[0].name} and ${num[1].name}?`, spec: { type: "scatter", x: num[0].name, y: num[1].name } });
  if (cat[0] && num[1]) out.push({ q: ko ? `${cat[0].name}별 ${num[1].name} 평균은?` : `Average ${num[1].name} by ${cat[0].name}`, spec: { type: "bar", x: cat[0].name, y: num[1].name, agg: "avg", sort: "y_desc" } });
  return out.map((s, i) => ({ id: "a" + i, ...s }));
}
const suggestions = () => (!state.ds ? [] : state.ds.demo ? demoSuggestions() : autoSuggestions());
const sugById = (id) => suggestions().find((s) => s.id === id);
const sugText = (s) => s.q || s[state.lang];

/* ---------- Gemini 호출 ---------- */
async function gemini(contents, schema, system) {
  const body = { contents, generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: schema } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const r = await fetch(API + encodeURIComponent(state.model) + ":generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": state.key },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || r.statusText);
  return JSON.parse(j.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "{}");
}
const CHART_SCHEMA = {
  type: "OBJECT",
  properties: {
    type: { type: "STRING", enum: ["bar", "line", "pie", "scatter", "none"] },
    x: { type: "STRING", description: "그룹 기준(또는 산점도 X) 열 이름 — 정확히 일치" },
    y: { type: "STRING", description: "값 열 이름 (count면 비워도 됨)" },
    agg: { type: "STRING", enum: ["sum", "avg", "count", "min", "max", "none"] },
    sort: { type: "STRING", enum: ["x_asc", "y_desc", "y_asc", "none"] },
    limit: { type: "INTEGER" },
    title: { type: "STRING" },
    filters: { type: "ARRAY", items: { type: "OBJECT", properties: { column: { type: "STRING" }, op: { type: "STRING", enum: ["eq", "ne", "gt", "lt", "gte", "lte", "contains"] }, value: { type: "STRING" } }, required: ["column", "op", "value"] } },
  },
  required: ["type"],
};
const ANSWER_SCHEMA = {
  type: "OBJECT",
  properties: {
    answer: { type: "STRING", description: "질문에 대한 2~4문장 답. 구체적 숫자 포함. **굵게** 허용" },
    insights: { type: "ARRAY", items: { type: "STRING" }, description: "추가 인사이트 2~3개" },
    chart: CHART_SCHEMA,
    followups: { type: "ARRAY", items: { type: "STRING" }, description: "이어서 물어볼 만한 질문 3개" },
  },
  required: ["answer", "chart"],
};
function dataContext() {
  const ds = state.ds;
  const cols = ds.cols.map((c) => c.type === "num"
    ? `- ${c.name} (number) sum=${+c.sum.toFixed(2)} mean=${+c.mean.toFixed(2)} min=${c.min} max=${c.max}`
    : `- ${c.name} (${c.type}) unique=${c.unique}${c.min ? ` range=${c.min}~${c.max}` : ""} top=${c.top.map(([v, n]) => `${v}(${n})`).join(", ")}`).join("\n");
  const full = ds.csvText.length <= 60000;
  const rows = full ? ds.csvText : ds.csvText.split(/\r?\n/).slice(0, 41).join("\n");
  return `파일: ${ds.name} / ${ds.rows.length}행 ${ds.cols.length}열\n열 정보:\n${cols}\n\n${full ? "전체 데이터(CSV)" : "처음 40행 샘플(전체가 아님 — 위 통계를 활용)"}:\n${rows}`;
}
const SYSTEM = () => `당신은 친절하고 정확한 데이터 분석가입니다. 사용자가 올린 CSV에 대해 ${t("lang")}로 답하세요.
- chart에는 질문에 가장 알맞은 차트 계산식을 넣으세요. 앱이 이 계산식으로 원본 전체 데이터를 직접 집계해 차트를 그립니다.
- x, y, filters.column은 반드시 열 목록의 이름과 정확히 같아야 합니다. 차트가 필요 없으면 type="none".
- 시계열은 line + sort=x_asc, 순위는 bar + y_desc, 구성비는 pie, 두 숫자 열의 관계는 scatter.
- answer에는 데이터에서 확인한 구체적 숫자를 넣고, 추측은 추측이라고 밝히세요.

${dataContext()}`;

/* ---------- 대화 ---------- */
async function ask(text, sid) {
  if (!state.ds || state.busy) return;
  const sug = sid ? sugById(sid) : null;
  state.chat.push({ role: "user", text, sid });
  if (!state.key) {
    let pick = sug;
    if (!pick) { // 데모: 키워드가 가장 많이 겹치는 추천 질문으로 답
      const lo = text.toLowerCase();
      const scored = suggestions().map((s) => [s, (s.kw || []).filter((k) => lo.includes(k)).length + (sugText(s).split(/\s+/).filter((w) => w.length > 1 && lo.includes(w.toLowerCase())).length)]).sort((a, b) => b[1] - a[1]);
      if (scored[0]?.[1] > 0) pick = scored[0][0];
    }
    if (pick) state.chat.push({ role: "bot", local: true, spec: pick.spec, sid: pick.id, note: sug ? "" : "demoMatched" });
    else state.chat.push({ role: "bot", answer: t("needKey"), err: true });
    saveChat(); renderChat(); return;
  }
  state.busy = true; renderChat();
  try {
    const hist = state.chat.slice(-9, -1).map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.role === "user" ? m.text : (m.answer || "") }] }));
    const r = await gemini([...hist, { role: "user", parts: [{ text }] }], ANSWER_SCHEMA, SYSTEM());
    state.chat.push({ role: "bot", answer: r.answer, insights: r.insights || [], spec: r.chart, followups: r.followups || [] });
  } catch (e) {
    state.chat.push({ role: "bot", answer: `${t("fail")}: ${e.message}`, err: true });
  }
  state.busy = false; saveChat(); renderChat();
}

async function genReport() {
  if (!state.ds) return;
  const box = $("#report");
  if (!state.key) { state.report = { demo: true }; saveChat(); renderReport(); return; }
  box.classList.add("muted"); box.textContent = t("thinking");
  try {
    const r = await gemini([{ role: "user", parts: [{ text: `이 데이터셋을 처음 보는 사람에게 ${t("lang")}로 설명하세요. summary: 2~3문장(무엇에 관한 데이터인지, 기간·규모), highlights: 눈여겨볼 점 3개(숫자 포함), questions: 이 데이터에 물어보면 좋은 질문 4개.\n\n${dataContext()}` }] }],
      { type: "OBJECT", properties: { summary: { type: "STRING" }, highlights: { type: "ARRAY", items: { type: "STRING" } }, questions: { type: "ARRAY", items: { type: "STRING" } } }, required: ["summary", "highlights", "questions"] });
    state.report = r; saveChat(); renderReport();
  } catch (e) { box.textContent = `${t("fail")}: ${e.message}`; }
}
function demoReport() {
  const ko = state.lang === "ko", c = state.ds.cols, rev = c[4], C = DEMO_COLS[state.ds.lang];
  const best = runSpec({ type: "line", x: C.month, y: C.revenue, agg: "sum" }).items.reduce((a, b) => (b.value > a.value ? b : a));
  const st = runSpec({ type: "bar", x: C.store, y: C.revenue, agg: "sum" }).items;
  return ko ? { summary: `가상의 카페 체인 '달빛커피' 4개 지점의 2026년 1~12월 분류별(음료·디저트·원두) 월간 매출 데이터입니다. 총 ${state.ds.rows.length}행, 총매출은 ${fmt(rev.sum)}원입니다.`, highlights: [`매출 1위 지점은 ${st[0].label}(${fmt(st[0].value)}원), 최하위는 ${st[st.length - 1].label}입니다.`, `월 매출이 가장 높은 달은 ${best.label}(${fmt(best.value)}원)입니다.`, `평점은 ${c[5].min}~${c[5].max} 범위이며 평균 ${c[5].mean.toFixed(2)}점입니다.`] }
    : { summary: `Monthly 2026 sales of the fictional coffee chain "Moonlight Coffee" — 4 stores × 3 categories (drinks, dessert, beans). ${state.ds.rows.length} rows, total revenue ₩${fmt(rev.sum)}.`, highlights: [`Top store: ${st[0].label} (₩${fmt(st[0].value)}); lowest: ${st[st.length - 1].label}.`, `Best month: ${best.label} (₩${fmt(best.value)}).`, `Ratings range ${c[5].min}–${c[5].max}, mean ${c[5].mean.toFixed(2)}.`] };
}

/* ---------- 렌더링 ---------- */
function renderData() {
  const ds = state.ds, on = !!ds;
  $("#dataCard").hidden = !on; $("#reportCard").hidden = !on; $("#drop").hidden = on;
  if (!on) return;
  $("#dsMeta").textContent = `${ds.name} · ${ds.rows.length.toLocaleString()} ${t("rows")} · ${ds.cols.length} ${t("cols")}`;
  $("#profile").innerHTML = ds.cols.map((c) => `<div class="col"><b title="${esc(c.name)}">${esc(c.name)}</b><i class="${c.type}">${t(c.type)}</i>
    <span>${c.type === "num" ? `${t("avg")} ${fmt(c.mean)}<br>${fmt(c.min)} ~ ${fmt(c.max)}` : c.type === "date" ? `${esc(c.min)}<br>~ ${esc(c.max)}` : `${t("uniq")} ${c.unique}<br>${esc(c.top.slice(0, 2).map((x) => x[0]).join(", "))}`}</span></div>`).join("");
  $("#preview").innerHTML = `<thead><tr>${ds.cols.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr></thead><tbody>` +
    ds.rows.slice(0, 8).map((r) => `<tr>${r.map((v, i) => `<td class="${ds.cols[i].type === "num" ? "n" : ""}">${esc(typeof v === "number" ? v.toLocaleString() : v)}</td>`).join("")}</tr>`).join("") + "</tbody>";
}
function renderReport() {
  const box = $("#report"), r = state.report?.demo && state.ds?.demo ? demoReport() : state.report;
  if (!r || r.demo) { box.classList.add("muted"); box.innerHTML = t("reportEmpty"); return; }
  box.classList.remove("muted");
  box.innerHTML = `${md(r.summary)}<ul>${(r.highlights || []).map((h) => `<li>${md(h)}</li>`).join("")}</ul>`;
}
function renderChat() {
  const box = $("#msgs");
  if (!state.ds) { box.innerHTML = `<div class="empty"><div class="big">💬</div>${t("chatEmpty")}</div>`; }
  else if (!state.chat.length && !state.busy) { box.innerHTML = `<div class="empty"><div class="big">💬</div>${esc(state.ds.name)} ${t("loaded")} ✓<br>${t("suggest")} ↓</div>`; }
  else {
    box.innerHTML = state.chat.map((m) => {
      if (m.role === "user") { const s = m.sid && sugById(m.sid); return `<div class="m user">${esc(s ? sugText(s) : m.text)}</div>`; }
      if (m.err) return `<div class="m bot"><div class="ans">${esc(m.answer)}</div></div>`;
      const res = runSpec(m.spec);
      const d = m.local ? describe(res) : { answer: m.answer, insights: m.insights };
      return `<div class="m bot">${m.note ? `<div class="note">${t(m.note)}</div>` : ""}<div class="ans">${md(d.answer)}</div>
        ${chartSVG(res)}${d.insights?.length ? `<ul class="ins">${d.insights.map((x) => `<li>${md(x)}</li>`).join("")}</ul>` : ""}
        ${res ? `<span class="spec">${esc(specText(m.spec, res))}</span>` : ""}${resultTable(res)}
        ${m.followups?.length ? `<div class="fups">${m.followups.map((f) => `<button class="chip" data-q="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : ""}</div>`;
    }).join("") + (state.busy ? `<div class="m bot"><span class="muted">${t("thinking")}</span> <span class="dots"><span></span><span></span><span></span></span></div>` : "");
  }
  box.scrollTop = box.scrollHeight;
  const sugs = suggestions(), extra = state.report && !state.report.demo ? (state.report.questions || []) : [];
  $("#chips").innerHTML = sugs.map((s) => `<button class="chip" data-sid="${s.id}">${esc(sugText(s))}</button>`).join("") + extra.map((q) => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join("");
  $("#q").disabled = !state.ds || state.busy;
}
function render() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.innerHTML = t(el.dataset.i18n); });
  $("#langBtn").textContent = state.lang === "ko" ? "EN" : "한국어";
  $("#q").placeholder = t("placeholder");
  renderData(); renderReport(); renderChat();
}

/* ---------- 파일 · 데모 ---------- */
async function readFile(file) {
  if (file.size > 5e6) return toast(t("tooBig"));
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { text = new TextDecoder("euc-kr").decode(buf); } // 엑셀 한글 CSV(CP949) 대응
  try { loadText(text, file.name); state.chat = []; state.report = null; saveChat(); render(); toast(`${file.name} ${t("loaded")}`); }
  catch (e) { toast(e.message); }
}
function loadDemo(silent) {
  loadText(demoCSV(state.lang), state.lang === "ko" ? "dalbit_coffee_2026.csv" : "moonlight_coffee_2026.csv", true);
  state.ds.lang = state.lang;
  if (!silent) toast(t("demoLoaded"));
}
function startDemo() {
  loadDemo();
  state.chat = [{ role: "user", sid: "d1" }, { role: "bot", local: true, sid: "d1", spec: demoSuggestions()[0].spec }, { role: "user", sid: "d2" }, { role: "bot", local: true, sid: "d2", spec: demoSuggestions()[1].spec }];
  state.report = { demo: true }; saveChat(); render();
}
// 언어를 바꾸면 샘플 데이터도 해당 언어로 다시 만들고, 추천 질문 답변의 계산식을 새 열 이름으로 갱신
function relangDemo() {
  loadDemo(true);
  const sug = demoSuggestions();
  state.chat = state.chat.map((m) => (m.role === "bot" && m.sid ? { ...m, spec: sug.find((s) => s.id === m.sid)?.spec } : m));
  saveChat();
}

/* ---------- 이벤트 ---------- */
function openKey() { $("#keyIn").value = state.key; $("#modelIn").value = state.model; $("#keyDlg").showModal(); }
$("#keyBtn").onclick = openKey;
$("#keySave").onclick = () => {
  state.key = $("#keyIn").value.trim(); state.model = $("#modelIn").value.trim() || "gemini-2.5-flash";
  localStorage.setItem("cwc.key", state.key); localStorage.setItem("cwc.model", state.model); toast(t("saved"));
};
$("#langBtn").onclick = () => {
  state.lang = state.lang === "ko" ? "en" : "ko"; localStorage.setItem("cwc.lang", state.lang);
  if (state.ds?.demo) relangDemo();
  render();
};
$("#pickBtn").onclick = (e) => { e.stopPropagation(); $("#file").click(); };
$("#demoBtn").onclick = (e) => { e.stopPropagation(); startDemo(); };
$("#newBtn").onclick = () => { state.ds = null; state.chat = []; state.report = null; localStorage.removeItem("cwc.ds"); saveChat(); render(); };
$("#file").onchange = (e) => { if (e.target.files[0]) readFile(e.target.files[0]); e.target.value = ""; };
const drop = $("#drop");
drop.addEventListener("click", (e) => { if (!e.target.closest("button")) $("#file").click(); });
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
$("#reportBtn").onclick = genReport;
$("#clearChat").onclick = () => { state.chat = []; saveChat(); renderChat(); };
$("#askForm").onsubmit = (e) => { e.preventDefault(); const v = $("#q").value.trim(); if (v) { $("#q").value = ""; ask(v); } };
document.addEventListener("click", (e) => {
  const c = e.target.closest(".chip"); if (!c) return;
  if (c.dataset.sid) { const s = sugById(c.dataset.sid); ask(sugText(s), s.id); } else ask(c.dataset.q);
});

/* ---------- 시작 ---------- */
(function init() {
  const saved = JSON.parse(localStorage.getItem("cwc.ds") || "null");
  if (qs.has("demo")) { startDemo(); return; }
  if (saved?.demo) loadDemo(true);
  else if (saved?.text) { try { loadText(saved.text, saved.name); } catch { state.chat = []; } }
  render();
})();
