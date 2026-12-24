# Neurotorq iOS architecture and handoff

**24 December 2026 · `feature/honda-btu-controls` · app code through `4916948`**

Start here in a new session. Read [AGENTS.md](../AGENTS.md), check the branch and local changes, then review the latest parking-lot results. The [original project brief](neurotorq-handoff.md) describes future work. This page supersedes its earlier field status and ENT behavior. The [bike guide](honda-btu.md) covers setup, tests and debug traces.

![Neurotorq voice, BLE, telemetry, chat and playback architecture](neurotorq-architecture.svg)

## What the rider controls

| State | Short ENT tap | What happens next |
| --- | --- | --- |
| Chat in foreground, voice closed, composer eligible | Start a fresh chat | Previous chats stay in history. The first spoken send creates the new saved session. |
| Ordinary voice open, including during playback | Exit voice and interrupt any turn | The mic closes. The next foreground ENT starts another chat. The on-screen voice button still uses the selected chat. |
| Ride Voice shows ENT ready | Listen for one question | Start speaking within eight seconds. After playback the controller returns to ENT ready in the same chat. |
| Ride Voice capturing a question | Cancel the question | Audio is discarded. No transcription or reply begins. |
| Ride Voice transcribing, thinking or speaking | Interrupt the turn | Return to ENT ready. Already saved messages can remain in history. |
| Ride Voice closed while locked | No recording starts | Open the app and arm Ride Voice in the foreground. |

Only use a **short tap**. A hold can change bike Bluetooth mode. Close or mute to end Ride Voice. Disconnects, leaving phone mode, disabling tap control and audio interruptions also disarm it. Restoring a BLE connection never arms the microphone.

## Where to make changes

1. **Bike controls.** [HondaBTUManager.swift](../ios/NeuroTorq/HondaBTUManager.swift) owns the CoreBluetooth connection, Keychain-backed authentication and Select registration. [HondaENT.swift](../ios/NeuroTorq/HondaENT.swift) recognizes a tap after about half a second of quiet. The native bridge emits `hondaVoice` and `hondaState` through [hondaBTU.ts](../src/native/hondaBTU.ts). A normal cold start leaves the Honda connection off. Phone mode is an explicit request. Preserve pairing, do not touch firmware services, and leave other buttons alone.
2. **Session ownership.** [ChatInput](../src/components/ChatInput/ChatInput.tsx) handles entry with a focused or navigable Chat screen and an empty eligible composer. [ChatView](../src/components/ChatView/ChatView.tsx) distinguishes ENT, the Start ride voice action and the on-screen mic. Once VoiceBar replaces ChatInput, [useVoiceMode](../src/hooks/useVoiceMode.ts) owns the ENT listener until exit. It coordinates setup, cancellation, app state and microphone lifetime. [VoiceModeStore](../src/store/VoiceModeStore.ts) exposes phase, presentation, mute, errors and ride state. Use these existing owners for future controls.
3. **Audio.** Ordinary voice closes the recorder before transcription and reopens after the turn. Ride Voice prepares CPU-only llama.rn and Whisper, pauses model auto-release and keeps a foreground-started mic running across lock. Standby and playback chunks are dropped before decoding. This costs battery. [ModelStore](../src/store/ModelStore.ts) explicitly selects CPU and verifies the active settings without rewriting saved preferences. The speech patch in `patches/` protects the recording session during playback.
4. **Endpoint and ASR.** [Endpointer](../src/services/voice/endpointer.ts) receives 16 kHz mono signed PCM. Speech needs 300 ms of voiced audio followed by 600 ms of quiet. There is a manual cloud fallback, a 25-second audio cap, and watchdogs for stalled or slow delivery. Fresh positive RPM from real OBD polling enables a 220 Hz two-stage high-pass filter for detection and a threshold about 6 dB above the upper quartile of the idle level. The estimate holds through speech. Whisper receives the original PCM. The [cascade](../src/services/voice/cascadeEngine.ts) checks energy again, transcribes locally and sends the transcript through Chat.
5. **Independent telemetry.** [TelemetryStore](../src/telemetry/TelemetryStore.ts) polls the ELM327 adapter, decodes PIDs, estimates fuel and distance, maintains recent samples, and writes CSV and database summaries when recording. Honda Ready says nothing about PID freshness or recording. The endpoint checks RPM PID 0C for polling, errors and a maximum age of three seconds. This check does not validate the freshness of every value in a spoken answer.
6. **Answer routing.** [useChatSession](../src/hooks/useChatSession.ts) handles typed and spoken messages. [Deterministic intents](../src/telemetry/deterministicIntent.ts) handle common live readings and simple saved-ride summaries without model inference. The prompt editor also returns complete text. Other requests go through the normal model path with relevant telemetry supplied temporarily. Ride Voice still requires a loaded local model to enter, even for rule-based questions.
7. **Speech and history.** [ChatSessionStore](../src/store/ChatSessionStore.ts) replaces the input message ID when saving. Use the persisted ID for `onTurnCreated` and every [TTSStore](../src/store/TTSStore.ts) callback. A direct answer sends start, one complete text chunk and completion. Model answers send incremental chunks. The cascade watches speech progress, waits for playback to become idle, then checks the saved message and speech failure state. The previous temporary-ID mismatch caused “Couldn’t answer” even when text was visible.

## Field status and next decisions

- **Rider confirmed** stable Honda Bluetooth after `b56eba0` and working ordinary microphone interaction. Preserve that launch behavior. The previous failure with OBD connected occurred with the engine running and disappeared with ignition alone.
- **Implemented and awaiting field confirmation** are engine-noise handling (`1fb7321`), direct answer speech (`4bd0314`) and the ENT controls (`4916948`). The standalone build was installed on the iPhone 16. Simulator startup and mocked tests do not verify bike radio behavior, acoustic conditions or audible playback.
- **Parking-lot checklist.** Compare ignition only with idling outdoors using the same mic. Confirm recent RPM, then ask “What is my RPM?” and “Summarize my last three rides.” Check for a single spoken reply to each. Try a conversational follow-up. Exit with ENT, reopen, and check history. Arm Ride Voice, wait for ENT ready, lock, complete two questions, cancel one during speech and ask another. Verify an eight-second silent request sends nothing and closing the ride clears the mic indicator.
- **If anything fails**, record the mic route, app state, live RPM, last displayed phase and whether a saved reply exists. For Debug builds compare `vad.stats`, `utt.end`, `turn.sent`, `tts.open`, `tts.finalize` and `turn.done`. Keep raw audio and transcripts out of traces.
- **Future work.** CallKit, on-demand capture and the three-way audio selector remain proposals. Evaluate locked activation and audio routing separately before changing working capture. The confirmed ENT cancellation behavior supersedes the older early-commit suggestion. Propose rider UI layouts before implementing a redesign.

## Reproduce the focused checks

Run from the repository root.

```sh
yarn test --runInBand --coverage=false useVoiceMode.test.ts ChatInput.test.tsx ChatView.test.tsx useChatSession.deterministic.test.ts useChatSession.ttsSteps.test.ts cascadeEngine.test.ts VoiceModeStore.test.ts endpointer.test.ts HondaPanel.test.tsx VoiceModeView.test.tsx VoiceBar.test.tsx
```

The focused run passed 360 tests. Changed-file lint passed. Typechecking still reports the same 17 baseline errors. Broader runs exposed three existing empty-system-prompt expectations in `useChatSession.test.ts` and two Android speech-service failures in `TTSStore.test.ts`. Check release signing after JavaScript-only builds. The last incremental build retained an old bundle signature and required re-signing with the existing development identity.
