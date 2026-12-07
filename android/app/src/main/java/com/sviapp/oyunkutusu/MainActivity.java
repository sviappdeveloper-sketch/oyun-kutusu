package com.sviapp.oyunkutusu;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String ENTRY_URL = "file:///android_asset/public/index.html";
    private static final String ASSET_PREFIX = "file:///android_asset/";
    private static final int EXIT_CHECK_DELAY_MS = 150;

    private WebView webView;
    private AdManager adManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        int kraftColor = Color.parseColor("#c9a26b");

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(kraftColor);

        webView = new WebView(this);
        webView.setBackgroundColor(kraftColor);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        FrameLayout bannerContainer = new FrameLayout(this);
        bannerContainer.setBackgroundColor(kraftColor);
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

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setAllowFileAccess(false);

        webView.addJavascriptInterface(new OyunKutusuBridge(), "OyunKutusuNative");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri != null && uri.toString().startsWith(ASSET_PREFIX)) {
                    return false;
                }
                if (uri != null) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                        // No external app available to handle this URI.
                    }
                }
                return true;
            }
        });

        setContentView(root);

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(ENTRY_URL);
        }

        adManager.start();
    }

    private void notifyWeb(String event, String json) {
        final String js = "window.okNative&&window.okNative("
                + JSONObject.quote(event) + ","
                + JSONObject.quote(json == null ? "{}" : json) + ")";
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private class OyunKutusuBridge {
        @JavascriptInterface
        public String platform() {
            return "android";
        }

        @JavascriptInterface
        public void showBanner(boolean show) {
            if (adManager != null) {
                adManager.showBanner(show);
            }
        }

        @JavascriptInterface
        public void gameFinished() {
            if (adManager != null) {
                adManager.gameFinished();
            }
        }

        @JavascriptInterface
        public void watchRewarded() {
            if (adManager != null) {
                adManager.watchRewarded();
            }
        }

        @JavascriptInterface
        public String adStatus() {
            return adManager != null ? adManager.getStatusJson() : "{\"adFreeUntil\":0,\"rewardCount\":0}";
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (adManager != null) {
            adManager.onPause();
        }
        if (webView != null) {
            webView.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
        if (adManager != null) {
            adManager.onResume();
        }
    }

    @Override
    protected void onDestroy() {
        mainHandler.removeCallbacksAndMessages(null);
        if (adManager != null) {
            adManager.onDestroy();
            adManager = null;
        }
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private static boolean isMainMenuUrl(String url) {
        return url != null && url.startsWith(ASSET_PREFIX) && url.endsWith("#ana");
    }

    private void scheduleExitCheck() {
        mainHandler.removeCallbacksAndMessages(null);
        mainHandler.postDelayed(() -> {
            if (!isFinishing() && webView != null && !webView.canGoBack()) {
                String currentUrl = webView.getUrl();
                if (currentUrl == null || !currentUrl.contains("#")) {
                    finish();
                }
            }
        }, EXIT_CHECK_DELAY_MS);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            WebBackForwardList history = webView.copyBackForwardList();
            int index = history.getCurrentIndex();
            String previousUrl = index > 0 ? history.getItemAtIndex(index - 1).getUrl() : null;
            boolean returningToRoot = index == 1 && previousUrl != null && !previousUrl.contains("#");

            webView.goBack();

            if (returningToRoot) {
                scheduleExitCheck();
            }
        } else if (webView != null && isMainMenuUrl(webView.getUrl())) {
            // Chromium can skip the pre-gesture initial history entry in canGoBack(),
            // while window.history.back() still triggers the page's exit-toast hashchange.
            webView.evaluateJavascript(
                    "history.length>1?(history.back(),'ok'):'empty'",
                    value -> {
                        if ("\"empty\"".equals(value)) {
                            if (!isFinishing()) {
                                finish();
                            }
                        } else {
                            scheduleExitCheck();
                        }
                    });
        } else {
            finish();
        }
    }
}
