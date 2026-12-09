import UIKit
import AppTrackingTransparency
import GoogleMobileAds
import UserMessagingPlatform

/// Self-contained, reusable AdMob + UMP + ATT manager for Svi App Developer iOS apps.
/// Mirrors Android's AdManager.java rules:
/// - No banner ads (`enableBanner = false`)
/// - Interstitial at most once every 3 finished games and never more than once per 3 minutes
/// - Rewarded chain: 3 completed rewards (each within 10 min of previous) -> 30 min ad-free
final class AdManager: NSObject {
  static let enableBanner = false

  private static let testInterstitialUnitID = "ca-app-pub-3940256099942544/4411468910"
  private static let testRewardedUnitID = "ca-app-pub-3940256099942544/1712485313"

  private static let keyAdFreeUntil = "svi_ad_free_until"
  private static let keyRewardCount = "svi_reward_count"
  private static let keyRewardLastAt = "svi_reward_last_at"
  private static let keyLastInterstitialAt = "svi_last_interstitial_at"
  private static let keyFinishedGames = "svi_finished_games"

  private static let interstitialEveryNGames = 3
  private static let interstitialCooldownMs: Int64 = 3 * 60 * 1000
  private static let rewardChainTarget = 3
  private static let rewardChainTimeoutMs: Int64 = 10 * 60 * 1000
  private static let adFreeDurationMs: Int64 = 30 * 60 * 1000
  private static let retryDelaySeconds: TimeInterval = 30.0

  private weak var presentingController: UIViewController?
  private let interstitialUnitID: String
  private let rewardedUnitID: String
  private let onAdEvent: (String) -> Void
  private let defaults = UserDefaults.standard

  private var trackingAsking = false
  private var consentRequested = false
  private var adsStarted = false

  private var interstitialAd: InterstitialAd?
  private var interstitialLoading = false

  private var rewardedAd: RewardedAd?
  private var rewardedLoading = false

  private var pendingFullScreenKind: String?
  private var rewardEarned = false
  private var adFreeExpiryTimer: Timer?

  init(
    presentingController: UIViewController,
    interstitialUnitID: String,
    rewardedUnitID: String,
    onAdEvent: @escaping (String) -> Void
  ) {
    self.presentingController = presentingController
    #if DEBUG
    self.interstitialUnitID = Self.testInterstitialUnitID
    self.rewardedUnitID = Self.testRewardedUnitID
    #else
    self.interstitialUnitID = interstitialUnitID
    self.rewardedUnitID = rewardedUnitID
    #endif
    self.onAdEvent = onAdEvent
    super.init()
  }

  deinit {
    adFreeExpiryTimer?.invalidate()
  }

  func start() {
    DispatchQueue.main.async {
      self.expireRewardChainIfStale()
      self.scheduleAdFreeExpiryIfNeeded()
      self.emitStatusEvent("status")
      self.requestTrackingIfNeeded()
    }
  }

  func onBecomeActive() {
    DispatchQueue.main.async {
      self.expireRewardChainIfStale()
      self.scheduleAdFreeExpiryIfNeeded()
      self.emitStatusEvent("status")
      self.requestTrackingIfNeeded()
    }
  }

  func showBanner(_ show: Bool) {
    // Banner ads are intentionally disabled.
  }

  func gameFinished() {
    DispatchQueue.main.async {
      if self.isAdFree() {
        return
      }
      let now = Self.nowMs()
      let finishedCount = self.defaults.integer(forKey: Self.keyFinishedGames) + 1
      let lastInterstitialAt = Int64(self.defaults.double(forKey: Self.keyLastInterstitialAt))
      self.defaults.set(finishedCount, forKey: Self.keyFinishedGames)

      if finishedCount < Self.interstitialEveryNGames {
        if self.adsStarted && self.interstitialAd == nil {
          self.loadInterstitial()
        }
        return
      }

      if now - lastInterstitialAt < Self.interstitialCooldownMs {
        return
      }

      guard let ad = self.interstitialAd, let vc = self.presentingController else {
        if self.adsStarted {
          self.loadInterstitial()
        }
        return
      }

      self.interstitialAd = nil
      self.defaults.set(0, forKey: Self.keyFinishedGames)
      self.defaults.set(Double(now), forKey: Self.keyLastInterstitialAt)

      self.pendingFullScreenKind = "interstitial"
      ad.fullScreenContentDelegate = self
      ad.present(from: vc)
    }
  }

  func watchRewarded() {
    DispatchQueue.main.async {
      self.expireRewardChainIfStale()
      if self.isAdFree() {
        self.emitRewardedEvent(ok: false, adFreeActivated: false, reason: "already_ad_free")
        return
      }

      guard let ad = self.rewardedAd, let vc = self.presentingController else {
        if self.adsStarted {
          self.loadRewarded()
        }
        self.emitRewardedEvent(ok: false, adFreeActivated: false, reason: "not_ready")
        return
      }

      self.rewardedAd = nil
      self.pendingFullScreenKind = "rewarded"
      self.rewardEarned = false
      ad.fullScreenContentDelegate = self
      ad.present(from: vc) { [weak self] in
        self?.rewardEarned = true
      }
    }
  }

  func getStatusJson() -> String {
    return Self.encodeJson(buildBaseStatus())
  }

  func isAdFree() -> Bool {
    return Int64(defaults.double(forKey: Self.keyAdFreeUntil)) > Self.nowMs()
  }

  // MARK: - ATT + UMP + MobileAds startup

  private func requestTrackingIfNeeded() {
    guard !trackingAsking else { return }
    guard ATTrackingManager.trackingAuthorizationStatus == .notDetermined else {
      requestConsentIfNeeded()
      return
    }
    trackingAsking = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak self] in
      guard let self = self else { return }
      guard UIApplication.shared.applicationState == .active else {
        self.trackingAsking = false
        return
      }
      ATTrackingManager.requestTrackingAuthorization { [weak self] status in
        DispatchQueue.main.async {
          guard let self = self else { return }
          self.trackingAsking = false
          if status != .notDetermined {
            self.requestConsentIfNeeded()
          }
        }
      }
    }
  }

  private func requestConsentIfNeeded() {
    guard !consentRequested else {
      if ConsentInformation.shared.canRequestAds {
        startMobileAds()
      }
      return
    }
    consentRequested = true
    let info = ConsentInformation.shared
    info.requestConsentInfoUpdate(with: RequestParameters()) { [weak self] _ in
      guard let self = self else { return }
      DispatchQueue.main.async {
        guard let vc = self.presentingController else { return }
        ConsentForm.loadAndPresentIfRequired(from: vc) { [weak self] _ in
          guard let self = self else { return }
          if ConsentInformation.shared.canRequestAds {
            self.startMobileAds()
          }
        }
      }
    }
    if info.canRequestAds {
      startMobileAds()
    }
  }

  private func startMobileAds() {
    guard !adsStarted else { return }
    adsStarted = true
    MobileAds.shared.start(completionHandler: nil)
    if !isAdFree() {
      loadInterstitial()
    }
    loadRewarded()
  }

  // MARK: - Loading

  private func loadInterstitial() {
    guard adsStarted, interstitialAd == nil, !interstitialLoading, !isAdFree(), !interstitialUnitID.isEmpty else {
      return
    }
    interstitialLoading = true
    InterstitialAd.load(with: interstitialUnitID, request: Request()) { [weak self] ad, error in
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.interstitialLoading = false
        if error != nil {
          self.interstitialAd = nil
          DispatchQueue.main.asyncAfter(deadline: .now() + Self.retryDelaySeconds) { [weak self] in
            self?.loadInterstitial()
          }
          return
        }
        self.interstitialAd = ad
      }
    }
  }

  private func loadRewarded() {
    guard adsStarted, rewardedAd == nil, !rewardedLoading, !rewardedUnitID.isEmpty else {
      return
    }
    rewardedLoading = true
    RewardedAd.load(with: rewardedUnitID, request: Request()) { [weak self] ad, error in
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.rewardedLoading = false
        if error != nil {
          self.rewardedAd = nil
          DispatchQueue.main.asyncAfter(deadline: .now() + Self.retryDelaySeconds) { [weak self] in
            self?.loadRewarded()
          }
          return
        }
        self.rewardedAd = ad
      }
    }
  }

  // MARK: - State & timers

  private func expireRewardChainIfStale() {
    let now = Self.nowMs()
    let count = defaults.integer(forKey: Self.keyRewardCount)
    let lastAt = Int64(defaults.double(forKey: Self.keyRewardLastAt))
    if count > 0 && (lastAt <= 0 || now - lastAt > Self.rewardChainTimeoutMs) {
      defaults.set(0, forKey: Self.keyRewardCount)
      defaults.set(0.0, forKey: Self.keyRewardLastAt)
    }
  }

  private func recordCompletedReward() -> Bool {
    let now = Self.nowMs()
    var count = defaults.integer(forKey: Self.keyRewardCount)
    let lastAt = Int64(defaults.double(forKey: Self.keyRewardLastAt))
    if count > 0 && (lastAt <= 0 || now - lastAt > Self.rewardChainTimeoutMs) {
      count = 0
    }
    count += 1
    if count >= Self.rewardChainTarget {
      let until = now + Self.adFreeDurationMs
      defaults.set(Double(until), forKey: Self.keyAdFreeUntil)
      defaults.set(0, forKey: Self.keyRewardCount)
      defaults.set(0.0, forKey: Self.keyRewardLastAt)
      defaults.set(0, forKey: Self.keyFinishedGames)
      scheduleAdFreeExpiryIfNeeded()
      return true
    } else {
      defaults.set(count, forKey: Self.keyRewardCount)
      defaults.set(Double(now), forKey: Self.keyRewardLastAt)
      return false
    }
  }

  private func scheduleAdFreeExpiryIfNeeded() {
    adFreeExpiryTimer?.invalidate()
    adFreeExpiryTimer = nil
    let remainingMs = Int64(defaults.double(forKey: Self.keyAdFreeUntil)) - Self.nowMs()
    guard remainingMs > 0 else { return }
    let delay = TimeInterval(remainingMs) / 1000.0 + 0.25
    adFreeExpiryTimer = Timer.scheduledTimer(withTimeInterval: delay, repeats: false) { [weak self] _ in
      guard let self = self else { return }
      if self.adsStarted {
        self.loadInterstitial()
      }
      self.emitStatusEvent("status")
    }
  }

  private func buildBaseStatus() -> [String: Any] {
    expireRewardChainIfStale()
    let now = Self.nowMs()
    let storedUntil = Int64(defaults.double(forKey: Self.keyAdFreeUntil))
    let adFreeUntil = storedUntil > now ? storedUntil : 0
    let rewardCount = defaults.integer(forKey: Self.keyRewardCount)
    return [
      "adFreeUntil": adFreeUntil,
      "rewardCount": rewardCount,
    ]
  }

  private func emitStatusEvent(_ type: String) {
    var payload = buildBaseStatus()
    payload["type"] = type
    onAdEvent(Self.encodeJson(payload))
  }

  private func emitInterstitialEvent(shown: Bool) {
    var payload = buildBaseStatus()
    payload["type"] = "interstitial"
    payload["shown"] = shown
    onAdEvent(Self.encodeJson(payload))
  }

  private func emitRewardedEvent(ok: Bool, adFreeActivated: Bool, reason: String?) {
    var payload = buildBaseStatus()
    payload["type"] = "rewarded"
    payload["ok"] = ok
    payload["adFreeActivated"] = adFreeActivated
    if let reason = reason {
      payload["reason"] = reason
    }
    onAdEvent(Self.encodeJson(payload))
  }

  private static func nowMs() -> Int64 {
    return Int64(Date().timeIntervalSince1970 * 1000.0)
  }

  private static func encodeJson(_ obj: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: obj),
          let str = String(data: data, encoding: .utf8) else {
      return "{\"adFreeUntil\":0,\"rewardCount\":0}"
    }
    return str
  }
}

extension AdManager: FullScreenContentDelegate {
  func adDidDismissFullScreenContent(_ ad: FullScreenPresentingAd) {
    let kind = pendingFullScreenKind
    pendingFullScreenKind = nil
    if kind == "rewarded" {
      if rewardEarned {
        let activated = recordCompletedReward()
        emitRewardedEvent(ok: true, adFreeActivated: activated, reason: nil)
      } else {
        emitRewardedEvent(ok: false, adFreeActivated: false, reason: "dismissed")
      }
      loadRewarded()
    } else if kind == "interstitial" {
      emitInterstitialEvent(shown: true)
      loadInterstitial()
    }
  }

  func ad(_ ad: FullScreenPresentingAd, didFailToPresentFullScreenContentWithError error: Error) {
    let kind = pendingFullScreenKind
    pendingFullScreenKind = nil
    if kind == "rewarded" {
      emitRewardedEvent(ok: false, adFreeActivated: false, reason: "failed")
      loadRewarded()
    } else if kind == "interstitial" {
      emitInterstitialEvent(shown: false)
      loadInterstitial()
    }
  }
}
