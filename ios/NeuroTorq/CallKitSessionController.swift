import AVFoundation
import CallKit
import Foundation

/// Owns a local-only CallKit outgoing call used to activate and hold a
/// Bluetooth HFP audio session while the iPhone is locked or in a pocket.
///
/// Never calls `AVAudioSession.setActive(true)` directly — CallKit activates
/// the audio session and notifies `provider(_:didActivate:)`.
final class CallKitSessionController: NSObject, CXProviderDelegate {
  enum State: Equatable {
    case idle
    case activating(UUID)
    case active(UUID)
    case ending(UUID)
  }

  private let provider: CXProvider
  private let callController: CXCallController
  private(set) var state: State = .idle
  private var activationTimer: DispatchWorkItem?
  private let activationTimeout: TimeInterval = 5.0

  var onDidActivate: ((AVAudioSession) -> Void)?
  var onDidDeactivate: (() -> Void)?
  var onFailed: ((String) -> Void)?
  var onDidReset: (() -> Void)?

  override init() {
    let config = CXProviderConfiguration()
    config.supportsVideo = false
    config.maximumCallsPerCallGroup = 1
    config.maximumCallGroups = 1
    config.includesCallsInRecents = false
    config.supportedHandleTypes = [.generic]

    self.provider = CXProvider(configuration: config)
    self.callController = CXCallController()
    super.init()
    self.provider.setDelegate(self, queue: DispatchQueue.main)
  }

  deinit {
    activationTimer?.cancel()
    provider.invalidate()
  }

  var isActiveOrActivating: Bool {
    switch state {
    case .idle:
      return false
    case .activating, .active, .ending:
      return true
    }
  }

  func start(handleName: String = "Neurotorq") {
    dispatchPrecondition(condition: .onQueue(.main))
    guard state == .idle else {
      onFailed?("callkit_already_active")
      return
    }

    let uuid = UUID()
    state = .activating(uuid)

    // Configure audio session BEFORE CallKit activates it.
    // Do NOT call setActive(true) manually; CallKit owns activation.
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetoothHFP])
    } catch {
      state = .idle
      onFailed?("audio_config_failed:\(error.localizedDescription)")
      return
    }

    let handle = CXHandle(type: .generic, value: handleName)
    let startAction = CXStartCallAction(call: uuid, handle: handle)
    startAction.isVideo = false
    let transaction = CXTransaction(action: startAction)

    startActivationWatchdog(for: uuid)

    callController.request(transaction) { [weak self] error in
      DispatchQueue.main.async {
        guard let self else { return }
        if let error {
          guard self.matches(uuid) else { return }
          self.cancelActivationWatchdog()
          self.state = .idle
          self.onFailed?("callkit_start_failed:\(error.localizedDescription)")
        }
      }
    }
  }

  func end() {
    dispatchPrecondition(condition: .onQueue(.main))
    cancelActivationWatchdog()

    let uuid: UUID
    switch state {
    case .idle:
      return
    case .activating(let id), .active(let id):
      uuid = id
      state = .ending(id)
    case .ending:
      return
    }

    let endAction = CXEndCallAction(call: uuid)
    let transaction = CXTransaction(action: endAction)
    callController.request(transaction) { [weak self] error in
      DispatchQueue.main.async {
        guard let self else { return }
        if error != nil {
          // Ensure we never stay stuck even if CXEndCallAction fails.
          self.provider.reportCall(with: uuid, endedAt: Date(), reason: .failed)
          if self.matches(uuid) {
            self.state = .idle
            self.onDidDeactivate?()
          }
        }
      }
    }
  }

  func forceReset() {
    dispatchPrecondition(condition: .onQueue(.main))
    cancelActivationWatchdog()
    if case .activating(let id) = state {
      provider.reportCall(with: id, endedAt: Date(), reason: .failed)
    } else if case .active(let id) = state {
      provider.reportCall(with: id, endedAt: Date(), reason: .failed)
    }
    state = .idle
  }

  private func matches(_ uuid: UUID) -> Bool {
    switch state {
    case .activating(let id), .active(let id), .ending(let id):
      return id == uuid
    case .idle:
      return false
    }
  }

  private func startActivationWatchdog(for uuid: UUID) {
    cancelActivationWatchdog()
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.state == .activating(uuid) else { return }
      self.provider.reportCall(with: uuid, endedAt: Date(), reason: .failed)
      self.end()
      self.state = .idle
      self.onFailed?("callkit_activation_timeout")
    }
    activationTimer = work
    DispatchQueue.main.asyncAfter(deadline: .now() + activationTimeout, execute: work)
  }

  private func cancelActivationWatchdog() {
    activationTimer?.cancel()
    activationTimer = nil
  }

  // MARK: - CXProviderDelegate

  func providerDidReset(_ provider: CXProvider) {
    DispatchQueue.main.async {
      self.cancelActivationWatchdog()
      self.state = .idle
      self.onDidReset?()
    }
  }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    DispatchQueue.main.async {
      let now = Date()
      provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: now)
      provider.reportOutgoingCall(with: action.callUUID, connectedAt: now)
      action.fulfill()
    }
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    DispatchQueue.main.async {
      self.cancelActivationWatchdog()
      self.state = .idle
      action.fulfill()
      self.onDidDeactivate?()
    }
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    DispatchQueue.main.async {
      self.cancelActivationWatchdog()
      guard case .activating(let uuid) = self.state else {
        // Call was cancelled while activating — end immediately so we never leak HFP.
        self.end()
        return
      }
      self.state = .active(uuid)
      self.onDidActivate?(audioSession)
    }
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    DispatchQueue.main.async {
      self.cancelActivationWatchdog()
      if self.state != .idle {
        self.state = .idle
        self.onDidDeactivate?()
      }
    }
  }
}
