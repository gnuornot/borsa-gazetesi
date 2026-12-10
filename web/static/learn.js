"use strict";

const $ = (id) => document.getElementById(id);
const SVGNS = "http://www.w3.org/2000/svg";
const H = { "X-Requested-With": "finans-paneli", "Content-Type": "application/json" };
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const COLORS = { hafta: "#FF865F", konu: "#1B7A3E", uygulama: "#B07A12", baslangic: "#2F6690", sablon: "#7A806F" };

let G = null;                 // {nodes, edges, weeks, groups}
let progress = { read: {}, weeks: {}, tasks: {}, checks: {} };
let noteChecks = [];   // açık nottaki "- [ ]" görevleri (sunucudan)
let byId = {};
let selected = null;
const backStack = [];
const hidden = new Set();
let view = { x: 0, y: 0, k: 1 };

// ---------- veri ----------
async function init() {
  [G, progress] = await Promise.all([
    fetch("/api/learn/graph").then((r) => r.json()),
    fetch("/api/learn/progress").then((r) => r.json()),
  ]);
  byId = Object.fromEntries(G.nodes.map((n) => [n.id, n]));
  buildLegend(); buildFind(); buildPath(); buildGraph(); updateProgress();
  const fromHash = decodeURIComponent(location.hash.replace(/^#not=/, ""));
  openNote(byId[fromHash] ? fromHash : currentWeek().id, false);
}

// Haftanın doluluğu: Obsidian'da hafta işaretliyse %100, değilse yapılan görev oranı.
function weekPct(w) {
  if (progress.weeks[w.id]) return 100;
  const total = (w.tasks || []).length;
  return total ? Math.round((progress.tasks?.[w.id] || []).length / total * 100) : 0;
}
const weekById = (id) => G.weeks.find((w) => w.id === id);
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

const isDone = (n) => n.group === "hafta" ? !!progress.weeks[n.id] : !!progress.read[n.id];
function currentWeek() { return G.weeks.find((w) => !progress.weeks[w.id]) || G.weeks[G.weeks.length - 1]; }

async function setProgress(kind, item, value) {
  const r = await fetch("/api/learn/progress", { method: "POST", headers: H, body: JSON.stringify({ kind, item, value }) });
  if (r.ok) progress = await r.json();
  else alert("İlerleme kaydedilemedi: " + ((await r.json().catch(() => ({}))).error || "sunucu hatası"));
  updateProgress(); buildPath(); paintNodes(); updateMark(); paintTasks();
}

function updateProgress() {
  const wd = G.weeks.filter((w) => progress.weeks[w.id]).length;
  const notes = G.nodes.filter((n) => n.group !== "hafta");
  const rd = notes.filter((n) => progress.read[n.id]).length;
  $("bar-fill").style.width = (wd / G.weeks.length * 100) + "%";
  $("progress-text").textContent = `${wd}/${G.weeks.length} hafta tamamlandı · ${rd}/${notes.length} not okundu`;
  const cw = currentWeek();
  $("next-step").textContent = wd === G.weeks.length ? "Program tamamlandı 🎉" : `Sıradaki: Hafta ${String(cw.n).padStart(2, "0")}`;
}
$("next-step").addEventListener("click", () => openNote(currentWeek().id));

// ---------- adım adım yol ----------
function buildPath() {
  const ol = $("path-steps");
  if (ol.children.length !== G.weeks.length) {
    ol.replaceChildren();
    for (const w of G.weeks) {
      const li = el("li"); li.dataset.week = w.id;
      const b = el("button", "step"); b.type = "button";
      const fill = el("i", "step-fill"); fill.setAttribute("aria-hidden", "true");
      const pct = el("em", "step-pct");
      b.append(fill, el("b", null, "HAFTA " + String(w.n).padStart(2, "0")), el("span", null, w.title), pct);
      b.addEventListener("click", () => openNote(w.id));
      li.append(b); ol.append(li);
    }
  }
  const cw = currentWeek();
  for (const li of ol.children) {
    const w = weekById(li.dataset.week), pct = weekPct(w), b = li.firstChild;
    li.classList.toggle("done", !!progress.weeks[w.id]);
    li.classList.toggle("current", w.id === cw.id && !progress.weeks[w.id]);
    li.classList.toggle("active", selected === w.id);
    li.classList.toggle("started", pct > 0);
    // İlk çizimde 0'dan başlasın ki dolum animasyonu görünsün.
    requestAnimationFrame(() => b.style.setProperty("--pct", pct + "%"));
    b.querySelector(".step-pct").textContent = pct ? "%" + pct : "";
    const n = (progress.tasks?.[w.id] || []).length;
    b.setAttribute("aria-label", `Hafta ${w.n}: ${w.title} — ${progress.weeks[w.id] ? "tamamlandı" : `${n}/${w.tasks.length} görev, yüzde ${pct}`}`);
  }
}

// ---------- lejant ve arama ----------
function buildLegend() {
  const box = $("legend");
  for (const [g, name] of Object.entries(G.groups)) {
    const lab = el("label"); const cb = el("input"); cb.type = "checkbox"; cb.checked = true;
    const dot = el("i"); dot.style.background = COLORS[g];
    cb.addEventListener("change", () => { cb.checked ? hidden.delete(g) : hidden.add(g); applyHidden(); });
    lab.append(cb, dot, name); box.append(lab);
  }
}
function buildFind() {
  const dl = $("note-names");
  for (const n of G.nodes) { const o = el("option"); o.value = n.title; dl.append(o); }
  $("find").addEventListener("change", (e) => {
    const q = e.target.value.trim().toLocaleLowerCase("tr-TR");
    const hit = G.nodes.find((n) => n.title.toLocaleLowerCase("tr-TR") === q) || G.nodes.find((n) => n.title.toLocaleLowerCase("tr-TR").includes(q) || n.id.toLowerCase().includes(q));
    if (hit) { openNote(hit.id); centerOn(hit); e.target.value = ""; }
  });
}

// ---------- graf (kuvvet yerleşimi) ----------
const svg = $("graph");
let root, edgeEls = [], nodeEls = {}, W = 800, Hh = 560, sim = { alpha: 1 }, raf = null;

function buildGraph() {
  W = svg.clientWidth || 800; Hh = svg.clientHeight || 560;
  svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
  root = svgEl("g"); svg.replaceChildren(root);
  const deg = {}; G.edges.forEach((e) => { deg[e.source] = (deg[e.source] || 0) + 1; deg[e.target] = (deg[e.target] || 0) + 1; });
  // Haftalar alt tarafta sabit bir yol üzerinde; notlar serbestçe yerleşir.
  const weeks = G.nodes.filter((n) => n.group === "hafta");
  weeks.forEach((n, i) => {
    n.fx = 50 + i * (W - 100) / Math.max(1, weeks.length - 1);
    n.fy = Hh - 70 + (i % 2 ? -26 : 0);
    n.x = n.fx; n.y = n.fy;
  });
  G.nodes.forEach((n, i) => {
    n.r = n.group === "hafta" ? 13 : 6 + Math.min(10, Math.sqrt(deg[n.id] || 1) * 2.2);
    if (n.fx == null) { const a = i * 2.4; n.x = W / 2 + Math.cos(a) * 160; n.y = (Hh - 120) / 2 + Math.sin(a) * 120; }
    n.vx = 0; n.vy = 0;
  });
  for (const e of G.edges) {
    const line = svgEl("line", { class: "edge " + e.kind });
    e.el = line; e.s = byId[e.source]; e.t = byId[e.target];
    root.append(line); edgeEls.push(e);
  }
  for (const n of G.nodes) {
    const g = svgEl("g", { class: "node" + (n.group === "hafta" ? " week" : ""), tabindex: "0", role: "button" });
    g.setAttribute("aria-label", n.title);
    const c = svgEl("circle", { r: n.r, fill: COLORS[n.group], stroke: COLORS[n.group] });
    const label = n.group === "hafta" ? String(n.n).padStart(2, "0") : shortTitle(n);
    const t = svgEl("text", n.group === "hafta" ? { "text-anchor": "middle", dy: "4", fill: "#fff" } : { x: n.r + 4, dy: "4" });
    t.textContent = label;
    const tip = svgEl("title"); tip.textContent = n.title;
    g.append(tip, c, t);
    if (n.group === "hafta") { t.style.fill = "#291A15"; t.style.stroke = "none"; t.style.fontSize = "10px"; }
    g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openNote(n.id); } });
    g.addEventListener("pointerenter", () => hover(n));
    g.addEventListener("pointerleave", () => hover(null));
    g.addEventListener("focus", () => hover(n));
    g.addEventListener("blur", () => hover(null));
    g.addEventListener("pointerdown", (ev) => startDrag(ev, n));
    n.el = g; nodeEls[n.id] = g; root.append(g);
  }
  paintNodes(); applyHidden(); reheat(1);
}

function shortTitle(n) {
  const t = n.title.replace(/^Özcan’ın /, "");
  return t.length > 26 ? t.slice(0, 25) + "…" : t;
}

function paintNodes() {
  const cw = currentWeek();
  for (const n of G.nodes) {
    const g = n.el; if (!g) continue;
    g.classList.toggle("unread", !isDone(n));
    g.classList.toggle("current", n.id === cw.id && !progress.weeks[cw.id]);
    g.classList.toggle("selected", n.id === selected);
  }
}

function applyHidden() {
  for (const n of G.nodes) n.el.style.display = hidden.has(n.group) ? "none" : "";
  for (const e of edgeEls) e.el.style.display = hidden.has(e.s.group) || hidden.has(e.t.group) ? "none" : "";
}

function hover(n) {
  svg.classList.toggle("hovering", !!n);
  for (const x of G.nodes) x.el.classList.remove("near");
  for (const e of edgeEls) e.el.classList.remove("near");
  if (!n) return;
  n.el.classList.add("near");
  for (const e of edgeEls) if (e.s === n || e.t === n) { e.el.classList.add("near"); e.s.el.classList.add("near"); e.t.el.classList.add("near"); }
}

function tick() {
  const nodes = G.nodes.filter((n) => !hidden.has(n.group)), a = sim.alpha;
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const p = nodes[i], q = nodes[j];
    let dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy || 0.01, d = Math.sqrt(d2);
    const f = Math.min(7000 / d2, 10) * a;
    dx /= d; dy /= d;
    p.vx -= dx * f; p.vy -= dy * f; q.vx += dx * f; q.vy += dy * f;
  }
  for (const e of edgeEls) {
    if (hidden.has(e.s.group) || hidden.has(e.t.group) || e.kind === "path") continue;
    const len = e.kind === "week-topic" ? 150 : 120;
    let dx = e.t.x - e.s.x, dy = e.t.y - e.s.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    const f = (d - len) * 0.02 * a;
    dx /= d; dy /= d;
    e.s.vx += dx * f; e.s.vy += dy * f; e.t.vx -= dx * f; e.t.vy -= dy * f;
  }
  for (const n of nodes) {
    n.vx += (W / 2 - n.x) * 0.002 * a; n.vy += ((Hh - 110) / 2 - n.y) * 0.003 * a;
    if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = n.vy = 0; continue; }
    n.vx *= 0.82; n.vy *= 0.82; n.x += n.vx; n.y += n.vy;
    n.x = Math.max(20, Math.min(W - 20, n.x)); n.y = Math.max(20, Math.min(Hh - 120, n.y));
  }
  draw();
  sim.alpha *= 0.985;
  raf = sim.alpha > 0.02 ? requestAnimationFrame(tick) : null;
}
function reheat(a = 0.5) { sim.alpha = Math.max(sim.alpha, a); if (!raf) raf = requestAnimationFrame(tick); }
function draw() {
  for (const e of edgeEls) { e.el.setAttribute("x1", e.s.x); e.el.setAttribute("y1", e.s.y); e.el.setAttribute("x2", e.t.x); e.el.setAttribute("y2", e.t.y); }
  for (const n of G.nodes) n.el.setAttribute("transform", `translate(${n.x},${n.y})`);
  root.setAttribute("transform", `translate(${view.x},${view.y}) scale(${view.k})`);
}

// sürükleme, kaydırma, yakınlaştırma
let drag = null, dragMoved = false, pan = null;
function toGraph(ev) {
  const r = svg.getBoundingClientRect();
  const sx = (ev.clientX - r.left) * W / r.width, sy = (ev.clientY - r.top) * Hh / r.height;
  return [(sx - view.x) / view.k, (sy - view.y) / view.k];
}
function startDrag(ev, n) {
  ev.stopPropagation(); dragMoved = false;
  drag = { n, wasFixed: n.fx != null, start: [ev.clientX, ev.clientY] };
  svg.setPointerCapture(ev.pointerId);
}
svg.addEventListener("pointerdown", (ev) => { pan = { x: ev.clientX, y: ev.clientY, vx: view.x, vy: view.y }; svg.classList.add("panning"); svg.setPointerCapture(ev.pointerId); });
svg.addEventListener("pointermove", (ev) => {
  if (drag) {
    if (Math.hypot(ev.clientX - drag.start[0], ev.clientY - drag.start[1]) > 4) dragMoved = true;
    if (!dragMoved) return;
    const [x, y] = toGraph(ev); drag.n.fx = x; drag.n.fy = y; reheat(0.3);
  } else if (pan) {
    const r = svg.getBoundingClientRect();
    view.x = pan.vx + (ev.clientX - pan.x) * W / r.width; view.y = pan.vy + (ev.clientY - pan.y) * Hh / r.height; draw();
  }
});
// Not açma burada yapılır: fare yakalandığı için "click" olayı düğüme değil grafiğe gider.
svg.addEventListener("pointerup", () => {
  if (drag && !dragMoved) openNote(drag.n.id);
  if (drag && !drag.wasFixed) { drag.n.fx = null; drag.n.fy = null; }
  drag = null; pan = null; svg.classList.remove("panning");
  setTimeout(() => { dragMoved = false; }, 0);
});
svg.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  const [gx, gy] = toGraph(ev), k = Math.max(0.4, Math.min(3, view.k * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)));
  view.x -= gx * (k - view.k); view.y -= gy * (k - view.k); view.k = k; draw();
}, { passive: false });
$("reset-view").addEventListener("click", () => { view = { x: 0, y: 0, k: 1 }; draw(); });
function centerOn(n) { view.x = W / 2 - n.x * view.k; view.y = (Hh - 100) / 2 - n.y * view.k; draw(); }

// ---------- not okuyucu ----------
async function openNote(id, push = true) {
  if (!byId[id]) return;
  if (push && selected && selected !== id) backStack.push(selected);
  selected = id;
  $("back").disabled = !backStack.length;
  window.history.replaceState(null, "", "#not=" + encodeURIComponent(id));
  paintNodes(); buildPath(); updateMark();
  const body = $("reader-body"); body.replaceChildren(el("p", "note", "Yükleniyor…"));
  try {
    const r = await fetch("/api/learn/note?id=" + encodeURIComponent(id));
    const n = await r.json();
    if (id !== selected) return;
    if (!r.ok) throw new Error(n.error);
    $("reader-path").textContent = "eğitim/" + n.path;
    body.innerHTML = renderMarkdown(n.text); // renderMarkdown tüm metni önce HTML-kaçışlar
    body.querySelectorAll("a.wiki").forEach((a) => a.addEventListener("click", (ev) => { ev.preventDefault(); if (byId[a.dataset.note]) openNote(a.dataset.note); }));
    noteChecks = n.checks || [];
    if (byId[id].group === "hafta") addTaskBoxes(body, weekById(id));
    else addCheckBoxes(body, id);
    body.closest(".reader").scrollTop = 0;
  } catch (e) { body.replaceChildren(el("p", "note", "Not açılamadı: " + (e.message || "ağ hatası"))); }
  renderBacklinks(id);
}
$("back").addEventListener("click", () => { const p = backStack.pop(); if (p) openNote(p, false); $("back").disabled = !backStack.length; });

function renderBacklinks(id) {
  const ul = $("backlinks"); ul.replaceChildren();
  const n = byId[id];
  const ins = G.edges.filter((e) => e.kind !== "path" && (e.target === id || e.source === id))
    .map((e) => (e.target === id ? e.source : e.target))
    .concat(n.group === "hafta" ? n.links || [] : [])
    .filter((x, i, a) => x !== id && byId[x] && a.indexOf(x) === i);
  if (!ins.length) ul.append(el("li", "note", "Bağlantı yok."));
  for (const s of ins) {
    const li = el("li"); const a = el("a", null, byId[s].title); a.href = "#not=" + encodeURIComponent(s);
    a.addEventListener("click", (ev) => { ev.preventDefault(); openNote(s); });
    li.append(a); ul.append(li);
  }
}

// Hafta notundaki "**Hedef:**", "**Uygulama:**" … başlıklarının önüne tik kutusu koyar.
function addTaskBoxes(body, w) {
  if (!w) return;
  const byLabel = Object.fromEntries(w.tasks.map((t) => [t.label + ":", t]));
  for (const strong of body.querySelectorAll("strong")) {
    const t = byLabel[strong.textContent.trim()];
    if (!t) continue;
    const box = el("button", "task-box"); box.type = "button"; box.dataset.task = t.key;
    box.addEventListener("click", () => {
      const done = (progress.tasks?.[w.id] || []).includes(t.key);
      box.disabled = true;
      setProgress("tasks", `${w.id}.${t.key}`, !done).finally(() => { box.disabled = false; });
    });
    strong.before(box);
    strong.classList.add("task-label");
    if (t.key === "hafta-sonu-ciktisi") {
      const a = el("a", "to-notebook", "Notlarım'da yaz →"); a.href = "/notlarim.html#Ders-Notu";
      strong.parentElement.append(" ", a);
    }
  }
  const meter = el("div", "week-meter");
  meter.innerHTML = '<div class="bar"><span></span></div><small></small>';
  const h1 = body.querySelector("h1");
  (h1 || body.firstChild)?.after(meter);
  paintTasks();
}

// Notlardaki "- [ ] …" görevlerini tıklanabilir tik yapar (hafta satırları hariç; onlar haftanın kendisi).
function addCheckBoxes(body, noteId) {
  let i = 0;
  for (const li of body.querySelectorAll("li.task")) {
    if (/^Hafta\s+\d/.test(li.textContent.replace(/^[☐☑]/, "").trim())) continue;
    const c = noteChecks[i++]; if (!c) break;
    const box = el("button", "task-box"); box.type = "button"; box.dataset.check = c.key;
    box.addEventListener("click", () => {
      if (c.in_note) return;
      const on = (progress.checks?.[noteId] || []).includes(c.key);
      box.disabled = true;
      setProgress("checks", `${noteId}.${c.key}`, !on).finally(() => { box.disabled = false; });
    });
    li.querySelector(".box")?.replaceWith(box);
    li.classList.add("checkable");
  }
  paintTasks();
}

function paintTasks() {
  const body = $("reader-body");
  const noteDone = progress.checks?.[selected] || [];
  body.querySelectorAll(".task-box[data-check]").forEach((b) => {
    const c = noteChecks.find((x) => x.key === b.dataset.check);
    const on = c.in_note || noteDone.includes(c.key);
    b.setAttribute("aria-pressed", String(on));
    b.textContent = on ? "✓" : "";
    b.title = c.in_note ? "Obsidian'da işaretli (orada değiştir)" : "";
    b.setAttribute("aria-label", (on ? "Yapıldı: " : "Yapılmadı: ") + b.parentElement.textContent.trim().slice(0, 80));
  });
  const w = weekById(selected);
  if (!w) return;
  const done = progress.tasks?.[w.id] || [];
  // Birden çok kutu aynı anda işaretlenirse (hafta tamamlandı) sırayla, tek tek tiklenir.
  let delay = 0;
  body.querySelectorAll(".task-box[data-task]").forEach((b) => {
    const on = done.includes(b.dataset.task);
    const paint = () => {
      b.setAttribute("aria-pressed", String(on));
      b.setAttribute("aria-label", (on ? "Yapıldı: " : "Yapılmadı: ") + b.nextElementSibling.textContent.replace(/:$/, ""));
      b.textContent = on ? "✓" : "";
    };
    clearTimeout(b._tick);
    if (on && b.getAttribute("aria-pressed") === "false" && !REDUCED) { b._tick = setTimeout(paint, delay); delay += 180; }
    else paint();
  });
  const meter = body.querySelector(".week-meter");
  if (meter) {
    const pct = weekPct(w);
    requestAnimationFrame(() => { meter.querySelector("span").style.width = pct + "%"; });
    meter.querySelector("small").textContent = progress.weeks[w.id]
      ? "Hafta tamamlandı · %100"
      : `${done.length}/${w.tasks.length} görev · %${pct} — hepsi işaretlenince hafta kendiliğinden tamamlanır`;
  }
}

function updateMark() {
  const b = $("mark"), n = byId[selected];
  if (!n) { b.hidden = true; return; }
  b.hidden = false;
  const week = n.group === "hafta", done = isDone(n);
  b.setAttribute("aria-pressed", String(done));
  b.textContent = week ? (done ? "✓ Bu hafta tamamlandı (geri al)" : "Bu haftayı tamamladım") : (done ? "✓ Okundu (geri al)" : "Okudum olarak işaretle");
  b.onclick = () => setProgress(week ? "weeks" : "read", n.id, !done);
}

// ---------- küçük ve güvenli markdown çevirici ----------
function esc(s) { return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function inline(s) {
  s = esc(s);
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (m, id, label) => {
    id = id.trim(); const n = byId[id];
    return n ? `<a class="wiki" href="#not=${encodeURIComponent(id)}" data-note="${esc(id)}">${label || n.title}</a>`
             : `<a class="wiki missing" title="Not bulunamadı">${label || id}</a>`;
  });
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
  return s;
}
function renderMarkdown(src) {
  src = src.replace(/^---\n[\s\S]*?\n---\n/, "");
  const lines = src.split("\n"), out = [];
  let i = 0, para = [];
  const flush = () => { if (para.length) { out.push("<p>" + para.map(inline).join("<br>") + "</p>"); para = []; } };
  while (i < lines.length) {
    const L = lines[i];
    let m;
    if (!L.trim()) { flush(); i++; continue; }
    if ((m = L.match(/^(#{1,4})\s+(.*)$/))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(L)) { flush(); out.push("<hr>"); i++; continue; }
    if (/^\|.*\|\s*$/.test(L) && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] || "")) {
      flush();
      const row = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      let h = "<table><thead><tr>" + row(L).map((c) => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>";
      i += 2;
      while (i < lines.length && /^\|.*\|\s*$/.test(lines[i])) { h += "<tr>" + row(lines[i]).map((c) => `<td>${inline(c)}</td>`).join("") + "</tr>"; i++; }
      out.push(h + "</tbody></table>"); continue;
    }
    if (/^>\s?/.test(L)) { flush(); const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, "")); out.push("<blockquote>" + q.map(inline).join("<br>") + "</blockquote>"); continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(L)) {
      flush();
      const ordered = /^\s*\d+\./.test(L); const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        const t = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""); const task = t.match(/^\[( |x|X)\]\s+(.*)$/);
        items.push(task ? `<li class="task"><span class="box" aria-label="${task[1] === " " ? "yapılmadı" : "yapıldı"}">${task[1] === " " ? "☐" : "☑"}</span>${inline(task[2])}</li>` : `<li>${inline(t)}</li>`);
        i++;
      }
      out.push((ordered ? "<ol>" : "<ul>") + items.join("") + (ordered ? "</ol>" : "</ul>")); continue;
    }
    para.push(L.replace(/\s{2,}$/, "")); i++;
  }
  flush();
  return out.join("\n");
}

// Obsidian'da işaretlenen hafta kutuları: sekmeye dönünce ve 30 sn'de bir yeniden okunur.
async function refreshProgress() {
  try {
    const p = await (await fetch("/api/learn/progress")).json();
    if (JSON.stringify(p) !== JSON.stringify(progress)) { progress = p; updateProgress(); buildPath(); paintNodes(); updateMark(); paintTasks(); }
  } catch {}
}
window.addEventListener("focus", refreshProgress);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshProgress(); });
setInterval(refreshProgress, 30_000);

window.addEventListener("resize", () => { const w = svg.clientWidth; if (w && Math.abs(w - W) > 40 && G) { edgeEls = []; buildGraph(); } });
init().catch(() => { $("reader-body").replaceChildren(el("p", "note", "Eğitim verisi yüklenemedi; yerel sunucu çalışıyor mu?")); });
