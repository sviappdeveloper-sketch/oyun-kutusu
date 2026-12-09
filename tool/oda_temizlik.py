"""3 saatten uzun süredir hareketsiz kalan çevrimiçi oyun odalarını RTDB'den siler.

GitHub Actions çağırır (.github/workflows/oda-temizlik.yml).
Anahtar dosyası yok: Workload Identity üzerinden alınan kısa süreli
OAuth2 erişim belirtecini RTDB_TOKEN ortam değişkeninden okur.
Yalnızca sayaç yazdırır; oda kodlarını ya da içeriklerini asla yazdırmaz.
"""

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

DB_URL = os.environ.get(
    "RTDB_URL",
    "https://oyun-kutusu-sviapp-default-rtdb.europe-west1.firebasedatabase.app",
).rstrip("/")
TOKEN = os.environ["RTDB_TOKEN"]
MAX_AGE_MS = 3 * 60 * 60 * 1000  # 3 saat


def rtdb_req(method, path):
    url = f"{DB_URL}{path}"
    req = urllib.request.Request(
        url,
        method=method,
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"RTDB {method} hatası: HTTP {e.code}") from None


def main():
    shallow = rtdb_req("GET", "/rooms.json?shallow=true")
    if not isinstance(shallow, dict) or not shallow:
        print("Toplam oda: 0, silinen: 0, kalan: 0")
        return

    now_ms = int(time.time() * 1000)
    total = len(shallow)
    deleted = 0

    for code in list(shallow.keys()):
        safe = urllib.parse.quote(str(code), safe="")
        ts = rtdb_req("GET", f"/rooms/{safe}/meta/updatedAt.json")
        if not isinstance(ts, (int, float)):
            ts = rtdb_req("GET", f"/rooms/{safe}/meta/createdAt.json")

        if not isinstance(ts, (int, float)) or (now_ms - int(ts)) > MAX_AGE_MS:
            rtdb_req("DELETE", f"/rooms/{safe}.json")
            deleted += 1

    print(f"Toplam oda: {total}, silinen: {deleted}, kalan: {total - deleted}")


if __name__ == "__main__":
    main()
