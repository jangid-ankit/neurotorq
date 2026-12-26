# Honda CB350RS handlebar voice control on iOS

For the full end-to-end Bluetooth setup, state machines, bounded teardown guarantees, and bike-test checklist covering both Honda BTU and OBD2, see [bluetooth-connectivity.md](bluetooth-connectivity.md).

## Switches

Use a **brief ENT tap**. This CB350RS sent `04` for a tap. Holding ENT appeared to disable the bike connection without sending a distinct hold event. Do not hold ENT to trigger NeuroTorq. Honda [documents long holds for mode changes](https://global.honda/en/voice-control-system/en-top/faq.html) on some RoadSync switches. The exact Back hold action on this bike is unverified. NeuroTorq registers only Select and leaves Back, Up and Down alone.

## Connect while parked

1. Load a local chat model, check that voice mode works, then end the voice session. Leave the composer empty.
2. Turn the ignition and bike Bluetooth on, disconnect RoadSync, and open Neurotorq. A normal cold launch leaves the Honda connection **Off**, even if enabled last time. Returning to an app already running can retain its active connection. iOS can also restore a previously enabled Bluetooth session.
3. In **LiveBikeBar** (top of Chat) or **Bluetooth Config → Bike Profile**, enable **Honda BTU** (`HONDA BTU F7EB`) and accept any iOS pairing prompt. Keep the existing pairing. Wait for **Connected · ENT registered**. Check the dash icon and the panel state before requesting any mode change.
4. If the bike already forwards ENT, a short tap confirms **Ready** and can launch voice. Otherwise tap **Phone mode** / **Request phone mode** while parked and wait for **Ready** (or enable **Auto-enable Phone mode** in Bluetooth Config for `LiveBikeBar` connects). Enable **Voice on ENT tap** for foreground voice. **Test voice** (in legacy `HondaPanel`) checks chat entry independently of the bike.

With ordinary voice closed, a short ENT tap opens a fresh foreground chat. Tap ENT again to exit, including during a reply. The next tap starts another chat. Earlier chats stay in history. Use the on-screen mic to continue the selected chat.

A stopped or missing blinking icon alone does not identify a disconnect. Check whether the panel still says **Connected** or **Ready**, and whether a short ENT tap adds an `04` packet. If setup fails, record the stage and message before retrying. Do not clear the dash pairing. A dropped connection during initial auth/setup pauses retries with a single state event. After a successful connection (including while requesting phone mode), the app keeps reconnect enabled across ignition cycles with a 1.5s debounce on rapid brownout drops, though a new phone mode request may be needed. Switching back to bike mode (`0A`) cancels any pending ENT tap timer to avoid ghost triggers.

## Use voice from the Home Screen

1. With the bike connected and voice mode closed, tap **Start ride voice** on the Honda panel. This explicitly turns on the mic for the session. Wait in Chat until **ENT ready** appears. iOS should show microphone use.
2. Go Home. Tap ENT briefly, pause about one second, then ask one question. Start speaking within eight seconds. A tap during capture or a reply cancels the current turn and keeps the ride armed. Wait for ENT ready to ask another question in the same chat. Test two consecutive questions while parked.
3. Return to Chat and close or mute voice mode to end the session. A bike disconnect, mode change away from phone mode or audio interruption also ends it. Restart ride voice in the foreground after reconnecting. A BLE reconnect by itself never arms the microphone.

The microphone stays active during standby and replies. The app discards those audio chunks before speech detection or transcription. Only an ENT-triggered question enters normal chat processing. This costs battery. Ride voice uses CPU inference because [iOS restricts Metal in the background](https://developer.apple.com/documentation/metal/preparing-your-metal-app-to-run-in-the-background). A GPU model reloads on CPU and remains there until unloaded. Saved preferences are unchanged. The app cannot listen after termination.

## Verify automatic submission while parked

1. Start with a GPU model and an existing chat. Ask a short question in ordinary voice mode. Pause briefly mid-question, finish speaking, and check that exactly one reply starts without a cloud tap.
2. Close voice mode. Start Ride Voice with the same model and chat. Wait for **ENT ready** before locking the phone. Use one short ENT tap per question and let the reply finish. Repeat twice without waking the screen. Try both quiet and steady background noise.
3. Tap ENT and remain silent for eight seconds. Check that no message appears and the next short tap works. End the ride and verify that the mic indicator clears, the chat is intact, and the saved GPU choice is unchanged.

### Check with OBD2 connected

While parked outdoors, compare the same short question with ignition only and with the engine idling. Keep the microphone and adapter the same. Confirm live RPM on the Ride screen before testing. Try ordinary voice and two consecutive ENT turns. Leave a moment of background sound before speaking. Check that a pause ends each question promptly and that eight seconds of idle alone after an ENT tap sends no message.

The detector uses a recent positive RPM reading from active OBD polling to filter rumble and measure speech above the idle level. The original audio goes to Whisper. The detector keeps its settings through a question if an RPM sample is late. An ignition-only connection, stale RPM at the start of listening, or mock telemetry uses ordinary detection.

For diagnosis, use a Debug build and filter the console for `[voiceTrace]`. The standalone Release build omits this trace. Check `ride.cpu.check` and, after a reload, `ride.cpu.loaded` for the current context, CPU selection and zero offload layers. `mic.route` reports port types and app state. In `vad.stats`, check `engineRunning` and compare `lastDb` with `thresholdDb` after speech. Compare audio and wall time, callback gaps and silence resets. A normal turn ends with `reason=pause`. A voiced turn can also end at the audio cap (`max`), after three seconds without PCM (`stall`), or after 25 seconds of wall time from confirmed speech (`wall`). If `utt.end` appears, follow the phase changes and `turn.done` to locate any delay after capture.

## Implementation notes

ScooterLink and OpenSAB match the Visteon 5801 capture for security, assignment, data, vehicle information and firmware update services. The manager resolves each required characteristic by service, prefix and properties. Firmware and additional diagnostic services are untouched. Background BLE restoration runs independently of OBD polling.

The iOS speech dependency patch keeps playback from replacing or deactivating the recording session while ride voice is active. The patch is applied by postinstall. Changes to native controls and audio code require an iOS rebuild.
