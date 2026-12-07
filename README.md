# Borsa Gazetesi

Kişisel kullanım için yerel bir piyasa paneli ve finans öğrenme notları.

- **Panel:** NASDAQ, Borsa İstanbul, altın ve döviz grafikleri; yanda Türkçe ve İngilizce finans haberleri.
- **Haberler:** Her sabah 08.30 (Türkiye saati) yenilenir. Sunucu o saatte kapalıysa açılışta yenilenir. "Şimdi yenile" düğmesi elle yeniler.
- **Eğitim:** `eğitim/` klasöründe altın, BIST, hisse, temettü ve fonlar üzerine notlar. Obsidian ile de açılabilir.

> Bu proje yatırım tavsiyesi değildir. Fiyatlar gecikmeli olabilir; kaynak ve veri zamanı panelde görünür.

## Gereksinim

Python 3.11 veya üstü. Ek paket gerekmez, API anahtarı gerekmez.

## Çalıştırma

```sh
python3 web/server.py
```

Tarayıcıda http://127.0.0.1:8430 adresini aç. Sunucu yalnız bu bilgisayardan erişilebilir. Durdurmak için `Ctrl+C`.

## Test

```sh
python3 -m unittest web/test_server.py
```

## Kullanım

- Solda takip listesi: favoriler en üstte (★), arama kutusundan sembol eklenir, ✕ ile çıkarılır.
- Sağda seçili sembolün grafiği (1G–5Y), ilgili haberler ve tüm haberler.
- Grafik etkileşimlidir: fareyle üzerine gelince o anın fiyatı, tarihi ve değişimi başlıkta görünür (1G'de önceki kapanışa, diğer aralıklarda aralık başına göre). Basılı tutup sürükleyince iki nokta arasındaki fark ölçülür.
- Takip listesi, haber önbelleği ve öğrenme ilerlemesi `web/data/` altında tutulur (depoya eklenmez).

## Veri kaynakları ve sınırlar

- Fiyat ve grafik: Yahoo Finance'in belgelenmemiş uç noktaları, 60 sn önbellek. Haber vermeden değişebilir, veriler gecikmeli olabilir.
- Grafik çizimi: TradingView Lightweight Charts v5.3.0 (Apache-2.0). Kopyası `web/static/vendor/` içinde, lisans metniyle birlikte; bütünlük özetiyle yüklenir, internet gerekmez. Dosya yüklenemezse basit, etkileşimsiz grafik gösterilir.
- Haberler: kaynak sitelerin RSS akışları. Yalnız başlık ve kaynak bağlantısı gösterilir; makalenin tamamı için kaynağa gidilir.
- Döviz gün içi grafiklerinde tek başına sıçrayan hatalı noktalar ayıklanır ve sayısı grafiğin altında yazılır.
- Grafiklerin dikey ölçeği en az fiyatın %0,3'üdür (küçük dalgalanma çöküş gibi görünmesin).
- "İlgili haberler" başlıktaki anahtar kelimelerle tam kelime olarak eşleşir; bazı haberleri kaçırabilir.

## Tema

"Yeşil Terminal": koyu orman yeşili zemin, krem kartlar, mercan ana eylem (`#228B22`, `#FFFDD0`, `#FF7F50`). Renkler `web/static/style.css` başındaki `:root` içinde. Yazı tipleri Google Fonts'tan yüklenir; internet yoksa sistem yazı tipi kullanılır.

## Eğitim notları

Obsidian'da bu klasörü kasa olarak aç ve `eğitim/00-BASLA.md` notundan başla. Panelde de "Eğitim" sayfasından notlar arasındaki bağlantılar görülebilir.

## Eğitim haritası (http://127.0.0.1:8430/learn.html)

- `eğitim/` notlarını salt okunur okur; `[[bağlantı]]` sözdiziminden Obsidian graph view benzeri bir harita çizer (`web/learning.py`, `web/static/learn.*`).
- Üstte 12 haftalık "Adım adım yol" (`01-Yol-Haritasi.md` içindeki `## Hafta NN — …` başlıklarından üretilir); haftalar haritanın altında turuncu bir yol olarak görünür, her hafta konu notuna kesikli çizgiyle bağlıdır.
- Not tıklanınca sağda açılır; nottaki `[[bağlantılar]]` tıklanabilir, ← ile geri dönülür. Üzerine gelince komşu notlar vurgulanır; sürükle/yakınlaştır/kaydır; tür filtresi ve not arama var.
- Hafta ilerlemesi Obsidian ile eşittir: tek kaynak `eğitim/04-Ilerleme-Takibi.md` içindeki `- [ ] Hafta NN — …` satırlarıdır. Sitede "Bu haftayı tamamladım" yalnız o satırın kutusunu değiştirir; Obsidian'da işaretlenen kutu sekmeye dönünce (ya da 30 sn içinde) sitede görünür.
- "Okudum" işaretlerinin Obsidian karşılığı yok; `web/data/learn-progress.json` içinde tutulur.
- `scripts/verify_handoff.py` artık işaretli onay kutularını kullanıcı ilerlemesi sayar; kutu dışındaki her değişikliği yine hata olarak bildirir.
