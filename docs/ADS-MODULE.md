# Reusable Ads Module (AdMob + UMP)

This repository includes a self-contained Android AdMob module designed to be copied cleanly into any Svi App Developer WebView app without bringing in game-specific logic.

## What is included

| File | Purpose |
| --- | --- |
| `android/app/src/main/java/com/sviapp/oyunkutusu/AdManager.java` | Self-contained manager for UMP consent, anchored adaptive banner, interstitial, rewarded chain, and persisted ad-free state. |
| `android/app/src/main/res/values/ads.xml` | Single place holding the AdMob App ID and the 3 ad unit IDs (defaults to Google's official test IDs). |

## Built-in rules

- **UMP Consent (EEA/UK):** `AdManager.start()` checks consent via Google UMP and only initializes Mobile Ads once `consentInfo.canRequestAds()` is true.
- **Banner (optional, off by default):** Controlled by `AdManager.ENABLE_BANNER` (default `false`). When disabled, no `AdView` is created or loaded and `bannerContainer` can be `null`. Other apps that want a menu banner can set `ENABLE_BANNER = true`, pass a `ViewGroup bannerContainer`, and call `showBanner(true/false)` from the web page; it is still hidden automatically whenever the user is in an ad-free window.
- **Interstitial:** Triggered via `gameFinished()`, shown at most once every **3 finished games** and never more than once every **3 minutes**. Never shown while ad-free.
- **Rewarded ad-free chain:** Each completed reward via `watchRewarded()` increments a counter (`0 → 3`). If more than **10 minutes** pass before the next reward, the chain resets to `0`. Completing the 3rd reward sets `adFreeUntil = now + 30 minutes`, resets the counter, hides any active banner, and persists the timestamp in `SharedPreferences` (`svi_ad_manager`) so it survives app restarts.

## Copying the module to another Android WebView app

### 1. Copy the two module files

1. Copy `AdManager.java` into your app's Java package and update line 1 (`package ...;`).
2. Copy `android/app/src/main/res/values/ads.xml` into your app's `res/values/ads.xml`.

### 2. Add Gradle dependencies

In your app module's `build.gradle`:

```groovy
dependencies {
    implementation 'com.google.android.gms:play-services-ads:24.4.0'
    implementation 'com.google.android.ump:user-messaging-platform:3.2.0'
}
```

### 3. Register the AdMob App ID in `AndroidManifest.xml`

Inside `<application>`:

```xml
<meta-data
    android:name="com.google.android.gms.ads.APPLICATION_ID"
    android:value="@string/admob_app_id" />
```

Make sure `android.permission.INTERNET` is also declared.

### 4. Wire `AdManager` in your `Activity`

With banners disabled (`ENABLE_BANNER = false`, the default), pass `null` as `bannerContainer` and set the `WebView` directly as your content view:

```java
adManager = new AdManager(
        this,
        null,
        getString(R.string.ad_banner),
        getString(R.string.ad_interstitial),
        getString(R.string.ad_rewarded),
        json -> notifyWeb("ads", json));
adManager.start();
```

If another app enables banners (`ENABLE_BANNER = true`), place your `WebView` above a `FrameLayout` banner container in a vertical `LinearLayout` so the banner never overlaps web UI, and pass `bannerContainer` instead of `null`:

```java
LinearLayout root = new LinearLayout(this);
root.setOrientation(LinearLayout.VERTICAL);

FrameLayout bannerContainer = new FrameLayout(this);
bannerContainer.setVisibility(View.GONE);

root.addView(webView, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
root.addView(bannerContainer, new LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

adManager = new AdManager(
        this,
        bannerContainer,
        getString(R.string.ad_banner),
        getString(R.string.ad_interstitial),
        getString(R.string.ad_rewarded),
        json -> notifyWeb("ads", json));
adManager.start();
```

Forward activity lifecycle methods to `AdManager`:

```java
@Override protected void onResume() { super.onResume(); webView.onResume(); adManager.onResume(); }
@Override protected void onPause()  { super.onPause(); adManager.onPause(); webView.onPause(); }
@Override protected void onDestroy() { adManager.onDestroy(); webView.destroy(); super.onDestroy(); }
```

### 5. Expose the JS ↔ Native bridge

Expose these methods on your `@JavascriptInterface` object (for Oyun Kutusu, `window.OyunKutusuNative`):

| Native method | Description |
| --- | --- |
| `showBanner(boolean show)` | No-op while `ENABLE_BANNER = false` (kept for bridge compatibility). When `ENABLE_BANNER = true`, shows banner on menus (`true`) and hides during gameplay (`false`). |
| `gameFinished()` | Call when a game ends; `AdManager` enforces the 3-game and 3-minute limits. |
| `watchRewarded()` | Launches a rewarded ad toward the 3-ad chain. |
| `adStatus()` | Returns JSON string `{"adFreeUntil": <epochMs>, "rewardCount": <0..2>}`. |

Forward `AdManager.Listener` callbacks to your page via:

```java
String js = "window.okNative&&window.okNative(\"ads\"," + JSONObject.quote(json) + ")";
mainHandler.post(() -> webView.evaluateJavascript(js, null));
```

Event JSON payloads sent to `window.okNative('ads', json)` always include `adFreeUntil` and `rewardCount`, plus:
- `{"type": "status", "adFreeUntil": ..., "rewardCount": ...}` — emitted on resume or when ad-free expires.
- `{"type": "interstitial", "shown": true|false, "adFreeUntil": ..., "rewardCount": ...}` — emitted after an interstitial closes or fails to show.
- `{"type": "rewarded", "ok": true|false, "adFreeActivated": true|false, "reason": "not_ready|dismissed|failed|already_ad_free" (optional), "adFreeUntil": ..., "rewardCount": ...}` — emitted after a rewarded attempt.

### 6. Wire the web page

Keep all web ad calls feature-detected so the page works unchanged in a desktop/mobile browser when the native bridge is absent:

- Hide the ad-free UI box in HTML by default (`hidden`), and unhide it only when `window.OyunKutusuNative?.watchRewarded` exists.
- Call `showBanner(true)` on menu screens and `showBanner(false)` when entering gameplay.
- Call `gameFinished()` when leaving a game.
- Listen on `window.okNative(event, dataJson)` for `event === 'ads'` to refresh the `0/3` progress counter and `"Reklamsız: X dk kaldı"` countdown.

## Switching from test IDs to production IDs

All IDs live in `android/app/src/main/res/values/ads.xml`. Replace the four Google test values (`ca-app-pub-3940256099942544...`) with your app's real AdMob App ID and Banner / Interstitial / Rewarded ad unit IDs right before release. Never test with real IDs on development devices without registering test devices in AdMob.
