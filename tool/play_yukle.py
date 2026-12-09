"""İmzalı AAB'yi Google Play'de kapalı test kanalına yükler.

GitHub Actions çağırır (.github/workflows/apk.yml). Anahtar dosyası yok:
GitHub, Google Cloud'a Workload Identity ile bağlanır ve
play-yukleme@oyun-kutusu-sviapp.iam.gserviceaccount.com hizmet hesabının
kısa süreli erişim belirtecini PLAY_TOKEN olarak verir.

Kullanım: python3 tool/play_yukle.py <aab yolu> <sürüm kodu> [sürüm notu dosyası]
Sürüm notu: play-store/surum-notu.txt (tr-TR).
Aynı sürüm kodu daha önce yüklendiyse hata vermez, atlar.
Üretim (production) kanalına asla yüklemez.
"""

import json
import os
import sys
import urllib.error
import urllib.request

PAKET = "com.sviapp.oyunkutusu"
KANAL = os.environ.get("PLAY_TRACK", "alpha").strip() or "alpha"
if KANAL.lower() == "production":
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


def main():
    aab, kod = sys.argv[1], int(sys.argv[2])
    not_yolu = sys.argv[3] if len(sys.argv) > 3 else "play-store/surum-notu.txt"
    with open(not_yolu, encoding="utf-8") as f:
        notu = f.read().strip()[:500]

    try:
        edit = istek("POST", f"{API}/edits", {})["id"]
    except RuntimeError as e:
        if "-> 404:" in str(e) and "Package not found" in str(e):
            print("Uygulamanın ilk AAB paketi henüz Play Console'dan elle yüklenmedi; API yüklemesi atlandı.")
            return
        raise
    print("Düzenleme açıldı:", edit)

    mevcut = istek("GET", f"{API}/edits/{edit}/bundles").get("bundles", [])
    if any(int(b["versionCode"]) == kod for b in mevcut):
        print(f"Sürüm kodu {kod} zaten Play'de; yükleme atlandı.")
        istek("DELETE", f"{API}/edits/{edit}")
        return

    with open(aab, "rb") as f:
        b = istek("POST", f"{UPL}/edits/{edit}/bundles?uploadType=media", f.read(), "application/octet-stream")
    print("Paket yüklendi, sürüm kodu:", b["versionCode"])

    istek(
        "PUT",
        f"{API}/edits/{edit}/tracks/{KANAL}",
        {
            "track": KANAL,
            "releases": [
                {
                    "versionCodes": [str(kod)],
                    "status": "completed",
                    "releaseNotes": [{"language": "tr-TR", "text": notu}],
                }
            ],
        },
    )
    print(f"Kapalı test ({KANAL}) kanalına eklendi.")

    try:
        istek("POST", f"{API}/edits/{edit}:commit")
        print("Gönderildi: Google incelemesine girdi.")
    except RuntimeError as e:
        if "changesNotSentForReview" not in str(e):
            raise
        istek("POST", f"{API}/edits/{edit}:commit?changesNotSentForReview=true")
        print("Kaydedildi (incelemeye gönderilmedi): Play Console > Yayın özeti'nden gönderilebilir.")


if __name__ == "__main__":
    main()
