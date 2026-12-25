# Neurotorq

**Local, voice-first motorcycle riding assistant for iOS.**

Neurotorq runs speech recognition, LLM inference, and speech synthesis entirely on your iPhone, pairing with your bike's handlebar switches (Honda CB350RS BTU) and an OBD2 BLE adapter for hands-free telemetry and ride questions.

> Built on top of PocketPal AI's on-device LLM/ASR/TTS stack. Active development targets **iOS only**.

## Goals

- **Hands-free & eyes-up:** Short-tap the bike's `ENT` switch to ask a question and hear a spoken reply—no cloud, no touching the screen.
- **Zero idle mic drain:** On-demand audio session coordinator (`automatic`, `callKitHFP`, `directDocked`) activates audio only during a turn and releases it afterward so background music resumes.
- **Live bike telemetry:** Independent ELM327 BLE polling decodes PIDs (RPM, speed, coolant, fuel/distance estimates), records CSV/DB ride logs, and answers common queries deterministically without invoking the LLM.
- **Fully offline & private:** All audio, prompts, and ride logs stay on-device.

## How it works

| Layer | Key files |
| --- | --- |
| **Honda BTU (BLE)** | `ios/NeuroTorq/HondaBTUManager.swift`, `HondaENT.swift`, `src/native/hondaBTU.ts` |
| **Audio session coordinator** | `ios/NeuroTorq/VoiceSessionCoordinator.swift`, `CallKitSessionController.swift`, `src/native/voiceSession.ts` |
| **Voice controller & ASR** | `src/hooks/useVoiceMode.ts`, `src/services/voice/endpointer.ts`, `cascadeEngine.ts` |
| **State & TTS** | `src/store/VoiceModeStore.ts`, `ModelStore.ts`, `TTSStore.ts` |
| **OBD2 telemetry** | `src/telemetry/TelemetryStore.ts`, `deterministicIntent.ts` |

**Audio modes** (configurable in *Settings* and *OBD2 Scanner → Honda BTU*):

- **`automatic` (default):** Uses `directDocked` when the app is active, `callKitHFP` when locked/backgrounded.
- **`callKitHFP`:** Always uses CallKit + HFP (safe for locked pocket rides).
- **`directDocked`:** Always uses direct `AVAudioSession` in the foreground (with optional A2DP playback switching for TTS replies).

## Quick start

### Requirements

- macOS with Xcode and CocoaPods
- Node.js & Yarn
- iOS physical device recommended for Bluetooth (OBD2 / Honda BTU) and CallKit HFP testing

### Setup & run

```sh
yarn install          # also runs scripts/postinstall.sh to apply patches/
cd ios && pod install && cd ..
yarn start            # start Metro bundler
yarn ios              # build & run on iOS simulator
```

For physical device builds, open `ios/NeuroTorq.xcworkspace` in Xcode, select your signing team, and run on device.

### Checks

```sh
yarn lint
yarn typecheck
yarn test
```

## Documentation

- [Architecture & field handoff](docs/neurotorq-architecture.md) — ENT behavior, session ownership, parking-lot checklist
- [Honda CB350RS setup guide](docs/honda-btu.md) — BLE pairing, switch constraints, debug tracing
- [Original project brief](docs/neurotorq-handoff.md) — Priority roadmap & CallKit/Direct design specs
- [Agent guidelines](AGENTS.md) — repo conventions and PR checks

## License

MIT — see [LICENSE](LICENSE).
