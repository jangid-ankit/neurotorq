import React

@objc(VoiceSessionModule)
final class VoiceSessionModule: RCTEventEmitter {
  private var hasListeners = false

  override static func requiresMainQueueSetup() -> Bool { true }

  override func supportedEvents() -> [String]! {
    ["voiceSessionState", "voiceSessionInterruption"]
  }

  override func startObserving() {
    hasListeners = true
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.onStateChange = { [weak self] payload in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: "voiceSessionState", body: payload)
      }
      VoiceSessionCoordinator.shared.onInterruption = { [weak self] reason in
        guard let self, self.hasListeners else { return }
        self.sendEvent(withName: "voiceSessionInterruption", body: ["reason": reason])
      }
    }
  }

  override func stopObserving() {
    hasListeners = false
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.onStateChange = nil
      VoiceSessionCoordinator.shared.onInterruption = nil
    }
  }

  @objc func getSnapshot(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      resolve(VoiceSessionCoordinator.shared.snapshot)
    }
  }

  @objc func setAudioMode(_ mode: String) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.setAudioMode(mode)
    }
  }

  @objc func setUseA2DPForDockedTTS(_ enabled: Bool) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.setUseA2DPForDockedTTS(enabled)
    }
  }

  @objc func beginTurn(
    _ mode: String?,
    useA2DPForDockedTTS: Bool,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.beginTurn(
        modeRaw: mode,
        useA2DPForDockedTTS: useA2DPForDockedTTS
      ) { result in
        switch result {
        case .success(let payload):
          resolve(payload)
        case .failure(let error as NSError):
          let code = (error.userInfo["code"] as? String) ?? "VOICE_SESSION_ERROR"
          reject(code, error.localizedDescription, error)
        }
      }
    }
  }

  @objc func setPhase(_ phase: String) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.setPhase(phase)
    }
  }

  @objc func prepareForTTS(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.prepareForTTS { result in
        switch result {
        case .success(let payload):
          resolve(payload)
        case .failure(let error as NSError):
          let code = (error.userInfo["code"] as? String) ?? "VOICE_TTS_ERROR"
          reject(code, error.localizedDescription, error)
        }
      }
    }
  }

  @objc func endTurn(_ reason: String) {
    DispatchQueue.main.async {
      VoiceSessionCoordinator.shared.endTurn(reason: reason)
    }
  }
}
