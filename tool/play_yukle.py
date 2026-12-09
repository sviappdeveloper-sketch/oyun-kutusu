"""İmzalı AAB'yi Google Play'de kapalı test kanalına yükler.

GitHub Actions çağırır (.github/workflows/apk.yml). Anahtar dosyası yok:
GitHub, Google Cloud'a Workload Identity ile bağlanır ve
play-yukleme@oyun-kutusu-sviapp.iam.gserviceaccount.com hizmet hesabının
kısa süreli erişim belirtecini PLAY_TOKEN olarak verir.

Kullanım: python3 tool/play_yukle.py <aab yolu> <sürüm kodu> [sürüm notu dosyası]
Sürüm notu: play-store/surum-notu.txt (tr-TR).
Aynı sürüm kodu daha önce yüklendiyse paketi yeniden yüklemez, yalnızca eksik kanallara ekler.
Üretim (production) kanalına asla yüklemez.
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

PAKET = "com.sviapp.oyunkutusu"
# PLAY_TRACKS: virgülle ayrılmış kanal adları (ör. "alpha,Aile testi,internal").
# Eski tek kanallı PLAY_TRACK de desteklenir.
KANALLAR = [
    k.strip()
    for k in (os.environ.get("PLAY_TRACKS") or os.environ.get("PLAY_TRACK") or "alpha").split(",")
    if k.strip()
]
if any(k.lower() == "production" for k in KANALLAR):
    raise SystemExit("Güvenlik engeli: bu betik production kanalına yükleme yapmaz.")

API = f"https://androidpublisher.googleapis.com/androidpublisher/v3/applications/{PAKET}"
UPL = f"https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/{PAKET}"
TOKEN = os.environ["PLAY_TOKEN"]


def istek(yontem, url, govde=None, tur="application/json"):
    veri = None
    if govde is not None:
        veri = govde if isinstance(govde, bytes) else json.dumps(govde).encode()
    r = urllib.request.Request(
        url,
        data=veri,
        method=yontem,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": tur},
    )
    try:
        with urllib.request.urlopen(r, timeout=600) as y:
            b = y.read()
            return json.loads(b) if b else {}
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")[:800]
        raise RuntimeError(f"{yontem} {url.split(PAKET)[-1]} -> {e.code}: {body}") from None


def kanala_ekle(aab, kod, notu, istenen):
    """Tek kanal için ayrı düzenleme açar; gerekirse paketi yükler ve gönderir."""
    edit = istek("POST", f"{API}/edits", {})["id"]
    print(f"[{istenen}] Düzenleme açıldı:", edit)

    mevcut = istek("GET", f"{API}/edits/{edit}/bundles").get("bundles", [])
    if not any(int(b["versionCode"]) == kod for b in mevcut):
        with open(aab, "rb") as f:
            b = istek("POST", f"{UPL}/edits/{edit}/bundles?uploadType=media", f.read(), "application/octet-stream")
        print(f"[{istenen}] Paket yüklendi, sürüm kodu:", b["versionCode"])

    kanal_listesi = istek("GET", f"{API}/edits/{edit}/tracks").get("tracks", [])
    adlar = [t["track"] for t in kanal_listesi]
    eslesen = next((a for a in adlar if a == istenen), None) or next(
        (a for a in adlar if a.lower() == istenen.lower()), None
    )
    if not eslesen:
        print(f"[{istenen}] UYARI: kanal bulunamadı. Play'deki kanallar: {', '.join(adlar)}")
        istek("DELETE", f"{API}/edits/{edit}")
        return False
    if eslesen.lower() == "production":
        raise SystemExit("Güvenlik engeli: production kanalına yükleme yapılmaz.")
    izli = next(t for t in kanal_listesi if t["track"] == eslesen)
    if any(str(kod) in r.get("versionCodes", []) and r.get("status") == "completed" for r in izli.get("releases", [])):
        print(f"[{eslesen}] Sürüm kodu {kod} zaten bu kanalda.")
        istek("DELETE", f"{API}/edits/{edit}")
        return True

    istek(
        "PUT",
        f"{API}/edits/{edit}/tracks/{urllib.parse.quote(eslesen)}",
        {
            "track": eslesen,
            "releases": [
                {
                    "versionCodes": [str(kod)],
                    "status": "completed",
                    "releaseNotes": [{"language": "tr-TR", "text": notu}],
                }
            ],
        },
    )
    try:
        istek("POST", f"{API}/edits/{edit}:commit")
        print(f"[{eslesen}] Gönderildi: Google incelemesine girdi.")
    except RuntimeError as e:
        if "changesNotSentForReview" in str(e):
            istek("POST", f"{API}/edits/{edit}:commit?changesNotSentForReview=true")
            print(f"[{eslesen}] Kaydedildi (incelemeye gönderilmedi): Play Console > Yayın özeti'nden gönderilebilir.")
        else:
            print(f"[{eslesen}] HATA: {e}")
            try:
                istek("DELETE", f"{API}/edits/{edit}")
            except RuntimeError:
                pass
            return False
    return True


def main():
    aab, kod = sys.argv[1], int(sys.argv[2])
    not_yolu = sys.argv[3] if len(sys.argv) > 3 else "play-store/surum-notu.txt"
    with open(not_yolu, encoding="utf-8") as f:
        notu = f.read().strip()[:500]

    try:
        istek("DELETE", f"{API}/edits/{istek('POST', f'{API}/edits', {})['id']}")
    except RuntimeError as e:
        if "-> 404:" in str(e) and "Package not found" in str(e):
            print("Uygulamanın ilk AAB paketi henüz Play Console'dan elle yüklenmedi; API yüklemesi atlandı.")
            return
        raise

    # İlk kanal başarılı olursa paket Play'e kaydedilmiş olur; sonrakiler onu kullanır.
    sonuc = {k: kanala_ekle(aab, kod, notu, k) for k in KANALLAR}
    print("Özet:", ", ".join(f"{k}: {'tamam' if v else 'olmadı'}" for k, v in sonuc.items()))
    if not any(sonuc.values()):
        raise SystemExit("Hiçbir kanala eklenemedi.")


if __name__ == "__main__":
    main()
