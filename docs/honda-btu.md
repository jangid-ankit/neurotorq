# Honda CB350RS handlebar voice control on iOS

## Switches

Use a **brief ENT tap**. This CB350RS sent `04` for a tap. Holding ENT appeared to disable the bike connection without sending a distinct hold event. Do not hold ENT to trigger NeuroTorq. Honda [documents long holds for mode changes](https://global.honda/en/voice-control-system/en-top/faq.html) on some RoadSync switches. The exact Back hold action on this bike is unverified. NeuroTorq registers only Select and leaves Back, Up and Down alone.

## Connect while parked

1. Load a local chat model, check that voice mode works, then end the voice session. Leave the composer empty.
2. Turn the ignition on and disconnect RoadSync. In **OBD2 Scanner → Honda BTU**, enable **HONDA BTU F7EB** and accept any iOS pairing prompt. If you already see **Ready**, keep the existing pairing. The BTU stores one SAB key. Only clear the pairing on the dash if you intend to replace its current client.
3. Wait for **Ready** and enable **Voice on ENT tap**. A tap opens normal voice mode in the foreground. The panel shows the last ten button packets and time between arrivals. **Test voice** checks the same entry path without needing a tap.

## Use voice from the Home Screen

1. With the bike connected and voice mode closed, tap **Start ride voice** on the Honda panel. This explicitly turns on the mic for the session. Wait in Chat until **ENT ready** appears. iOS should show microphone use.
2. Go Home. Tap ENT briefly, pause about one second, then ask one question. Start speaking within eight seconds. Wait for the reply to finish before tapping again. Test two consecutive questions while parked.
3. Return to Chat and close or mute voice mode to end the session. A bike disconnect, mode change away from phone mode or audio interruption also ends it. Restart ride voice in the foreground after reconnecting. A BLE reconnect by itself never arms the microphone.

The microphone stays active during standby and replies. The app discards those audio chunks before speech detection or transcription. Only an ENT-triggered question enters normal chat processing. This costs battery. Ride voice uses CPU inference because [iOS restricts Metal in the background](https://developer.apple.com/documentation/metal/preparing-your-metal-app-to-run-in-the-background). A GPU model reloads on CPU and remains there until unloaded. Saved preferences are unchanged. The app cannot listen after termination.

## Implementation notes

ScooterLink and OpenSAB match the Visteon 5801 capture for security, assignment, data, vehicle information and firmware update services. The manager resolves each required characteristic by service, prefix and properties. Firmware and additional diagnostic services are untouched. Background BLE restoration runs independently of OBD polling.

The iOS speech dependency patch keeps playback from replacing or deactivating the recording session while ride voice is active. The patch is applied by postinstall. Changes to native controls and audio code require an iOS rebuild.
