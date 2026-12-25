import AVFoundation
import Foundation
import UIKit

/// User-selectable voice audio session mode.
enum VoiceAudioMode: String, CaseIterable {
  case callKitHFP
  case directDocked
  case automatic

  /// Resolves the concrete pipeline ONCE at trigger time so the turn never
  /// switches mid-interaction if the screen locks or unlocks.
  static func resolve(
    mode: VoiceAudioMode,
    isAppActive: Bool
  ) -> ResolvedPipeline {
    switch mode {
    case .callKitHFP:
      return .callKitHFP
    case .directDocked:
      return .directDocked
    case .automatic:
      return isAppActive ? .directDocked : .callKitHFP
    }
  }
}

enum ResolvedPipeline: String {
  case callKitHFP
  case directDocked
}

enum VoiceSessionState: String {
  case idle
  case activating
  case listening
  case thinking
  case speaking
  case ending
}

/// Pure route snapshot for diagnostics without leaking raw audio or transcripts.
struct AudioRouteSnapshot {
  let inputs: [String]
  let outputs: [String]

  var dictionary: [String: Any] {
    ["inputs": inputs, "outputs": outputs]
  }

  static func current() -> AudioRouteSnapshot {
    let route = AVAudioSession.sharedInstance().currentRoute
    return AudioRouteSnapshot(
      inputs: route.inputs.map { $0.portType.rawValue },
      outputs: route.outputs.map { $0.portType.rawValue }
    )
  }
}

/// Native coordinator for on-demand Ride Voice audio sessions.
///
/// Guarantees:
/// - Single trigger resolution per turn (`idle` -> `activating` -> ... -> `idle`).
/// - Zero idle microphone drain (session activates only for a turn and tears down after).
/// - No mid-turn pipeline switching when the app locks or unlocks.
/// - Safe teardown on errors, interruptions, `providerDidReset`, or 5s activation timeout.
final class VoiceSessionCoordinator {
  static let shared = VoiceSessionCoordinator()
  static let ownsAudioDefaultsKey = "NeuroTorq.VoiceSessionOwnsAudio"
  static let rideMicActiveDefaultsKey = "NeuroTorq.RideMicActive"

  private(set) var state: VoiceSessionState = .idle
  private(set) var activePipeline: ResolvedPipeline?
  private(set) var configuredMode: VoiceAudioMode = .automatic
  private(set) var useA2DPForDockedTTS: Bool = true

  private let callKit = CallKitSessionController()
  private var interruptionObserver: NSObjectProtocol?
  private var routeChangeObserver: NSObjectProtocol?
  private var pendingActivation: ((Result<[String: Any], Error>) -> Void)?

  var onStateChange: (([String: Any]) -> Void)?
  var onInterruption: ((String) -> Void)?

  init() {
    callKit.onDidActivate = { [weak self] _ in
      self?.handleCallKitActivated()
    }
    callKit.onDidDeactivate = { [weak self] in
      self?.finishTeardown(reason: "callkit_deactivated")
    }
    callKit.onFailed = { [weak self] reason in
      self?.handleActivationFailure(reason: reason)
    }
    callKit.onDidReset = { [weak self] in
      self?.handleCallKitReset()
    }
    installObservers()
  }

  deinit {
    if let interruptionObserver {
      NotificationCenter.default.removeObserver(interruptionObserver)
    }
    if let routeChangeObserver {
      NotificationCenter.default.removeObserver(routeChangeObserver)
    }
  }

  var snapshot: [String: Any] {
    let route = AudioRouteSnapshot.current()
    return [
      "state": state.rawValue,
      "mode": configuredMode.rawValue,
      "pipeline": activePipeline?.rawValue ?? NSNull(),
      "useA2DPForDockedTTS": useA2DPForDockedTTS,
      "appActive": UIApplication.shared.applicationState == .active,
      "inputs": route.inputs,
      "outputs": route.outputs,
    ]
  }

  func setAudioMode(_ rawMode: String) {
    dispatchPrecondition(condition: .onQueue(.main))
    if let mode = VoiceAudioMode(rawValue: rawMode) {
      configuredMode = mode
      emitState(reason: "mode_changed")
    }
  }

  func setUseA2DPForDockedTTS(_ enabled: Bool) {
    dispatchPrecondition(condition: .onQueue(.main))
    useA2DPForDockedTTS = enabled
    emitState(reason: "a2dp_tts_changed")
  }

  /// Resolves the audio pipeline once for this turn and activates the session.
  /// Completes only when audio input is actually ready (`didActivate` for CallKit,
  /// or `setActive(true)` for Direct Docked).
  func beginTurn(
    modeRaw: String?,
    useA2DPForDockedTTS: Bool?,
    completion: @escaping (Result<[String: Any], Error>) -> Void
  ) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard state == .idle else {
      completion(.failure(Self.makeError(code: "SESSION_BUSY", message: "Voice session is already \(state.rawValue)")))
      return
    }

    if let modeRaw, let parsed = VoiceAudioMode(rawValue: modeRaw) {
      configuredMode = parsed
    }
    if let useA2DPForDockedTTS {
      self.useA2DPForDockedTTS = useA2DPForDockedTTS
    }

    let isAppActive = UIApplication.shared.applicationState == .active
    let resolved = VoiceAudioMode.resolve(mode: configuredMode, isAppActive: isAppActive)

    // Background guard: directDocked must not attempt recording while not active.
    if resolved == .directDocked && !isAppActive {
      emitState(reason: "blocked_direct_background")
      completion(
        .failure(
          Self.makeError(
            code: "DIRECT_BACKGROUND_BLOCKED",
            message: "Direct docked mode cannot start recording while the app is in the background."
          )
        )
      )
      return
    }

    activePipeline = resolved
    state = .activating
    setAudioOwnership(ownsAudio: true, holdSpeechSession: true)
    emitState(reason: "begin_\(resolved.rawValue)")

    switch resolved {
    case .callKitHFP:
      pendingActivation = completion
      callKit.start(handleName: "Neurotorq")
    case .directDocked:
      activateDirectForASR(completion: completion)
    }
  }

  /// Updates the coordinator phase without changing the resolved audio pipeline.
  func setPhase(_ rawPhase: String) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard let next = VoiceSessionState(rawValue: rawPhase), state != .idle else { return }
    state = next
    emitState(reason: "phase_\(next.rawValue)")
  }

  /// Switches a `directDocked` session from recording to A2DP playback for TTS.
  /// For `callKitHFP` (or when `useA2DPForDockedTTS` is false), holds HFP through TTS.
  func prepareForTTS(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    dispatchPrecondition(condition: .onQueue(.main))
    guard state != .idle, let pipeline = activePipeline else {
      completion(.success(snapshot))
      return
    }

    state = .speaking
    emitState(reason: "prepare_tts")

    guard pipeline == .directDocked, useA2DPForDockedTTS else {
      completion(.success(snapshot))
      return
    }

    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
      try session.setActive(true)
      // Brief settle window so A2DP profile handoff does not clip the first word.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
        completion(.success(self.snapshot))
      }
    } catch {
      emitState(reason: "a2dp_switch_failed")
      completion(.failure(Self.makeError(code: "TTS_SESSION_FAILED", message: error.localizedDescription)))
    }
  }

  /// Ends the active turn and tears down CallKit or deactivates AVAudioSession
  /// so background A2DP music resumes cleanly.
  func endTurn(reason: String = "done") {
    dispatchPrecondition(condition: .onQueue(.main))
    if state == .idle && !callKit.isActiveOrActivating {
      setAudioOwnership(ownsAudio: false, holdSpeechSession: false)
      return
    }

    let pending = pendingActivation
    pendingActivation = nil
    pending?(.failure(Self.makeError(code: "TURN_CANCELLED", message: "Voice turn cancelled (\(reason)).")))

    let pipeline = activePipeline
    state = .ending
    emitState(reason: "end_\(reason)")

    if pipeline == .callKitHFP || callKit.isActiveOrActivating {
      callKit.end()
    } else {
      deactivateDirectSession()
      finishTeardown(reason: reason)
    }
  }

  // MARK: - Private

  private func activateDirectForASR(completion: @escaping (Result<[String: Any], Error>) -> Void) {
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.allowBluetoothHFP, .defaultToSpeaker]
      )
      try session.setActive(true)
      state = .listening
      emitState(reason: "direct_activated")
      completion(.success(snapshot))
    } catch {
      handleActivationFailure(reason: "direct_activate_failed:\(error.localizedDescription)")
      completion(.failure(Self.makeError(code: "DIRECT_ACTIVATE_FAILED", message: error.localizedDescription)))
    }
  }

  private func deactivateDirectSession() {
    do {
      try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    } catch {
      // Non-fatal on deactivation.
    }
  }

  private func handleCallKitActivated() {
    state = .listening
    emitState(reason: "callkit_activated")
    let pending = pendingActivation
    pendingActivation = nil
    pending?(.success(snapshot))
  }

  private func handleActivationFailure(reason: String) {
    let pending = pendingActivation
    pendingActivation = nil
    setAudioOwnership(ownsAudio: false, holdSpeechSession: false)
    activePipeline = nil
    state = .idle
    emitState(reason: reason)
    pending?(.failure(Self.makeError(code: "ACTIVATION_FAILED", message: reason)))
  }

  private func handleCallKitReset() {
    let pending = pendingActivation
    pendingActivation = nil
    setAudioOwnership(ownsAudio: false, holdSpeechSession: false)
    activePipeline = nil
    state = .idle
    emitState(reason: "callkit_reset")
    pending?(.failure(Self.makeError(code: "CALLKIT_RESET", message: "CallKit provider reset.")))
    onInterruption?("callkit_reset")
  }

  private func finishTeardown(reason: String) {
    setAudioOwnership(ownsAudio: false, holdSpeechSession: false)
    activePipeline = nil
    state = .idle
    emitState(reason: reason)
  }

  private func setAudioOwnership(ownsAudio: Bool, holdSpeechSession: Bool) {
    // Registration defaults are process-local; never persist across launches.
    UserDefaults.standard.register(defaults: [
      Self.ownsAudioDefaultsKey: ownsAudio,
      Self.rideMicActiveDefaultsKey: holdSpeechSession,
    ])
  }

  private func emitState(reason: String) {
    var payload = snapshot
    payload["reason"] = reason
    onStateChange?(payload)
  }

  private func installObservers() {
    interruptionObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] note in
      guard let self, self.state != .idle, self.state != .activating else { return }
      guard
        let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        let type = AVAudioSession.InterruptionType(rawValue: raw)
      else {
        return
      }
      if type == .began {
        self.onInterruption?("audio_interruption_began")
        self.endTurn(reason: "interruption")
      }
    }

    routeChangeObserver = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: .main
    ) { [weak self] _ in
      guard let self, self.state != .idle, self.state != .activating else { return }
      self.emitState(reason: "route_changed")
    }
  }

  private static func makeError(code: String, message: String) -> NSError {
    NSError(domain: "com.neurotorq.VoiceSession", code: 1, userInfo: [
      NSLocalizedDescriptionKey: message,
      "code": code,
    ])
  }
}
