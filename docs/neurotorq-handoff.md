# Neurotorq iOS Handoff Prompt

> Read the [current architecture and field handoff](neurotorq-architecture.md) first. The original brief below preserves the design proposals and earlier field results.

Continue development of Neurotorq, my on-device motorcycle assistant, in the existing repository. Treat this as the starting brief for a new session. Field results below are from my Honda CB350RS and iPhone on 24 December 2026. Read the current code and check the branch before editing.

**Execution order:**
1. **Priority 1 — Reliable End-of-Speech & CPU Reload:** Fix automatic speech completion on the existing working capture path first so a full locked-pocket turn works hands-free.
2. **Priority 2 — On-Demand Voice Capture & Audio Session Architecture:** Replace the always-on background mic with an explicit 3-mode audio architecture (`callKitHFP`, `directDocked`, `automatic`) for zero idle mic drain.
3. **Priority 3 — Simplify Rider UI:** Keep UI redesign separate and tackle it last, after proposals.

---

## Latest Field Test (24 Dec 2026)

- Unloaded the GPU model and loaded it on CPU manually. Started Ride Voice in the foreground (orange mic indicator visible), locked the iPhone, pocketed it, tapped **ENT** on the bike, and spoke through EarPods. Audio capture worked. Verify why automatic CPU reload required manual intervention.
- **Blocker — stuck on Listening:** When I stop speaking, the app stays on Listening until I wake the screen and manually tap the cloud in the voice UI, after which it advances to thinking and speaks the reply. This predates the Honda BTU integration and also happens in ordinary voice mode—do not assume it is caused by Bluetooth, road noise, or screen lock.
- A complete hands-free turn and back-to-back locked turns have not yet been demonstrated. Manual cloud submission succeeding is a key clue. No fix was attempted in the prior session.

---

## Priority 1 — Make Speech Completion Reliable

Reproduce and diagnose the shared voice path before changing thresholds. Preserve working foreground voice, background capture, local inference, spoken replies, and the existing microphone privacy boundary.

1. **Trace the shared path:** Follow `src/hooks/useVoiceMode.ts` through `openMic`, the PCM callback, `tapCloud`, `endUtterance`, and return to listening. Compare automatic submission (`endpointer.push(...)` returning `endpoint`) against manual cloud (`endpointer.tap()`, which commits once speech is detected).
2. **Inspect VAD & endpointer:** Review `src/services/voice/endpointer.ts`, `src/services/voice/constants.ts`, `src/services/asr/constants.ts`, and `src/services/asr/energyVad.ts`. Current input: 16 kHz mono signed 16-bit PCM, nominally 1,600 bytes (50 ms/chunk), fixed RMS floor `0.01`, `300 ms` minimum voiced audio, `600 ms` trailing silence, `25 s` nominal segment cap. Ride Voice's `8 s` deadline only applies while waiting for speech to start and does not close a voiced utterance.
3. **Instrument with `src/utils/voiceTrace.ts`:** Compare callback cadence, actual chunk sizes, audio duration vs. wall time, energy distribution during speech/pauses, accumulated silence, resets, mic route, app state, and turn-end reason. Aggregate metrics (avoid flooding logs; never log raw audio or transcripts). Check whether background noise keeps resetting silence, quiet frames stop arriving, the detector resets, processing stalls downstream, and why the 25s cap did not trigger.
4. **Apply the smallest evidence-backed fix:** Handle noisy environments and natural mid-sentence pauses without duplicate submissions, clipping, sending silence, or transcribing standby audio. Keep the cloud button as a manual fallback. Do **not** require a second ENT tap to end normal speech.
5. **Verify automatic CPU preparation:** Check why CPU reload needed manual intervention (`src/store/ModelStore.ts`, `src/services/asr/engines/whisper/index.ts`, `src/services/voice/cascadeEngine.ts`, `src/store/VoiceModeStore.ts`, auto-release guards). Verify active context and effective settings after switching, while preserving saved GPU preferences and the active chat.

**Priority 1 Definition of Done:** With the bike parked, start Ride Voice once, wait for ENT ready, lock the phone, short-tap ENT, ask a question, stop speaking, and hear the spoken answer without touching the screen. Repeat at least twice without reopening the app. Verify ordinary voice mode as well. Cover quiet/steady noise, short questions, mid-sentence pauses, no speech, delayed/missing chunks, max duration, waiting during playback, interruptions, mute, disconnect, and cleanup. Add deterministic tests; report real-device evidence separately from simulated results.

---

## Priority 2 — On-Demand Voice Capture & Audio Session Architecture

Once Priority 1 is verified, evolve Ride Voice away from keeping the microphone open continuously while idle (battery drain) to an on-demand capture architecture with explicit user mode selection.

### Core Rules
- **Single Trigger Entry Point:** All short-tap `ENT` BLE events route through a unified `VoiceSessionCoordinator` spanning the Swift native layer (`ios/NeuroTorq/`) and JS/MobX voice controller (`src/hooks/useVoiceMode.ts`, `src/store/VoiceModeStore.ts`).
- **No Mid-Turn Switching:** Resolve the audio pipeline **once** when `ENT` is tapped and lock it for the entire turn (ASR → Local LLM → TTS). Never switch between CallKit and Direct sessions if the phone locks or unlocks mid-interaction.
- **Zero Idle Mic Drain:** Do not keep the mic open between turns. Activate the audio session on `ENT` tap and tear it down immediately after TTS completes, errors, or cancels. BLE state restoration must never silently arm the mic or start a CallKit call.
- **Bluetooth Constraint:** A2DP is output-only. Recording from a Bluetooth earbud/helmet mic always requires HFP (or iOS 26+ `.bluetoothHighQualityRecording` with HFP fallback). Never force `.allowBluetoothA2DP` during recording or iOS will fall back to the iPhone's built-in mic.

### Explicit User Setting (`VoiceAudioMode`)
Persist in `VoiceModeStore` (MobX + existing persistence) and expose a 3-way selector in Settings / Rider UI:
- `callKitHFP`: Always use CallKit + HFP (works locked in pocket or unlocked).
- `directDocked`: Always use Direct `AVAudioSession` (foreground/mounted; A2DP-friendly TTS).
- `automatic`: Resolve at `ENT` tap time—if `UIApplication.shared.applicationState == .active` use `directDocked`, otherwise use `callKitHFP`.

### Pipeline Specifications

#### A. `callKitHFP` Pipeline (Pocket / Locked-Safe)
Used when mode is `callKitHFP`, or `automatic` when app is not `.active`.
1. **Native `CallKitSessionController.swift`:** Configure `CXProvider` (`supportsVideo = false`, `maximumCallsPerCallGroup = 1`, `maximumCallGroups = 1`, `includesCallsInRecents = false`, `supportedHandleTypes = [.generic]`).
2. **Start on Short `ENT` Tap:** Request `CXStartCallAction` via `CXCallController` with a new `UUID` and generic handle (`"Neurotorq"`). Immediately report `reportOutgoingCall(with:startedConnectingAt:)` and `reportOutgoingCall(with:connectedAt:)`.
3. **Configure `AVAudioSession` Before Activation:** Category `.playAndRecord`, mode `.voiceChat`, options `[.allowBluetooth]` (or `.allowBluetoothHFP` per SDK). Do **not** call `setActive(true)` manually—let CallKit activate it.
4. **Gate ASR on `didActivate`:** Start PCM capture / ASR **only** inside `provider(_:didActivate audioSession:)`, then play a short listening chime.
5. **Hold HFP Through Full Turn:** Keep the CallKit call active across ASR → CPU Local LLM → TTS playback to keep the app awake in background and avoid a second BT profile switch.
6. **Teardown:** When TTS finishes (or on error/cancel/timeout), stop audio/TTS and request `CXEndCallAction`. iOS deactivates the session and automatically resumes A2DP music.

#### B. `directDocked` Pipeline (Mounted / Foreground)
Used when mode is `directDocked`, or `automatic` when app is `.active`.
1. **Screen Wake (Optional Ride Toggle):** Keep `UIApplication.shared.isIdleTimerDisabled = true` while riding in Docked mode.
2. **Background Guard:** If `directDocked` is explicitly selected and `ENT` fires while `applicationState != .active`, do not attempt recording (avoids `AVAudioSessionErrorCodeCannotStartRecording`); log the blocked trigger cleanly.
3. **ASR Phase:** Configure `AVAudioSession` to `.playAndRecord`, mode `.measurement` or `.voiceChat`, options `[.allowBluetooth, .defaultToSpeaker]` (add `.bluetoothHighQualityRecording` under `#available(iOS 26.0, *)` if SDK supports it). Activate and start ASR.
4. **TTS Phase (A2DP Output):** After ASR ends and before TTS begins, stop mic input and switch `AVAudioSession` to `.playback` (mode `.spokenAudio`, options `[.duckOthers]`) so TTS plays over **A2DP**, adding a ~150–250 ms buffer delay if needed to prevent first-word clipping during profile handoff. Expose a `useA2DPForDockedTTS = true` flag so single-session HFP remains easy to toggle. Reconcile cleanly with `patches/@pocketpalai+react-native-speech+2.11.4.patch` (re-apply via postinstall if updated).
5. **Teardown:** After TTS ends, call `setActive(false, options: .notifyOthersOnDeactivation)` so background A2DP music resumes.

### Coordinator State Machine & Safety Guards
- **States:** `idle` → `activating` → `listening` → `thinking` → `speaking` → `ending` → `idle`.
- **Short `ENT` Re-Tap Behavior:** During `listening`, optional early commit (`endpointer.tap()`) if voiced; during `thinking` or `speaking`, cancel active turn and cleanly tear down (`CXEndCallAction` or `setActive(false)`).
- **Watchdogs & Interruptions:** Always tear down CallKit/audio session if `didActivate` fails to fire within 5s, start-of-speech times out, or LLM/TTS errors—never leave a CallKit call stuck open. Handle `AVAudioSession.interruptionNotification` and `providerDidReset(_:)` cleanly back to `idle`.
- **Capabilities:** Keep `UIBackgroundModes` (`bluetooth-central`, `audio`) and `NSMicrophoneUsageDescription`. Note: local-only CallKit is for personal Xcode builds; no VoIP PushKit entitlement required.
- **Diagnostics:** Log resolved `VoiceAudioMode`, active `AVAudioSession.currentRoute` (inputs/outputs), and state transitions in `voiceTrace.ts` / debug view.

---

## Priority 3 — Simplify the Rider UI

Today **Start ride voice** is buried under **OBD2 Scanner → Honda BTU**. Bring it—along with the `VoiceAudioMode` selector—to a primary surface. Review existing Ride and Chat screens, navigation, and first-use flow. **Propose a small number of layouts and recommend one before making broad visual changes.**

- Provide one obvious start action and an equally accessible stop control from the main rider experience, making it clear when it is safe to lock/pocket the phone.
- Clearly distinguish bike switch connectivity, OBD telemetry, selected audio mode, and voice state (waiting for ENT, activating, listening, thinking, speaking, disconnected). Make setup failures actionable. Keep raw packets, timing, pairing tools, and test controls under diagnostics.
- Keep everyday controls large, readable, and uncluttered. Do not add a second state store or duplicate the voice workflow. Preserve existing model, chat, ride logging, and OBD features. Check `App.tsx`, `src/screens/NeuroTorq/`, `src/screens/ChatScreen/ChatScreen.tsx`, `src/components/VoiceModeView/`, and `src/components/VoiceBar/`.

---

## Existing Implementation & Constraints

- **Repo & Branch:** `/Users/Ankit/Desktop/repos/neurotorq-ai`, branch `feature/honda-btu-controls` (from `neurotorq-ai`). Preserve prior commits: `a4a4078` (BLE, auth, gestures), `c4626f1` (packet trace, tap control), `10bf75a` (short tap, background Ride Voice). See `docs/honda-btu.md` and follow `AGENTS.md`. Skip `android/`, edit only English locale strings, reuse existing architecture, keep logical changes separate, and check branch rules before opening any PR.
- **Stack & Key Files:** React Native / TypeScript + MobX stores + Swift iOS modules. Honda native path: `ios/NeuroTorq/HondaBTUManager.swift`, `HondaCrypto.swift`, `HondaENT.swift`, `HondaBTUModule.swift` + Objective-C bridge; JS bridge: `src/native/hondaBTU.ts`; panel: `src/screens/NeuroTorq/HondaPanel.tsx`. Foreground ENT / Test voice flow: `ChatInput` → `ChatView` → `ChatScreen` → voice controller.
- **Honda BTU Hardware:** `HONDA BTU F7EB`, Visteon `5801`, HW `1.00`, FW/SW `10.01` (custom GATT, no HID). Sibling repos `../ScooterLink/docs/PROTOCOL.md` and `../OpenSAB` match the five core services. Isolated `CBCentralManager` handles restoration, reconnect, RSA exchange, AES validation, Keychain storage, and Select (`04`) registration. Do not reset a working pairing or write to firmware services.
- **ENT Gesture Constraint (CB350RS):** **Use short ENT taps only** (~0.5s quiet recognition). Holding ENT disables/changes bike Bluetooth mode and produced no distinct hold packet. Leave Back, Up, and Down alone. Earlier hold-threshold UI is obsolete.
- **OBD2 Independence:** ELM telemetry runs independently via `src/telemetry/TelemetryStore.ts`. Honda Ready does not imply live RPM or active ride logging; test concurrent telemetry, ignition-cycle reconnect, and stale-data handling separately.
- **Background Compute & Patches:** iOS restricts background Metal work—preserve the CPU model path in `ModelStore.ts`, Whisper prep, `cascadeEngine.ts`, `VoiceModeStore.ts`, and auto-release guards. Apply patches (including `patches/@pocketpalai+react-native-speech+2.11.4.patch`) via postinstall and rebuild iOS for any Swift/native changes. No Siri integration required.

---

## Verification Baseline

Previous baseline: built/launched on iPhone 18 Pro simulator, passed 6 Honda Swift tests, 676 focused Jest tests, and changed-file lint (did not catch the real end-of-speech issue). Repo-wide checks had unrelated baseline failures (missing E2E files, test-only deps, store API mismatches)—compare failures against baseline and never claim an unrun check.

Starting Jest suite from repo root:

```sh
yarn test --runInBand --coverage=false useVoiceMode.test.ts endpointer.test.ts ChatInput.test.tsx HondaPanel.test.tsx VoiceModeView.test.tsx VoiceBar.test.tsx cascadeEngine.test.ts whisperAsrEngine.test.ts VoiceModeStore.test.ts ModelStore.test.ts
```
