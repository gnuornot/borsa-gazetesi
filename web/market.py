"""Piyasa verisi (Yahoo Finance, resmi olmayan uç noktalar) ve takip listesi.

Not: Yahoo Finance'in bu uç noktaları belgelenmiş/resmi bir API değildir; veri gecikmeli
olabilir ve hizmet haber vermeden değişebilir. Arayüz kaynağı ve veri zamanını gösterir.
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WATCHLIST = ROOT / "data" / "watchlist.json"
UA = {"User-Agent": "Mozilla/5.0 (FinansPaneli yerel)"}
SYMBOL_RE = re.compile(r"^[A-Za-z0-9^=.\-]{1,20}$")

# Yahoo sembolü -> Türkçe ad ve haber eşleştirme anahtar kelimeleri
DEFAULT_LIST = [
    {"symbol": "XU100.IS", "favorite": True},
    {"symbol": "^IXIC", "favorite": True},
    {"symbol": "^NDX", "favorite": False},
    {"symbol": "XU030.IS", "favorite": False},
    {"symbol": "GC=F", "favorite": False},
    {"symbol": "USDTRY=X", "favorite": False},
    {"symbol": "THYAO.IS", "favorite": False},
]
NAMES = {
    "XU100.IS": ("BIST 100", "Borsa İstanbul 100 endeksi", ["bist", "borsa istanbul", "borsa"]),
    "XU030.IS": ("BIST 30", "Borsa İstanbul 30 endeksi", ["bist 30", "bist", "borsa istanbul"]),
    "^IXIC": ("NASDAQ Composite", "Nasdaq Bileşik endeksi", ["nasdaq", "wall street", "new york borsası", "abd borsaları"]),
    "^NDX": ("NASDAQ-100", "Nasdaq 100 endeksi", ["nasdaq", "wall street", "new york borsası", "abd borsaları"]),
    "GC=F": ("Altın (ons)", "Altın vadeli, COMEX", ["altın", "altının", "altını", "altında", "ons altın", "gold"]),
    "USDTRY=X": ("Dolar/TL", "ABD doları / Türk lirası", ["dolar/tl", "dolar kuru", "döviz", "döviz kuru", "usd/try", "dolar/tl'de", "kur"]),
}

RANGES = {  # aralık -> (range, interval)
    "1G": ("1d", "5m"), "5G": ("5d", "30m"), "1A": ("1mo", "1d"),
    "6A": ("6mo", "1d"), "1Y": ("1y", "1d"), "5Y": ("5y", "1wk"),
}

INTRADAY = {"1G", "5G"}  # hatalı tek-nokta sıçramalar yalnız döviz (CURRENCY) gün içi verisinde ayıklanır


def drop_spikes(points: list, window: int = 3, k: float = 6.0, min_rel: float = 0.001) -> tuple[list, int]:
    """Komşularından tek başına sapan hatalı noktaları (bad tick) çıkarır (Hampel filtresi).

    Bir nokta, çevresindeki ±window noktanın medyanından hem k*MAD'den hem de fiyatın
    %0,1'inden fazla saparsa atılır. Kalıcı fiyat hareketlerinde komşular da birlikte
    kaydığı için medyan onları izler; gerçek hareketler silinmez.
    """
    if len(points) < 2 * window + 1:
        return points, 0
    vals = [p[1] for p in points]
    # Serinin genel gürültü düzeyi (ardışık farkların medyanı): sürekli dalgalanan seriler korunur.
    diffs = sorted(abs(b - a) for a, b in zip(vals, vals[1:]))
    noise = diffs[len(diffs) // 2]
    kept = []
    for i, p in enumerate(points):
        if i == 0 or i == len(points) - 1:  # ilk/son nokta (güncel fiyat) hiç atılmaz
            kept.append(p)
            continue
        lo, hi = max(0, i - window), min(len(vals), i + window + 1)
        nb = sorted(vals[lo:i] + vals[i + 1:hi])
        med = nb[len(nb) // 2] if len(nb) % 2 else (nb[len(nb) // 2 - 1] + nb[len(nb) // 2]) / 2
        mad = sorted(abs(v - med) for v in nb)[len(nb) // 2]
        dev = abs(p[1] - med)
        if dev > k * mad * 1.4826 and dev > min_rel * abs(med) and dev > 4 * noise:
            continue
        kept.append(p)
    return kept, len(points) - len(kept)


_cache: dict[tuple, tuple[float, dict]] = {}
_cache_lock = threading.Lock()
_wl_lock = threading.Lock()
TTL = 60  # saniye


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=12) as r:
        return json.loads(r.read(5_000_000))


def valid(symbol: str) -> bool:
    return bool(SYMBOL_RE.match(symbol or ""))


def chart(symbol: str, rng: str = "1G", getter=_get) -> dict:
    if not valid(symbol) or rng not in RANGES:
        raise ValueError("geçersiz sembol veya aralık")
    key = (symbol, rng)
    with _cache_lock:
        hit = _cache.get(key)
        if hit and time.time() - hit[0] < TTL:
            return hit[1]
    r, i = RANGES[rng]
    url = (f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol)}"
           f"?range={r}&interval={i}")
    res = getter(url)["chart"]["result"][0]
    meta = res["meta"]
    closes = res.get("indicators", {}).get("quote", [{}])[0].get("close", [])
    points = [[t, c] for t, c in zip(res.get("timestamp", []), closes) if c is not None]
    removed = 0
    if rng in INTRADAY and meta.get("instrumentType") == "CURRENCY":
        points, removed = drop_spikes(points)
    price = meta.get("regularMarketPrice")
    prev = meta.get("chartPreviousClose") if rng != "1G" else (meta.get("previousClose") or meta.get("chartPreviousClose"))
    tr_name, desc, _ = NAMES.get(symbol, (None, None, None))
    out = {
        "symbol": symbol,
        "name": tr_name or meta.get("shortName") or meta.get("longName") or symbol,
        "description": desc or meta.get("longName") or meta.get("shortName") or "",
        "currency": meta.get("currency"),
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName"),
        "price": price,
        "previous_close": prev,
        "change": (price - prev) if price is not None and prev else None,
        "change_pct": ((price - prev) / prev * 100) if price is not None and prev else None,
        "market_time": meta.get("regularMarketTime"),
        "range": rng,
        "points": points,
        "removed_spikes": removed,
        "source": "Yahoo Finance (resmi olmayan uç nokta, gecikmeli olabilir)",
    }
    with _cache_lock:
        _cache[key] = (time.time(), out)
    return out


def search(q: str, getter=_get) -> list[dict]:
    q = (q or "").strip()[:40]
    if not q:
        return []
    url = ("https://query1.finance.yahoo.com/v1/finance/search?"
           + urllib.parse.urlencode({"q": q, "quotesCount": 8, "newsCount": 0}))
    out = []
    for it in getter(url).get("quotes", []):
        s = it.get("symbol", "")
        if valid(s):
            out.append({"symbol": s, "name": (it.get("shortname") or it.get("longname") or s).strip(),
                        "exchange": it.get("exchDisp") or it.get("exchange"), "type": it.get("typeDisp")})
    return out


def keywords(symbol: str, name: str = "") -> list[str]:
    if symbol in NAMES:
        return NAMES[symbol][2]
    base = symbol.split(".")[0].split("=")[0].lstrip("^").lower()
    words = [base] if len(base) >= 3 else []
    first = (name or "").split()[0].lower() if name else ""
    if len(first) >= 4:
        words.append(first)
    return words


# ---------- takip listesi ----------

def load_watchlist() -> list[dict]:
    try:
        data = json.loads(WATCHLIST.read_text("utf-8"))
        return [x for x in data if valid(x.get("symbol", ""))]
    except (FileNotFoundError, json.JSONDecodeError):
        return [dict(x) for x in DEFAULT_LIST]


def save_watchlist(items) -> list[dict]:
    if not isinstance(items, list) or len(items) > 60:
        raise ValueError("geçersiz liste")
    clean, seen = [], set()
    for x in items:
        s = str(x.get("symbol", "")).strip()
        if valid(s) and s not in seen:
            seen.add(s)
            clean.append({"symbol": s, "favorite": bool(x.get("favorite"))})
    with _wl_lock:
        WATCHLIST.parent.mkdir(parents=True, exist_ok=True)
        tmp = WATCHLIST.with_suffix(".tmp")
        tmp.write_text(json.dumps(clean, ensure_ascii=False, indent=1), "utf-8")
        tmp.replace(WATCHLIST)
    return clean
