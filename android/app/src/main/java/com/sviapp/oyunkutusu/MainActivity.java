package com.sviapp.oyunkutusu;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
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

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;

import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import org.json.JSONException;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String ENTRY_URL = "file:///android_asset/public/index.html";
    private static final String ASSET_PREFIX = "file:///android_asset/";
    private static final int EXIT_CHECK_DELAY_MS = 150;

    private WebView webView;
    private AdManager adManager;
    private CredentialManager credentialManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        credentialManager = CredentialManager.create(this);

        int kraftColor = Color.parseColor("#c9a26b");

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(kraftColor);

        webView = new WebView(this);
        webView.setBackgroundColor(kraftColor);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WindowInsetsControllerCompat insetsController =
                WindowCompat.getInsetsController(getWindow(), root);
        if (insetsController != null) {
            insetsController.setAppearanceLightStatusBars(true);
            insetsController.setAppearanceLightNavigationBars(true);
        }

        adManager = new AdManager(
                this,
                null,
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
        ViewCompat.requestApplyInsets(root);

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

    private String resolveWebClientId() {
        int resId = getResources().getIdentifier("default_web_client_id", "string", getPackageName());
        return resId != 0 ? getString(resId) : "";
    }

    private void sendAuthToken(String provider, String idToken) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("provider", provider);
            obj.put("idToken", idToken);
        } catch (JSONException ignored) {
        }
        notifyWeb("auth", obj.toString());
    }

    private void sendAuthError(String provider, String error) {
        sendAuthError(provider, error, null);
    }

    private void sendAuthError(String provider, String error, String code) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("provider", provider);
            obj.put("error", error == null ? "Giriş başarısız" : error);
            if (code != null && !code.isEmpty()) {
                obj.put("code", code);
            }
        } catch (JSONException ignored) {
        }
        notifyWeb("auth", obj.toString());
    }

    private static String extractCredentialErrorCode(GetCredentialException e) {
        String msg = e.getMessage();
        if (msg != null) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("(?:\\[|code[=:\\s]+|status[=:\\s]+|\\b)(\\d{1,5})(?:\\]|\\b)")
                    .matcher(msg);
            if (m.find()) {
                return m.group(1);
            }
        }
        String type = e.getType();
        if (type != null && !type.isEmpty()) {
            int dot = type.lastIndexOf('.');
            return dot >= 0 && dot + 1 < type.length() ? type.substring(dot + 1) : type;
        }
        return e.getClass().getSimpleName();
    }

    private void googleSignIn() {
        String webClientId = resolveWebClientId();
        if (webClientId.isEmpty()) {
            sendAuthError("google", "Google girişi henüz yapılandırılmadı");
            return;
        }
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(webClientId).build();
        GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(option)
                .build();
        credentialManager.getCredentialAsync(
                this,
                request,
                new CancellationSignal(),
                mainHandler::post,
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse result) {
                        Credential credential = result.getCredential();
                        if (credential instanceof CustomCredential
                                && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                            try {
                                String idToken = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                                sendAuthToken("google", idToken);
                            } catch (Exception e) {
                                sendAuthError("google", "Google yanıtı okunamadı");
                            }
                        } else {
                            sendAuthError("google", "Beklenmeyen giriş türü");
                        }
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        if (e instanceof GetCredentialCancellationException) {
                            sendAuthError("google", "cancel", null);
                            return;
                        }
                        String msg = e.getMessage() != null ? e.getMessage() : "Google girişi başarısız";
                        sendAuthError("google", msg, extractCredentialErrorCode(e));
                    }
                });
    }

    private void googleSignOut() {
        credentialManager.clearCredentialStateAsync(
                new ClearCredentialStateRequest(),
                new CancellationSignal(),
                mainHandler::post,
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void result) {
                    }

                    @Override
                    public void onError(ClearCredentialException e) {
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
            // Kept as a no-op for bridge compatibility; banner ads are disabled.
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

        @JavascriptInterface
        public void googleSignIn() {
            mainHandler.post(MainActivity.this::googleSignIn);
        }

        @JavascriptInterface
        public void googleSignOut() {
            mainHandler.post(MainActivity.this::googleSignOut);
        }

        @JavascriptInterface
        public void share(final String text) {
            mainHandler.post(() -> shareText(text));
        }

        @JavascriptInterface
        public void openUrl(final String url) {
            mainHandler.post(() -> openExternalUrl(url));
        }
    }

    private void openExternalUrl(String url) {
        if (url == null || url.isEmpty()) {
            return;
        }
        try {
            Uri uri = Uri.parse(url);
            String scheme = uri.getScheme();
            if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
                return;
            }
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception ignored) {
            // No external browser available on device.
        }
    }

    private void shareText(String text) {
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_SUBJECT, "Oyun Kutusu odası");
            send.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
            startActivity(Intent.createChooser(send, "Odayı paylaş"));
        } catch (Exception ignored) {
            // No share handler available on device.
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
