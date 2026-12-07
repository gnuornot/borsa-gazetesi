"use strict";

const $ = (id) => document.getElementById(id);
const H = { "X-Requested-With": "finans-paneli", "Content-Type": "application/json" };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

let FORMS = [], ENTRIES = {};
let form = null, entry = null;      // seçili form ve kayıt ({id, values, …} ya da yeni kayıt için id:null)
let timer = null, dirty = false, saving = Promise.resolve();

const fmtDate = (iso) => { try { return new Date(iso).toLocaleString("tr-TR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return iso; } };
const today = () => new Date().toLocaleDateString("tr-TR");

async function init() {
  const d = await (await fetch("/api/notebook")).json();
  FORMS = d.forms; ENTRIES = d.entries || {};
  buildSide();
  const [fid, eid] = decodeURIComponent(location.hash.replace(/^#/, "")).split("/");
  const f = FORMS.find((x) => x.id === fid) || FORMS[0];
  openForm(f.id, eid);
}

// ---------- sol menü ----------
function buildSide() {
  for (const [kind, ul] of [["multi", $("multi-forms")], ["single", $("single-forms")]]) {
    ul.replaceChildren();
    for (const f of FORMS.filter((x) => x.kind === kind)) {
      const li = el("li"); const b = el("button", "nb-form"); b.type = "button"; b.dataset.form = f.id;
      b.append(el("span", null, f.title), el("small", "nb-count"));
      b.addEventListener("click", () => openForm(f.id));
      li.append(b); ul.append(li);
    }
  }
  paintSide();
}
function filledCount(f) {
  const lst = ENTRIES[f.id] || [];
  if (f.kind === "multi") return lst.length ? `${lst.length} kayıt` : "";
  const v = lst[0]?.values || {};
  const n = f.blocks.filter((b) => b.type === "table" ? (v[b.key] || []).some((r) => r.c.some((c, i) => c && b.rows[r.t][i] == null)) : v[b.key]).length;
  return n ? `${n}/${f.blocks.length} dolu` : "";
}
function paintSide() {
  document.querySelectorAll(".nb-form").forEach((b) => {
    const f = FORMS.find((x) => x.id === b.dataset.form);
    b.querySelector(".nb-count").textContent = filledCount(f);
    b.setAttribute("aria-current", String(form?.id === f.id));
  });
}

// ---------- form / kayıt seçimi ----------
async function openForm(fid, eid) {
  await flush();
  form = FORMS.find((x) => x.id === fid);
  const lst = ENTRIES[fid] || [];
  if (form.kind === "single") {
    $("entries").hidden = true;
    entry = lst[0] || { id: null, values: {} };
  } else {
    $("entries").hidden = false;
    $("entries-title").textContent = form.title;
    entry = lst.find((e) => e.id === eid) || [...lst].sort((a, b) => b.updated.localeCompare(a.updated))[0] || null;
  }
  paintSide(); renderEntries(); renderEditor();
}

function entryTitle(e) {
  const v = e.values || {};
  const first = form.blocks.filter((b) => b.type === "field").map((b) => v[b.key]).filter(Boolean);
  return first.slice(0, 2).join(" · ") || "Adsız kayıt";
}
function renderEntries() {
  const ul = $("entry-list"); ul.replaceChildren();
  if (form.kind !== "multi") return;
  const lst = [...(ENTRIES[form.id] || [])].sort((a, b) => b.updated.localeCompare(a.updated));
  if (!lst.length) ul.append(el("li", "note", "Henüz kayıt yok. “+ Yeni kayıt” ile başla."));
  for (const e of lst) {
    const li = el("li"); const b = el("button", "nb-entry"); b.type = "button";
    b.append(el("span", null, entryTitle(e)), el("small", null, "Son değişiklik: " + fmtDate(e.updated)));
    b.setAttribute("aria-current", String(entry?.id === e.id));
    b.addEventListener("click", async () => { await flush(); entry = e; renderEntries(); renderEditor(); });
    li.append(b); ul.append(li);
  }
}
$("new-entry").addEventListener("click", async () => {
  await flush();
  const values = {};
  for (const b of form.blocks) if (b.type === "field" && /tarih/.test(b.key) && !b.multiline) { values[b.key] = today(); break; }
  entry = { id: null, values };
  renderEntries(); renderEditor();
  queueSave(0);
  $("editor").querySelector("input, textarea")?.focus();
});

// ---------- düzenleyici ----------
function renderEditor() {
  const box = $("editor"); box.replaceChildren();
  location.replace("#" + form.id + (entry?.id ? "/" + entry.id : ""));
  if (!entry) { box.append(el("p", "note", "Bu defterde kayıt yok. “+ Yeni kayıt” düğmesiyle ilk kaydını aç.")); return; }
  const head = el("div", "nb-head");
  head.append(el("h1", null, form.title));
  const src = el("a", "nb-src", "Eğitim notunu aç ↗"); src.href = "/learn.html#not=" + encodeURIComponent(form.id);
  head.append(src);
  box.append(head);
  const meta = el("p", "nb-meta", entry.created ? `Oluşturuldu: ${fmtDate(entry.created)} · Son değişiklik: ${fmtDate(entry.updated)}` : "Yeni kayıt — yazmaya başlayınca kaydedilir.");
  box.append(meta);

  let section;
  for (const b of form.blocks) {
    if (b.section !== section) {
      section = b.section;
      if (section) box.append(el("h2", "nb-section", section));
    }
    box.append(renderBlock(b));
  }
  if (form.kind === "multi" && entry.id) {
    const del = el("button", "nb-delete", "Bu kaydı sil"); del.type = "button";
    del.addEventListener("click", deleteEntry);
    box.append(del);
  }
}

function renderBlock(b) {
  const v = entry.values;
  const id = "f-" + b.key;
  if (b.type === "field" || b.type === "text") {
    const wrap = el("div", "nb-field" + (b.type === "text" || b.multiline ? " wide" : ""));
    const showLabel = !(b.type === "text" && b.label === b.section);
    const lab = el("label", showLabel ? null : "sr", b.label); lab.htmlFor = id;
    wrap.append(lab);
    if (b.hint) wrap.append(el("p", "nb-hint", b.hint));
    const multi = b.type === "text" || b.multiline;
    const input = el(multi ? "textarea" : "input"); input.id = id;
    if (!multi) input.type = "text";
    if (multi) input.rows = b.type === "text" ? 4 : 2;
    input.value = v[b.key] || "";
    input.addEventListener("input", () => { v[b.key] = input.value; if (multi) grow(input); queueSave(); });
    wrap.append(input);
    if (multi) requestAnimationFrame(() => grow(input));
    return wrap;
  }
  // tablo
  const wrap = el("div", "nb-table-wrap");
  const rows = v[b.key] || (v[b.key] = b.rows.map((r, t) => ({ t, c: r.map((c) => c ?? "") })));
  const table = el("table", "nb-table");
  const thead = el("thead"); const tr = el("tr");
  b.headers.forEach((h) => tr.append(el("th", null, h)));
  if (b.addable) tr.append(el("th", "sr", "Satır işlemi"));
  thead.append(tr); table.append(thead);
  const tbody = el("tbody");
  const blankT = b.rows.map((r, t) => (r.every((c) => c == null) ? t : -1)).filter((t) => t >= 0);
  rows.forEach((r, ri) => {
    const row = el("tr");
    b.rows[r.t].forEach((fixed, ci) => {
      const td = el("td");
      if (fixed != null) { td.textContent = fixed; td.className = "fixed"; }
      else {
        const inp = el("input"); inp.type = "text"; inp.value = r.c[ci] || "";
        inp.setAttribute("aria-label", `${b.headers[ci]} — satır ${ri + 1}`);
        inp.addEventListener("input", () => { r.c[ci] = inp.value; queueSave(); });
        td.append(inp);
      }
      row.append(td);
    });
    if (b.addable) {
      const td = el("td", "row-act");
      if (blankT.includes(r.t) && rows.filter((x) => blankT.includes(x.t)).length > 1) {
        const x = el("button", "row-del", "✕"); x.type = "button"; x.title = "Satırı sil"; x.setAttribute("aria-label", `Satır ${ri + 1}'i sil`);
        x.addEventListener("click", () => { rows.splice(ri, 1); queueSave(0); wrap.replaceWith(renderBlock(b)); });
        td.append(x);
      }
      row.append(td);
    }
    tbody.append(row);
  });
  table.append(tbody); wrap.append(table);
  if (b.addable) {
    const add = el("button", "row-add", "+ Satır ekle"); add.type = "button";
    add.addEventListener("click", () => {
      const t = blankT[0];
      let at = -1; rows.forEach((r, i) => { if (blankT.includes(r.t)) at = i; });
      rows.splice(at + 1, 0, { t, c: b.rows[t].map(() => "") });
      queueSave(0);
      const fresh = renderBlock(b); wrap.replaceWith(fresh);
      fresh.querySelectorAll("tbody tr")[at + 1]?.querySelector("input")?.focus();
    });
    wrap.append(add);
  }
  return wrap;
}
function grow(t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 600) + "px"; }

// ---------- kaydetme ----------
function status(text, cls = "") { const s = $("save-status"); s.textContent = text; s.className = "save-status " + cls; }
function queueSave(delay = 700) {
  dirty = true; status("Kaydedilecek…");
  clearTimeout(timer); timer = setTimeout(() => { saving = saving.then(save); }, delay);
}
async function flush() { clearTimeout(timer); if (dirty) saving = saving.then(save); await saving; }

async function save() {
  if (!dirty || !entry) return;
  dirty = false;
  const target = entry, f = form;
  status("Kaydediliyor…");
  try {
    const r = await fetch("/api/notebook/save", { method: "POST", headers: H, body: JSON.stringify({ form: f.id, entry: target.id, values: target.values }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    const lst = ENTRIES[f.id] || (ENTRIES[f.id] = []);
    const isNew = !target.id;
    Object.assign(target, { id: d.id, created: d.created, updated: d.updated });
    if (!lst.includes(target)) { const i = lst.findIndex((x) => x.id === d.id); i >= 0 ? (lst[i] = target) : lst.push(target); }
    status("Kaydedildi · " + new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }), "ok");
    if (f === form) {
      paintSide();
      if (f.kind === "multi") renderEntries();
      if (isNew && target === entry) { location.replace("#" + f.id + "/" + d.id); renderMetaOnly(); }
    }
  } catch (e) {
    dirty = true;
    status("Kaydedilemedi: " + (e.message || "sunucuya ulaşılamadı") + " — yazdıkların sayfada duruyor, tekrar denenecek", "err");
    clearTimeout(timer); timer = setTimeout(() => { saving = saving.then(save); }, 5000);
  }
}
function renderMetaOnly() {
  const m = $("editor").querySelector(".nb-meta");
  if (m && entry.created) m.textContent = `Oluşturuldu: ${fmtDate(entry.created)} · Son değişiklik: ${fmtDate(entry.updated)}`;
  if (form.kind === "multi" && !$("editor").querySelector(".nb-delete")) {
    const del = el("button", "nb-delete", "Bu kaydı sil"); del.type = "button";
    del.addEventListener("click", deleteEntry); $("editor").append(del);
  }
}

async function deleteEntry() {
  if (!confirm(`“${entryTitle(entry)}” kaydı kalıcı olarak silinsin mi? Bu geri alınamaz.`)) return;
  clearTimeout(timer); dirty = false; await saving;
  const r = await fetch("/api/notebook/delete", { method: "POST", headers: H, body: JSON.stringify({ form: form.id, entry: entry.id }) });
  if (!r.ok) { status("Silinemedi", "err"); return; }
  ENTRIES[form.id] = (ENTRIES[form.id] || []).filter((x) => x.id !== entry.id);
  status("Kayıt silindi", "ok");
  openForm(form.id);
}

// Sayfa kapanırken bekleyen değişikliği gönder.
window.addEventListener("pagehide", () => {
  if (!dirty || !entry) return;
  fetch("/api/notebook/save", { method: "POST", headers: H, keepalive: true, body: JSON.stringify({ form: form.id, entry: entry.id, values: entry.values }) });
});
window.addEventListener("beforeunload", (e) => { if (dirty && !entry?.id) { e.preventDefault(); } });

init().catch(() => { $("editor").replaceChildren(el("p", "note", "Notlar yüklenemedi; yerel sunucu çalışıyor mu?")); });
