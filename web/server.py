"""Finans Paneli — yerel sunucu (yalnız Python standart kütüphanesi).

Çalıştırma:  python3 web/server.py
Adres:       http://127.0.0.1:8430
"""
from __future__ import annotations

import email.utils
import hashlib
import html
import json
import os
import re
import threading
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from zoneinfo import ZoneInfo
import urllib.parse as _up

import market
import learning
import notebook

HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8430"))
TZ = ZoneInfo("Europe/Istanbul")
REFRESH_HOUR, REFRESH_MINUTE = 8, 30
ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
CACHE = ROOT / "data" / "news-cache.json"
MAX_PER_FEED = 15
FUTURE_TOLERANCE = timedelta(minutes=10)

FEEDS = [
    {"name": "Bloomberg HT", "lang": "tr", "url": "https://www.bloomberght.com/rss"},
    {"name": "Habertürk Ekonomi", "lang": "tr", "url": "https://www.haberturk.com/rss/ekonomi.xml"},
    {"name": "Dünya", "lang": "tr", "url": "https://www.dunya.com/rss?dunya"},
    {"name": "Ekonomim", "lang": "tr", "url": "https://www.ekonomim.com/rss"},
    {"name": "TRT Haber Ekonomi", "lang": "tr", "url": "https://www.trthaber.com/ekonomi_articles.rss"},
    {"name": "Investing.com TR", "lang": "tr", "url": "https://tr.investing.com/rss/news.rss"},
    {"name": "MarketWatch", "lang": "en", "url": "https://feeds.content.dowjones.io/public/rss/mw_topstories"},
    {"name": "CNBC", "lang": "en", "url": "https://www.cnbc.com/id/10001147/device/rss/rss.html"},
]

_lock = threading.Lock()


# ---------- zamanlama ----------

def last_scheduled(now: datetime) -> datetime:
    """`now` anına göre en son geçmiş 08.30 (İstanbul) anı."""
    local = now.astimezone(TZ)
    slot = local.replace(hour=REFRESH_HOUR, minute=REFRESH_MINUTE, second=0, microsecond=0)
    if local < slot:
        slot -= timedelta(days=1)
    return slot


def refresh_due(now: datetime, last_success: datetime | None) -> bool:
    """Son başarılı yenileme en son 08.30'dan önceyse yenileme gerekir (kaçırılanı da yakalar)."""
    return last_success is None or last_success < last_scheduled(now)


# ---------- RSS ----------

def _text(el, *names):
    for n in names:
        found = el.find(n)
        if found is not None:
            if found.text and found.text.strip():
                return found.text.strip()
            if found.get("href"):
                return found.get("href").strip()
    return ""


def _parse_date(s: str):
    if not s:
        return None
    try:
        d = email.utils.parsedate_to_datetime(s)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return d


def _clean(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"\s+", " ", html.unescape(s)).strip()


def parse_feed(xml_bytes: bytes, feed: dict, now: datetime) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    atom = "{http://www.w3.org/2005/Atom}"
    items = root.findall(".//item") or root.findall(f".//{atom}entry")
    out = []
    for it in items[:MAX_PER_FEED]:
        title = _clean(_text(it, "title", f"{atom}title"))
        link = _text(it, "link", f"{atom}link")
        if not title or not link.startswith(("http://", "https://")):
            continue
        pub = _parse_date(_text(it, "pubDate", f"{atom}published", f"{atom}updated",
                                "{http://purl.org/dc/elements/1.1/}date"))
        flag = None
        if pub is None:
            flag = "tarih-yok"
        elif pub > now + FUTURE_TOLERANCE:
            flag = "gelecek-tarih"
        out.append({
            "title": title,
            "link": link,
            "source": feed["name"],
            "lang": feed["lang"],
            "published": pub.isoformat() if pub else None,
            "flag": flag,
        })
    return out


def _key(item: dict) -> str:
    norm = re.sub(r"[^\w]+", " ", item["title"].lower()).strip()
    return hashlib.sha1(norm.encode()).hexdigest()


def dedupe_sort(items: list[dict]) -> list[dict]:
    seen_links, seen_titles, out = set(), set(), []
    for it in items:
        link = it["link"].split("?")[0].rstrip("/")
        k = _key(it)
        if link in seen_links or k in seen_titles:
            continue
        seen_links.add(link)
        seen_titles.add(k)
        out.append(it)
    # Sıralama: yayın zamanı (yeniden eskiye); tarihsiz/gelecek tarihliler en sona.
    def sort_key(it):
        ok = it["published"] and not it["flag"]
        return (0 if ok else 1, -(datetime.fromisoformat(it["published"]).timestamp() if ok else 0))
    return sorted(out, key=sort_key)


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "FinansPaneli/0.1 (yerel kullanim)"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.read(3_000_000)


# ---------- önbellek ----------

def load_cache() -> dict:
    try:
        return json.loads(CACHE.read_text("utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {"items": [], "last_success": None, "last_attempt": None, "feeds": {}}


def save_cache(data: dict) -> None:
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    tmp = CACHE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
    tmp.replace(CACHE)


def refresh(reason: str, fetcher=fetch) -> dict:
    """Tüm akışları çeker. Hiç haber gelmezse eski önbelleği korur."""
    with _lock:
        now = datetime.now(timezone.utc)
        cache = load_cache()
        collected, status = [], {}
        for feed in FEEDS:
            for attempt in range(2):
                try:
                    items = parse_feed(fetcher(feed["url"]), feed, now)
                    collected += items
                    status[feed["name"]] = {"ok": True, "count": len(items)}
                    break
                except Exception as e:  # ağ/ayrıştırma hatası
                    status[feed["name"]] = {"ok": False, "error": type(e).__name__}
                    if attempt == 0:
                        time.sleep(2)
        cache["last_attempt"] = now.isoformat()
        cache["last_reason"] = reason
        cache["feeds"] = status
        if collected:
            cache["items"] = dedupe_sort(collected)
            cache["last_success"] = now.isoformat()
            cache["last_error"] = None
        else:
            cache["last_error"] = "Hiçbir kaynaktan haber alınamadı; eski önbellek gösteriliyor."
        save_cache(cache)
        return cache


def scheduler() -> None:
    while True:
        try:
            cache = load_cache()
            last = cache.get("last_success")
            last_dt = datetime.fromisoformat(last) if last else None
            now = datetime.now(timezone.utc)
            attempt = cache.get("last_attempt")
            recent_fail = attempt and (now - datetime.fromisoformat(attempt)) < timedelta(minutes=15)
            if refresh_due(now, last_dt) and not (recent_fail and cache.get("last_error")):
                refresh("zamanlanmis-0830" if last_dt else "ilk-acilis")
        except Exception as e:
            print("zamanlayıcı hatası:", e)
        time.sleep(30)


# ---------- HTTP ----------

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def _json(self, data, code=200):
        body = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = _up.urlparse(self.path)
        q = {k: v[0] for k, v in _up.parse_qs(u.query).items()}
        try:
            if u.path == "/api/watchlist":
                return self._json(market.load_watchlist())
            if u.path == "/api/quote":
                return self._json(market.chart(q.get("symbol", ""), q.get("range", "1G")))
            if u.path == "/api/search":
                return self._json(market.search(q.get("q", "")))
            if u.path == "/api/learn/graph":
                return self._json(learning.graph())
            if u.path == "/api/learn/note":
                n = learning.note(q.get("id", ""))
                return self._json(n) if n else self._json({"error": "not bulunamadı"}, 404)
            if u.path == "/api/learn/progress":
                return self._json(learning.load_progress())
            if u.path == "/api/notebook":
                return self._json({"forms": notebook.forms(), **notebook.load()})
            if u.path == "/api/keywords":
                return self._json(market.keywords(q.get("symbol", ""), q.get("name", "")))
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        except Exception as e:
            return self._json({"error": "Veri sağlayıcısına ulaşılamadı (" + type(e).__name__ + ")"}, 502)
        if self.path == "/api/news":
            c = load_cache()
            now = datetime.now(timezone.utc)
            last = c.get("last_success")
            c["stale"] = refresh_due(now, datetime.fromisoformat(last) if last else None)
            c["next_refresh"] = (last_scheduled(now) + timedelta(days=1)).isoformat()
            return self._json(c)
        return super().do_GET()

    def do_POST(self):
        if self.headers.get("X-Requested-With") != "finans-paneli":
            return self._json({"error": "geçersiz istek"}, 403)
        if self.path == "/api/learn/progress":
            try:
                n = min(int(self.headers.get("Content-Length", 0)), 2_000)
                b = json.loads(self.rfile.read(n))
                return self._json(learning.set_progress(b.get("kind"), b.get("item"), bool(b.get("value"))))
            except (ValueError, AttributeError):
                return self._json({"error": "geçersiz ilerleme"}, 400)
        if self.path in ("/api/notebook/save", "/api/notebook/delete"):
            try:
                n = int(self.headers.get("Content-Length", 0))
                if n > 1_000_000:
                    return self._json({"error": "kayıt çok büyük"}, 413)
                b = json.loads(self.rfile.read(n))
                if self.path.endswith("save"):
                    return self._json(notebook.save(b.get("form"), b.get("entry"), b.get("values")))
                return self._json(notebook.delete(b.get("form"), b.get("entry")))
            except (ValueError, AttributeError, TypeError) as e:
                return self._json({"error": str(e) or "geçersiz kayıt"}, 400)
        if self.path == "/api/watchlist":
            try:
                n = min(int(self.headers.get("Content-Length", 0)), 20_000)
                return self._json(market.save_watchlist(json.loads(self.rfile.read(n))))
            except (ValueError, AttributeError):
                return self._json({"error": "geçersiz liste"}, 400)
        if self.path == "/api/refresh":
            if self.headers.get("X-Requested-With") != "finans-paneli":
                return self._json({"error": "geçersiz istek"}, 403)
            return self._json(refresh("elle"))
        self._json({"error": "bulunamadı"}, 404)

    def log_message(self, fmt, *args):
        pass


def main():
    threading.Thread(target=scheduler, daemon=True).start()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Finans Paneli: http://{HOST}:{PORT}  (durdurmak için Ctrl+C)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
