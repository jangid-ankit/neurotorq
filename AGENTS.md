# AGENTS.md

iOS-only, offline-first motorcycle voice assistant (React Native, TypeScript, MobX, Swift).

## Directory Map
- `ios/NeuroTorq/` — Native BLE (`HondaBTUManager.swift`, `HondaENT.swift`), CallKit/audio (`CallKitSessionController.swift`, `VoiceSessionCoordinator.swift`, `VoiceSessionModule.*`), `Info.plist`.
- `src/native/` — JS bridges (`hondaBTU.ts`, `voiceSession.ts`).
- `src/hooks/` — `useVoiceMode.ts`, `useChatSession.ts`, `useVoiceCapture.ts`.
- `src/store/` — `VoiceModeStore.ts`, `ModelStore.ts`, `TTSStore.ts`, `ChatSessionStore.ts`, `ASRStore.ts`.
- `src/services/voice/` — `endpointer.ts`, `cascadeEngine.ts`, `types.ts`.
- `src/telemetry/` — `TelemetryStore.ts`, `deterministicIntent.ts`.
- `src/screens/NeuroTorq/`, `src/screens/SettingsScreen/`, `src/components/VoiceModeView/`.
- `patches/` — Postinstall patches (`@fugood/react-native-audio-pcm-stream`, `@pocketpalai/react-native-speech`, etc.).
- `docs/` — `neurotorq-architecture.md`, `honda-btu.md`, `neurotorq-handoff.md`.

## Commands
- Install/patches: `yarn install` (`cd ios && pod install`)
- Metro / Simulator: `yarn start` · `yarn ios`
- iOS build (no sign): `cd ios && xcodebuild -workspace NeuroTorq.xcworkspace -scheme NeuroTorq -configuration Debug -sdk iphonesimulator -arch $(uname -m) ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO COMPILER_INDEX_STORE_ENABLE=NO build`
- Lint / Typecheck / Test: `yarn lint` · `yarn typecheck` · `yarn test`
- Focused voice tests: `yarn test --runInBand --coverage=false useVoiceMode.test.ts useVoiceMode.onDemand.test.ts VoiceModeView.test.tsx VoiceModeStore.test.ts HondaPanel.test.tsx`

## Working Rules
- Skip `android/` unless explicitly asked; active development is iOS-only.
- Edit only `src/locales/en.json` for strings; other locales come from Weblate.
- Keep edits minimal; follow existing stores/patterns (no parallel registries or abstractions).
- Inspect `git diff --stat` when code context is needed; prefer targeted file reads over broad repo scans.
- On a feature branch off `main`, keep commits logical and verify on device/simulator without claiming unrun checks.

## UI Convention (React Native Paper MD3)
- Use `react-native-paper` v5 MD3 primitives (`Surface`, `Card`, `Button`, `Chip`, `SegmentedButtons`, `List.Item`, `List.Accordion`, `Switch`, `Text`, `TextInput`) with `useTheme()` tokens (`theme.colors.*`).
- Do not introduce raw RN `Button`/`Switch` or hardcoded hex colors from `src/screens/NeuroTorq/theme.ts` (keep `monoFont` for hex/telemetry readouts).
- Keep daily riding controls on the primary Chat bar (`LiveBikeBar`) and one-time bike/OBD2/AI/diagnostics setup in `SetupConfigurationScreen`.

## Handoff Protocol
Whenever the user types `handoff`, overwrite `.ai/STATE.md` using the strict schema below (under 100 lines) and stop immediately:
- `## Goal` (1–2 lines)
- `## Changed Files` (paths only)
- `## Verified` (commands/tests run and pass/fail status)
- `## Decisions & Blockers` (unresolved choices or gotchas only)
- `## Next Steps` (numbered, concrete checklist with target file paths)
