#!/usr/bin/env python3
"""Oyun Kutusu: App Store Connect metadata ve ekran görüntülerini günceller.

Varsayılan olarak İNCELEMEYE GÖNDERMEZ (GONDER=hayir).
Yalnızca sahip açıkça onayladığında GONDER=evet ile çalıştırılır.

Ortam: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8, (isteğe bağlı) GONDER, ASC_TEL
Metinler: app-store/metadata.json
"""
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

import jwt

BUNDLE = "com.sviapp.oyunkutusu"
API = "https://api.appstoreconnect.apple.com/v1"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
with open(os.path.join(ROOT, "app-store", "metadata.json"), encoding="utf-8") as _f:
    META = json.load(_f)
LOC = META["locale"]
GONDER = os.environ.get("GONDER", "").lower() in ("1", "evet", "yes", "true")

eksikler = []


def token():
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 1000, "aud": "appstoreconnect-v1"},
        os.environ["ASC_KEY_P8"],
        algorithm="ES256",
        headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


def call(method, path, body=None, quiet=False):
    url = path if path.startswith("http") else API + path
    req = urllib.request.Request(
        url,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + token(), "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        msg = e.read().decode(errors="replace")
        if not quiet:
            print(f"HATA {method} {path} -> {e.code} {msg[:1500]}")
        e.body = msg
        raise


def adim(baslik, fn):
    print(f"\n== {baslik}")
    try:
        return fn()
    except Exception as e:
        print(f"   !! {baslik} tamamlanamadı: {e}")
        eksikler.append(f"{baslik}: otomatik yapılamadı")
        return None


apps = call("GET", f"/apps?filter[bundleId]={BUNDLE}")["data"]
if not apps:
    print(f"App Store Connect'te {BUNDLE} paket kimlikli uygulama kaydı yok.")
    print("App Store Connect > Uygulamalar > + > Yeni Uygulama ile oluşturup tekrar çalıştırın.")
    sys.exit(1)
app = apps[0]
APP_ID = app["id"]
print("Uygulama:", app["attributes"]["name"], APP_ID, "dil:", app["attributes"].get("primaryLocale"))


def uygulama_bilgileri():
    infos = call("GET", f"/apps/{APP_ID}/appInfos")["data"]
    info = next(
        (
            i for i in infos
            if i["attributes"].get("appStoreState") != "READY_FOR_SALE"
            and i["attributes"].get("state") != "READY_FOR_DISTRIBUTION"
        ),
        infos[0],
    )
    iid = info["id"]
    rel = {
        k: {"data": {"type": "appCategories", "id": META[k]}}
        for k in ("primaryCategory", "primarySubcategoryOne", "primarySubcategoryTwo")
        if META.get(k)
    }
    try:
        call("PATCH", f"/appInfos/{iid}", {"data": {"type": "appInfos", "id": iid, "relationships": rel}})
        print("   kategori: Oyun > Masa, Aile")
    except urllib.error.HTTPError:
        eksikler.append("Kategori ayarlanamadı: Oyunlar > Masa / Aile")
    locs = call("GET", f"/appInfos/{iid}/appInfoLocalizations")["data"]
    attrs = {"name": META["name"], "subtitle": META["subtitle"], "privacyPolicyUrl": META["privacyPolicyUrl"]}
    loc = next((x for x in locs if x["attributes"]["locale"] == LOC), None)
    if loc:
        try:
            call(
                "PATCH",
                f"/appInfoLocalizations/{loc['id']}",
                {"data": {"type": "appInfoLocalizations", "id": loc["id"], "attributes": attrs}},
            )
        except urllib.error.HTTPError:
            attrs.pop("name")
            call(
                "PATCH",
                f"/appInfoLocalizations/{loc['id']}",
                {"data": {"type": "appInfoLocalizations", "id": loc["id"], "attributes": attrs}},
            )
    else:
        call(
            "POST",
            "/appInfoLocalizations",
            {
                "data": {
                    "type": "appInfoLocalizations",
                    "attributes": {"locale": LOC, **attrs},
                    "relationships": {"appInfo": {"data": {"type": "appInfos", "id": iid}}},
                }
            },
        )
    print("   ad / alt başlık / gizlilik adresi yazıldı")
    return iid


INFO_ID = adim("Uygulama bilgileri", uygulama_bilgileri)

with open(os.path.join(ROOT, "ios", "Config.xcconfig"), encoding="utf-8") as f:
    cfg = f.read()
VER = re.search(r"^MARKETING_VERSION\s*=\s*(\S+)", cfg, re.M).group(1)

DUZENLENEBILIR = "PREPARE_FOR_SUBMISSION,DEVELOPER_REJECTED,REJECTED,METADATA_REJECTED,INVALID_BINARY"
surumler = call(
    "GET", f"/apps/{APP_ID}/appStoreVersions?filter[platform]=IOS&filter[appStoreState]={DUZENLENEBILIR}&limit=5"
)["data"]
if surumler:
    surum = surumler[0]
else:
    surum = call(
        "POST",
        "/appStoreVersions",
        {
            "data": {
                "type": "appStoreVersions",
                "attributes": {"platform": "IOS", "versionString": VER},
                "relationships": {"app": {"data": {"type": "apps", "id": APP_ID}}},
            }
        },
    )["data"]
SID = surum["id"]
print("Sürüm:", VER, surum["attributes"].get("appStoreState", ""))
adim(
    "Telif",
    lambda: call(
        "PATCH",
        f"/appStoreVersions/{SID}",
        {"data": {"type": "appStoreVersions", "id": SID, "attributes": {"copyright": META["copyright"]}}},
    ),
)


def surum_metinleri():
    locs = call("GET", f"/appStoreVersions/{SID}/appStoreVersionLocalizations")["data"]
    attrs = {k: META[k] for k in ("description", "keywords", "promotionalText", "supportUrl", "marketingUrl") if META.get(k)}
    loc = next((x for x in locs if x["attributes"]["locale"] == LOC), None)
    if loc:
        call(
            "PATCH",
            f"/appStoreVersionLocalizations/{loc['id']}",
            {"data": {"type": "appStoreVersionLocalizations", "id": loc["id"], "attributes": attrs}},
        )
    else:
        loc = call(
            "POST",
            "/appStoreVersionLocalizations",
            {
                "data": {
                    "type": "appStoreVersionLocalizations",
                    "attributes": {"locale": LOC, **attrs},
                    "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": SID}}},
                }
            },
        )["data"]
    print("   açıklama, anahtar kelimeler, tanıtım metni, destek adresi yazıldı")
    return loc["id"]


VLOC = adim("Sürüm metinleri", surum_metinleri)


def ekran_goruntuleri():
    for tip, dosyalar in META["screenshots"].items():
        sets = call("GET", f"/appStoreVersionLocalizations/{VLOC}/appScreenshotSets")["data"]
        s = next((x for x in sets if x["attributes"]["screenshotDisplayType"] == tip), None)
        if not s:
            s = call(
                "POST",
                "/appScreenshotSets",
                {
                    "data": {
                        "type": "appScreenshotSets",
                        "attributes": {"screenshotDisplayType": tip},
                        "relationships": {
                            "appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": VLOC}}
                        },
                    }
                },
            )["data"]
        for eski in call("GET", f"/appScreenshotSets/{s['id']}/appScreenshots")["data"]:
            call("DELETE", f"/appScreenshots/{eski['id']}")
        for yol in dosyalar:
            with open(os.path.join(ROOT, yol), "rb") as f:
                veri = f.read()
            ad = os.path.basename(yol)
            r = call(
                "POST",
                "/appScreenshots",
                {
                    "data": {
                        "type": "appScreenshots",
                        "attributes": {"fileName": ad, "fileSize": len(veri)},
                        "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": s["id"]}}},
                    }
                },
            )["data"]
            for op in r["attributes"]["uploadOperations"]:
                parca = veri[op["offset"] : op["offset"] + op["length"]]
                h = {x["name"]: x["value"] for x in op.get("requestHeaders", [])}
                urllib.request.urlopen(urllib.request.Request(op["url"], data=parca, method=op["method"], headers=h)).read()
            call(
                "PATCH",
                f"/appScreenshots/{r['id']}",
                {
                    "data": {
                        "type": "appScreenshots",
                        "id": r["id"],
                        "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(veri).hexdigest()},
                    }
                },
            )
            print(f"   yüklendi ({tip}): {ad}")


if VLOC:
    adim("Ekran görüntüleri", ekran_goruntuleri)


YENI_SORULAR = {
    "advertising": True,
    "userGeneratedContent": True,  # açık odalar (#49): oyuncu adı ve kısa cevaplar başkalarınca görülür
    "messagingAndChat": False,
    "parentalControls": False,
    "ageAssurance": False,
    "healthOrWellnessTopics": False,
    "lootBox": False,
    "gunsOrOtherWeapons": "NONE",
}


def yas():
    d = call("GET", f"/appInfos/{INFO_ID}/ageRatingDeclaration")["data"]
    temel = {
        k: "NONE"
        for k in (
            "alcoholTobaccoOrDrugUseOrReferences",
            "contests",
            "gamblingSimulated",
            "horrorOrFearThemes",
            "matureOrSuggestiveThemes",
            "medicalOrTreatmentInformation",
            "profanityOrCrudeHumor",
            "sexualContentGraphicAndNudity",
            "sexualContentOrNudity",
            "violenceCartoonOrFantasy",
            "violenceRealistic",
            "violenceRealisticProlongedGraphicOrSadistic",
        )
    }
    temel.update({"gambling": False, "unrestrictedWebAccess": False})
    tum = dict(temel)
    tum.update(YENI_SORULAR)
    for _ in range(len(YENI_SORULAR) + 1):
        try:
            call(
                "PATCH",
                f"/ageRatingDeclarations/{d['id']}",
                {"data": {"type": "ageRatingDeclarations", "id": d["id"], "attributes": tum}},
                quiet=True,
            )
            break
        except urllib.error.HTTPError as e:
            body = getattr(e, "body", "")
            adlar = re.findall(r"'([A-Za-z]+)'", body)
            if "REQUIRED" in body and adlar:
                for k in adlar:
                    tum[k] = (
                        "NONE"
                        if k.endswith(
                            ("References", "Themes", "Weapons", "Humor", "Nudity", "Realistic", "Fantasy", "Information", "Simulated", "Contests", "Sadistic")
                        )
                        else False
                    )
                continue
            fazla = [k for k in adlar if k in tum and k in YENI_SORULAR]
            if fazla:
                for k in fazla:
                    tum.pop(k)
                continue
            raise
    print("   yaş derecelendirmesi kaydedildi")


if INFO_ID:
    adim("Yaş derecelendirmesi", yas)

adim(
    "İçerik hakları",
    lambda: call(
        "PATCH",
        f"/apps/{APP_ID}",
        {"data": {"type": "apps", "id": APP_ID, "attributes": {"contentRightsDeclaration": META["contentRights"]}}},
    ),
)


def inceleme():
    rv = dict(META["review"])
    tel = os.environ.get("ASC_TEL") or rv.get("contactPhone")
    rv.pop("contactPhone", None)
    if tel:
        rv["contactPhone"] = tel
    try:
        d = call("GET", f"/appStoreVersions/{SID}/appStoreReviewDetail", quiet=True).get("data")
    except urllib.error.HTTPError:
        d = None
    if d:
        if not tel and not d["attributes"].get("contactPhone"):
            eksikler.append("İnceleme iletişim telefonu: App Store Connect > sürüm > Uygulama İnceleme Bilgileri > Telefon")
        call("PATCH", f"/appStoreReviewDetails/{d['id']}", {"data": {"type": "appStoreReviewDetails", "id": d["id"], "attributes": rv}})
    else:
        if not tel:
            eksikler.append("İnceleme iletişim telefonu eksik (ASC_TEL değişkeni veya App Store Connect UI)")
            return
        call(
            "POST",
            "/appStoreReviewDetails",
            {
                "data": {
                    "type": "appStoreReviewDetails",
                    "attributes": rv,
                    "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": SID}}},
                }
            },
        )
    print("   inceleme notu kaydedildi")


adim("İnceleme bilgileri", inceleme)


def derleme():
    builds = call(
        "GET",
        f"/builds?filter[app]={APP_ID}&filter[preReleaseVersion.version]={VER}&filter[preReleaseVersion.platform]=IOS&sort=-uploadedDate&limit=5",
    )["data"]
    if not builds:
        eksikler.append(f"{VER} sürümü için TestFlight derlemesi henüz yok; önce iOS TestFlight workflow'unu çalıştırın.")
        return None
    son = builds[0]
    a = son["attributes"]
    print(f"   son derleme {a['version']}: {a['processingState']}")
    if a["processingState"] != "VALID":
        eksikler.append(f"Derleme {a['version']} henüz VALID değil ({a['processingState']}).")
        return None
    if a.get("usesNonExemptEncryption") is None:
        try:
            call("PATCH", f"/builds/{son['id']}", {"data": {"type": "builds", "id": son["id"], "attributes": {"usesNonExemptEncryption": False}}}, quiet=True)
        except urllib.error.HTTPError:
            pass
    call("PATCH", f"/appStoreVersions/{SID}/relationships/build", {"data": {"type": "builds", "id": son["id"]}})
    print("   derleme sürüme bağlandı:", a["version"])
    return son["id"]


BUILD = adim("Derleme", derleme)

if GONDER:
    def gonder():
        if not BUILD:
            raise RuntimeError("bağlı derleme yok")
        sub = call(
            "POST",
            "/reviewSubmissions",
            {"data": {"type": "reviewSubmissions", "attributes": {"platform": "IOS"}, "relationships": {"app": {"data": {"type": "apps", "id": APP_ID}}}}},
        )["data"]
        call(
            "POST",
            "/reviewSubmissionItems",
            {
                "data": {
                    "type": "reviewSubmissionItems",
                    "relationships": {
                        "reviewSubmission": {"data": {"type": "reviewSubmissions", "id": sub["id"]}},
                        "appStoreVersion": {"data": {"type": "appStoreVersions", "id": SID}},
                    },
                }
            },
        )
        call("PATCH", f"/reviewSubmissions/{sub['id']}", {"data": {"type": "reviewSubmissions", "id": sub["id"], "attributes": {"submitted": True}}})
        print("   İNCELEMEYE GÖNDERİLDİ.")

    adim("İncelemeye gönder", gonder)
else:
    print("\n(İncelemeye GÖNDERİLMEDİ — sahip onayı bekleniyor.)")

print("\n== EKSİKLER / ELLE YAPILACAKLAR" if eksikler else "\nEksik yok.")
for e in eksikler:
    print(" -", e)
