# Oyun Kutusu — App Store Connect Notları

- **Ad:** Oyun Kutusu: Aile Oyunları (doluysa: Oyun Kutusu - Aile Oyunları)
- **Paket kimliği (Bundle ID):** `com.sviapp.oyunkutusu` (Sign in with Apple açık)
- **SKU:** `oyunkutusu`
- **Birincil dil:** Türkçe (`tr`)
- **Kategori:** Oyunlar → Masa (birincil), Aile (ikincil)
- **Fiyat:** Ücretsiz (0 TL), tüm ülkeler
- **TestFlight dahili grup:** `Aile`

## App Privacy (Uygulama Gizliliği) yanıtları
Google Play Veri Güvenliği beyanı ile birebir uyumlu:
- **Gizlilik politikası URL:** `https://sviapp.com/oyun-kutusu/gizlilik.html`
- **Toplanan veriler:**
  - **İletişim Bilgileri → Ad ve E-posta Adresi** (isteğe bağlı hesap): Uygulama İşlevselliği, kullanıcıyla bağlantılı, takip için kullanılmaz.
  - **Tanımlayıcılar → Kullanıcı Kimliği** (isteğe bağlı hesap / çevrimiçi oda anonim kimliği): Uygulama İşlevselliği, kullanıcıyla bağlantılı (hesaplı), takip için kullanılmaz.
  - **Tanımlayıcılar → Cihaz Kimliği** (Google AdMob reklam kimliği): Üçüncü Taraf Reklamları, kullanıcıyla bağlantılı değil, takip için kullanılır (yalnızca ATT izni verilirse).
  - **Kullanım Verileri → Reklam Verileri / Ürün Etkileşimi** (Google AdMob + favoriler): Üçüncü Taraf Reklamları ve Uygulama İşlevselliği.
  - **Çökme verisi (Crashlytics):** **YOK** (Firebase Crashlytics kullanılmaz).

## İncelemeye göndermeden önce kontrol listesi
1. App Store Connect'te uygulama kaydı (`com.sviapp.oyunkutusu`) oluşturulmuş ve Fiyat = Ücretsiz seçilmiş olmalı.
2. App Privacy formu yukarıdaki yanıtlarla kaydedilip yayımlanmış olmalı.
3. `iOS TestFlight` derlemesi (1.0.0) işlenip `VALID` olmalı ve `Aile` grubunda gerçek iPhone'da denenmeli.
4. İnceleme iletişim telefonu (`App Store Review Information -> Phone`) girilmiş olmalı.
5. **İncelemeye Gönder ("Submit for Review")** düğmesine yalnızca sahibin açık onayıyla basılır.
