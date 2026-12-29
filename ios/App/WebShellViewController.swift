import UIKit
import WebKit

final class WebShellViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
  private var webView: WKWebView!
  private var proxyServer: LocalProxyServer?
  private var bootErrorLabel: UILabel?
  private var isFullscreen = false
  private let configureWebView: (WKWebViewConfiguration) -> Void

  init(configureWebView: @escaping (WKWebViewConfiguration) -> Void = { _ in }) {
    self.configureWebView = configureWebView
    super.init(nibName: nil, bundle: nil)
  }

  required init?(coder: NSCoder) {
    self.configureWebView = { _ in }
    super.init(coder: coder)
  }

  /// 设备名：统一「端-品牌 型号」。苹果不开放营销名，用机型代号映射常见 iPhone/iPad，
  /// 认不出来的退成「iOS-iPhone 系统26」，不显示乱码代号。
  private static func deviceLabel() -> String {
    var info = utsname()
    uname(&info)
    let machine = withUnsafePointer(to: &info.machine) { ptr -> String in
      ptr.withMemoryRebound(to: CChar.self, capacity: 64) { String(cString: $0) }
    }
    let names: [String: String] = [
      "iPhone10,3": "iPhone X", "iPhone10,6": "iPhone X",
      "iPhone11,2": "iPhone XS", "iPhone11,4": "iPhone XS Max", "iPhone11,6": "iPhone XS Max", "iPhone11,8": "iPhone XR",
      "iPhone12,1": "iPhone 11", "iPhone12,3": "iPhone 11 Pro", "iPhone12,5": "iPhone 11 Pro Max",
      "iPhone13,1": "iPhone 12 mini", "iPhone13,2": "iPhone 12", "iPhone13,3": "iPhone 12 Pro", "iPhone13,4": "iPhone 12 Pro Max",
      "iPhone14,2": "iPhone 13 Pro", "iPhone14,3": "iPhone 13 Pro Max", "iPhone14,4": "iPhone 13 mini", "iPhone14,5": "iPhone 13",
      "iPhone15,2": "iPhone 14 Pro", "iPhone15,3": "iPhone 14 Pro Max", "iPhone15,4": "iPhone 14", "iPhone15,5": "iPhone 14 Plus",
      "iPhone16,1": "iPhone 15 Pro", "iPhone16,2": "iPhone 15 Pro Max",
      "iPhone17,1": "iPhone 16 Pro", "iPhone17,2": "iPhone 16 Pro Max", "iPhone17,3": "iPhone 16",
      "iPhone17,4": "iPhone 16 Plus", "iPhone17,5": "iPhone 16e",
      "iPhone18,1": "iPhone 17 Pro", "iPhone18,2": "iPhone 17 Pro Max", "iPhone18,3": "iPhone 17",
      "iPhone18,4": "iPhone Air",
      "iPad13,8": "iPad Pro 12.9", "iPad13,9": "iPad Pro 12.9", "iPad13,10": "iPad Pro 12.9", "iPad13,11": "iPad Pro 12.9",
    ]
    if let name = names[machine] { return "iOS-\(name)" }
    let system = UIDevice.current.systemVersion.split(separator: ".").first.map(String.init) ?? ""
    let family = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
    return "iOS-\(family) 系统\(system)"
  }

  static var browsingOrientations: UIInterfaceOrientationMask {
    UIDevice.current.userInterfaceIdiom == .pad ? .all : .portrait
  }

  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    isFullscreen ? .landscape : Self.browsingOrientations
  }

  override var preferredStatusBarStyle: UIStatusBarStyle {
    .lightContent
  }

  override var prefersStatusBarHidden: Bool {
    isFullscreen
  }

  override var prefersHomeIndicatorAutoHidden: Bool {
    isFullscreen
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(red: 11.0 / 255.0, green: 11.0 / 255.0, blue: 12.0 / 255.0, alpha: 1.0)
    startServerAndLoadWebView()
  }

  private func startServerAndLoadWebView() {
    let webRoot = Bundle.main.url(forResource: "WebBundle", withExtension: nil)
      ?? Bundle.main.bundleURL.appendingPathComponent("WebBundle")
    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let storageRoot = appSupport.appendingPathComponent("panda-storage", isDirectory: true)
    let platform = UIDevice.current.userInterfaceIdiom == .pad ? "ipados" : "ios"
    let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "1.2.3"

    let server = LocalProxyServer(
      webRoot: webRoot,
      storageRoot: storageRoot,
      platformName: platform,
      appVersion: version
    )
    server.onNativeAction = { [weak self] event in
      self?.handleNativeAction(event)
    }

    do {
      _ = try server.start()
    } catch {
      showBootError()
      return
    }
    self.proxyServer = server

    let config = WKWebViewConfiguration()
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.allowsPictureInPictureMediaPlayback = true
    config.allowsAirPlayForMediaPlayback = true
    configureWebView(config)

    let bootstrapPayload: [String: Any] = [
      "token": server.sessionSecret,
      "platform": platform,
      "version": version,
      "arch": "arm64",
      "origin": server.origin,
      "deviceModel": Self.deviceLabel(),
    ]
    if let jsonData = try? JSONSerialization.data(withJSONObject: bootstrapPayload),
       let jsonText = String(data: jsonData, encoding: .utf8)
    {
      let script = WKUserScript(
        source: "window.__PANDA_NATIVE__ = \(jsonText);",
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
      )
      config.userContentController.addUserScript(script)
    }

    let wv = WKWebView(frame: view.bounds, configuration: config)
    wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    wv.isOpaque = false
    wv.backgroundColor = view.backgroundColor
    wv.scrollView.backgroundColor = view.backgroundColor
    wv.scrollView.contentInsetAdjustmentBehavior = .never
    wv.scrollView.bounces = false
    wv.allowsBackForwardNavigationGestures = false
    wv.navigationDelegate = self
    wv.uiDelegate = self
    view.addSubview(wv)
    self.webView = wv

    if let url = URL(string: "\(server.origin)/index.html") {
      wv.load(URLRequest(url: url))
    }
  }

  private func handleNativeAction(_ event: NativeActionEvent) {
    switch event.name {
    case "fullscreen":
      setFullscreen((event.payload["enabled"] as? Bool) ?? false)

    case "fullscreen-orientation":
      // 网页进全屏后会再补一次这个 action：Android 靠它把 Activity 转横屏，
      // iOS 上等价于「全屏态下确保横屏」，没进全屏就忽略，免得页面滚动时乱转。
      forceLandscape()

    case "open-url":
      if let raw = event.payload["url"] as? String,
         let url = URL(string: raw),
         let scheme = url.scheme?.lowercased(),
         scheme == "https" || scheme == "http"
      {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
      }

    default:
      break
    }
  }

  func setFullscreen(_ enabled: Bool) {
    guard isFullscreen != enabled else { return }
    isFullscreen = enabled
    // 与安卓全屏时的 FLAG_KEEP_SCREEN_ON 对齐：播全屏时不让屏幕自动息屏。
    UIApplication.shared.isIdleTimerDisabled = enabled
    guard let scene = viewIfLoaded?.window?.windowScene else { return }

    UIView.animate(withDuration: 0.2) {
      self.setNeedsStatusBarAppearanceUpdate()
    }
    setNeedsUpdateOfHomeIndicatorAutoHidden()

    let target: UIInterfaceOrientation?
    if enabled && !scene.interfaceOrientation.isLandscape {
      target = .landscapeRight
    } else if !enabled && Self.browsingOrientations == .portrait && scene.interfaceOrientation != .portrait {
      target = .portrait
    } else {
      target = nil
    }

    if #available(iOS 16.0, *) {
      setNeedsUpdateOfSupportedInterfaceOrientations()
      if let target {
        let mask: UIInterfaceOrientationMask = target == .landscapeRight ? .landscapeRight : .portrait
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: mask)) { error in
          NSLog("星幕 orientation request failed: %@", error.localizedDescription)
        }
      }
    } else {
      if let target {
        // UIKit pairs interface landscape values with the opposite device-orientation values.
        UIDevice.current.setValue(target.rawValue, forKey: "orientation")
      }
      UIViewController.attemptRotationToDeviceOrientation()
    }
  }

  private func forceLandscape() {
    guard isFullscreen, let scene = viewIfLoaded?.window?.windowScene else { return }
    if scene.interfaceOrientation.isLandscape { return }
    if #available(iOS 16.0, *) {
      setNeedsUpdateOfSupportedInterfaceOrientations()
      scene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscapeRight)) { error in
        NSLog("Xingmu orientation request failed: %@", error.localizedDescription)
      }
    } else {
      UIDevice.current.setValue(UIInterfaceOrientation.landscapeRight.rawValue, forKey: "orientation")
      UIViewController.attemptRotationToDeviceOrientation()
    }
  }

  private func showBootError(_ message: String = "星幕 启动失败") {
    if let existing = bootErrorLabel {
      existing.text = message
      view.bringSubviewToFront(existing)
      return
    }
    let label = UILabel()
    label.translatesAutoresizingMaskIntoConstraints = false
    label.textColor = UIColor(red: 246.0 / 255.0, green: 247.0 / 255.0, blue: 250.0 / 255.0, alpha: 1.0)
    label.font = .systemFont(ofSize: 15)
    label.numberOfLines = 0
    label.textAlignment = .center
    label.text = message
    view.addSubview(label)
    bootErrorLabel = label
    NSLayoutConstraint.activate([
      label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
      label.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
    ])
  }

  // MARK: - WKNavigationDelegate

  func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
               completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
    let space = challenge.protectionSpace
    let internalPort = proxyServer?.publicProxyPort ?? 0
    if space.isProxy(), internalPort != 0,
       ["127.0.0.1", "localhost"].contains(space.host.lowercased()),
       space.port == Int(internalPort) {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.performDefaultHandling, nil)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { showBootError() }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { showBootError() }
  }

  /// 网页进程被 iOS 回收（内存压力/后台）时，直接重载当前地址自己恢复：
  /// 地址里带着 #/play/… 或 #/detail/…，重载后仍回到同一页，播放进度由历史记录续上。
  /// 只在 2 秒内重复被杀时退回提示，避免死循环。
  private var lastRecoveryAt = Date.distantPast
  private var recoveryWindowStart = Date.distantPast
  private var recoveryCount = 0
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    let now = Date()
    // 只在「稳定跑了一段时间又被回收」时才自动恢复一次。
    // 老实现每 2 秒就允许再恢复，网页进程一旦被连续回收，App 就会无限重开启动页。
    if now.timeIntervalSince(recoveryWindowStart) > 300 {
      recoveryWindowStart = now
      recoveryCount = 0
    }
    if now.timeIntervalSince(lastRecoveryAt) < 20 || recoveryCount >= 2 {
      NSLog("星幕 WebContent 连续被回收（%ld 次），停止自动恢复", recoveryCount)
      showBootError("请重新打开 星幕")
      return
    }
    recoveryCount += 1
    lastRecoveryAt = now
    if let url = webView.url ?? proxyServer.flatMap({ URL(string: "\($0.origin)/index.html") }) {
      NSLog("星幕 WebContent 被回收，自动恢复（第 %ld 次）：%@", recoveryCount, url.absoluteString)
      webView.load(URLRequest(url: url))
    } else {
      showBootError("请重新打开 星幕")
    }
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.allow)
      return
    }
    if url.host == "127.0.0.1" || url.host == "localhost" || url.scheme == "about" || url.scheme == "blob" {
      decisionHandler(.allow)
      return
    }
    if navigationAction.navigationType == .linkActivated,
       let scheme = url.scheme?.lowercased(),
       scheme == "http" || scheme == "https"
    {
      UIApplication.shared.open(url, options: [:], completionHandler: nil)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url,
       let scheme = url.scheme?.lowercased(),
       scheme == "http" || scheme == "https"
    {
      UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }
    return nil
  }
}
