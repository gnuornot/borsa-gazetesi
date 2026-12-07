"use strict";

const $ = (id) => document.getElementById(id);
const H = { "X-Requested-With": "finans-paneli" };
const TZ = "Europe/Istanbul";
const fmtDT = new Intl.DateTimeFormat("tr-TR", { dateStyle: "short", timeStyle: "short", timeZone: TZ });
const num = (v, d = 2) => v == null ? "—" : v.toLocaleString("tr-TR", { minimumFractionDigits: d, maximumFractionDigits: d });
const signed = (v, d = 2) => v == null ? "—" : (v > 0 ? "+" : "") + num(v, d);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const SVGNS = "http://www.w3.org/2000/svg";

let watch = [];          // [{symbol, favorite}]
let quotes = {};         // symbol -> 1G verisi
let selected = null;
let range = "1G";
let news = null, lang = "all";

$("today").textContent = new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "long", timeZone: TZ }).format(new Date());

// ---------- takip listesi ----------
// Kayıtlar sırayla gönderilir; her istek o anki listenin kopyasını taşır, yanıt yerel listeyi ezmez.
let saveChain = Promise.resolve();
function saveWatch() {
  const body = JSON.stringify(watch);
  saveChain = saveChain.then(async () => {
    try {
      const r = await fetch("/api/watchlist", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body });
      if (!r.ok) throw new Error();
    } catch { setStatus("Takip listesi kaydedilemedi; sunucu çalışıyor mu?", "err"); }
  });
  return saveChain;
}

function sparkline(points, up) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", "0 0 84 34"); svg.setAttribute("class", "spark"); svg.setAttribute("aria-hidden", "true");
  if (!points || points.length < 2) return svg;
  const [min, span] = scale(points.map((p) => p[1]));
  const d = points.map((p, i) => `${(i / (points.length - 1) * 82 + 1).toFixed(1)},${(32 - (p[1] - min) / span * 30).toFixed(1)}`).join(" ");
  const pl = document.createElementNS(SVGNS, "polyline");
  pl.setAttribute("points", d); pl.setAttribute("fill", "none"); pl.setAttribute("stroke-width", "1.6");
  pl.style.stroke = up ? "var(--spark-up)" : "var(--spark-down)";
  svg.append(pl);
  return svg;
}

// Dikey ölçek en az fiyatın %0,3'ü kadar olur; çok küçük gürültü büyük çöküş gibi görünmez.
function scale(ys) {
  const lo = Math.min(...ys), hi = Math.max(...ys), mid = (lo + hi) / 2;
  const span = Math.max(hi - lo, Math.abs(mid) * 0.003) || 1;
  return [mid - span / 2, span];
}

function badgeClass(q) { return !q || q.change == null ? "flat" : q.change > 0 ? "up" : q.change < 0 ? "down" : "flat"; }

function renderWatch() {
  const favs = $("favs"), others = $("others");
  favs.replaceChildren(); others.replaceChildren();
  for (const item of watch) {
    const q = quotes[item.symbol];
    const li = el("li"); li.tabIndex = 0;
    if (item.symbol === selected) li.classList.add("active");
    const star = el("button", "star", item.favorite ? "★" : "☆");
    star.type = "button"; star.setAttribute("aria-pressed", String(item.favorite));
    star.title = item.favorite ? "Favorilerden çıkar" : "Favorilere ekle";
    star.addEventListener("click", (e) => { e.stopPropagation(); toggleFav(item.symbol); });
    const name = el("div", "w-name");
    name.append(el("strong", null, q ? q.name : item.symbol), el("span", null, q ? (q.description || item.symbol) : (q === null ? "veri alınamadı" : "yükleniyor…")));
    const price = el("div", "w-price");
    price.append(el("strong", null, q ? num(q.price) : "—"), el("span", "badge " + badgeClass(q), q ? signed(q.change) : "—"));
    const rm = el("button", "remove", "✕"); rm.type = "button"; rm.title = "Listeden çıkar";
    rm.setAttribute("aria-label", item.symbol + " listeden çıkar");
    rm.addEventListener("click", (e) => { e.stopPropagation(); removeSym(item.symbol); });
    li.append(star, name, sparkline(q && q.points, q && q.change >= 0), price, rm);
    li.addEventListener("click", () => select(item.symbol));
    li.addEventListener("keydown", (e) => { if (e.key === "Enter") select(item.symbol); });
    (item.favorite ? favs : others).append(li);
  }
  if (!favs.children.length) favs.append(el("li", "note", "Yıldıza basarak favori ekleyin; favoriler en üstte görünür."));
}

async function loadQuote(sym) {
  try {
    const r = await fetch(`/api/quote?symbol=${encodeURIComponent(sym)}&range=1G`);
    quotes[sym] = r.ok ? await r.json() : null;
  } catch { quotes[sym] = null; }
}

async function loadAllQuotes() {
  await Promise.all(watch.map((w) => loadQuote(w.symbol)));
  renderWatch();
  if (selected && !chartHover) renderSelectedHeader(quotes[selected]);
}

async function toggleFav(sym) {
  const it = watch.find((w) => w.symbol === sym); if (!it) return;
  it.favorite = !it.favorite;
  renderWatch(); updateSelFav(); await saveWatch();
}

async function removeSym(sym) {
  watch = watch.filter((w) => w.symbol !== sym);
  delete quotes[sym];
  if (selected === sym) selected = watch[0] ? watch[0].symbol : null;
  renderWatch(); if (selected) select(selected);
  await saveWatch();
}

async function addSym(sym) {
  if (!watch.some((w) => w.symbol === sym)) {
    watch.push({ symbol: sym, favorite: false });
    await saveWatch();
    await loadQuote(sym);
  }
  renderWatch(); select(sym);
}

// ---------- arama ----------
let searchTimer;
$("search").addEventListener("input", (e) => {
  clearTimeout(searchTimer);
  const q = e.target.value.trim();
  if (!q) { $("results").hidden = true; return; }
  searchTimer = setTimeout(async () => {
    const box = $("results"); box.replaceChildren();
    try {
      const r = await fetch("/api/search?q=" + encodeURIComponent(q));
      const items = r.ok ? await r.json() : [];
      if (!items.length) box.append(el("li", "note", "Sonuç yok"));
      for (const it of items) {
        const b = el("button", null, `${it.symbol} — ${it.name}${it.exchange ? " (" + it.exchange + ")" : ""}`);
        b.type = "button";
        b.addEventListener("click", () => { box.hidden = true; $("search").value = ""; addSym(it.symbol); });
        const li = el("li"); li.append(b); box.append(li);
      }
    } catch { box.append(el("li", "note", "Arama yapılamadı")); }
    box.hidden = false;
  }, 300);
});
$("search-form").addEventListener("submit", (e) => e.preventDefault());
document.addEventListener("click", (e) => { if (!$("search-form").contains(e.target)) $("results").hidden = true; });

// ---------- seçili sembol ----------
const RANGES = ["1G", "5G", "1A", "6A", "1Y", "5Y"];
const rangesBox = document.querySelector(".ranges");
for (const r of RANGES) {
  const b = el("button", null, r); b.type = "button"; b.dataset.r = r;
  b.setAttribute("aria-pressed", String(r === range));
  b.addEventListener("click", () => { range = r; rangesBox.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); loadChart(); });
  rangesBox.append(b);
}

function updateSelFav() {
  const it = watch.find((w) => w.symbol === selected), b = $("sel-fav");
  const on = !!(it && it.favorite);
  b.textContent = on ? "★" : "☆"; b.setAttribute("aria-pressed", String(on));
  b.title = on ? "Favorilerden çıkar" : "Favorilere ekle";
}
$("sel-fav").addEventListener("click", () => selected && toggleFav(selected));

function renderSelectedHeader(q) {
  if (!q) { $("sel-name").textContent = selected || "—"; $("sel-desc").textContent = q === null ? "Veri alınamadı" : "Yükleniyor…"; return; }
  $("sel-name").textContent = q.name;
  $("sel-desc").textContent = q.description && q.description !== q.name ? q.description : q.symbol;
  $("sel-price").textContent = num(q.price);
  const c = $("sel-change");
  c.textContent = q.change == null ? "" : `${signed(q.change)} (${signed(q.change_pct)}%) bugün`;
  c.className = q.change > 0 ? "pos" : q.change < 0 ? "neg" : "";
  $("sel-cur").textContent = [q.currency, q.exchange].filter(Boolean).join(" · ");
}

function drawSvgChart(data) {
  const box = $("chart"); box.replaceChildren();
  const pts = data.points;
  if (!pts || pts.length < 2) { box.append(el("div", "msg", "Bu aralıkta veri yok (piyasa kapalı olabilir).")); return; }
  const W = 900, Hh = 280, L = 8, R = 70, T = 10, B = 24;
  const ys = pts.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  const [min, span] = scale(ys), max = min + span;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  const x = (t) => L + (t - t0) / (t1 - t0 || 1) * (W - L - R);
  const y = (v) => T + (1 - (v - min) / span) * (Hh - T - B);
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`); svg.setAttribute("preserveAspectRatio", "none");
  const up = pts[pts.length - 1][1] >= chartBase(data);
  const color = up ? "var(--chart-up)" : "var(--chart-down)";
  const line = pts.map((p) => `${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  const area = document.createElementNS(SVGNS, "polygon");
  area.setAttribute("points", `${x(t0)},${Hh - B} ${line} ${x(t1)},${Hh - B}`);
  area.style.fill = up ? "var(--chart-up-fill)" : "var(--chart-down-fill)";
  const pl = document.createElementNS(SVGNS, "polyline");
  pl.setAttribute("points", line); pl.setAttribute("fill", "none"); pl.style.stroke = color; pl.setAttribute("stroke-width", "2");
  pl.setAttribute("vector-effect", "non-scaling-stroke");
  svg.append(area, pl);
  if (data.range === "1G" && data.previous_close && data.previous_close >= min && data.previous_close <= max) {
    const ln = document.createElementNS(SVGNS, "line");
    ln.setAttribute("x1", L); ln.setAttribute("x2", W - R); ln.setAttribute("y1", y(data.previous_close)); ln.setAttribute("y2", y(data.previous_close));
    ln.style.stroke = "var(--muted)"; ln.setAttribute("stroke-dasharray", "4 4"); ln.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(ln);
  }
  const lbl = (tx, ty, s, anchor = "start") => { const t = document.createElementNS(SVGNS, "text"); t.setAttribute("x", tx); t.setAttribute("y", ty); t.setAttribute("text-anchor", anchor); t.textContent = s; svg.append(t); };
  lbl(W - R + 6, y(hi) + 4, num(hi)); lbl(W - R + 6, y(lo), num(lo));
  const df = new Intl.DateTimeFormat("tr-TR", data.range === "1G" ? { timeStyle: "short", timeZone: TZ } : { dateStyle: "short", timeZone: TZ });
  lbl(L, Hh - 6, df.format(new Date(t0 * 1000))); lbl(W - R, Hh - 6, df.format(new Date(t1 * 1000)), "end");
  box.append(svg);
  box.setAttribute("aria-label", `${data.name} ${data.range} grafiği: en düşük ${num(lo)}, en yüksek ${num(hi)}`);
}

// ---------- etkileşimli grafik (TradingView Lightweight Charts) ----------
// Karşılaştırma tabanı: 1G'de önceki kapanış (başlıktaki "bugün" değişimiyle aynı), diğer aralıklarda aralığın ilk fiyatı.
function chartBase(data) {
  return data.range === "1G" && data.previous_close ? data.previous_close : data.points[0][1];
}
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
let lw = null;            // {chart, series, markers, base, data, fmt}
let chartHover = false;   // fare grafikteyken başlık otomatik yenilemede ezilmesin
let measure = null;       // {start:{time,value}, end:{time,value}, line}
let lastPoint = null;

// Tema değişince grafik yeni renklerle yeniden çizilir (renkler çizim anında CSS değişkenlerinden okunur).
document.addEventListener("temadegisti", () => { if (lw && lw.data) drawChart(lw.data); });
function destroyChart() { if (lw) { lw.chart.remove(); lw = null; } measure = null; lastPoint = null; chartHover = false; }

function drawChart(data) {
  const LWC = window.LightweightCharts;
  if (!LWC) { $("chart-hint").hidden = true; return drawSvgChart(data); }
  $("chart-hint").hidden = false;
  destroyChart();
  const box = $("chart"); box.replaceChildren();
  const pts = data.points;
  if (!pts || pts.length < 2) { box.append(el("div", "msg", "Bu aralıkta veri yok (piyasa kapalı olabilir).")); return; }
  // Kütüphane kesin artan, tekrarsız zaman ister.
  const rows = [];
  for (const [t, v] of [...pts].sort((a, b) => a[0] - b[0])) {
    if (rows.length && rows[rows.length - 1].time === t) rows[rows.length - 1].value = v; else rows.push({ time: t, value: v });
  }
  const base = chartBase(data), last = rows[rows.length - 1].value, up = last >= base;
  const intraday = data.range === "1G" || data.range === "5G";
  const fmt = new Intl.DateTimeFormat("tr-TR", intraday
    ? { timeZone: TZ, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
    : { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
  const tick = (t, type) => {
    const d = new Date(t * 1000);
    const o = type === 0 ? { year: "numeric" } : type === 1 ? { month: "short", year: "2-digit" } : type === 2 ? { day: "numeric", month: "short" } : { hour: "2-digit", minute: "2-digit" };
    return new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, ...o }).format(d);
  };
  const lineC = up ? cssVar("--chart-up") : cssVar("--chart-down");
  const chart = LWC.createChart(box, {
    autoSize: true,
    layout: { background: { type: "solid", color: "transparent" }, textColor: cssVar("--muted"), fontFamily: cssVar("--font-body"), attributionLogo: true },
    grid: { vertLines: { visible: false }, horzLines: { color: cssVar("--chart-grid") } },
    rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
    timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false, tickMarkFormatter: tick, fixLeftEdge: true, fixRightEdge: true },
    crosshair: {
      mode: LWC.CrosshairMode.Magnet,
      vertLine: { color: cssVar("--muted"), style: LWC.LineStyle.Dashed, width: 1, labelBackgroundColor: cssVar("--primary") },
      horzLine: { color: cssVar("--muted"), style: LWC.LineStyle.Dashed, width: 1, labelBackgroundColor: cssVar("--primary") },
    },
    localization: { locale: "tr-TR", priceFormatter: (p) => num(p), timeFormatter: (t) => fmt.format(new Date(t * 1000)) },
    handleScroll: false, handleScale: false,   // sürükleme ölçüm içindir (Midas gibi), kaydırma kapalı
  });
  const series = chart.addSeries(LWC.AreaSeries, {
    lineColor: lineC, lineWidth: 2,
    topColor: up ? cssVar("--chart-up-top") : cssVar("--chart-down-top"), bottomColor: cssVar("--chart-bottom"),
    priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 5,
    crosshairMarkerBorderColor: cssVar("--surface"), crosshairMarkerBackgroundColor: lineC,
    // Ölçek: taban çizgisi (önceki kapanış) görünür kalsın; en az fiyatın %0,3'ü kadar dikey aralık.
    autoscaleInfoProvider: (orig) => {
      const r = orig(); if (!r) return r;
      let lo = Math.min(r.priceRange.minValue, base), hi = Math.max(r.priceRange.maxValue, base);
      const mid = (lo + hi) / 2, need = Math.abs(mid) * 0.003;
      if (hi - lo < need) { lo = mid - need / 2; hi = mid + need / 2; }
      return { priceRange: { minValue: lo, maxValue: hi }, margins: r.margins };
    },
  });
  series.setData(rows);
  series.createPriceLine({ price: base, color: cssVar("--muted"), lineStyle: LWC.LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true,
    title: data.range === "1G" ? "Önceki kapanış" : "Aralık başı" });
  chart.timeScale().fitContent();
  const markers = LWC.createSeriesMarkers(series, []);
  lw = { chart, series, markers, base, data, fmt };

  chart.subscribeCrosshairMove((param) => {
    const pt = param.time != null && param.seriesData.get(series);
    if (!pt) { lastPoint = null; if (!measure) { chartHover = false; restoreHeader(); } return; }
    lastPoint = { time: param.time, value: pt.value };
    chartHover = true;
    if (measure) { measure.end = lastPoint; showMeasure(); } else showPoint(lastPoint);
  });
  box.setAttribute("aria-label", `${data.name} ${data.range} grafiği: en düşük ${num(Math.min(...rows.map((r) => r.value)))}, en yüksek ${num(Math.max(...rows.map((r) => r.value)))}, son ${num(last)}`);
}

function setChangeText(diff, pct, suffix) {
  const c = $("sel-change");
  c.textContent = `${signed(diff)} (${signed(pct)}%) ${suffix}`;
  c.className = diff > 0 ? "pos" : diff < 0 ? "neg" : "";
}
function showPoint(p) {
  const d = p.value - lw.base;
  $("sel-price").textContent = num(p.value);
  setChangeText(d, d / lw.base * 100, `· ${lw.fmt.format(new Date(p.time * 1000))} (${lw.data.range === "1G" ? "önceki kapanışa göre" : "aralık başına göre"})`);
}
function showMeasure() {
  const a = measure.start, b = measure.end;
  const [s, e] = a.time <= b.time ? [a, b] : [b, a];
  const d = e.value - s.value;
  $("sel-price").textContent = num(e.value);
  setChangeText(d, d / s.value * 100, `· ${lw.fmt.format(new Date(s.time * 1000))} → ${lw.fmt.format(new Date(e.time * 1000))}`);
  const col = d >= 0 ? cssVar("--chart-up") : cssVar("--chart-down");
  lw.markers.setMarkers(a.time === b.time ? [{ time: s.time, position: "inBar", color: col, shape: "circle", size: 1 }]
    : [{ time: s.time, position: "inBar", color: col, shape: "circle", size: 1 }, { time: e.time, position: "inBar", color: col, shape: "circle", size: 1 }]);
}
function restoreHeader() { if (selected) renderSelectedHeader(quotes[selected]); }

$("chart").addEventListener("pointerdown", (ev) => {
  if (!lw || !lastPoint || ev.button !== 0) return;
  measure = { start: lastPoint, end: lastPoint };
  measure.line = lw.series.createPriceLine({ price: lastPoint.value, color: cssVar("--accent"), lineStyle: window.LightweightCharts.LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "Ölçüm başı" });
  showMeasure();
});
function endMeasure() {
  if (!measure) return;
  if (lw) { lw.series.removePriceLine(measure.line); lw.markers.setMarkers([]); }
  measure = null;
  if (lw && lastPoint) showPoint(lastPoint); else { chartHover = false; restoreHeader(); }
}
window.addEventListener("pointerup", endMeasure);
window.addEventListener("pointercancel", endMeasure);
$("chart").addEventListener("pointerleave", () => { if (!measure) { chartHover = false; restoreHeader(); } });

async function loadChart() {
  if (!selected) return;
  const sym = selected;
  destroyChart(); restoreHeader();
  $("chart").replaceChildren(el("div", "msg", "Yükleniyor…"));
  try {
    const r = await fetch(`/api/quote?symbol=${encodeURIComponent(sym)}&range=${range}`);
    const d = await r.json();
    if (sym !== selected) return;
    if (!r.ok) throw new Error(d.error);
    drawChart(d);
    $("sel-meta").textContent = `Veri zamanı: ${d.market_time ? fmtDT.format(new Date(d.market_time * 1000)) : "—"} (Türkiye saati) · Kaynak: ${d.source}` + (d.removed_spikes ? ` · ${d.removed_spikes} hatalı fiyat noktası (tek başına sıçrama) grafikten ayıklandı` : "");
  } catch (e) {
    destroyChart();
    $("chart").replaceChildren(el("div", "msg", "Grafik verisi alınamadı: " + (e.message || "ağ hatası")));
    $("sel-meta").textContent = "";
  }
}

async function select(sym) {
  selected = sym;
  renderWatch(); updateSelFav();
  renderSelectedHeader(quotes[sym]);
  loadChart();
  renderRelated();
}

// ---------- haberler ----------
function newsItem(it) {
  const li = el("li");
  const src = el("div", "src");
  src.append(el("span", "tag", it.lang));
  if (it.flag) src.append(el("span", "tag flag", it.flag === "tarih-yok" ? "tarih yok" : "tarih şüpheli"));
  src.append(`${it.source} · ${it.published ? fmtDT.format(new Date(it.published)) : "—"}`);
  const a = el("a", null, it.title);
  a.href = it.link; a.target = "_blank"; a.rel = "noopener noreferrer";
  li.append(src, a);
  return li;
}

async function renderRelated() {
  const box = $("related"); box.replaceChildren();
  if (!news || !selected) return;
  const q = quotes[selected];
  let words = [];
  try { words = await (await fetch(`/api/keywords?symbol=${encodeURIComponent(selected)}&name=${encodeURIComponent(q ? q.name : "")}`)).json(); } catch {}
  // Tam kelime eşleşmesi: "kur" → "yönetim kurulu" ile, "dolar" → "dolarlık" ile eşleşmez.
  const norm = (x) => x.toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFD").replace(/\u0307/g, "");
  const esc = (w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const res = words.map((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(norm(w))}(?=$|[^\\p{L}\\p{N}])`, "u"));
  const hits = res.length ? news.items.filter((it) => { const t = norm(it.title); return res.some((r) => r.test(t)); }).slice(0, 6) : [];
  if (!hits.length) box.append(el("li", "note", "Bu sembolle eşleşen başlık bulunamadı. (Eşleştirme başlıktaki anahtar kelimelere göre yapılır.)"));
  hits.forEach((it) => box.append(newsItem(it)));
}

function setStatus(text, cls = "") { $("status").textContent = text; $("status").className = "status " + cls; }

function renderNews() {
  const list = $("list"); list.replaceChildren();
  if (!news) return;
  const items = news.items.filter((i) => lang === "all" || i.lang === lang);
  items.forEach((it) => list.append(newsItem(it)));
  if (!news.last_success) {
    setStatus(news.last_error ? "Haber alınamadı: " + news.last_error : "Henüz haber yüklenmedi; ilk yenileme yapılıyor…", news.last_error ? "err" : "");
    return;
  }
  const failed = Object.entries(news.feeds || {}).filter(([, v]) => !v.ok).map(([k]) => k);
  let msg = `Son yenileme: ${fmtDT.format(new Date(news.last_success))} · ${items.length} haber`, cls = "";
  if (news.stale) { msg += " · ESKİ: bugünkü 08.30 yenilemesi henüz yapılmadı"; cls = "warn"; }
  if (news.last_error) { msg += " · " + news.last_error; cls = "err"; }
  if (failed.length) msg += ` · Ulaşılamayan: ${failed.join(", ")}`;
  setStatus(msg, cls);
}

async function loadNews() {
  try {
    news = await (await fetch("/api/news", { cache: "no-store" })).json();
    renderNews(); renderRelated();
  } catch { setStatus("Yerel sunucuya ulaşılamadı.", "err"); }
}

$("refresh").addEventListener("click", async (e) => {
  e.target.disabled = true; setStatus("Yenileniyor…");
  try {
    news = await (await fetch("/api/refresh", { method: "POST", headers: H })).json();
    news.stale = false; renderNews(); renderRelated();
  } catch { setStatus("Yenileme başarısız; ağ bağlantısını kontrol edin.", "err"); }
  e.target.disabled = false;
});

document.querySelectorAll(".filters button[data-lang]").forEach((b) => b.addEventListener("click", () => {
  lang = b.dataset.lang;
  document.querySelectorAll(".filters button[data-lang]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  renderNews();
}));

// ---------- başlat ----------
(async () => {
  try { watch = await (await fetch("/api/watchlist")).json(); } catch { watch = []; }
  renderWatch();
  const first = watch.find((w) => w.favorite) || watch[0];
  if (first) select(first.symbol);
  loadNews();
  await loadAllQuotes();
  if (selected) renderRelated();
})();
setInterval(loadAllQuotes, 60_000);
setInterval(loadNews, 60_000);
