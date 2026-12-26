
import UIKit
import Metal
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  static var orientationLock: UIInterfaceOrientationMask = .allButUpsideDown

  var window: UIWindow?

  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?
  var initialLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?

  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    configureGgmlMetal()
    HondaBTUManager.shared.restoreIfEnabled(launchOptions?[.bluetoothCentrals] as? [String])
    OBD2Manager.shared.restoreIfEnabled(launchOptions?[.bluetoothCentrals] as? [String])

    // Initialize React Native
    let delegate = ReactNativeDelegate()
    let factory = RCTReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory
    initialLaunchOptions = launchOptions

    // Window creation is now handled by SceneDelegate.
    return true
  }

  // MARK: - Scene Configuration

  func application(
    _ application: UIApplication,
    configurationForConnecting connectingSceneSession: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(
      name: "Default Configuration",
      sessionRole: connectingSceneSession.role
    )

    configuration.delegateClass = SceneDelegate.self
    return configuration
  }

  // MARK: - Orientation Support

  func application(
    _ application: UIApplication,
    supportedInterfaceOrientationsFor window: UIWindow?
  ) -> UIInterfaceOrientationMask {
    return AppDelegate.orientationLock
  }

  // MARK: - Metal Configuration

  private func configureGgmlMetal() {
    setenv("WSP_GGML_METAL_TENSOR_DISABLE", "1", 1)

    var iOS18OrLater = false

    if #available(iOS 18.0, *) {
      iOS18OrLater = true
    }

    let supportsApple6 = iOS18OrLater &&
      (MTLCreateSystemDefaultDevice()?.supportsFamily(.apple6) ?? false)

    if disablesGgmlMetal(
      iOS18OrLater: iOS18OrLater,
      supportsApple6: supportsApple6
    ) {
      setenv("GGML_METAL_DEVICES", "0", 1)
      setenv("WSP_GGML_METAL_DEVICES", "0", 1)
    }
  }

  // MARK: - Deep Linking Support

  func application(
    _ app: UIApplication,
    open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    return handleDeepLink(url)
  }

  func handleDeepLink(_ url: URL) -> Bool {
    if url.scheme == "neurotorq" {
      NotificationCenter.default.post(
        name: NSNotification.Name("RCTOpenURLNotification"),
        object: nil,
        userInfo: ["url": url]
      )
      return true
    }

    return false
  }

  func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    return false
  }
}

// MARK: - Scene Delegate

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let factory = appDelegate.reactNativeFactory
    else {
      return
    }

    let window = UIWindow(windowScene: windowScene)

    self.window = window
    appDelegate.window = window

    factory.startReactNative(
      withModuleName: "NeuroTorq",
      in: window,
      launchOptions: appDelegate.initialLaunchOptions
    )

    window.makeKeyAndVisible()
  }

  func scene(
    _ scene: UIScene,
    openURLContexts URLContexts: Set<UIOpenURLContext>
  ) {
    guard let appDelegate = UIApplication.shared.delegate as? AppDelegate
    else {
      return
    }

    for context in URLContexts {
      _ = appDelegate.handleDeepLink(context.url)
    }
  }
}

// MARK: - React Native Delegate

class ReactNativeDelegate: RCTDefaultReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(
      forBundleRoot: "index"
    )
#else
    Bundle.main.url(
      forResource: "main",
      withExtension: "jsbundle"
    )
#endif
  }
}
