# CB350RS handlebar controls on iOS

## Pair and check the switches

1. Park the bike, turn the ignition on and disconnect RoadSync. Open Chat and confirm the voice button works with your local model. End the voice session and leave the composer empty. There is no need to start dictation or continuous listening.
2. In **OBD2 Scanner → Honda BTU**, enable **HONDA BTU F7EB**. Accept the iOS pairing prompt if shown. The BTU can store one SAB key. If it already has a key that NeuroTorq lacks, the app stops. Clearing the existing dash pairing will disconnect the previous client. Only do that if you intend to replace it.
3. Wait for **Ready**. The app requests phone mode. If the dash is showing its own menus, use the bike's mode control to switch back to phone mode.
4. Tap **Test voice**. This sends the same voice request as a detected hold, without any Bluetooth input. If Chat opens a setup screen, finish setup. End voice mode and return to the Honda panel.
5. Leave **Also trigger on tap** off. Tap ENT once. Check for hex `04` and **ENT short** after half a second of silence. Wait two seconds, note the packet count, hold ENT for three seconds, then release. The panel keeps the last ten button packets with the time between arrivals. Note whether the count changes on press, during the hold or on release.
   - If a hold opens voice, end the session and check for **ENT long**.
   - If the count increases by one and the only packet is `04`, a hold looks identical to a tap. Enable **Also trigger on tap** to use a single ENT press for voice.
   - If multiple packets arrive without a long gesture, save a screenshot of their timing. Gaps of 500 ms or more split the sequence. Lowering the hold threshold cannot join separate sequences.
6. Connect the ELM adapter and confirm telemetry continues while using ENT. Cycle the ignition without switching the Honda toggle off. Verify that the Honda connection returns to **Ready** without another pairing. Repeat with the app backgrounded and inspect the state after returning.

The switch enables background BLE restoration and reconnect. Voice activation uses the same eligibility, model setup and microphone permissions as Chat. It needs the live Chat voice handler. A Bluetooth-only relaunch cannot start a new voice conversation by itself.

## Protocol assumptions to confirm on the bike

ScooterLink's PCX protocol notes and OpenSAB's GATT definitions match the Visteon 5801 capture for security, assignment, data, vehicle information and firmware update services. The capture provides characteristic prefixes only. The manager resolves a unique characteristic with the required properties under each expected service. It never writes to the firmware service or the three additional diagnostic services.

The app registers only Select. The reference PCX sends one byte per event and repeats every 200–400 ms. NeuroTorq triggers on the first repeat at or after the threshold (600 ms by default). Another event or a gap of at least 500 ms ends the press. Rapid taps with no intervening event can look like a hold. If the CB350RS sends a different code or no repeats, record the observed button hex and timing before changing the mapping.
