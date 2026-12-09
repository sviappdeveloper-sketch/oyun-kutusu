import UIKit
import WebKit
import AuthenticationServices
import CryptoKit
import GoogleSignIn

final class GameViewController: UIViewController {
  // Kraft paper background (#c9a26b), matching Android splash/theme.
  static let kraftColor = UIColor(
    red: 201.0 / 255.0,
    green: 162.0 / 255.0,
    blue: 107.0 / 255.0,
    alpha: 1.0
  )
  static let scheme = "oyunkutusu"
  private static let messageHandlerName = "oyunKutusu"
  private static let backSwipeThreshold: CGFloat = 60.0

  private var webView: WKWebView!
  private var appleRawNonce: String?
  private var adManager: AdManager?
  private var activeObserver: NSObjectProtocol?

  deinit {
    if let obs = activeObserver {
      NotificationCenter.default.removeObserver(obs)
    }
  }

  override var preferredStatusBarStyle: UIStatusBarStyle { .darkContent }
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    [.portrait, .landscapeLeft, .landscapeRight]
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = Self.kraftColor

    let config = WKWebViewConfiguration()
    if let publicDir = Bundle.main.url(forResource: "public", withExtension: nil) {
      config.setURLSchemeHandler(BundleSchemeHandler(root: publicDir), forURLScheme: Self.scheme)
    }
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.userContentController.add(WeakMessageHandler(self), name: Self.messageHandlerName)
    config.userContentController.addUserScript(
      WKUserScript(source: Self.bridgeJS, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )

    webView = WKWebView(frame: .zero, configuration: config)
    webView.translatesAutoresizingMaskIntoConstraints = false
    webView.isOpaque = false
    webView.backgroundColor = Self.kraftColor
    webView.scrollView.backgroundColor = Self.kraftColor
    webView.scrollView.bounces = false
    webView.allowsLinkPreview = false
    webView.allowsBackForwardNavigationGestures = false
    webView.navigationDelegate = self
    webView.uiDelegate = self
    if #available(iOS 16.4, *) {
      #if DEBUG
      webView.isInspectable = true
      #else
      webView.isInspectable = false
      #endif
    }

    view.addSubview(webView)
    NSLayoutConstraint.activate([
      webView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      webView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor)
    ])

    let edgeSwipe = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleEdgeSwipe(_:)))
    edgeSwipe.edges = .left
    edgeSwipe.delegate = self
    webView.addGestureRecognizer(edgeSwipe)

    if let entryURL = URL(string: "\(Self.scheme)://app/index.html") {
      webView.load(URLRequest(url: entryURL))
    }

    let interID = (Bundle.main.object(forInfoDictionaryKey: "OKAdInterstitialUnitID") as? String) ?? ""
    let rewardID = (Bundle.main.object(forInfoDictionaryKey: "OKAdRewardedUnitID") as? String) ?? ""
    adManager = AdManager(
      presentingController: self,
      interstitialUnitID: interID,
      rewardedUnitID: rewardID
    ) { [weak self] json in
      self?.notifyAds(json)
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    if activeObserver == nil {
      activeObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.adManager?.onBecomeActive()
      }
    }
    adManager?.start()
  }

  @objc private func handleEdgeSwipe(_ recognizer: UIScreenEdgePanGestureRecognizer) {
    guard recognizer.state == .ended else { return }
    if recognizer.translation(in: view).x > Self.backSwipeThreshold {
      webView.evaluateJavaScript("history.back()", completionHandler: nil)
    }
  }

  private static let bridgeJS = """
  (function() {
    var post = function(cmd, extra) {
      var msg = { cmd: cmd };
      if (extra) {
        for (var k in extra) { msg[k] = extra[k]; }
      }
      if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.oyunKutusu) {
        window.webkit.messageHandlers.oyunKutusu.postMessage(msg);
      }
    };
    window.__okAdStatus = '{"adFreeUntil":0,"rewardCount":0}';
    window.OyunKutusuNative = {
      platform: function() { return 'ios'; },
      showBanner: function(show) { post('showBanner', { show: !!show }); },
      gameFinished: function() { post('gameFinished'); },
      watchRewarded: function() { post('watchRewarded'); },
      adStatus: function() { return window.__okAdStatus || '{"adFreeUntil":0,"rewardCount":0}'; },
      googleSignIn: function() { post('googleSignIn'); },
      googleSignOut: function() { post('googleSignOut'); },
      appleSignIn: function() { post('appleSignIn'); },
      share: function(text) { post('share', { text: String(text || '') }); },
      openUrl: function(url) { post('openUrl', { url: String(url || '') }); }
    };
    navigator.vibrate = function(pattern) {
      var ms = Array.isArray(pattern)
        ? pattern.reduce(function(a, b) { return a + (+b || 0); }, 0)
        : (+pattern || 0);
      if (ms > 0) { post('haptic', { ms: ms }); }
      return true;
    };
  })();
  """

  fileprivate func handleMessage(_ body: [String: Any]) {
    switch body["cmd"] as? String ?? "" {
    case "showBanner":
      adManager?.showBanner(body["show"] as? Bool ?? false)
    case "gameFinished":
      adManager?.gameFinished()
    case "watchRewarded":
      adManager?.watchRewarded()
    case "googleSignIn":
      googleSignIn()
    case "googleSignOut":
      GIDSignIn.sharedInstance.signOut()
    case "appleSignIn":
      appleSignIn()
    case "share":
      shareText(body["text"] as? String ?? "")
    case "openUrl":
      openExternalUrl(body["url"] as? String ?? "")
    case "haptic":
      let ms = (body["ms"] as? NSNumber)?.doubleValue ?? 30
      let style: UIImpactFeedbackGenerator.FeedbackStyle = ms >= 100 ? .heavy : (ms >= 60 ? .medium : .light)
      let generator = UIImpactFeedbackGenerator(style: style)
      generator.impactOccurred()
    default:
      break
    }
  }

  private func openExternalUrl(_ urlString: String) {
    guard let url = URL(string: urlString),
          let scheme = url.scheme?.lowercased(),
          scheme == "https" || scheme == "http" else { return }
    DispatchQueue.main.async {
      UIApplication.shared.open(url)
    }
  }

  private func shareText(_ text: String) {
    DispatchQueue.main.async {
      let vc = UIActivityViewController(activityItems: [text], applicationActivities: nil)
      if let pop = vc.popoverPresentationController {
        pop.sourceView = self.view
        pop.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 0, height: 0)
        pop.permittedArrowDirections = []
      }
      self.present(vc, animated: true)
    }
  }

  private func notifyAds(_ json: String) {
    let quoted = Self.quote(json)
    let js = "window.__okAdStatus=\(quoted);window.okNative&&window.okNative(\"ads\",\(quoted))"
    DispatchQueue.main.async {
      self.webView?.evaluateJavaScript(js, completionHandler: nil)
    }
  }

  private func notifyAuth(_ payload: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let json = String(data: data, encoding: .utf8) else { return }
    let js = "window.okNative&&window.okNative(\"auth\",\(Self.quote(json)))"
    DispatchQueue.main.async {
      self.webView.evaluateJavaScript(js, completionHandler: nil)
    }
  }

  private static func quote(_ s: String) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: s, options: .fragmentsAllowed),
          let quoted = String(data: data, encoding: .utf8) else { return "\"\"" }
    return quoted
  }

  private static func resolveGoogleClientID() -> String {
    if let plistURL = Bundle.main.url(forResource: "GoogleService-Info", withExtension: "plist"),
       let dict = NSDictionary(contentsOf: plistURL),
       let id = dict["CLIENT_ID"] as? String,
       !id.isEmpty {
      return id
    }
    return (Bundle.main.object(forInfoDictionaryKey: "GIDClientID") as? String) ?? ""
  }

  // MARK: - Google Sign-In
  private func googleSignIn() {
    let clientID = Self.resolveGoogleClientID()
    guard !clientID.isEmpty else {
      notifyAuth(["provider": "google", "error": "iOS Google ayarı eksik"])
      return
    }
    GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: clientID)
    GIDSignIn.sharedInstance.signIn(withPresenting: self) { [weak self] result, error in
      guard let self = self else { return }
      if let error = error {
        let canceled = (error as NSError).code == GIDSignInError.Code.canceled.rawValue
        self.notifyAuth(["provider": "google", "error": canceled ? "cancel" : error.localizedDescription])
        return
      }
      guard let idToken = result?.user.idToken?.tokenString else {
        self.notifyAuth(["provider": "google", "error": "Google yanıtı okunamadı"])
        return
      }
      self.notifyAuth(["provider": "google", "idToken": idToken])
    }
  }

  // MARK: - Sign in with Apple
  private func appleSignIn() {
    let rawNonce = Self.randomNonce()
    appleRawNonce = rawNonce
    let hashedNonce = SHA256.hash(data: Data(rawNonce.utf8))
      .map { String(format: "%02x", $0) }
      .joined()

    let request = ASAuthorizationAppleIDProvider().createRequest()
    request.requestedScopes = [.fullName, .email]
    request.nonce = hashedNonce

    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = self
    controller.presentationContextProvider = self
    controller.performRequests()
  }

  private static func randomNonce(length: Int = 32) -> String {
    let charset = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVXYZabcdefghijklmnopqrstuvwxyz-._")
    var result = ""
    while result.count < length {
      var bytes = [UInt8](repeating: 0, count: 16)
      let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
      if status != errSecSuccess {
        bytes = (0..<16).map { _ in UInt8.random(in: 0...255) }
      }
      for byte in bytes where result.count < length && Int(byte) < charset.count {
        result.append(charset[Int(byte)])
      }
    }
    return result
  }
}

extension GameViewController: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    return view.window ?? UIWindow()
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
          let tokenData = credential.identityToken,
          let idToken = String(data: tokenData, encoding: .utf8),
          let rawNonce = appleRawNonce else {
      notifyAuth(["provider": "apple", "error": "Apple yanıtı okunamadı"])
      return
    }
    notifyAuth([
      "provider": "apple",
      "idToken": idToken,
      "rawNonce": rawNonce
    ])
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithError error: Error
  ) {
    let canceled = (error as? ASAuthorizationError)?.code == .canceled
    notifyAuth(["provider": "apple", "error": canceled ? "cancel" : error.localizedDescription])
  }
}

extension GameViewController: UIGestureRecognizerDelegate {
  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    return gestureRecognizer is UIScreenEdgePanGestureRecognizer
  }
}

extension GameViewController: WKNavigationDelegate {
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if url.scheme == Self.scheme || url.scheme == "about" || url.scheme == "blob" || url.scheme == "data" {
      decisionHandler(.allow)
      return
    }
    if navigationAction.targetFrame?.isMainFrame ?? true {
      UIApplication.shared.open(url)
      decisionHandler(.cancel)
    } else {
      decisionHandler(.allow)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if let status = adManager?.getStatusJson() {
      notifyAds(status)
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.reload()
  }
}

extension GameViewController: WKUIDelegate {
  @available(iOS 15.0, *)
  func webView(
    _ webView: WKWebView,
    requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    decisionHandler(.grant)
  }
}

private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
  weak var target: GameViewController?

  init(_ target: GameViewController) {
    self.target = target
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    if let body = message.body as? [String: Any] {
      target?.handleMessage(body)
    }
  }
}

// Serves the bundled public/ folder from "oyunkutusu://app/..."
private final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
  let root: URL

  init(root: URL) {
    self.root = root.standardizedFileURL
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url else {
      urlSchemeTask.didFailWithError(URLError(.badURL))
      return
    }
    var path = url.path
    if path.isEmpty || path == "/" {
      path = "/index.html"
    }
    let fileURL = root.appendingPathComponent(String(path.dropFirst())).standardizedFileURL
    guard fileURL.path.hasPrefix(root.path), let data = try? Data(contentsOf: fileURL) else {
      let response = HTTPURLResponse(
        url: url,
        statusCode: 404,
        httpVersion: "HTTP/1.1",
        headerFields: ["Content-Type": "text/plain"]
      )!
      urlSchemeTask.didReceive(response)
      urlSchemeTask.didReceive(Data())
      urlSchemeTask.didFinish()
      return
    }
    let headers = [
      "Content-Type": Self.mimeType(for: fileURL.pathExtension),
      "Content-Length": String(data.count),
      "Cache-Control": "no-cache"
    ]
    let response = HTTPURLResponse(
      url: url,
      statusCode: 200,
      httpVersion: "HTTP/1.1",
      headerFields: headers
    )!
    urlSchemeTask.didReceive(response)
    urlSchemeTask.didReceive(data)
    urlSchemeTask.didFinish()
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}

  private static func mimeType(for ext: String) -> String {
    switch ext.lowercased() {
    case "html", "htm": return "text/html; charset=utf-8"
    case "js", "mjs": return "text/javascript; charset=utf-8"
    case "css": return "text/css; charset=utf-8"
    case "json", "webmanifest": return "application/json"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "svg": return "image/svg+xml"
    case "mp3": return "audio/mpeg"
    case "wav": return "audio/wav"
    case "txt": return "text/plain; charset=utf-8"
    default: return "application/octet-stream"
    }
  }
}
