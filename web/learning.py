"""Eğitim notlarını (eğitim/ klasörü) okuyup bağlantı grafiğine çevirir.

Notlar okunur; tek istisna hafta ilerlemesidir:
- Hafta tamamlandı bilgisinin TEK kaynağı Obsidian'daki 04-Ilerleme-Takibi.md içindeki
  "- [ ] Hafta NN — …" satırlarıdır. Site bu kutuları okur; kullanıcı sitede
  "Bu haftayı tamamladım" dediğinde yalnız o satırdaki kutuyu değiştirir. Obsidian'da
  işaretlenen kutu da sitede görünür (iki yönlü eşitleme).
- "Okundu" işaretleri ve hafta içi görev tikleri Obsidian karşılığı olmadığı için web/data/learn-progress.json içinde tutulur.
Kişisel ilerleme yalnız kullanıcının kendisi işaretlemesiyle değişir.
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent
NOTES_DIR = ROOT.parent / "eğitim"
PROGRESS = ROOT / "data" / "learn-progress.json"
ROADMAP = "01-Yol-Haritasi"
PROGRESS_NOTE = "04-Ilerleme-Takibi"
WEEK_BOX = re.compile(r"^(\s*[-*] \[)([ xX])(\]\s+Hafta\s+(\d+)\b)", re.M)

WIKILINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]")
TASK_LABEL = re.compile(r"^\*\*([^*\n]+?):\*\*", re.M)  # haftanın satırları: **Uygulama:** …
# Haftada yapılacak işler bunlar; "Konu notu", "Öğrenilecek terimler" ve "Hedef" bilgi/yön notudur, tik almaz.
WEEK_TASKS = ("İzle/oku", "Uygulama", "Hafta sonu çıktısı", "Geçiş ölçütü")
# Notlardaki "- [ ] …" görevleri (hafta satırları hariç).
CHECK_ITEM = re.compile(r"^\s*[-*] \[([ xX])\]\s+(?!Hafta\s+\d)(.+?)\s*$", re.M)
_TR = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")


def _slug(label: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", label.translate(_TR).lower()).strip("-")


WEEK_HEAD = re.compile(r"^##\s+Hafta\s+(\d+)\s+[—-]\s+(.+)$", re.M)
GROUPS = {"": "baslangic", "konular": "konu", "uygulamalar": "uygulama", "sablonlar": "sablon"}
GROUP_NAMES = {"baslangic": "Başlangıç ve rehber", "konu": "Konu notu", "uygulama": "Uygulama", "sablon": "Şablon", "hafta": "Hafta (yol)"}

_lock = threading.Lock()


def _title(text: str, fallback: str) -> str:
    m = re.search(r"^title:\s*(.+)$", text.split("\n---", 1)[0], re.M) if text.startswith("---") else None
    if m:
        return m.group(1).strip()
    h = re.search(r"^#\s+(.+)$", text, re.M)
    return h.group(1).strip() if h else fallback


def load_notes() -> dict[str, dict]:
    notes = {}
    for p in sorted(NOTES_DIR.rglob("*.md")):
        rel = p.relative_to(NOTES_DIR)
        folder = rel.parts[0] if len(rel.parts) > 1 else ""
        text = p.read_text("utf-8")
        notes[p.stem] = {"id": p.stem, "path": str(rel), "group": GROUPS.get(folder, "baslangic"),
                         "title": _title(text, p.stem), "text": text}
    return notes


def weeks(notes: dict) -> list[dict]:
    road = notes.get(ROADMAP)
    if not road:
        return []
    text = road["text"]
    heads = list(WEEK_HEAD.finditer(text))
    out = []
    for i, m in enumerate(heads):
        body = text[m.end(): heads[i + 1].start() if i + 1 < len(heads) else len(text)]
        body = body.split("\n## ", 1)[0]
        topic = re.search(r"\*\*Konu notu:\*\*\s*\[\[([^\]|]+)", body)
        links = [l for l in dict.fromkeys(x.group(1).strip() for x in WIKILINK.finditer(body)) if l in notes]
        tasks = [{"key": _slug(t), "label": t} for t in dict.fromkeys(x.group(1).strip() for x in TASK_LABEL.finditer(body))
                 if t in WEEK_TASKS]
        out.append({"id": f"hafta-{int(m.group(1)):02d}", "n": int(m.group(1)), "title": m.group(2).strip(),
                    "topic": topic.group(1).strip() if topic else None, "links": links, "tasks": tasks,
                    "body": body.strip()})
    return out


def graph() -> dict:
    notes = load_notes()
    nodes, edges, seen = [], [], set()
    for n in notes.values():
        nodes.append({k: n[k] for k in ("id", "title", "group", "path")})
        for m in WIKILINK.finditer(n["text"]):
            target = m.group(1).strip()
            if target in notes and target != n["id"]:
                key = tuple(sorted((n["id"], target)))
                if key not in seen:
                    seen.add(key)
                    edges.append({"source": n["id"], "target": target, "kind": "link"})
    wk = weeks(notes)
    for i, w in enumerate(wk):
        nodes.append({"id": w["id"], "title": f"Hafta {w['n']:02d}: {w['title']}", "group": "hafta", "n": w["n"],
                      "topic": w["topic"], "links": w["links"]})
        if i:
            edges.append({"source": wk[i - 1]["id"], "target": w["id"], "kind": "path"})
        if w["topic"]:
            edges.append({"source": w["id"], "target": w["topic"], "kind": "week-topic"})
    return {"nodes": nodes, "edges": edges, "groups": GROUP_NAMES,
            "weeks": [{k: w[k] for k in ("id", "n", "title", "topic", "links", "tasks")} for w in wk]}


def note(note_id: str) -> dict | None:
    if note_id.startswith("hafta-"):
        for w in weeks(load_notes()):
            if w["id"] == note_id:
                return {"id": w["id"], "title": f"Hafta {w['n']:02d} — {w['title']}", "group": "hafta",
                        "path": f"{ROADMAP}.md (Hafta {w['n']:02d} bölümü)",
                        "text": f"# Hafta {w['n']:02d} — {w['title']}\n\n[[{ROADMAP}|Yol haritasının tamamı]]\n\n{w['body']}"}
        return None
    n = load_notes().get(note_id)
    if not n:
        return None
    return {**{k: n[k] for k in ("id", "title", "group", "path", "text")}, "checks": checks(note_id)}


# ---------- ilerleme (kullanıcı işaretler) ----------

def _progress_note_path() -> Path | None:
    for p in NOTES_DIR.rglob(PROGRESS_NOTE + ".md"):
        return p
    return None


def note_weeks() -> dict:
    """Obsidian ilerleme notundaki hafta kutuları: {"hafta-01": True, ...} (yalnız işaretliler)."""
    p = _progress_note_path()
    if not p:
        return {}
    return {f"hafta-{int(m.group(4)):02d}": True for m in WEEK_BOX.finditer(p.read_text("utf-8")) if m.group(2) in "xX"}


def _set_week_box(week_id: str, value: bool) -> None:
    p = _progress_note_path()
    if not p:
        raise ValueError("ilerleme notu bulunamadı")
    n = int(week_id.split("-")[1])
    raw = p.read_bytes()
    text = raw.decode("utf-8")
    found = False

    def repl(m):
        nonlocal found
        if int(m.group(4)) != n:
            return m.group(0)
        found = True
        return m.group(1) + ("x" if value else " ") + m.group(3)

    new = WEEK_BOX.sub(repl, text)
    if not found:
        raise ValueError(f"ilerleme notunda Hafta {n:02d} satırı yok")
    if new != text:
        tmp = p.with_name("." + p.name + ".tmp")  # Obsidian gizli dosyaları listelemez
        tmp.write_bytes(new.encode("utf-8"))
        tmp.replace(p)


def checks(note_id: str) -> list[dict]:
    """Bir nottaki "- [ ] …" görevleri: [{"key", "text", "in_note": Obsidian'da işaretli mi}]."""
    n = load_notes().get(note_id)
    if not n:
        return []
    out, seen = [], set()
    for m in CHECK_ITEM.finditer(n["text"]):
        key = _slug(re.sub(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\([^)]*\)", lambda x: x.group(2) or x.group(1) or x.group(3), m.group(2)))[:60]
        if key and key not in seen:
            seen.add(key)
            out.append({"key": key, "text": m.group(2), "in_note": m.group(1) in "xX"})
    return out


def _load_json() -> dict:
    try:
        d = json.loads(PROGRESS.read_text("utf-8"))
        tasks = {k: sorted(set(v)) for k, v in dict(d.get("tasks", {})).items() if isinstance(v, list) and v}
        chk = {k: sorted(set(v)) for k, v in dict(d.get("checks", {})).items() if isinstance(v, list) and v}
        return {"read": dict(d.get("read", {})), "tasks": tasks, "checks": chk}
    except (FileNotFoundError, json.JSONDecodeError):
        return {"read": {}, "tasks": {}, "checks": {}}


def load_progress() -> dict:
    d = _load_json()
    # Görev listesi değişirse eski (artık görev sayılmayan) tikler yüzdeyi şişirmesin.
    valid = {w["id"]: {t["key"] for t in w["tasks"]} for w in weeks(load_notes())}
    tasks = {w: [k for k in ks if k in valid.get(w, ())] for w, ks in d["tasks"].items()}
    done_weeks = note_weeks()
    # Tamamlanan haftanın bütün görevleri işaretli görünür (kayda yazılmaz; hafta geri alınınca
    # kullanıcının kendi tikleri olduğu gibi döner).
    for w, on in done_weeks.items():
        if on and valid.get(w):
            tasks[w] = sorted(valid[w])
    return {"read": d["read"], "tasks": {w: ks for w, ks in tasks.items() if ks}, "checks": d["checks"],
            "weeks": done_weeks, "weeks_source": f"eğitim/{PROGRESS_NOTE}.md"}


def set_progress(kind: str, item: str, value: bool) -> dict:
    if kind not in ("read", "weeks", "tasks", "checks") or not re.fullmatch(r"[\w\-.]{1,140}", item or ""):
        raise ValueError("geçersiz ilerleme")
    if kind == "weeks" and not re.fullmatch(r"hafta-\d{2}", item):
        raise ValueError("geçersiz hafta")
    if kind == "tasks":
        # item = "hafta-02.uygulama"; görev, yol haritasındaki o haftada gerçekten olmalı.
        week_id, _, key = item.partition(".")
        week = next((w for w in weeks(load_notes()) if w["id"] == week_id), None)
        if not week or key not in {t["key"] for t in week["tasks"]}:
            raise ValueError("geçersiz görev")
    if kind == "checks":
        # item = "01-Para-Enflasyon-Getiri.reel-getiriyi-hesapla…"; görev o notta olmalı.
        note_id, _, ckey = item.partition(".")
        if ckey not in {c["key"] for c in checks(note_id)}:
            raise ValueError("geçersiz görev")
    with _lock:
        if kind == "weeks":
            _set_week_box(item, value)
        else:
            d = _load_json()
            if kind in ("tasks", "checks"):
                group, k = (week_id, key) if kind == "tasks" else (note_id, ckey)
                done = set(d[kind].get(group, []))
                if kind == "tasks":
                    all_keys = {t["key"] for t in week["tasks"]}
                    if note_weeks().get(week_id):
                        done = set(all_keys)  # tamamlanmış haftada tikler hep dolu görünür
                    was_full = all_keys <= done
                done.add(k) if value else done.discard(k)
                if done:
                    d[kind][group] = sorted(done)
                else:
                    d[kind].pop(group, None)
                if kind == "tasks":
                    # Bütün görevler işaretlenince hafta kendiliğinden tamamlanır (Obsidian kutusu da);
                    # tam haftadan bir tik geri alınırsa hafta da geri alınır.
                    if all_keys <= done and not note_weeks().get(week_id):
                        _set_week_box(week_id, True)
                    elif was_full and not all_keys <= done:
                        _set_week_box(week_id, False)
            elif value:
                d["read"][item] = True
            else:
                d["read"].pop(item, None)
            PROGRESS.parent.mkdir(parents=True, exist_ok=True)
            tmp = PROGRESS.with_suffix(".tmp")
            tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), "utf-8")
            tmp.replace(PROGRESS)
        return load_progress()
