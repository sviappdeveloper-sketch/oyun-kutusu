package com.sviapp.oyunkutusu;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.interstitial.InterstitialAd;
import com.google.android.gms.ads.interstitial.InterstitialAdLoadCallback;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Self-contained, reusable AdMob + UMP consent manager for Svi App Developer apps.
 *
 * <p>No app-specific or game-specific logic lives here. To reuse in another app,
 * copy this file and {@code res/values/ads.xml}, update the package name, and wire
 * {@link #start()}, {@link #showBanner(boolean)}, {@link #gameFinished()},
 * {@link #watchRewarded()}, {@link #getStatusJson()}, and lifecycle hooks.
 */
public class AdManager {

    public interface Listener {
        void onAdEvent(String json);
    }

    /** Banner ads are optional and disabled by default. Set to true to enable. */
    public static final boolean ENABLE_BANNER = false;

    private static final String TEST_BANNER_UNIT_ID = "ca-app-pub-3940256099942544/6300978111";
    private static final String TEST_INTERSTITIAL_UNIT_ID = "ca-app-pub-3940256099942544/1033173712";
    private static final String TEST_REWARDED_UNIT_ID = "ca-app-pub-3940256099942544/5224354917";

    private static final String PREFS_NAME = "svi_ad_manager";
    private static final String KEY_AD_FREE_UNTIL = "ad_free_until";
    private static final String KEY_REWARD_COUNT = "reward_count";
    private static final String KEY_REWARD_LAST_AT = "reward_last_at";
    private static final String KEY_LAST_INTERSTITIAL_AT = "last_interstitial_at";
    private static final String KEY_FINISHED_GAMES = "finished_games";

    private static final int INTERSTITIAL_EVERY_N_GAMES = 3;
    private static final long INTERSTITIAL_COOLDOWN_MS = 3L * 60L * 1000L;
    private static final int REWARD_CHAIN_TARGET = 3;
    private static final long REWARD_CHAIN_TIMEOUT_MS = 10L * 60L * 1000L;
    private static final long AD_FREE_DURATION_MS = 30L * 60L * 1000L;
    private static final long RETRY_DELAY_MS = 30L * 1000L;

    private final Activity activity;
    private final ViewGroup bannerContainer;
    private final String bannerUnitId;
    private final String interstitialUnitId;
    private final String rewardedUnitId;
    private final Listener listener;
    private final SharedPreferences prefs;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final AtomicBoolean adsInitialized = new AtomicBoolean(false);
    private final Object stateLock = new Object();

    private ConsentInformation consentInfo;
    private AdView bannerView;
    private boolean bannerRequested = false;
    private boolean bannerLoaded = false;

    private InterstitialAd interstitialAd;
    private boolean interstitialLoading = false;

    private RewardedAd rewardedAd;
    private boolean rewardedLoading = false;

    private boolean destroyed = false;

    private final Runnable adFreeExpiryRunnable = () -> {
        if (destroyed) {
            return;
        }
        updateBannerVisibility();
        if (adsInitialized.get()) {
            loadInterstitial();
        }
        emitStatusEvent("status");
    };

    public AdManager(
            Activity activity,
            ViewGroup bannerContainer,
            String bannerUnitId,
            String interstitialUnitId,
            String rewardedUnitId,
            Listener listener) {
        this.activity = activity;
        this.bannerContainer = bannerContainer;
        this.bannerUnitId = BuildConfig.DEBUG ? TEST_BANNER_UNIT_ID : bannerUnitId;
        this.interstitialUnitId = BuildConfig.DEBUG ? TEST_INTERSTITIAL_UNIT_ID : interstitialUnitId;
        this.rewardedUnitId = BuildConfig.DEBUG ? TEST_REWARDED_UNIT_ID : rewardedUnitId;
        this.listener = listener;
        this.prefs = activity.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    /** Requests EEA/UK consent via UMP and starts AdMob when permitted. */
    public void start() {
        mainHandler.post(() -> {
            if (destroyed) {
                return;
            }
            scheduleAdFreeExpiryIfNeeded();
            consentInfo = UserMessagingPlatform.getConsentInformation(activity);
            ConsentRequestParameters params = new ConsentRequestParameters.Builder().build();
            consentInfo.requestConsentInfoUpdate(
                    activity,
                    params,
                    () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(
                            activity,
                            formError -> {
                                if (!destroyed && consentInfo.canRequestAds()) {
                                    initializeMobileAds();
                                }
                            }),
                    requestError -> {
                        if (!destroyed && consentInfo.canRequestAds()) {
                            initializeMobileAds();
                        }
                    });
            if (consentInfo.canRequestAds()) {
                initializeMobileAds();
            }
        });
    }

    private void initializeMobileAds() {
        if (destroyed || !adsInitialized.compareAndSet(false, true)) {
            return;
        }
        new Thread(() -> {
            MobileAds.initialize(activity.getApplicationContext(), status -> {});
            mainHandler.post(() -> {
                if (destroyed) {
                    return;
                }
                updateBannerVisibility();
                if (!isAdFree()) {
                    loadInterstitial();
                }
                loadRewarded();
            });
        }).start();
    }

    /** Shows or hides the menu banner; no-op while {@link #ENABLE_BANNER} is false or ad-free. */
    public void showBanner(boolean show) {
        if (!ENABLE_BANNER) {
            return;
        }
        mainHandler.post(() -> {
            if (destroyed) {
                return;
            }
            bannerRequested = show;
            updateBannerVisibility();
        });
    }

    /**
     * Records a finished game and displays an interstitial if allowed by all rules:
     * not ad-free, at least 3 finished games since the last interstitial, and at least
     * 3 minutes since the last interstitial.
     */
    public void gameFinished() {
        mainHandler.post(() -> {
            if (destroyed) {
                return;
            }
            if (isAdFree()) {
                return;
            }

            long now = System.currentTimeMillis();
            int finishedCount;
            long lastInterstitialAt;
            synchronized (stateLock) {
                finishedCount = prefs.getInt(KEY_FINISHED_GAMES, 0) + 1;
                lastInterstitialAt = prefs.getLong(KEY_LAST_INTERSTITIAL_AT, 0L);
                prefs.edit().putInt(KEY_FINISHED_GAMES, finishedCount).apply();
            }

            if (finishedCount < INTERSTITIAL_EVERY_N_GAMES) {
                if (adsInitialized.get() && interstitialAd == null) {
                    loadInterstitial();
                }
                return;
            }

            if (now - lastInterstitialAt < INTERSTITIAL_COOLDOWN_MS) {
                return;
            }

            final InterstitialAd ad = interstitialAd;
            if (ad == null) {
                if (adsInitialized.get()) {
                    loadInterstitial();
                }
                return;
            }

            interstitialAd = null;
            synchronized (stateLock) {
                prefs.edit()
                        .putInt(KEY_FINISHED_GAMES, 0)
                        .putLong(KEY_LAST_INTERSTITIAL_AT, now)
                        .apply();
            }

            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    emitInterstitialEvent(true);
                    loadInterstitial();
                }

                @Override
                public void onAdFailedToShowFullScreenContent(AdError adError) {
                    emitInterstitialEvent(false);
                    loadInterstitial();
                }
            });
            ad.show(activity);
        });
    }

    /**
     * Starts a rewarded ad toward the 3-ad chain. Completing 3 rewards (each within
     * 10 minutes of the previous one) grants 30 minutes ad-free.
     */
    public void watchRewarded() {
        mainHandler.post(() -> {
            if (destroyed) {
                return;
            }
            expireRewardChainIfStale();

            if (isAdFree()) {
                emitRewardedEvent(false, false, "already_ad_free");
                return;
            }

            final RewardedAd ad = rewardedAd;
            if (ad == null) {
                if (adsInitialized.get()) {
                    loadRewarded();
                }
                emitRewardedEvent(false, false, "not_ready");
                return;
            }

            rewardedAd = null;
            final boolean[] earned = { false };
            ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                @Override
                public void onAdDismissedFullScreenContent() {
                    if (earned[0]) {
                        boolean activated = recordCompletedReward();
                        emitRewardedEvent(true, activated, null);
                    } else {
                        emitRewardedEvent(false, false, "dismissed");
                    }
                    loadRewarded();
                }

                @Override
                public void onAdFailedToShowFullScreenContent(AdError adError) {
                    emitRewardedEvent(false, false, "failed");
                    loadRewarded();
                }
            });
            ad.show(activity, rewardItem -> earned[0] = true);
        });
    }

    /** Thread-safe JSON status: {@code {"adFreeUntil":<epochMs>,"rewardCount":<0..2>}}. */
    public String getStatusJson() {
        JSONObject obj = buildBaseStatus();
        return obj.toString();
    }

    public boolean isAdFree() {
        synchronized (stateLock) {
            return prefs.getLong(KEY_AD_FREE_UNTIL, 0L) > System.currentTimeMillis();
        }
    }

    public void onResume() {
        mainHandler.post(() -> {
            if (destroyed) {
                return;
            }
            if (bannerView != null && bannerContainer.getVisibility() == View.VISIBLE) {
                bannerView.resume();
            }
            expireRewardChainIfStale();
            scheduleAdFreeExpiryIfNeeded();
            updateBannerVisibility();
            emitStatusEvent("status");
        });
    }

    public void onPause() {
        mainHandler.post(() -> {
            if (bannerView != null) {
                bannerView.pause();
            }
        });
    }

    public void onDestroy() {
        destroyed = true;
        mainHandler.removeCallbacksAndMessages(null);
        if (bannerView != null) {
            bannerView.destroy();
            bannerView = null;
        }
        interstitialAd = null;
        rewardedAd = null;
    }

    private void updateBannerVisibility() {
        if (!ENABLE_BANNER || destroyed || bannerContainer == null) {
            return;
        }
        boolean shouldShow = bannerRequested && !isAdFree() && adsInitialized.get();
        if (!shouldShow) {
            bannerContainer.setVisibility(View.GONE);
            if (bannerView != null) {
                bannerView.pause();
            }
            return;
        }

        if (bannerView == null) {
            bannerView = new AdView(activity);
            bannerView.setAdUnitId(bannerUnitId);
            bannerView.setAdSize(resolveBannerSize());
            bannerContainer.removeAllViews();
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER_HORIZONTAL);
            bannerContainer.addView(bannerView, params);
        }

        bannerContainer.setVisibility(View.VISIBLE);
        bannerView.resume();
        if (!bannerLoaded) {
            bannerLoaded = true;
            bannerView.loadAd(new AdRequest.Builder().build());
        }
    }

    private AdSize resolveBannerSize() {
        DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
        int widthPx = bannerContainer != null && bannerContainer.getWidth() > 0
                ? bannerContainer.getWidth()
                : metrics.widthPixels;
        int widthDp = Math.round(widthPx / metrics.density);
        if (widthDp <= 0) {
            return AdSize.BANNER;
        }
        return AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp);
    }

    private void loadInterstitial() {
        if (destroyed || !adsInitialized.get() || interstitialAd != null || interstitialLoading || isAdFree()) {
            return;
        }
        interstitialLoading = true;
        InterstitialAd.load(
                activity,
                interstitialUnitId,
                new AdRequest.Builder().build(),
                new InterstitialAdLoadCallback() {
                    @Override
                    public void onAdLoaded(InterstitialAd ad) {
                        interstitialLoading = false;
                        if (destroyed) {
                            return;
                        }
                        interstitialAd = ad;
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        interstitialLoading = false;
                        interstitialAd = null;
                        if (!destroyed) {
                            mainHandler.postDelayed(AdManager.this::loadInterstitial, RETRY_DELAY_MS);
                        }
                    }
                });
    }

    private void loadRewarded() {
        if (destroyed || !adsInitialized.get() || rewardedAd != null || rewardedLoading) {
            return;
        }
        rewardedLoading = true;
        RewardedAd.load(
                activity,
                rewardedUnitId,
                new AdRequest.Builder().build(),
                new RewardedAdLoadCallback() {
                    @Override
                    public void onAdLoaded(RewardedAd ad) {
                        rewardedLoading = false;
                        if (destroyed) {
                            return;
                        }
                        rewardedAd = ad;
                    }

                    @Override
                    public void onAdFailedToLoad(LoadAdError error) {
                        rewardedLoading = false;
                        rewardedAd = null;
                        if (!destroyed) {
                            mainHandler.postDelayed(AdManager.this::loadRewarded, RETRY_DELAY_MS);
                        }
                    }
                });
    }

    private void expireRewardChainIfStale() {
        long now = System.currentTimeMillis();
        synchronized (stateLock) {
            int count = prefs.getInt(KEY_REWARD_COUNT, 0);
            long lastAt = prefs.getLong(KEY_REWARD_LAST_AT, 0L);
            if (count > 0 && (lastAt <= 0L || now - lastAt > REWARD_CHAIN_TIMEOUT_MS)) {
                prefs.edit()
                        .putInt(KEY_REWARD_COUNT, 0)
                        .putLong(KEY_REWARD_LAST_AT, 0L)
                        .apply();
            }
        }
    }

    private boolean recordCompletedReward() {
        long now = System.currentTimeMillis();
        boolean activated = false;
        synchronized (stateLock) {
            int count = prefs.getInt(KEY_REWARD_COUNT, 0);
            long lastAt = prefs.getLong(KEY_REWARD_LAST_AT, 0L);
            if (count > 0 && (lastAt <= 0L || now - lastAt > REWARD_CHAIN_TIMEOUT_MS)) {
                count = 0;
            }
            count++;
            if (count >= REWARD_CHAIN_TARGET) {
                long adFreeUntil = now + AD_FREE_DURATION_MS;
                prefs.edit()
                        .putLong(KEY_AD_FREE_UNTIL, adFreeUntil)
                        .putInt(KEY_REWARD_COUNT, 0)
                        .putLong(KEY_REWARD_LAST_AT, 0L)
                        .putInt(KEY_FINISHED_GAMES, 0)
                        .apply();
                activated = true;
            } else {
                prefs.edit()
                        .putInt(KEY_REWARD_COUNT, count)
                        .putLong(KEY_REWARD_LAST_AT, now)
                        .apply();
            }
        }
        if (activated) {
            updateBannerVisibility();
            scheduleAdFreeExpiryIfNeeded();
        }
        return activated;
    }

    private void scheduleAdFreeExpiryIfNeeded() {
        mainHandler.removeCallbacks(adFreeExpiryRunnable);
        long remaining;
        synchronized (stateLock) {
            remaining = prefs.getLong(KEY_AD_FREE_UNTIL, 0L) - System.currentTimeMillis();
        }
        if (remaining > 0L) {
            mainHandler.postDelayed(adFreeExpiryRunnable, remaining + 250L);
        }
    }

    private JSONObject buildBaseStatus() {
        expireRewardChainIfStale();
        long now = System.currentTimeMillis();
        long adFreeUntil;
        int rewardCount;
        synchronized (stateLock) {
            long storedUntil = prefs.getLong(KEY_AD_FREE_UNTIL, 0L);
            adFreeUntil = storedUntil > now ? storedUntil : 0L;
            rewardCount = prefs.getInt(KEY_REWARD_COUNT, 0);
        }
        JSONObject obj = new JSONObject();
        try {
            obj.put("adFreeUntil", adFreeUntil);
            obj.put("rewardCount", rewardCount);
        } catch (JSONException ignored) {
            // Primitive JSON puts never fail.
        }
        return obj;
    }

    private void emitStatusEvent(String type) {
        if (listener == null) {
            return;
        }
        JSONObject obj = buildBaseStatus();
        try {
            obj.put("type", type);
        } catch (JSONException ignored) {
        }
        listener.onAdEvent(obj.toString());
    }

    private void emitInterstitialEvent(boolean shown) {
        if (listener == null) {
            return;
        }
        JSONObject obj = buildBaseStatus();
        try {
            obj.put("type", "interstitial");
            obj.put("shown", shown);
        } catch (JSONException ignored) {
        }
        listener.onAdEvent(obj.toString());
    }

    private void emitRewardedEvent(boolean ok, boolean adFreeActivated, String reason) {
        if (listener == null) {
            return;
        }
        JSONObject obj = buildBaseStatus();
        try {
            obj.put("type", "rewarded");
            obj.put("ok", ok);
            obj.put("adFreeActivated", adFreeActivated);
            if (reason != null) {
                obj.put("reason", reason);
            }
        } catch (JSONException ignored) {
        }
        listener.onAdEvent(obj.toString());
    }
}
