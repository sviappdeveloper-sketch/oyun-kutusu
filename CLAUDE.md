# CLAUDE.md — Oyun Kutusu (mimar devir notu)

## Uygulama
Aile ve dostlar için tek telefonla, elden ele oynanan 40 oyunluk parti kutusu. Vintage kart kâğıdı tasarımı, Türkçe, temiz içerik.
Web sürümü Claude artifact olarak yapıldı (https://claude.ai/artifact/QivNpPXW2huG8J64JaboiM); bu depodaki `public/index.html` onun kopyası.

## Kararlar (2026-12-08)
- Sayfa Android ve iOS WebView içine sarılacak (Flutter değil).
- Paket adı / bundle id: com.sviapp.oyunkutusu
- Giriş: Google, e-posta, Apple, misafir (varsayılan misafir).
- Mağazalar: Google Play ve App Store.
- Telefonlar arası oyun (2026-12-08): oda kodu ile bağlanma, kuran telefon yönetir, uygun 16 oyun çevrimiçi (ARCHITECTURE.md 'Online rooms'). Firebase Realtime Database + anonim giriş.
- Reklam: banner YOK (sahip istemiyor, 2026-12-08, issue #20), 3 oyunda bir geçiş reklamı, "3 reklam izle, 30 dk reklamsız" ödüllü reklam modülü; modül diğer uygulamalara taşınabilir olacak.

## Sahibin tercihi (2026-12-08)
- Sahip elle adım yapmak istemiyor: konsol işleri (Firebase, AdMob vb.), kural deploy'u, secret'lar Gemini'ye (Antigravity tarayıcısı / CLI) yaptırılır. Sahibe sadece Antigravity'de yazacağı tek komut söylenir. Birden çok görev varsa toplu issue açılır.

## Bekleyen işler
- Firebase: proje `oyun-kutusu-sviapp` (Spark), RTDB europe-west1 (kilitli kurallar), Android/iOS/Web uygulamaları kayıtlı (PR #14).
- Mağaza: #39 bitti. Play uygulama kimliği 4972445430621028604, kapalı test 'Aile testi' (katılım: https://play.google.com/apps/testing/com.sviapp.oyunkutusu). ASC App ID 6844805678, TestFlight grubu 'Aile'. apk.yml PLAY_TRACK=alpha: 'Aile testi' alpha değilse düzeltilecek. Üretim için 12 test kullanıcısı × 14 gün gerekir. Üretime yayın / App Store incelemesine gönderme için sahibe AYRICA sorulacak.
- Gemini görevleri (GitHub issue, etiket gemini-task): #1 Android sarmalayıcı + APK, #2 reklam modülü (#1'e bağlı), #3 iOS sarmalayıcı (#1'e bağlı), #4 giriş (birleşti, PR #15), #9 çevrimiçi oda altyapısı (birleşti, PR #27), #10, #11, #12 çevrimiçi oyunlar (birleşti, PR #31 içinde #32/#33 ile), #29 ana menü küçültme + avatar + güvenli alan (birleşti, PR #30).

## Son işlemler
- 2026-12-08: Depo açıldı, ilk commit (AGENTS.md, GEMINI.md, ARCHITECTURE.md, /gorev iş akışı, public/index.html). Issue #1–#4 açıldı.
- 2026-12-08: PR #5 (#1 Android sarmalayıcı) incelendi, squash ile birleştirildi. İlk debug APK derlemesi başarılı (Actions run 47932409677, artefakt oyun-kutusu-debug). Geri tuşu: sayfanın çift geri mantığıyla uyumlu (ilk geri toast, ikinci geri çıkış).
- 2026-12-08: PR #6 (#2 reklam modülü, AdMob test kimlikleri) incelendi, birleştirildi. APK run 47934904411, artefakt 16109884685. Gerçek cihazda reklam kuralları sahip tarafından denenecek. Sıradaki: #3 iOS.
- 2026-12-08: PR #7 (#3 iOS sarmalayıcı, özel şema oyunkutusu://, codemagic ios-simulator-debug) incelendi, birleştirildi. Henüz derlenmedi: Codemagic'e depo bağlanınca ilk simülatör derlemesi kontrol edilecek. Sıradaki: #4 giriş (Firebase projesi bekleniyor).
- 2026-12-08: Kızma Birader, 41 oyun için detaylı anlatım, kart yazısı sığdırma eklendi (artifact + PR #8; sahibin açık talimatıyla birleştirildi, APK run 47942911947). Telefonlar arası oyun planı ARCHITECTURE.md'ye yazıldı, issue #9–#12 açıldı.
- 2026-12-08: #13 (PR #14) Firebase kurulumu incelendi, birleştirildi. #4 ve #9 issue'ları proje bilgileriyle güncellendi. Kurallar her zaman mimar incelemesinden sonra deploy edilecek.
- 2026-12-08: PR #15 (#4 giriş) incelendi, birleştirildi. APK run 47949727900 / artefakt 16117163742. database.rules.json (/users/$uid sahibine açık) henüz deploy edilmedi, sahibin onayı bekleniyor. Release keystore SHA'sı Play öncesi eklenecek. Sıradaki: #9.
- 2026-12-08: Logo D (dört piyon) seçildi, design/logo.svg + logo-foreground.svg. Issue #16 (ana menü giriş düğmesi), #17 (logo), #18 (CI APK'da Google girişi: sabit imza anahtarı + SHA), #19 (toplu: sahip işleri + #18, #17, #16, #9) açıldı. Rules deploy'una sahip onay verdi.
- 2026-12-08: #19 toplu görev bitti. Gemini: Firebase sağlayıcıları açıldı (Anonymous, Email, Google, Apple), /users kuralları deploy edildi. Birleşenler: #21 (#20 banner kaldırıldı), #22 (#18 CI sabit imza anahtarı + SHA, keystore sahibin bilgisayarında C:\Users\Ya Allah\Documents\oyun-kutusu-ci-debug.jks), #23 (#17 logo D), #26 (#16 menü giriş düğmesi; #24 çakıştı, mimar main üzerine yeniden uyguladı), #27 (#9 oda altyapısı; #25 çakıştı, mimar yeniden uyguladı, menü düğmesi turuncu). APK run 47957793077 / artefakt 16122835002. Oda kuralları henüz deploy edilmedi → #28 toplu görev (deploy + canlı test + #10, #11, #12).
- Not: Toplu görevlerde Gemini PR'ları aynı main'den açınca çakışıyor; #28'de her PR'dan önce git pull istendi.
- 2026-12-08: #28 toplu görev bitti. Oda kuralları deploy edildi. Çift anonim giriş yarışı bulundu ve #31'de düzeltildi. PR #30 (#29) birleşti; yığın PR'lar #33→#32→#31 sırayla birleştirildi, #31 main'e squash. APK run 47990988933 / artefakt 16136118239. Gerçek telefonlarla çevrimiçi oyun sahip tarafından denenecek.
- 2026-12-08: Mağaza hazırlığı planlandı, issue #34–#38 ve toplu #39 açıldı (top-potada düzeni örnek alındı).
- 2026-12-09: #39'un ilk yarısı: PR #40 (#34 hesap silme + gizlilik bağlantıları), PR #41 (#35 gerçek AdMob kimlikleri, debug'da test birimleri) ve site PR #1 (sviapp.com/oyun-kutusu/gizlilik.html, hesap-silme.html) birleşti. Gizlilik politikası 3 saatte oda temizliği vaat ediyor → #36'ya saatlik oda temizlik işi eklendi. Kalan: #36, #37, #38.
- 2026-12-09: #39 tamamlandı. PR #42 (#36 imzalı AAB, anahtarsız Play yükleme, saatlik oda temizliği), #43 (#38 iOS reklam, TestFlight iş akışları, ASC metadata), #44 (#37 Play mağaza metinleri/görselleri) birleşti. İlk iOS TestFlight derlemesi başarılı (run 48208264953). #36–#39 kapatıldı.
- 2026-12-09: Sahip onayıyla App Store incelemesine gönderildi (#45). İlk deneme iki uyumluluk formu (Çin AIGC / güvenlik değerlendirmesi, ikisi de 'No') ve eksik telefon yüzünden 409 aldı; Gemini formları doldurdu, telefonu Yükle Detayla'dan kopyaladı. Durum: Waiting for Review.
- 2026-12-09: TestFlight'ta iOS hataları: oda kurulmuyor (WebView'da getAuth popup çözücüsü takılıyor → initializeAuth) ve kart kaydırma zor (touchmove yatay kilit, eşik 65px). PR #46 sahip onayıyla birleşti, TestFlight build 2 yüklendi (run 48213635355). Build 1 incelemeden geri çekildi (#47, DEVELOPER_REJECTED). Sahip build 2'yi deneyince yeniden gönderilecek.
- 2026-12-09: Oda paylaşım bağlantısı 404 veriyordu; site PR #3 ile kök 404.html → oyun-kutusu/oda.html?kod=KOD yönlendirmesi eklendi.
- 2026-12-09: #48 (PR #51: süre, pas, erken cevap gösterme yok, hız puanı, geri onayı, geç katılma, sabit turlar, başka oyun seç), #50 (PR #52: 4 sn logo açılışı) birleşti. #49 PR #53 yanlışlıkla #48 dalına birleşti → PR #55 ile main'e alındı; mimar düzeltmesi: şifre kanıtı okunamayan rooms/{code}/joinkeys/{uid} düğümünde (players herkese açık). TestFlight build 4 (run 48221935610), APK run 48221929143 / artefakt 16246410412. Kural deploy + gizlilik + yaş/UGC beyanları → #54 (Gemini). Çevrimiçi değişiklikler kurallar deploy edilmeden lobi listesi çalışmaz.
- 2026-12-09: #54 bitti: oda kuralları (lobbies/lock/joinkeys/kicked) deploy edildi ve canlı test geçti; gizlilik politikasına açık/şifreli oda bölümü (site PR #4); Play IARC 'kullanıcı etkileşimi' (PEGI 3), ASC yaş: UGC=Yes (4+). Hiçbir şey incelemeye gönderilmedi.
- 2026-12-09: Sahip onayıyla iOS 1.0.0 build 4 Apple incelemesine gönderildi (run 48226640758). asc_islem.py yaş beyanında UGC'yi False'a çevirmişti → script düzeltildi (True), ancak incelemedeki sürümde beyan değiştirilemedi; sahip 'olduğu gibi kalsın' dedi. Apple bu yüzden reddederse beyan Yes yapılıp yeniden gönderilecek. Not: asc-gonder sürüm incelemedeyken çalıştırılırsa 409 verir.
- 2026-12-09: Play'de yalnızca sürüm kodu 1 vardı (sonraki CI yüklemeleri aynı kod yüzünden atlandı). Sahibin isteğiyle versionCode 2 / 1.1.0 yapıldı, sürüm notu güncellendi; main'e push apk.yml ile Aile testi (alpha) kanalına yükler.
