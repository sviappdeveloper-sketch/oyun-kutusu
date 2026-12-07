# CLAUDE.md — Oyun Kutusu (mimar devir notu)

## Uygulama
Aile ve dostlar için tek telefonla, elden ele oynanan 40 oyunluk parti kutusu. Vintage kart kâğıdı tasarımı, Türkçe, temiz içerik.
Web sürümü Claude artifact olarak yapıldı (https://claude.ai/artifact/QivNpPXW2huG8J64JaboiM); bu depodaki `public/index.html` onun kopyası.

## Kararlar (2026-12-08)
- Sayfa Android ve iOS WebView içine sarılacak (Flutter değil).
- Paket adı / bundle id: com.sviapp.oyunkutusu
- Giriş: Google, e-posta, Apple, misafir (varsayılan misafir).
- Mağazalar: Google Play ve App Store.
- Reklam: menüde banner, 3 oyunda bir geçiş reklamı, "3 reklam izle, 30 dk reklamsız" ödüllü reklam modülü; modül diğer uygulamalara taşınabilir olacak.

## Bekleyen işler
- Sahibin yapacakları: Firebase projesi açmak (oyun-kutusu), AdMob'da uygulama ve reklam birimi açmak, Play Console ve App Store Connect'te uygulama kaydı.
- Gemini görevleri: issues/ klasöründeki sıraya göre (1 Android sarmalayıcı, 2 reklam modülü, 3 iOS sarmalayıcı, 4 giriş).

## Son işlemler
- 2026-12-08: Depo dosyaları hazırlandı (AGENTS.md, GEMINI.md, ARCHITECTURE.md, /gorev iş akışı, public/index.html).
