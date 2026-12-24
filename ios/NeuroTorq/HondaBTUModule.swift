import React

@objc(HondaBTUModule)
final class HondaBTUModule: RCTEventEmitter {
  override static func requiresMainQueueSetup() -> Bool { true }
  override func supportedEvents() -> [String]! { ["hondaState", "hondaVoice"] }

  override func startObserving() {
    DispatchQueue.main.async { HondaBTUManager.shared.bridge = self }
  }

  override func stopObserving() {
    DispatchQueue.main.async {
      if HondaBTUManager.shared.bridge === self { HondaBTUManager.shared.bridge = nil }
    }
  }

  @objc func refresh() {
    DispatchQueue.main.async {
      self.sendEvent(withName: "hondaState", body: HondaBTUManager.shared.snapshot)
    }
  }

  @objc func setEnabled(_ enabled: Bool) {
    DispatchQueue.main.async { HondaBTUManager.shared.setEnabled(enabled) }
  }

  @objc func setAllowTap(_ enabled: Bool) {
    DispatchQueue.main.async { HondaBTUManager.shared.setAllowTap(enabled) }
  }

  @objc func testVoice() {
    DispatchQueue.main.async { HondaBTUManager.shared.requestVoice() }
  }

  @objc func setThreshold(_ ms: NSNumber) {
    DispatchQueue.main.async { HondaBTUManager.shared.setThreshold(ms.intValue) }
  }
}
