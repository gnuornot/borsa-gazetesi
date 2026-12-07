"""Notlarım: eğitim notlarının senden yazı istediği yerleri forma çevirir ve yazılanları saklar.

- Formlar eğitim/ notlarından otomatik çıkarılır (notlar değişmez, yalnız okunur):
    "Etiket: …"            → kısa alan (## başlık altındaysa çok satırlı)
    "## Başlık" + "…"      → serbest metin
    "… → …" / "1. …"       → serbest metin
    "…" içeren tablolar    → düzenlenebilir tablo (boş satırlar çoğaltılabilir)
  Ayrıca soru/ödev içeren bazı bölümler için elle tanımlı cevap alanları (EXTRA) vardır.
- Şablonlar (Ders Notu, Haftalık Değerlendirme, Video Notu, Şirket İnceleme) çok kayıtlıdır;
  diğer çalışma sayfaları tek kayıttır.
- Yazılanlar web/data/my-notes.json içinde tutulur (sunucu kapanınca kaybolmaz, depoya eklenmez).
"""
from __future__ import annotations

import json
import re
import threading
import time
import uuid
from pathlib import Path

import learning

DATA = Path(__file__).resolve().parent / "data" / "my-notes.json"
ELLIPSIS = "…"

# (not kimliği, tür) — sıra sayfadaki sırayla aynıdır.
FORMS = [
    ("Ders-Notu", "multi"),
    ("Haftalik-Degerlendirme", "multi"),
    ("Video-Notu", "multi"),
    ("Sirket-Inceleme", "multi"),
    ("04-Ilerleme-Takibi", "single"),
    ("05-Acik-Sorular", "single"),
    ("01-Hesap-Alistirmalari", "single"),
    ("02-KAP-ve-TEFAS-Calismasi", "single"),
    ("03-Sanal-Portfoy", "single"),
    ("04-Bitis-Projesi", "single"),
]
# Metinde "…" olmayan ama cevap bekleyen bölümler: (not, bölüm başlığı) → alan adı
EXTRA = {
    ("05-Acik-Sorular", "Başlangıçta düşün"): "Cevaplarım",
    ("01-Hesap-Alistirmalari", "Kendine sor"): "Cevaplarım",
    ("02-KAP-ve-TEFAS-Calismasi", "A — Bir şirketi KAP’tan tanı"): "Seçtiğim dipnotun üç cümlelik özeti",
    ("02-KAP-ve-TEFAS-Calismasi", "B — Temettü bildirimini çözümle"): "Bulgularım",
    ("02-KAP-ve-TEFAS-Calismasi", "Bitirme ölçütü"): "İki fon neden benzer / farklı? (kendi cümlemle)",
    ("03-Sanal-Portfoy", "Stres senaryoları"): "Cevaplarım",
    ("04-Bitis-Projesi", "Raporun içeriği"): "Rapor taslağım",
    ("04-Bitis-Projesi", "Kendi değerlendirme cetvelin"): "Puanlarım ve gerekçesi",
    ("04-Bitis-Projesi", "Yazılım için çıkarım"): "Zorlandığım beş iş",
}
LIMIT_TEXT = 20_000
LIMIT_ROWS = 200
LIMIT_ENTRIES = 500

FIELD = re.compile(r"^(?:[-*]\s+)?(?!\d+\.)([^|#>\n][^\n]*?):\s*…\s*$")
ARROW = re.compile(r"^(.*?)→\s*…\s*$")
ITEM = re.compile(r"^\d+\.\s*…\s*$")

_lock = threading.Lock()


_titles: dict[str, str] = {}


def _plain(md: str) -> str:
    s = re.sub(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]",
               lambda m: m.group(2) or _titles.get(m.group(1).strip(), m.group(1)), md)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    return s.replace("**", "").replace("`", "").strip()


def _cells(line: str) -> list[str]:
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _parse(note_id: str, text: str) -> list[dict]:
    """Notun doldurulacak yerlerini blok listesine çevirir."""
    blocks, used = [], set()
    lines = text.split("\n")
    heading = None
    section: list[str] = []

    def key(base: str) -> str:
        k = learning._slug(base)[:50] or "alan"
        n, out = 2, k
        while out in used:
            out, n = f"{k}-{n}", n + 1
        used.add(out)
        return out

    def flush_section():
        if heading and (note_id, heading) in EXTRA:
            hint = "\n".join(l for l in section if l.strip() and not l.startswith("|"))
            blocks.append({"type": "text", "key": key(heading + "-cevap"), "label": EXTRA[(note_id, heading)],
                           "section": heading, "hint": _plain(hint)[:1500]})

    i = 0
    while i < len(lines):
        L = lines[i].rstrip()
        if L.startswith("## "):
            flush_section()
            heading, section = L[3:].strip(), []
            i += 1
            continue
        if L.startswith("# "):
            i += 1
            continue
        section.append(L)
        # tablo
        if L.startswith("|") and i + 1 < len(lines) and re.fullmatch(r"\|[\s:|-]+\|\s*", lines[i + 1]):
            head = _cells(L)
            rows, j = [], i + 2
            while j < len(lines) and lines[j].startswith("|"):
                rows.append([None if c == ELLIPSIS else c for c in _cells(lines[j])][:len(head)])
                j += 1
            if any(None in r for r in rows):
                blank = [n for n, r in enumerate(rows) if all(c is None for c in r)]
                blocks.append({"type": "table", "key": key((heading or "tablo") + "-tablo"), "section": heading,
                               "headers": head, "rows": rows, "addable": bool(blank)})
            i = j
            continue
        m = FIELD.match(L.strip())
        if m and ELLIPSIS not in m.group(1):
            label = _plain(m.group(1))
            blocks.append({"type": "field", "key": key(label), "label": label, "section": heading,
                           "multiline": heading is not None})
        elif ARROW.match(L.strip()):
            label = _plain(ARROW.match(L.strip()).group(1)) or heading or "Not"
            blocks.append({"type": "text", "key": key((heading or "") + "-" + label), "label": heading or label,
                           "section": heading, "hint": label if label != heading else ""})
        elif L.strip() == ELLIPSIS or ITEM.match(L.strip()):
            # aynı bölümdeki ardışık "…" / "1. …" satırları tek metin alanı olur
            j = i
            while j + 1 < len(lines) and (lines[j + 1].strip() == ELLIPSIS or ITEM.match(lines[j + 1].strip())):
                j += 1
            n_items = sum(1 for x in lines[i:j + 1] if ITEM.match(x.strip()))
            blocks.append({"type": "text", "key": key(heading or "metin"), "label": heading or "Notum",
                           "section": heading, "hint": f"{n_items} madde" if n_items > 1 else ""})
            i = j
        i += 1
    flush_section()
    return blocks


def forms() -> list[dict]:
    notes = learning.load_notes()
    _titles.clear()
    _titles.update({k: v["title"] for k, v in notes.items()})
    out = []
    for note_id, kind in FORMS:
        n = notes.get(note_id)
        if not n:
            continue
        blocks = _parse(note_id, n["text"])
        if blocks:
            out.append({"id": note_id, "title": n["title"], "kind": kind, "path": n["path"],
                        "group": n["group"], "blocks": blocks})
    return out


def _form(form_id: str) -> dict:
    for f in forms():
        if f["id"] == form_id:
            return f
    raise ValueError("bilinmeyen form")


def _clean_values(form: dict, values) -> dict:
    if not isinstance(values, dict):
        raise ValueError("geçersiz değerler")
    out = {}
    for b in form["blocks"]:
        v = values.get(b["key"])
        if v is None:
            continue
        if b["type"] in ("field", "text"):
            if not isinstance(v, str):
                raise ValueError("geçersiz metin")
            if len(v) > LIMIT_TEXT:
                raise ValueError("metin çok uzun")
            if v.strip():
                out[b["key"]] = v
        else:  # tablo: [{"t": şablon satırı, "c": [hücreler]}]
            if not isinstance(v, list) or len(v) > LIMIT_ROWS:
                raise ValueError("geçersiz tablo")
            rows = []
            for r in v:
                t = r.get("t") if isinstance(r, dict) else None
                c = r.get("c") if isinstance(r, dict) else None
                if not isinstance(t, int) or not 0 <= t < len(b["rows"]) or not isinstance(c, list):
                    raise ValueError("geçersiz tablo satırı")
                tmpl = b["rows"][t]
                cells = []
                for n, fixed in enumerate(tmpl):
                    cell = c[n] if n < len(c) else ""
                    if fixed is not None:
                        cells.append(fixed)  # sabit hücreler nottan gelir, değiştirilemez
                    else:
                        if not isinstance(cell, str) or len(cell) > 2_000:
                            raise ValueError("geçersiz hücre")
                        cells.append(cell)
                rows.append({"t": t, "c": cells})
            out[b["key"]] = rows
    return out


def _load() -> dict:
    try:
        d = json.loads(DATA.read_text("utf-8"))
        return {"entries": dict(d.get("entries", {}))}
    except (FileNotFoundError, json.JSONDecodeError):
        return {"entries": {}}


def _write(d: dict) -> None:
    DATA.parent.mkdir(parents=True, exist_ok=True)
    tmp = DATA.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), "utf-8")
    tmp.replace(DATA)


def load() -> dict:
    return _load()


def save(form_id: str, entry_id: str | None, values) -> dict:
    """Kaydı oluşturur/günceller; kaydedilen girdiyi döndürür."""
    form = _form(form_id)
    clean = _clean_values(form, values)
    now = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    with _lock:
        d = _load()
        lst = d["entries"].setdefault(form_id, [])
        if form["kind"] == "single":
            entry_id = "tek"
        if entry_id:
            if not re.fullmatch(r"[\w-]{1,40}", entry_id):
                raise ValueError("geçersiz kayıt")
            e = next((x for x in lst if x["id"] == entry_id), None)
        else:
            e = None
        if e is None:
            if len(lst) >= LIMIT_ENTRIES:
                raise ValueError("kayıt sınırı doldu")
            e = {"id": entry_id or uuid.uuid4().hex[:12], "created": now}
            lst.append(e)
        e["values"], e["updated"] = clean, now
        _write(d)
        return e


def delete(form_id: str, entry_id: str) -> dict:
    _form(form_id)
    with _lock:
        d = _load()
        lst = d["entries"].get(form_id, [])
        n = len(lst)
        d["entries"][form_id] = [x for x in lst if x["id"] != entry_id]
        if len(d["entries"][form_id]) == n:
            raise ValueError("kayıt bulunamadı")
        if not d["entries"][form_id]:
            del d["entries"][form_id]
        _write(d)
        return {"ok": True}
