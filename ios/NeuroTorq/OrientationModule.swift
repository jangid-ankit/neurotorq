import React
import UIKit

@objc(OrientationModule)
final class OrientationModule: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { true }

  @objc func lockLandscape() {
    DispatchQueue.main.async {
      Self.apply(lock: .landscape, request: .landscape)
    }
  }

  @objc func unlockAndPortrait() {
    DispatchQueue.main.async {
      Self.apply(lock: .allButUpsideDown, request: .portrait)
    }
  }

  private static func apply(
    lock: UIInterfaceOrientationMask,
    request: UIInterfaceOrientationMask
  ) {
    AppDelegate.orientationLock = lock

    let activeScene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
      ?? UIApplication.shared.connectedScenes
        .compactMap { $0 as? UIWindowScene }
        .first

    guard let scene = activeScene else { return }

    if #available(iOS 16.0, *) {
      for window in scene.windows {
        window.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
      }
      scene.requestGeometryUpdate(.iOS(interfaceOrientations: request)) { _ in }
    } else {
      let target: UIInterfaceOrientation = request.contains(.landscape)
        ? .landscapeRight
        : .portrait
      UIDevice.current.setValue(target.rawValue, forKey: "orientation")
      UIViewController.attemptRotationToDeviceOrientation()
    }
  }
}
