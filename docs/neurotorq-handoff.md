# Neurotorq iOS handoff prompt

Continue development of Neurotorq, my on-device motorcycle assistant, in the existing repository. Treat this as the starting brief for a new session. The field results below are from my Honda CB350RS and iPhone on 24 December 2026. Read the current code and check the branch before editing.

**First priority — finish a spoken question and get a spoken answer with the phone locked in my pocket.** Bluetooth and microphone capture work. The remaining blocker is automatic end-of-speech detection. Start there. Keep the UI redesign separate and tackle it second.

## My latest device test

- I unloaded the GPU model and loaded it on CPU. I started Ride Voice in the foreground, saw the orange mic indicator, locked my iPhone, put it in my pocket, tapped **ENT** on the bike and spoke through my EarPods. The app picked up my question. That part works. I had to switch to CPU manually, so please verify whether the intended automatic CPU reload actually worked.
- **When I stop speaking, the app stays on Listening.** I have to bring the screen back up and tap the cloud in the voice UI. Then the app advances to thinking and speaks the answer. This issue predates the Honda integration and also occurs in ordinary voice mode. Do not assume it is caused by Bluetooth, road noise or the screen lock.
- I have not yet demonstrated a complete hands-free turn or a second consecutive turn while locked. Manual cloud submission succeeding is an important clue. No fix for this issue was attempted in the handoff session.

## Priority 1 — make speech completion reliable

Reproduce and diagnose the shared voice path before changing thresholds. Preserve working foreground voice, background capture, local inference, spoken replies, and the existing microphone privacy boundary.

1. Follow `src/hooks/useVoiceMode.ts` through `openMic`, the PCM callback, `tapCloud`, `endUtterance` and the return to listening. Compare automatic submission with the manual cloud path. The cloud calls `endpointer.tap()` and only commits when speech has been detected. The automatic path needs `endpointer.push(...)` to return `endpoint`.
2. Inspect `src/services/voice/endpointer.ts`, `src/services/voice/constants.ts`, `src/services/asr/constants.ts` and `src/services/asr/energyVad.ts`. The current input is 16 kHz mono signed 16-bit PCM, nominally 1,600 bytes or 50 ms per chunk. The detector uses a fixed RMS floor of 0.01, 300 ms minimum voiced audio, 600 ms trailing silence and a nominal 25-second segment cap. Ride Voice's eight-second deadline applies while waiting for speech to start. It does not close an already voiced utterance.
3. Use the existing dev/E2E trace in `src/utils/voiceTrace.ts`. Compare callback cadence, actual chunk sizes, audio duration versus wall time, energy distribution during speech and pauses, accumulated silence, resets, mic route, app state and the reason a turn ends. Aggregate metrics to avoid flooding the trace. Keep raw audio and transcripts out of diagnostic logs. Check whether noise keeps resetting silence, quiet frames stop arriving, the detector resets, or processing stalls downstream. Determine why the segment cap did not visibly resolve it. These are hypotheses.
4. Implement the smallest evidence-backed fix in the shared path. Account for noisy environments and natural pauses. Avoid duplicate submissions, clipping, sending silence or transcribing standby audio. Keep the cloud as a manual fallback. A second short ENT tap to finish an active command is an optional idea for discussion, never a requirement for normal use. Do not substitute another required button press for automatic completion.
5. Check why CPU preparation needed manual intervention. Verify the active context and effective settings after the switch. Preserve saved GPU preferences and the current chat. Test microphone capture through local Whisper, chat, TTS and return to standby, including a real spoken reply with the screen locked.

**Definition of done:** With the bike parked, start Ride Voice once, wait for ENT ready, lock the phone, tap ENT, ask a question, stop speaking and hear the answer without touching the screen. Repeat at least twice without reopening the app. Check ordinary voice mode too. Cover quiet and steady background noise, short questions, mid-sentence pauses, no speech, delayed/missing chunks, the maximum duration, waiting during playback, interruption, mute, disconnect and cleanup. Add deterministic tests. Report device evidence separately from simulated results.

## Priority 2 — simplify the rider UI

Today **Start ride voice** is buried under **OBD2 Scanner → Honda BTU**. Bring it to a primary surface. Review the existing Ride and Chat screens, navigation and first-use flow. Propose a small number of layouts and recommend one before making broad visual changes. No final layout has been chosen.

- Aim for one obvious start action from the main rider experience and an equally accessible stop control. Make it clear when it is safe to put the phone away.
- Distinguish bike switch connectivity, OBD telemetry and voice readiness. Show when the mic is active, waiting for ENT, receiving a question, thinking, speaking or disconnected. Make setup failures actionable. Keep raw packets, timing, pairing tools and the test button available under diagnostics.
- Keep everyday controls large, readable and uncluttered. Avoid adding a second state store or duplicating the voice workflow. Preserve the existing model, chat, ride logging and OBD features. Check `App.tsx`, `src/screens/NeuroTorq/`, `src/screens/ChatScreen/ChatScreen.tsx`, `src/components/VoiceModeView/` and `src/components/VoiceBar/`.

## What is already implemented

- Repo `/Users/Ankit/Desktop/repos/neurotorq-ai`. Current branch `feature/honda-btu-controls`, created from `neurotorq-ai`. Preserve this work. Integration commits are `a4a4078` (BLE, authentication, gestures), `c4626f1` (packet trace and tap control) and `10bf75a` (short tap and background Ride Voice). See `docs/honda-btu.md`. Follow `AGENTS.md`, skip `android/`, edit only English locale strings, reuse existing architecture and keep logical changes separate. Check branch requirements before opening any PR.
- React Native/TypeScript UI and MobX stores with Swift iOS modules. The Honda path uses `ios/NeuroTorq/HondaBTUManager.swift`, `HondaCrypto.swift`, `HondaENT.swift`, `HondaBTUModule.swift` and its Objective-C bridge. The JS bridge is `src/native/hondaBTU.ts`. The scanner panel is `src/screens/NeuroTorq/HondaPanel.tsx`. Foreground ENT and **Test voice** use ChatInput → ChatView → ChatScreen → the existing voice controller.
- Hardware is `HONDA BTU F7EB`, Visteon 5801, HW 1.00, firmware/software 10.01. Custom GATT, no HID. Sibling references `../ScooterLink/docs/PROTOCOL.md` and `../OpenSAB` match the five core services and characteristic prefixes. The isolated CoreBluetooth central handles restoration, reconnect, RSA exchange, AES validation, Keychain storage and Select registration. Pairing, Ready, Select notification `04` and short-tap activation are field-confirmed. Do not reset a working pairing or write to firmware services.
- **Only use short ENT taps.** The PCX repeat assumption did not transfer reliably. On my CB350RS, holding ENT appeared to turn off bike Bluetooth or change its mode, requiring reconfiguration. No distinct hold packet was seen. Back may have its own built-in long-press function. Up and Down already navigate the console. Leave those controls alone. The tap is recognized after roughly half a second of quiet. The earlier hold-threshold UI is obsolete.
- OBD2 uses the independent ELM telemetry path in `src/telemetry/TelemetryStore.ts`. Honda Ready does not imply live RPM or an active ride recording. Test concurrent telemetry, ignition-cycle reconnect and stale-data handling separately. Do not infer an OBD fault from a successful BTU connection.
- Normal ENT activation opens voice from an eligible idle foreground chat. For locked use, load a local model, complete voice setup and permissions, end normal voice, clear the composer, connect Honda, enable **Voice on ENT tap**, then tap **Start ride voice** and wait for **ENT ready** before locking. A cold background BLE event alone cannot reliably activate the mic. No Siri integration is required for this workflow.
- Ride Voice explicitly keeps the microphone active. The orange indicator is expected. Standby and reply chunks are discarded before speech detection or transcription. One short ENT tap opens one command window. The intended loop is waiting → command → transcribing → thinking → speaking → waiting. Mute, exit, audio interruption or bike disconnect ends the ride session. BLE restoration should never silently arm the mic.
- Preserve the CPU path in `src/store/ModelStore.ts`, Whisper preparation in `src/services/asr/engines/whisper/index.ts`, `src/services/voice/cascadeEngine.ts`, `src/store/VoiceModeStore.ts` and the auto-release guards. iOS restricts background Metal work. The speech patch in `patches/@pocketpalai+react-native-speech+2.11.4.patch` prevents playback from taking over the recording session. Apply patches via the existing postinstall process. Rebuild iOS for native changes.

## Verification baseline

The previous session built and launched on an iPhone 18 Pro simulator, passed six Honda Swift tests, 676 focused Jest tests and changed-file lint. Those tests did not catch my real end-of-speech problem. The repo-wide checks previously had unrelated failures, including missing E2E files, test-only dependencies and store API mismatches. Compare current failures against baseline and never claim a check you did not run.

Useful starting command from the repo root, adding the endpointer suite to the previous selection:

```sh
yarn test --runInBand --coverage=false useVoiceMode.test.ts endpointer.test.ts ChatInput.test.tsx HondaPanel.test.tsx VoiceModeView.test.tsx VoiceBar.test.tsx cascadeEngine.test.ts whisperAsrEngine.test.ts VoiceModeStore.test.ts ModelStore.test.ts
```

Run the relevant simulator tests and follow the repository's full lint, typecheck and test requirements before a PR. Start with Priority 1. Keep UI work for a separate change after the pocket workflow is reliable.
