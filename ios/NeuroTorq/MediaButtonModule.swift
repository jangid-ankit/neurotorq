import AVFoundation
import Foundation
import MediaPlayer
import React

/**
 * Listens for wired Apple EarPods (and headset) inline play/pause button
 * presses via MPRemoteCommandCenter and emits `onMediaButton` to JS.
 *
 * iOS requires an active AVAudioSession (without .mixWithOthers) and non-nil
 * MPNowPlayingInfoCenter metadata to route headset center-button presses.
 */
@objc(MediaButtonModule)
class MediaButtonModule: RCTEventEmitter {
  private var hasListeners = false
  private var isListening = false
  private var lastEventTime: TimeInterval = 0
  private var commandTargets: [(MPRemoteCommand, Any)] = []

  @objc
  override static func requiresMainQueueSetup() -> Bool {
    return true
  }

  override func supportedEvents() -> [String]! {
    return ["onMediaButton"]
  }

  override func startObserving() {
    hasListeners = true
  }

  override func stopObserving() {
    hasListeners = false
  }

  deinit {
    removeCommandTargets()
  }

  @objc
  func startListening(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      if self.isListening {
        resolve(true)
        return
      }
      do {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
          .playAndRecord,
          mode: .default,
          options: [.allowBluetooth, .defaultToSpeaker]
        )
        try session.setActive(true, options: [])

        MPNowPlayingInfoCenter.default().nowPlayingInfo = [
          MPMediaItemPropertyTitle: "NeuroTorq Voice Ready",
          MPMediaItemPropertyArtist: "Click EarPods button to record / stop",
          MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]

        let center = MPRemoteCommandCenter.shared()
        self.register(command: center.togglePlayPauseCommand, action: "toggle")
        self.register(command: center.playCommand, action: "play")
        self.register(command: center.pauseCommand, action: "pause")

        self.isListening = true
        resolve(true)
      } catch {
        reject("MEDIA_BUTTON_ERROR", error.localizedDescription, error)
      }
    }
  }

  @objc
  func stopListening(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    DispatchQueue.main.async {
      self.removeCommandTargets()
      MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
      self.isListening = false
      do {
        try AVAudioSession.sharedInstance().setActive(
          false,
          options: [.notifyOthersOnDeactivation]
        )
      } catch {
        // Non-fatal on deactivation.
      }
      resolve(true)
    }
  }

  private func register(command: MPRemoteCommand, action: String) {
    command.isEnabled = true
    let token = command.addTarget { [weak self] _ in
      guard let self = self else {
        return .commandFailed
      }
      let now = Date().timeIntervalSince1970
      // Debounce rapid duplicate callbacks from a single EarPods click.
      if now - self.lastEventTime < 0.4 {
        return .success
      }
      self.lastEventTime = now
      if self.hasListeners {
        self.sendEvent(withName: "onMediaButton", body: ["action": action])
      }
      return .success
    }
    commandTargets.append((command, token))
  }

  private func removeCommandTargets() {
    for (command, token) in commandTargets {
      command.removeTarget(token)
      command.isEnabled = false
    }
    commandTargets.removeAll()
  }
}