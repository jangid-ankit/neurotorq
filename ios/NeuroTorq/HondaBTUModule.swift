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

  @objc func requestPhoneMode() {
    DispatchQueue.main.async { HondaBTUManager.shared.requestPhoneMode() }
  }

  @objc func testVoice() {
    DispatchQueue.main.async { HondaBTUManager.shared.requestVoice() }
  }

  @objc func startRideVoice() {
    DispatchQueue.main.async {
      self.sendEvent(withName: "hondaVoice", body: ["ride": true])
    }
  }

  @objc func setRideActive(_ active: Bool) {
    // Registration defaults are process-local. Never restore a live mic on launch.
    UserDefaults.standard.register(defaults: ["NeuroTorq.RideMicActive": active])
  }
}
