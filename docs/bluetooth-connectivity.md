# Bluetooth Connectivity & Resilience (iOS)

End-to-end architecture, state machines, teardown guarantees, and bike-test checklist for both BLE peripherals used by NeuroTorq on iOS:

- **Honda BTU (ENT handlebar switch)** — native CoreBluetooth via [HondaBTUManager.swift](../ios/NeuroTorq/HondaBTUManager.swift), [HondaBTUModule.swift](../ios/NeuroTorq/HondaBTUModule.swift), [HondaCrypto.swift](../ios/NeuroTorq/HondaCrypto.swift), [HondaENT.swift](../ios/NeuroTorq/HondaENT.swift), and [hondaBTU.ts](../src/native/hondaBTU.ts).
- **OBD2 adapter (ELM327 BLE UART)** — native CoreBluetooth via [OBD2Manager.swift](../ios/NeuroTorq/OBD2Manager.swift), [ELM327Session.swift](../ios/NeuroTorq/ELM327Session.swift), [OBD2RideLogger.swift](../ios/NeuroTorq/OBD2RideLogger.swift), [OBD2Module.swift](../ios/NeuroTorq/OBD2Module.swift), [obd2Native.ts](../src/native/obd2Native.ts), and [TelemetryStore.ts](../src/telemetry/TelemetryStore.ts).

## Dual CoreBluetooth Architecture

| Concern | Honda BTU (`HondaBTUManager`) | OBD2 Adapter (`OBD2Manager`) |
| --- | --- | --- |
| Owner | App-owned singleton, started before RN mounts on restoration | App-owned singleton, started before RN mounts on restoration |
| Dispatch queue | `DispatchQueue.main` | Private serial `NeuroTorq.OBD2.serial` + CSV IO `NeuroTorq.OBD2.csvIO` |
| State restoration | `NeuroTorq.HondaBTU.central` (`restoreIfEnabled`) | `NeuroTorq.OBD2.central` (`restoreIfEnabled`) |
| Cold-launch default | **Off** (never auto-connects on normal launch) | **Off** (never auto-connects on normal launch) |
| Ignition-cycle auto-reconnect | Yes (1.5s debounce on rapid drops) | Yes (foreground & background, 1.5s brownout debounce, cancelled on manual disconnect) |
| Background mode | `bluetooth-central` (`Info.plist`) | `bluetooth-central` (`Info.plist`) |
| Device matching | Saved `honda.id` UUID, else exact name `"HONDA BTU F7EB"` | User-selected from scan; saved `obd2.id` + `obd2.endpoints` in `UserDefaults` and `app_state.json` |
| Daily control | `LiveBikeBar` pill (+ `BluetoothConfigScreen` / `HondaPanel`) | `LiveBikeBar` pill (+ `BluetoothConfigScreen` / `RideScreen` reconnect) |

---

## 1. Honda BTU End-to-End Lifecycle

### Setup, Authentication & Phone Mode

```mermaid
stateDiagram-v2
    [*] --> Off: Normal cold launch
    Off --> Scanning: setEnabled(true) / no saved peripheral
    Off --> Connecting: restoreIfEnabled or saved peripheral found
    Scanning --> Connecting: match savedID or "HONDA BTU F7EB"
    Connecting --> Discovering: didConnect (45s timeout)
    Discovering --> Status: 3 services + 6 unique chars matched
    Status --> Exchange: status == 0x00 and pairingAllowed
    Status --> Validate: status == 0x01 and Keychain AES key
    Exchange --> Validate: RSA-1024 decrypt + CRC-16 + save Keychain
    Validate --> Subscribing: AES-ECB check ok (pairingAllowed = false)
    Subscribing --> Assigning: notify enabled on buttons, mode, assign
    Assigning --> Assigned: [1,1,0,4,2] ack -> queue [3], cancel timeout
    Assigned --> RequestingMode: requestPhoneMode() (8s timeout)
    RequestingMode --> Ready: [10,2,1] or real button 04/09
    Assigned --> Ready: real button 04/09 received
    RequestingMode --> Assigned: timeout or rejection
    Ready --> Assigned: Data([10]) bike mode (cancels pending ENT release)
    RequestingMode --> Connecting: disconnect (reconnect kept)
    Assigned --> Connecting: disconnect (reconnect kept)
    Ready --> Connecting: disconnect (reconnect kept)
    Connecting --> ReconnectDebounce: rapid drop (< 5s since last drop)
    ReconnectDebounce --> Connecting: after 1.5s (unless reset / setEnabled(false))
    Discovering --> Off: setup error / timeout (single hondaState event)
```

Key details:
- **GATT channels**:
  - Security service (`592C1017-...`): `status` (`A65B7152`, read), `control` (`4FA28B27`, write), `source` (`EBB3656F`, read).
  - Assignment service (`F0746E98-...`): `assign` (`4F5FBE6B`, notify + writeWithoutResponse).
  - Data service (`8536E103-...`): `buttons` (`6C060578`, notify), `mode` (`D2E23443`, notify + writeWithoutResponse).
- **ENT tap detection**: `0x04` starts a press in `HondaENT` and schedules a `0.5s` `release` timer on `.main`. On `Data([10])` (bike mode), `release` is cancelled and `ent.release()` is discarded **before** returning so no ghost `ENT short` fires 0.5s later.
- **Disconnect / brownout handling**:
  - Manual `setEnabled(false)` calls `stopConnection()` (cancels `timeout`, `release`, `reconnectWork`, stops scan, calls `cancelPeripheralConnection`, sets `bike = nil`, sets `honda.enabled = false`) and emits a single `"Off"` snapshot.
  - Unexpected disconnect in `.ready`, `.assigned`, or `.requestingMode` keeps `enabled = true` for ignition-cycle reconnect. The first drop calls `central.connect(p)` immediately before iOS can suspend; a repeat drop within 5s uses a **1.5s debounce** (`reconnectWork`) cancelled by `reset()` / `setEnabled(false)`.
  - Unexpected disconnect during initial auth/setup (`.discovering`, `.status`, `.exchange`, `.validate`, `.subscribing`, `.assigning`) calls `fail()`, which runs `stopConnection()` and emits a single `"\(stage) · \(message)"` snapshot.
- **Ride Voice tie-in**: [useVoiceMode.ts](../src/hooks/useVoiceMode.ts) observes `hondaState`. Any state other than `'Ready'` (or `allowTap === false`) calls `exit('bike_disconnected')`, tearing down capture, audio session, and any active turn.

---

## 2. OBD2 / ELM327 End-to-End Lifecycle

### Connection, Polling & Teardown

```mermaid
stateDiagram-v2
    [*] --> Idle: telemetryStore.init()
    Idle --> Scanning: startScan() (8s, bleState on)
    Scanning --> Connecting: connectDevice() (12s timeout)
    Idle --> Connecting: reconnectLastAdapter() (12s timeout)
    Connecting --> Cancelled: cancelConnect() / timeout -> transport.disconnect()
    Cancelled --> Idle
    Connecting --> DiscoveringGatt: connected (8s timeout)
    DiscoveringGatt --> Attaching: selectObdUartEndpoints / savedEndpoints
    Attaching --> Initializing: startNotifications (RX) + onDisconnect listener
    Initializing --> HealthCheck: ATZ/ATE0/ATL0/ATS0/ATH0/ATSP0/ATAT2 + 0100..0160 + ATDP
    HealthCheck --> Polling: connectedDeviceId valid
    Polling --> Backoff: full sweep failed (250 -> 500 -> 1000 -> 2000ms)
    Backoff --> Polling: retry (< 4 consecutive errors)
    Backoff --> Clearing: 4 consecutive errors
    Polling --> Clearing: DISCONNECTED / onDisconnect / BT off / manual disconnect()
    Clearing --> Idle: sync state flip, bounded detach (2s), bounded disconnect (2s), async ride flush
```

### Polling & Error Backoff
- **Fast batch**: `010C0D0B0611` (RPM, Speed, MAP, STFT B1, Throttle; max 6 PIDs per CAN request).
- **Slow tier**: At most 1 overdue slow PID (`03` 10s, `5C` 20s, `0F` 20s) interleaved only after a healthy fast sweep.
- **Health check**: `0101` (MIL/DTC count), `0121` (distance with MIL on), `011C` (OBD standard) run once on connect. If the link drops during health check, `connectDevice()` checks `connectGeneration` and `connectedDeviceId` and returns `false`.
- **Error backoff**: A completely failed sweep (`!hasFreshData && sweepErrors > 0`) logs no stale CSV rows, backs off `250 → 500 → 1000 → 2000ms`, and tears down after `MAX_CONSECUTIVE_POLL_ERRORS` (`4`).
- **Command queue**: `Elm327Client.sendRaw()` serializes writes and buffers ASCII fragments until `'>'`. Timeouts are `2500ms` (default), `3500ms` (`ATZ`), and `6000ms` (`0100`).

### Bounded Teardown & Ignition-Off Guarantees

All timeouts prevent CoreBluetooth brownout hangs from freezing state transitions or UI:

| Operation | Timeout | On Timeout / Error |
| --- | --- | --- |
| `transport.connect(id)` | `12,000ms` | Aborts attempt and explicitly calls `transport.disconnect(id)` |
| `transport.discoverGatt(id)` | `8,000ms` | Aborts attempt and explicitly calls `transport.disconnect(id)` |
| `elmClient.detach()` → `stopNotifications` | `1,500ms` (inner) / `2,000ms` (outer) | Logs nothing, ignores error so teardown finishes |
| `transport.disconnect(id)` | `2,000ms` | Ignores error so UI never hangs |

Order of operations in `TelemetryStore.clearConnectionState(reason, options?)`:
1. **Synchronously** stop polling (`pollGeneration++`), snapshot `activeRide` and `csvBuffer`, detach `elmClient` reference, and flip `connectedDeviceId`, `connectingDeviceId`, `isRecording`, `activeRide`, `metrics`, `supportedPids`, `pidModes`, `healthCheck`, and `sweepHz` off. Manual `disconnect()` also clears `errorMessage`.
2. **Non-blocking ride finalization**: `finalizeRideSnapshot()` appends remaining CSV rows, updates `rides_index.json`, writes WatermelonDB, and saves `app_state.json`. It never blocks BLE teardown or UI state updates.
3. **Serialized storage lock**: [rideStorage.ts](../src/telemetry/rideStorage.ts) routes `loadAppState`, `saveAppState`, `loadRidesIndex`, `saveRidesIndex`, `createRideFile`, `appendRideRows`, `upsertRideSummary`, and `deleteRide` through a single FIFO promise chain (`withStorageLock`). A new ride start or `app_state.json` write waits until any in-flight background flush finishes.
4. **Bounded native teardown**: `elmClient.detach()` completes within 2s, followed by bounded `transport.disconnect(id)`.

### Cancel, Concurrency & Listener Hygiene
- **`LiveBikeBar` cancel**: Tapping the bike pill while `connectingDeviceId` is set calls `telemetryStore.cancelConnect()` (bumps `connectGeneration`, clears `connectingDeviceId` immediately, calls `transport.disconnect(id)` to cancel the pending native CoreBluetooth connect) and disables Honda if enabled. No false "adapter unreachable" hint is shown after cancellation.
- **Single in-flight connect**: `connectDevice()` returns `false` immediately if `connectingDeviceId !== null` or if `bleState` is `off` / `unauthorized` / `unsupported`.
- **Listener cleanup**:
  - `Elm327Client.attach()` removes its `onDisconnect` listener if `startNotifications()` throws.
  - `BleManagerTransport.dispose()` removes scan and `valueUpdateSub` listeners and clears `notifyHandlers`.
  - `TelemetryStore.restoreRealTransport()` disposes the previous transport, starts the new one, and rebinds `onStateChange` and `onDisconnect` via `bindTransportListeners()`.
  - `TelemetryStore.dispose()` unsubscribes both `bleStateUnsub` and `disconnectUnsub` and calls `transport.dispose?.()`.
  - `BleManagerTransport.onDisconnect()` forwards native `{domain, code, description}` into `telemetryStore.lastDisconnectInfo`.

---

## 3. Deferred Items (Track Separately After Field Testing)

- **Dedicated CoreBluetooth queue for OBD2** (`queueIdentifierKey` in `BleManager.start()`): intentionally kept on `.main` for this release to isolate timeout/teardown fixes during bike testing.
- **OBD2 auto-reconnect loop**: `RideScreen` currently uses manual reconnect (`reconnecting={false}`).
- **Manual RX/TX override UI**: `BluetoothConfigScreen` passes no-op handlers to `ScannerScreen`.
- **`autoRequestPhoneMode` consistency**: currently triggered inside `LiveBikeBar` only, not `BluetoothConfigScreen` or `HondaPanel`.
- **Negotiated MTU chunking**: `BleManagerTransport.writeBytes()` still uses `maxByteSize: 20`.
- **Multi-bike pairing**: `HondaBTUManager.targetName` is hardcoded to `"HONDA BTU F7EB"`.
- **Simultaneous LLM release contention**: monitor during ignition-off while Ride Voice is active; if `engine.release()` still introduces a hitch on device, stagger teardown further.

---

## 4. Bike-Test Checklist

1. **Ignition-off while recording**: Connect Honda BTU + OBD2, start Ride Log, turn ignition off. Confirm the app remains responsive, `connectedDeviceId` / `isRecording` clear immediately, and the saved CSV + Ride Log entry have valid `endedAtMs` and rows.
2. **Ignition-off while idle**: Connect both, stay on Chat or Ride Log, turn ignition off. Confirm no freeze and clean reconnect status on Honda BTU (`Connecting` → `Ready` / `Connected · ENT registered` when powered back on).
3. **Ignition-off during `Request phone mode`**: Request phone mode and immediately kill ignition. Confirm Honda stays enabled for reconnect (does not flip permanently to `Off`).
4. **Cancel unreachable OBD2 connect**: With ignition off, tap the `LiveBikeBar` pill, then tap again to cancel. Confirm spinner clears immediately and no stale error hint appears.
5. **Timed-out OBD2 connect**: With ignition off, tap `LiveBikeBar` and wait ~12s. Confirm it times out cleanly, cancels pending connect, and shows the unreachable hint.
6. **Rapid ignition bounce**: Toggle ignition off/on quickly while connected. Confirm 1.5s debounce handles reconnect without tight looping or disabling Honda.
7. **Ride Voice armed on ignition-off**: Start Ride Voice, turn ignition off while active. Confirm Ride Voice disarms cleanly without freezing UI.
