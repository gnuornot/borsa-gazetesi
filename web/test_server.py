"""Çalıştırma: python3 -m unittest web/test_server.py"""
import sys
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).parent))
import server  # noqa: E402

IST = ZoneInfo("Europe/Istanbul")


def ist(y, mo, d, h, mi):
    return datetime(y, mo, d, h, mi, tzinfo=IST)


class Schedule(unittest.TestCase):
    def test_0829_to_0830(self):
        last = ist(2026, 12, 6, 8, 30)
        self.assertFalse(server.refresh_due(ist(2026, 12, 7, 8, 29), last))
        self.assertTrue(server.refresh_due(ist(2026, 12, 7, 8, 30), last))

    def test_day_change(self):
        last = ist(2026, 12, 7, 23, 59)
        self.assertFalse(server.refresh_due(ist(2026, 12, 8, 0, 1), last))
        self.assertTrue(server.refresh_due(ist(2026, 12, 8, 8, 31), last))

    def test_utc_system_clock(self):
        # 05:30 UTC == 08:30 İstanbul (UTC+3); sistem saat dilimine bağımlı olmamalı.
        now = datetime(2026, 12, 7, 5, 30, tzinfo=timezone.utc)
        self.assertEqual(server.last_scheduled(now), ist(2026, 12, 7, 8, 30))

    def test_missed_after_sleep(self):
        # Bilgisayar 3 gün kapalı kaldı; açılışta yenileme gerekir.
        self.assertTrue(server.refresh_due(ist(2026, 12, 10, 14, 0), ist(2026, 12, 7, 8, 30)))

    def test_first_run(self):
        self.assertTrue(server.refresh_due(ist(2026, 12, 7, 10, 0), None))


RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>Altin &amp; dolar</title><link>https://a.com/1</link><pubDate>Mon, 07 Dec 2026 06:00:00 +0000</pubDate></item>
<item><title>Altin  &amp; Dolar</title><link>https://b.com/x</link><pubDate>Mon, 07 Dec 2026 05:00:00 +0000</pubDate></item>
<item><title>Gelecek</title><link>https://a.com/2</link><pubDate>Mon, 07 Dec 2027 06:00:00 +0000</pubDate></item>
<item><title>Tarihsiz</title><link>https://a.com/3</link></item>
<item><title>&lt;script&gt;x&lt;/script&gt;Kotu link</title><link>javascript:alert(1)</link></item>
</channel></rss>"""


class Feed(unittest.TestCase):
    def setUp(self):
        now = datetime(2026, 12, 7, 7, 0, tzinfo=timezone.utc)
        self.items = server.dedupe_sort(server.parse_feed(RSS, {"name": "T", "lang": "tr"}, now))

    def test_dedupe_and_flags(self):
        titles = [i["title"] for i in self.items]
        self.assertEqual(titles[0], "Altin & dolar")
        self.assertEqual(len([t for t in titles if t.lower().startswith("altin")]), 1)
        flags = {i["title"]: i["flag"] for i in self.items}
        self.assertEqual(flags["Gelecek"], "gelecek-tarih")
        self.assertEqual(flags["Tarihsiz"], "tarih-yok")

    def test_rejects_non_http_links(self):
        self.assertFalse(any(i["link"].startswith("javascript") for i in self.items))


class FailureKeepsCache(unittest.TestCase):
    def test_network_error_keeps_old_items(self):
        tmp = Path(__file__).parent / "data" / "test-cache.json"
        orig, server.CACHE = server.CACHE, tmp
        orig_sleep, server.time.sleep = server.time.sleep, lambda s: None
        try:
            server.save_cache({"items": [{"title": "eski"}], "last_success": "2026-12-06T05:30:00+00:00", "feeds": {}})

            def boom(url):
                raise OSError("ağ yok")
            c = server.refresh("test", fetcher=boom)
            self.assertEqual(c["items"], [{"title": "eski"}])
            self.assertEqual(c["last_success"], "2026-12-06T05:30:00+00:00")
            self.assertTrue(c["last_error"])
        finally:
            server.CACHE, server.time.sleep = orig, orig_sleep
            tmp.unlink(missing_ok=True)


import market  # noqa: E402


class Market(unittest.TestCase):
    def test_chart_parse_and_change(self):
        fake = {"chart": {"result": [{"meta": {"regularMarketPrice": 110.0, "previousClose": 100.0,
                 "chartPreviousClose": 100.0, "currency": "TRY", "shortName": "X"},
                 "timestamp": [1, 2, 3], "indicators": {"quote": [{"close": [100.0, None, 110.0]}]}}]}}
        market._cache.clear()
        d = market.chart("XU100.IS", "1G", getter=lambda u: fake)
        self.assertEqual(d["name"], "BIST 100")
        self.assertEqual(d["points"], [[1, 100.0], [3, 110.0]])
        self.assertAlmostEqual(d["change_pct"], 10.0)

    def test_drop_spikes_removes_bad_ticks(self):
        vals = [51.017, 51.019, 51.018, 50.937, 51.017, 51.019, 51.018, 50.928, 51.016, 51.017, 51.019]
        kept, n = market.drop_spikes([[i, v] for i, v in enumerate(vals)])
        self.assertEqual(n, 2)
        self.assertTrue(all(p[1] > 51 for p in kept))

    def test_drop_spikes_keeps_real_moves(self):
        # Kalıcı %2 düşüş (gerçek hareket) silinmemeli.
        vals = [100.0, 100.1, 99.9, 100.0, 100.1, 98.0, 98.1, 97.9, 98.0, 98.1, 98.0]
        kept, n = market.drop_spikes([[i, v] for i, v in enumerate(vals)])
        self.assertEqual(n, 0)
        # Gürültü içindeki küçük dalgalanmalar da silinmemeli.
        noisy = [51.0 + (0.01 if i % 2 else -0.01) for i in range(20)]
        self.assertEqual(market.drop_spikes([[i, v] for i, v in enumerate(noisy)])[1], 0)
        # Son nokta (güncel fiyat) sapsa bile korunur.
        last = [10.0] * 10 + [11.0]
        self.assertEqual(market.drop_spikes([[i, v] for i, v in enumerate(last)])[1], 0)

    def test_rejects_bad_symbol(self):
        with self.assertRaises(ValueError):
            market.chart("../../etc", "1G", getter=lambda u: {})
        with self.assertRaises(ValueError):
            market.chart("AAPL", "99Y", getter=lambda u: {})

    def test_watchlist_save_cleans(self):
        tmp = Path(__file__).parent / "data" / "test-watch.json"
        orig, market.WATCHLIST = market.WATCHLIST, tmp
        try:
            out = market.save_watchlist([{"symbol": "AAPL", "favorite": 1}, {"symbol": "AAPL"},
                                         {"symbol": "<script>"}, {"symbol": "THYAO.IS"}])
            self.assertEqual(out, [{"symbol": "AAPL", "favorite": True}, {"symbol": "THYAO.IS", "favorite": False}])
            self.assertEqual(market.load_watchlist(), out)
        finally:
            market.WATCHLIST = orig
            tmp.unlink(missing_ok=True)


import learning  # noqa: E402


class Learning(unittest.TestCase):
    def test_graph_has_all_notes_and_weeks(self):
        g = learning.graph()
        notes = [n for n in g["nodes"] if n["group"] != "hafta"]
        self.assertEqual(len(notes), 22)
        self.assertEqual([w["n"] for w in g["weeks"]], list(range(1, 13)))
        ids = {n["id"] for n in g["nodes"]}
        self.assertTrue(all(e["source"] in ids and e["target"] in ids for e in g["edges"]))
        self.assertEqual(g["weeks"][0]["topic"], "01-Para-Enflasyon-Getiri")

    def test_week_note(self):
        n = learning.note("hafta-03")
        self.assertIn("Hafta 03", n["title"])
        self.assertIn("[[02-Borsa-BIST-ve-Islemler]]", n["text"])
        self.assertIsNone(learning.note("../../etc/passwd"))

    def test_week_tasks(self):
        w = learning.graph()["weeks"][1]
        self.assertEqual([t["key"] for t in w["tasks"]],
                         ["ogrenilecek-terimler", "hedef", "izle-oku", "uygulama", "hafta-sonu-ciktisi", "gecis-olcutu"])
        tmp = Path(__file__).parent / "data" / "test-progress-tasks.json"
        orig, learning.PROGRESS = learning.PROGRESS, tmp
        try:
            d = learning.set_progress("tasks", "hafta-02.uygulama", True)
            d = learning.set_progress("tasks", "hafta-02.hedef", True)
            self.assertEqual(d["tasks"], {"hafta-02": ["hedef", "uygulama"]})
            d = learning.set_progress("tasks", "hafta-02.hedef", False)
            d = learning.set_progress("tasks", "hafta-02.uygulama", False)
            self.assertEqual(d["tasks"], {})
            for bad in ("hafta-02.konu-notu", "hafta-02.yok", "hafta-13.hedef", "hafta-02", "../x.hedef"):
                with self.assertRaises(ValueError):
                    learning.set_progress("tasks", bad, True)
        finally:
            learning.PROGRESS = orig
            tmp.unlink(missing_ok=True)

    def test_progress_validation_and_save(self):
        tmp = Path(__file__).parent / "data" / "test-progress.json"
        orig, learning.PROGRESS = learning.PROGRESS, tmp
        try:
            d = learning.set_progress("read", "02-Finans-Sozlugu", True)
            self.assertEqual(d["read"], {"02-Finans-Sozlugu": True})
            d = learning.set_progress("read", "02-Finans-Sozlugu", False)
            self.assertEqual(d["read"], {})
            with self.assertRaises(ValueError):
                learning.set_progress("weeks", "../x", True)
            with self.assertRaises(ValueError):
                learning.set_progress("baska", "hafta-01", True)
        finally:
            learning.PROGRESS = orig
            tmp.unlink(missing_ok=True)

    def test_week_sync_with_obsidian_note(self):
        import shutil
        import tempfile
        src = learning.NOTES_DIR / "04-Ilerleme-Takibi.md"
        tmpdir = Path(tempfile.mkdtemp())
        shutil.copy(src, tmpdir / src.name)
        orig = learning.NOTES_DIR
        learning.NOTES_DIR = tmpdir
        try:
            before = (tmpdir / src.name).read_bytes()
            d = learning.set_progress("weeks", "hafta-01", True)
            self.assertEqual(d["weeks"], {"hafta-01": True})  # Hafta 10/11/12 etkilenmez
            after = (tmpdir / src.name).read_text("utf-8")
            self.assertIn("- [x] Hafta 01 — Paranın dili", after)
            self.assertIn("- [ ] Hafta 11 —", after)
            changed = [a for a, b in zip(before.decode().splitlines(), after.splitlines()) if a != b]
            self.assertEqual(len(changed), 1)
            # Obsidian'da elle işaretlenen kutu siteye yansır
            (tmpdir / src.name).write_text(after.replace("- [ ] Hafta 12", "- [x] Hafta 12"), "utf-8")
            self.assertEqual(learning.load_progress()["weeks"], {"hafta-01": True, "hafta-12": True})
            learning.set_progress("weeks", "hafta-01", False)
            learning.set_progress("weeks", "hafta-12", False)
            self.assertEqual((tmpdir / src.name).read_bytes(), before)  # bayt bayt geri döner
            with self.assertRaises(ValueError):
                learning.set_progress("weeks", "hafta-13", True)
            self.assertEqual(sorted(p.name for p in tmpdir.iterdir()), [src.name])  # geçici dosya kalmadı
        finally:
            learning.NOTES_DIR = orig
            shutil.rmtree(tmpdir)


if __name__ == "__main__":
    unittest.main()
