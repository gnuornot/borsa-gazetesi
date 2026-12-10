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

Komut çalışınca terminalde yazan adresi tarayıcıda aç. Sunucu yalnız bu bilgisayardan erişilebilir. Durdurmak için `Ctrl+C`.

![Piyasalar sayfası: solda takip listesi, sağda BIST 100 grafiği ve haberler](ekran-goruntuleri/panel-genel.png)

## Test

```sh
python3 -m unittest web/test_server.py
```

## Kullanım

- Solda takip listesi: favoriler en üstte (★), arama kutusundan sembol eklenir, ✕ ile çıkarılır.
- Sağda seçili sembolün grafiği (1G–5Y), ilgili haberler ve tüm haberler.
- Grafik etkileşimlidir: fareyle üzerine gelince o anın fiyatı, tarihi ve değişimi başlıkta görünür (1G'de önceki kapanışa, diğer aralıklarda aralık başına göre). Basılı tutup sürükleyince iki nokta arasındaki fark ölçülür.
- Takip listesi, haber önbelleği ve öğrenme ilerlemesi `web/data/` altında tutulur (depoya eklenmez).

**Fareyle grafiğin üzerine gelince** o anın fiyatı, saati ve önceki kapanışa göre değişimi başlıkta görünür:

![Grafik üzerine gelme: 7 Ara 20:25 fiyatı ve önceki kapanışa göre değişim](ekran-goruntuleri/grafik-uzerine-gelme.png)

**Basılı tutup sürükleyince** iki tarih arasındaki fark ölçülür:

![Grafikte iki nokta arası ölçüm: 2 Nisan → 2 Ekim farkı](ekran-goruntuleri/grafik-olcum.png)

## Veri kaynakları ve sınırlar

- Fiyat ve grafik: Yahoo Finance'in belgelenmemiş uç noktaları, 60 sn önbellek. Haber vermeden değişebilir, veriler gecikmeli olabilir.
- Grafik çizimi: TradingView Lightweight Charts v5.3.0 (Apache-2.0). Kopyası `web/static/vendor/` içinde, lisans metniyle birlikte; bütünlük özetiyle yüklenir, internet gerekmez. Dosya yüklenemezse basit, etkileşimsiz grafik gösterilir.
- Haberler: kaynak sitelerin RSS akışları. Yalnız başlık ve kaynak bağlantısı gösterilir; makalenin tamamı için kaynağa gidilir.
- Döviz gün içi grafiklerinde tek başına sıçrayan hatalı noktalar ayıklanır ve sayısı grafiğin altında yazılır.
- Grafiklerin dikey ölçeği en az fiyatın %0,3'üdür (küçük dalgalanma çöküş gibi görünmesin).
- "İlgili haberler" başlıktaki anahtar kelimelerle tam kelime olarak eşleşir; bazı haberleri kaçırabilir.

Haber listesinde her başlığın dili, kaynağı ve yayın saati yazılır; son yenileme zamanı üstte görünür:

![Tüm haberler: dil etiketi, kaynak, yayın saati ve Şimdi yenile düğmesi](ekran-goruntuleri/haberler.png)

## Logo ve motto

**Okuma Ayracı:** gazetenin ön sayfası (manşet ve haber satırları) ve kenarından sarkan mercan ayraç. Gazete günlük gündemi, ayraç Eğitim'de kalınan yeri anlatır. Motto: **"Gündemi oku, öğrenmeye devam et."** Simge `web/static/favicon.svg`; sayfalardaki logo temanın renklerini kullanır.

## Tema

"Yeşil Terminal": koyu orman yeşili zemin, krem kartlar, mercan ana eylem (`#228B22`, `#FFFDD0`, `#FF7F50`). Renkler `web/static/style.css` başındaki `:root` içinde. Yazı tipleri Google Fonts'tan yüklenir; internet yoksa sistem yazı tipi kullanılır.

Koyu mod "Kömür Terminal": nötr kömür grisi zemin ve kartlar; yeşil butonlarda ve yükselişte, mercan ana eylemde. Panel açılışta işletim sisteminin açık/koyu ayarına uyar. Menüdeki ☀/☾ düğmesiyle o sekme için değiştirilebilir; panel yeniden açılınca ya da sistem ayarı değişince yine sistem ayarı geçerli olur (`web/static/theme.js`). Koyu renkler `style.css` içinde `:root[data-theme="dark"]` bloğundadır.

<img src="ekran-goruntuleri/takip-listesi.png" alt="Takip listesi: favoriler yıldızla en üstte, mini grafikler, yükseliş yeşil, düşüş mercan" width="300">

## Eğitim notları

Obsidian'da bu klasörü kasa olarak aç ve `eğitim/00-BASLA.md` notundan başla. Panelde de "Eğitim" sayfasından notlar arasındaki bağlantılar görülebilir.

<img src="ekran-goruntuleri/egitim-not.png" alt="Sitede açılmış bir eğitim notu; bağlantılar tıklanabilir" width="520">

## Eğitim haritası

Panelin üstündeki "Eğitim" sekmesinden açılır.

- `eğitim/` notlarını salt okunur okur; `[[bağlantı]]` sözdiziminden Obsidian graph view benzeri bir harita çizer (`web/learning.py`, `web/static/learn.*`).
- Üstte 12 haftalık "Adım adım yol" (`01-Yol-Haritasi.md` içindeki `## Hafta NN — …` başlıklarından üretilir); haftalar haritanın altında turuncu bir yol olarak görünür, her hafta konu notuna kesikli çizgiyle bağlıdır.
- Not tıklanınca sağda açılır; nottaki `[[bağlantılar]]` tıklanabilir, ← ile geri dönülür. Üzerine gelince komşu notlar vurgulanır; sürükle/yakınlaştır/kaydır; tür filtresi ve not arama var.
- Hafta ilerlemesi Obsidian ile eşittir: tek kaynak `eğitim/04-Ilerleme-Takibi.md` içindeki `- [ ] Hafta NN — …` satırlarıdır. Sitede "Bu haftayı tamamladım" yalnız o satırın kutusunu değiştirir; Obsidian'da işaretlenen kutu sekmeye dönünce (ya da 30 sn içinde) sitede görünür.
- Hafta notunda yalnız yapılacak işlerin (İzle/oku, Uygulama, Hafta sonu çıktısı, Geçiş ölçütü) yanında tik kutusu var; Konu notu, Öğrenilecek terimler ve Hedef bilgi olarak kalır. İşaretledikçe üstteki hafta kartı ve notun başındaki çubuk yüzdeyle dolar. Hepsi işaretlenince hafta kendiliğinden tamamlanır (Obsidian'daki kutu da); bir tik geri alınırsa hafta da geri alınır.
- Notlardaki `- [ ]` görev listeleri (ör. konu notlarındaki uygulamalar, video listesi) de sitede işaretlenebilir. Obsidian'da işaretli olanlar sitede işaretli görünür.
- "Okudum" işaretlerinin ve sitede atılan görev tiklerinin Obsidian karşılığı yok; `web/data/learn-progress.json` içinde tutulur.

## Notlarım

Üstteki "Notlarım" sekmesi, eğitim notlarının senden yazmanı istediği yerleri forma çevirir:

- **Kayıt defterleri:** Ders Notu, Haftalık Değerlendirme, Video Notu, Şirket İnceleme. Her şablondan istediğin kadar kayıt açılır.
- **Çalışma sayfaları:** İlerleme Takibi, Açık Sorular, Hesap Alıştırmaları ("Kendine sor"), KAP ve TEFAS çalışması, Sanal Portföy, Bitirme Projesi.
- Formlar notlardaki `Etiket: …` satırlarından, `…` bekleyen bölümlerden ve `…` içeren tablolardan otomatik çıkarılır (`web/notebook.py`); eğitim notları değişmez. Tablolara satır eklenebilir.
- Yazdıkların otomatik kaydedilir ve `web/data/my-notes.json` içinde durur (depoya eklenmez); sunucuyu kapatıp açınca kaybolmaz.

![Notlarım: solda defterler ve çalışma sayfaları, sağda Açık Sorular tablosu ve “Başlangıçta düşün” cevap alanı](ekran-goruntuleri/notlarim.png)
- `scripts/verify_handoff.py` artık işaretli onay kutularını kullanıcı ilerlemesi sayar; kutu dışındaki her değişikliği yine hata olarak bildirir.

![Eğitim haritası: üstte 12 haftalık yol, solda notların bağlantı haritası, sağda açık not](ekran-goruntuleri/egitim-haritasi.png)
