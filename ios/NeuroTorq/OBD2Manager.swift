import CoreBluetooth
import Foundation
import UIKit

// MARK: - GATT UART discovery (parity with src/bluetooth/gattDiscovery.ts)

struct OBD2UartEndpoints: Equatable {
  let rxServiceUUID: String
  let rxCharacteristicUUID: String
  let txServiceUUID: String
  let txCharacteristicUUID: String
  let writeWithoutResponse: Bool
  let reason: String

  var dictionary: [String: Any] {
    [
      "rx": [
        "serviceUUID": rxServiceUUID,
        "characteristicUUID": rxCharacteristicUUID,
        "properties": ["notify"],
      ],
      "tx": [
        "serviceUUID": txServiceUUID,
        "characteristicUUID": txCharacteristicUUID,
        "properties": [writeWithoutResponse ? "writeWithoutResponse" : "write"],
      ],
      "writeWithoutResponse": writeWithoutResponse,
      "reason": reason,
    ]
  }
}

enum OBD2GattDiscovery {
  static let knownServiceUUIDs: [String] = [
    "FFF0",
    "FFE0",
    "18F0",
    "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2",
    "6E400001-B5A3-F393-E0A9-E50E24DCCA9E",
    "0000FFF0-0000-1000-8000-00805F9B34FB",
    "0000FFE0-0000-1000-8000-00805F9B34FB",
    "000018F0-0000-1000-8000-00805F9B34FB",
  ]

  static let ignoredShortUUIDs: Set<String> = ["1800", "1801", "180A", "180F"]
  private static let baseSuffix = "-0000-1000-8000-00805F9B34FB"

  static func normalize(_ uuid: String) -> String {
    let upper = uuid.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    if upper.count == 4 && upper.allSatisfy({ $0.isHexDigit }) {
      return upper
    }
    if upper.count == 8 && upper.hasPrefix("0000") && upper.allSatisfy({ $0.isHexDigit }) {
      return String(upper.dropFirst(4))
    }
    if upper.hasPrefix("0000") && upper.hasSuffix(baseSuffix) {
      let start = upper.index(upper.startIndex, offsetBy: 4)
      let end = upper.index(start, offsetBy: 4)
      return String(upper[start..<end])
    }
    return upper
  }

  static func uuidsEqual(_ a: String, _ b: String) -> Bool {
    normalize(a) == normalize(b)
  }

  static func selectEndpoints(from services: [CBService]) -> (
    endpoints: OBD2UartEndpoints,
    rx: CBCharacteristic,
    tx: CBCharacteristic
  )? {
    var byService: [String: [CBCharacteristic]] = [:]
    var order: [String] = []
    for service in services {
      let key = normalize(service.uuid.uuidString)
      if byService[key] == nil { order.append(key) }
      byService[key, default: []].append(contentsOf: service.characteristics ?? [])
    }

    func pickPair(from chars: [CBCharacteristic], reason: String) -> (OBD2UartEndpoints, CBCharacteristic, CBCharacteristic)? {
      let rxCandidates = chars.filter {
        $0.properties.contains(.notify) || $0.properties.contains(.indicate)
      }
      let txCandidates = chars.filter {
        $0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse)
      }
      guard let rx = rxCandidates.first, !txCandidates.isEmpty else { return nil }
      let tx = txCandidates.first { !uuidsEqual($0.uuid.uuidString, rx.uuid.uuidString) } ?? txCandidates[0]
      let prefersNoResp = !tx.properties.contains(.write) && tx.properties.contains(.writeWithoutResponse)
      guard let rxSvc = rx.service?.uuid.uuidString, let txSvc = tx.service?.uuid.uuidString else {
        return nil
      }
      let endpoints = OBD2UartEndpoints(
        rxServiceUUID: rxSvc,
        rxCharacteristicUUID: rx.uuid.uuidString,
        txServiceUUID: txSvc,
        txCharacteristicUUID: tx.uuid.uuidString,
        writeWithoutResponse: prefersNoResp,
        reason: reason)
      return (endpoints, rx, tx)
    }

    for known in knownServiceUUIDs {
      let key = normalize(known)
      if let chars = byService[key], let pair = pickPair(from: chars, reason: "Matched known OBD/UART service \(key)") {
        return pair
      }
    }

    for key in order where !ignoredShortUUIDs.contains(key) {
      if let chars = byService[key], let pair = pickPair(from: chars, reason: "Fallback UART pair in service \(key)") {
        return pair
      }
    }

    return nil
  }
}

// MARK: - Native OBD2 BLE manager (dedicated private serial queue)

final class OBD2Manager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = OBD2Manager()
  static let restorationID = "NeuroTorq.OBD2.central"

  private static let connectTimeout: TimeInterval = 12.0
  private static let discoverTimeout: TimeInterval = 8.0
  private static let notifyTimeout: TimeInterval = 3.0
  private static let disconnectTimeout: TimeInterval = 2.0
  private static let brownoutDebounceSeconds: TimeInterval = 1.5
  private static let rapidDropWindowSeconds: TimeInterval = 5.0
  private static let stateThrottleInterval: TimeInterval = 0.25 // max 4 Hz
  private static let enabledKey = "obd2.enabled"
  private static let savedIDKey = "obd2.id"
  private static let savedNameKey = "obd2.name"
  private static let savedEndpointsKey = "obd2.endpoints"

  private enum Phase: String {
    case idle, scanning, connecting, discoveringServices, discoveringCharacteristics
    case subscribing, initializing, healthCheck, polling, disconnecting
  }

  private struct DiscoveredEntry {
    let peripheral: CBPeripheral
    let id: String
    let name: String?
    var rssi: Int
    var serviceUUIDs: [String]
    var isConnectable: Bool?

    var dictionary: [String: Any] {
      [
        "id": id,
        "name": name ?? NSNull(),
        "rssi": rssi,
        "serviceUUIDs": serviceUUIDs,
        "isConnectable": isConnectable ?? NSNull(),
      ]
    }
  }

  private struct PendingEndpoints {
    let rxServiceUUID: String
    let rxCharacteristicUUID: String
    let txServiceUUID: String
    let txCharacteristicUUID: String
    let writeWithoutResponse: Bool?
  }

  // Dedicated serial queue — never .main!
  private let queue = DispatchQueue(label: "NeuroTorq.OBD2.serial", qos: .userInitiated)
  private var central: CBCentralManager?
  private var activePeripheral: CBPeripheral?
  private var rxCharacteristic: CBCharacteristic?
  private var txCharacteristic: CBCharacteristic?
  private var selectedEndpoints: OBD2UartEndpoints?
  private var discovered: [String: DiscoveredEntry] = [:]
  private var pendingServices = Set<CBUUID>()
  private var requestedEndpoints: PendingEndpoints?
  private var pendingConnectID: UUID?
  private var pendingConnectName: String?
  private var shouldStartScanWhenPoweredOn = false
  private var pendingScanDuration: TimeInterval = 8.0

  private var phase: Phase = .idle
  private var bleState: String = "unknown"
  private var statusMessage = "Ready to scan"
  private var errorMessage: String?
  private var initReport: ELMInitReport?
  private var healthCheck: ELMHealthCheck?
  private var supportedPids: [Int] = []
  private var pidModes: [Int: String] = [:]
  private var lastSlowPolledAt: [Int: Int64] = [:]
  private var connectedDeviceId: String?
  private var connectedDeviceName: String?
  private var connectingDeviceId: String?
  private var interCmdDelayMs = 0
  private var pollGeneration = 0
  private var consecutiveErrors = 0

  private var sweepTimestamps: [Int64] = []
  private var cmdTimestamps: [Int64] = []
  private var totalCommands = 0
  private var totalErrors = 0
  private var avgLatencyMs: Int?
  private var minLatencyMs: Int?
  private var maxLatencyMs: Int?
  private var sweepHz: Double = 0
  private var cmdRateHz: Double = 0

  private var pendingWriteChunks: [Data] = []
  private var pendingWriteCompletion: ((Error?) -> Void)?
  private var activeWriteCompletion: ((Error?) -> Void)?

  private let defaults = UserDefaults.standard
  private let rideLogger = OBD2RideLogger()
  private var autoReconnectEnabled = false
  private var reconnecting = false
  private var reconnectAttempt = 0
  private var isPassiveReconnectAttempt = false
  private var lastDisconnectAt: TimeInterval = 0
  private var observersRegistered = false
  private var appStateString = "active"
  private var screenAwake = false
  private var lastIatC: Double?
  private var lastOilTempC: Double?
  private var lastFuelSys: String?
  private var reconnectWork: DispatchWorkItem?

  private var opTimeout: DispatchWorkItem?
  private var scanTimeout: DispatchWorkItem?
  private var disconnectTimeoutWork: DispatchWorkItem?
  private var stateEmitWork: DispatchWorkItem?
  private var lastStateEmitTime: TimeInterval = 0

  private var savedID: UUID? {
    defaults.string(forKey: Self.savedIDKey).flatMap(UUID.init(uuidString:))
  }

  static func shouldRestore(_ identifiers: [String]?, wasEnabled: Bool, savedID: UUID?) -> Bool {
    wasEnabled && savedID != nil && identifiers?.contains(restorationID) == true
  }

  static func reconnectDelay(rapidDrop: Bool) -> TimeInterval {
    rapidDrop ? brownoutDebounceSeconds : 0
  }

  override init() {
    super.init()
    rideLogger.onRideUpdate = { [weak self] payload in
      guard let self else { return }
      self.queue.async {
        guard self.isObserving, let bridge = self.bridge else { return }
        bridge.sendEvent(withName: "obd2RideUpdate", body: payload)
      }
    }
    rideLogger.onRollup = { [weak self] payload in
      guard let self else { return }
      self.queue.async {
        guard self.isObserving, let bridge = self.bridge else { return }
        bridge.sendEvent(withName: "obd2Rollup", body: payload)
      }
    }
  }

  func restoreIfEnabled(_ identifiers: [String]?) {
    guard Self.shouldRestore(
      identifiers,
      wasEnabled: defaults.bool(forKey: Self.enabledKey),
      savedID: savedID)
    else { return }
    queue.async { [weak self] in
      guard let self, let id = self.savedID else { return }
      self.autoReconnectEnabled = true
      self.reconnecting = true
      self.pendingConnectID = id
      self.pendingConnectName = self.defaults.string(forKey: Self.savedNameKey)
      self.requestedEndpoints = self.loadSavedEndpoints()
      self.ensureCentral()
    }
  }

  private lazy var commandQueue = ELM327CommandQueue(queue: queue) { [weak self] data, done in
    guard let self else {
      done(NSError(domain: "OBD2", code: -1, userInfo: [NSLocalizedDescriptionKey: "Manager deallocated"]))
      return
    }
    self.writePayload(data, completion: done)
  }

  private var isObserving = false
  weak var bridge: OBD2Module?

  // MARK: - Public API (safe from any thread; dispatches onto serial queue)

  func setObserving(_ observing: Bool, bridge: OBD2Module?) {
    queue.async { [weak self] in
      guard let self else { return }
      self.isObserving = observing
      self.bridge = observing ? bridge : nil
      if observing {
        self.emitStateNow()
      }
    }
  }

  func refresh() {
    queue.async { [weak self] in
      guard let self else { return }
      self.ensureCentral()
      self.emitStateNow()
    }
  }

  func startScan(durationSeconds: TimeInterval = 8.0) {
    queue.async { [weak self] in
      guard let self else { return }
      self.ensureCentral()
      guard let central = self.central else { return }
      self.errorMessage = nil
      self.discovered.removeAll()
      self.pendingScanDuration = max(1.0, durationSeconds)

      guard central.state == .poweredOn else {
        if central.state == .unknown || central.state == .resetting {
          self.shouldStartScanWhenPoweredOn = true
          self.statusMessage = "Waiting for Bluetooth..."
          self.emitStateNow()
        } else {
          self.errorMessage = self.bleStateErrorMessage(central.state)
          self.statusMessage = self.errorMessage ?? "Bluetooth unavailable"
          self.emitStateNow()
        }
        return
      }
      self.beginScanning(central)
    }
  }

  func stopScan() {
    queue.async { [weak self] in
      self?.finishScanning(reason: nil)
    }
  }

  func connect(deviceId: String, name: String?, endpoints: NSDictionary?) {
    queue.async { [weak self] in
      guard let self else { return }
      self.ensureCentral()
      guard let central = self.central else { return }
      guard self.connectingDeviceId == nil else { return }
      guard let uuid = UUID(uuidString: deviceId) else {
        self.errorMessage = "Invalid adapter UUID"
        self.statusMessage = "Connection failed"
        self.emitStateNow()
        return
      }

      guard central.state == .poweredOn || central.state == .unknown else {
        self.errorMessage = self.bleStateErrorMessage(central.state)
        self.statusMessage = self.errorMessage ?? "Bluetooth unavailable"
        self.emitStateNow()
        return
      }

      self.finishScanning(reason: nil)
      self.cancelPendingConnectionState()
      self.reconnecting = false
      self.isPassiveReconnectAttempt = false
      self.reconnectWork?.cancel()
      self.reconnectWork = nil

      self.requestedEndpoints = Self.parseEndpoints(endpoints)
      self.errorMessage = nil
      self.connectingDeviceId = uuid.uuidString
      self.pendingConnectID = uuid
      self.pendingConnectName = name
      self.statusMessage = "Connecting to \(name ?? uuid.uuidString)..."
      self.phase = .connecting
      self.emitStateNow()

      guard central.state == .poweredOn else { return }
      self.beginConnect(central: central, uuid: uuid, name: name)
    }
  }

  func disconnect() {
    queue.async { [weak self] in
      guard let self else { return }
      self.autoReconnectEnabled = false
      self.reconnecting = false
      self.reconnectAttempt = 0
      self.isPassiveReconnectAttempt = false
      self.reconnectWork?.cancel()
      self.reconnectWork = nil
      self.defaults.set(false, forKey: Self.enabledKey)
      self.shouldStartScanWhenPoweredOn = false
      self.pendingConnectID = nil
      self.pendingConnectName = nil
      self.finishScanning(reason: nil)
      self.beginDisconnect(reason: "Disconnected", clearError: true, allowReconnect: false)
    }
  }

  func startRide(fuelModel: String?, milOn: Bool?, dtcCount: Int?, milDistanceKm: Double?) {
    rideLogger.startRide(
      fuelModelRaw: fuelModel,
      milOn: milOn,
      dtcCount: dtcCount,
      milDistanceKm: milDistanceKm)
  }

  func stopRide() {
    rideLogger.stopRide()
  }

  func setFuelModel(_ fuelModel: String) {
    rideLogger.setFuelModel(fuelModel)
  }

  func setAppContext(appState: String, screenAwake: Bool) {
    queue.async { [weak self] in
      self?.appStateString = appState
      self?.screenAwake = screenAwake
    }
  }

  func setPidMode(pid: Int, mode: String) {
    queue.async { [weak self] in
      guard let self else { return }
      if mode == "fast" || mode == "slow" || mode == "off" {
        self.pidModes[pid] = mode
        self.emitStateThrottled()
      }
    }
  }

  func setInterCommandDelayMs(_ ms: Int) {
    queue.async { [weak self] in
      self?.interCmdDelayMs = max(0, ms)
    }
  }

  // MARK: - Central lifecycle

  private func ensureCentral() {
    if !observersRegistered {
      observersRegistered = true
      NotificationCenter.default.addObserver(
        self,
        selector: #selector(handleDidEnterBackground),
        name: UIApplication.didEnterBackgroundNotification,
        object: nil)
      NotificationCenter.default.addObserver(
        self,
        selector: #selector(handleDidBecomeActive),
        name: UIApplication.didBecomeActiveNotification,
        object: nil)
    }
    if central != nil { return }
    central = CBCentralManager(
      delegate: self,
      queue: queue,
      options: [
        CBCentralManagerOptionShowPowerAlertKey: false,
        CBCentralManagerOptionRestoreIdentifierKey: Self.restorationID,
      ])
  }

  @objc private func handleDidEnterBackground() {
    queue.async { [weak self] in
      guard let self else { return }
      self.appStateString = "background"
      self.rideLogger.flush()
      if self.autoReconnectEnabled && self.reconnecting && self.activePeripheral == nil {
        self.startReconnectScanIfNeeded()
      }
    }
  }

  @objc private func handleDidBecomeActive() {
    queue.async { [weak self] in
      guard let self else { return }
      self.appStateString = "active"
      if self.autoReconnectEnabled && self.reconnecting && self.activePeripheral == nil {
        self.attemptReconnect()
      }
    }
  }

  private func beginScanning(_ central: CBCentralManager) {
    scanTimeout?.cancel()
    shouldStartScanWhenPoweredOn = false
    phase = .scanning
    statusMessage = "Scanning for ELM327 adapters..."
    central.scanForPeripherals(
      withServices: nil,
      options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    emitStateNow()

    let work = DispatchWorkItem { [weak self] in
      self?.finishScanning(reason: nil)
    }
    scanTimeout = work
    queue.asyncAfter(deadline: .now() + pendingScanDuration, execute: work)
  }

  private func finishScanning(reason: String?) {
    scanTimeout?.cancel()
    scanTimeout = nil
    shouldStartScanWhenPoweredOn = false
    central?.stopScan()
    if phase == .scanning {
      phase = .idle
      statusMessage = reason ?? "Found \(discovered.count) BLE device(s)"
      emitStateNow()
    }
  }

  private func beginConnect(central: CBCentralManager, uuid: UUID, name: String?) {
    let peripheral: CBPeripheral
    if let found = discovered[uuid.uuidString]?.peripheral {
      peripheral = found
    } else if let retrieved = central.retrievePeripherals(withIdentifiers: [uuid]).first {
      peripheral = retrieved
    } else {
      failSetup("Adapter not found. Run a scan first.")
      return
    }

    activePeripheral = peripheral
    pendingConnectName = name ?? peripheral.name
    peripheral.delegate = self

    if !isPassiveReconnectAttempt {
      scheduleOpTimeout(seconds: Self.connectTimeout, label: "Connection") { [weak self] in
        guard let self, self.phase == .connecting, self.activePeripheral === peripheral else { return }
        self.failSetup("Connection timed out", cancelPeripheral: peripheral)
      }
    }

    if peripheral.state == .connected {
      centralManager(central, didConnect: peripheral)
    } else if peripheral.state != .connecting {
      central.connect(peripheral, options: nil)
    }
  }

  private func beginDisconnect(reason: String, clearError: Bool, allowReconnect: Bool = false) {
    pollGeneration += 1
    opTimeout?.cancel()
    opTimeout = nil
    disconnectTimeoutWork?.cancel()
    disconnectTimeoutWork = nil
    if !allowReconnect {
      reconnectWork?.cancel()
      reconnectWork = nil
    }
    pendingWriteChunks.removeAll()
    let pendingWrite = pendingWriteCompletion
    pendingWriteCompletion = nil
    let activeWrite = activeWriteCompletion
    activeWriteCompletion = nil
    commandQueue.disconnect()

    // Flush & finalize any active native CSV ride cleanly without blocking BLE teardown.
    rideLogger.stopRide()

    let peripheral = activePeripheral
    let rx = rxCharacteristic
    let shouldClearError = clearError

    // Flip observable state immediately so UI never stalls waiting on BLE teardown.
    phase = peripheral != nil ? .disconnecting : .idle
    connectedDeviceId = nil
    connectedDeviceName = nil
    connectingDeviceId = nil
    selectedEndpoints = nil
    initReport = nil
    healthCheck = nil
    supportedPids.removeAll()
    pidModes.removeAll()
    lastSlowPolledAt.removeAll()
    sweepTimestamps.removeAll()
    cmdTimestamps.removeAll()
    lastIatC = nil
    lastOilTempC = nil
    lastFuelSys = nil
    sweepHz = 0
    cmdRateHz = 0
    consecutiveErrors = 0
    reconnecting = allowReconnect && autoReconnectEnabled && savedID != nil
    statusMessage = reconnecting ? "Reconnecting to adapter..." : reason
    if shouldClearError {
      errorMessage = nil
    }

    let writeErr = NSError(domain: "OBD2", code: -2, userInfo: [NSLocalizedDescriptionKey: "Disconnected"])
    pendingWrite?(writeErr)
    activeWrite?(writeErr)

    rxCharacteristic = nil
    txCharacteristic = nil
    pendingServices.removeAll()
    emitStateNow()

    guard let peripheral, let central else {
      activePeripheral = nil
      phase = .idle
      if reconnecting {
        scheduleAutoReconnect()
      }
      return
    }

    if peripheral.state == .connected, let rx, rx.isNotifying {
      peripheral.setNotifyValue(false, for: rx)
    }
    central.cancelPeripheralConnection(peripheral)

    // Bounded disconnect: never leave phase stuck in .disconnecting if iOS delays callback.
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.activePeripheral === peripheral else { return }
      self.activePeripheral = nil
      self.phase = .idle
      self.disconnectTimeoutWork = nil
      if self.reconnecting {
        self.scheduleAutoReconnect()
      }
    }
    disconnectTimeoutWork = work
    queue.asyncAfter(deadline: .now() + Self.disconnectTimeout, execute: work)
  }

  private func scheduleAutoReconnect() {
    guard autoReconnectEnabled, savedID != nil else {
      reconnecting = false
      return
    }
    reconnectWork?.cancel()
    let now = ProcessInfo.processInfo.systemUptime
    let rapidDrop = (now - lastDisconnectAt) < Self.rapidDropWindowSeconds
    lastDisconnectAt = now
    let delay = Self.reconnectDelay(rapidDrop: rapidDrop)
    reconnecting = true
    reconnectAttempt += 1
    statusMessage = "Reconnecting to adapter..."
    emitStateNow()

    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.reconnectWork = nil
      self.attemptReconnect()
    }
    reconnectWork = work
    if delay > 0 {
      queue.asyncAfter(deadline: .now() + delay, execute: work)
    } else {
      queue.async(execute: work)
    }
  }

  private func attemptReconnect() {
    guard autoReconnectEnabled, let central, central.state == .poweredOn,
          let uuid = savedID, activePeripheral == nil
    else { return }
    isPassiveReconnectAttempt = true
    requestedEndpoints = loadSavedEndpoints()
    pendingConnectID = uuid
    pendingConnectName = defaults.string(forKey: Self.savedNameKey)
    phase = .connecting
    if let retrieved = central.retrievePeripherals(withIdentifiers: [uuid]).first {
      activePeripheral = retrieved
      retrieved.delegate = self
      statusMessage = "Reconnecting to \(pendingConnectName ?? uuid.uuidString)..."
      emitStateNow()
      if retrieved.state == .connected {
        centralManager(central, didConnect: retrieved)
      } else if retrieved.state != .connecting {
        central.connect(retrieved, options: nil)
      }
    } else {
      startReconnectScanIfNeeded()
    }
  }

  private func startReconnectScanIfNeeded() {
    guard autoReconnectEnabled, let central, central.state == .poweredOn,
          activePeripheral == nil
    else { return }
    central.stopScan()
    let isActive = appStateString == "active"
    let services: [CBUUID]? = isActive ? nil : [
      CBUUID(string: "FFF0"),
      CBUUID(string: "FFE0"),
      CBUUID(string: "18F0"),
      CBUUID(string: "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2"),
      CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"),
    ]
    phase = .scanning
    statusMessage = "Searching for saved adapter..."
    central.scanForPeripherals(
      withServices: services,
      options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
    emitStateNow()
  }

  private func saveReconnectProfile(peripheral: CBPeripheral, endpoints: OBD2UartEndpoints) {
    autoReconnectEnabled = true
    reconnecting = false
    reconnectAttempt = 0
    isPassiveReconnectAttempt = false
    defaults.set(true, forKey: Self.enabledKey)
    defaults.set(peripheral.identifier.uuidString, forKey: Self.savedIDKey)
    if let name = pendingConnectName ?? peripheral.name {
      defaults.set(name, forKey: Self.savedNameKey)
    }
    if let data = try? JSONSerialization.data(withJSONObject: endpoints.dictionary) {
      defaults.set(data, forKey: Self.savedEndpointsKey)
    }
  }

  private func loadSavedEndpoints() -> PendingEndpoints? {
    guard let data = defaults.data(forKey: Self.savedEndpointsKey),
          let dict = (try? JSONSerialization.jsonObject(with: data)) as? NSDictionary
    else { return nil }
    return Self.parseEndpoints(dict)
  }

  private func cancelPendingConnectionState() {
    opTimeout?.cancel()
    opTimeout = nil
    disconnectTimeoutWork?.cancel()
    disconnectTimeoutWork = nil
    pollGeneration += 1
    commandQueue.disconnect()
    if let p = activePeripheral {
      central?.cancelPeripheralConnection(p)
    }
    activePeripheral = nil
    rxCharacteristic = nil
    txCharacteristic = nil
    pendingServices.removeAll()
  }

  private func failSetup(_ message: String, cancelPeripheral: CBPeripheral? = nil) {
    opTimeout?.cancel()
    opTimeout = nil
    pendingConnectID = nil
    pendingConnectName = nil
    let shouldRetry = isPassiveReconnectAttempt && autoReconnectEnabled
    errorMessage = message
    statusMessage = shouldRetry ? "Reconnecting to adapter..." : "Connection failed"
    let target = cancelPeripheral ?? activePeripheral
    beginDisconnect(reason: statusMessage, clearError: false, allowReconnect: shouldRetry)
    if let target {
      central?.cancelPeripheralConnection(target)
    }
  }

  private func scheduleOpTimeout(seconds: TimeInterval, label: String, onTimeout: @escaping () -> Void) {
    opTimeout?.cancel()
    let work = DispatchWorkItem(block: onTimeout)
    opTimeout = work
    queue.asyncAfter(deadline: .now() + seconds, execute: work)
  }

  // MARK: - CBCentralManagerDelegate

  func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
    // Adopt restored peripheral reference only; never auto-connect or start polling on launch.
    if let peripherals = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral],
       let first = peripherals.first
    {
      activePeripheral = first
      first.delegate = self
    }
  }

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    bleState = Self.stateString(central.state)
    switch central.state {
    case .poweredOn:
      if shouldStartScanWhenPoweredOn {
        beginScanning(central)
      } else if let uuid = pendingConnectID, phase == .connecting {
        beginConnect(central: central, uuid: uuid, name: pendingConnectName)
      } else if autoReconnectEnabled && reconnecting && activePeripheral == nil {
        attemptReconnect()
      } else {
        emitStateNow()
      }
    case .poweredOff, .unauthorized, .unsupported:
      finishScanning(reason: bleStateErrorMessage(central.state))
      if connectedDeviceId != nil || connectingDeviceId != nil || activePeripheral != nil {
        pendingConnectID = nil
        errorMessage = bleStateErrorMessage(central.state)
        beginDisconnect(reason: "Bluetooth turned off", clearError: false, allowReconnect: false)
      } else {
        emitStateNow()
      }
    default:
      emitStateNow()
    }
  }

  func centralManager(
    _ central: CBCentralManager,
    didDiscover peripheral: CBPeripheral,
    advertisementData: [String: Any],
    rssi RSSI: NSNumber
  ) {
    guard phase == .scanning else { return }
    if reconnecting && autoReconnectEnabled, let target = savedID, peripheral.identifier == target {
      central.stopScan()
      activePeripheral = peripheral
      peripheral.delegate = self
      phase = .connecting
      central.connect(peripheral, options: nil)
      emitStateNow()
      return
    }
    let id = peripheral.identifier.uuidString
    let advName = (advertisementData[CBAdvertisementDataLocalNameKey] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let pName = peripheral.name?.trimmingCharacters(in: .whitespacesAndNewlines)
    let name = (pName?.isEmpty == false ? pName : nil) ?? (advName?.isEmpty == false ? advName : nil)
    let serviceUUIDs = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID])?.map(\.uuidString) ?? []
    let connectable = (advertisementData[CBAdvertisementDataIsConnectable] as? NSNumber)?.boolValue

    discovered[id] = DiscoveredEntry(
      peripheral: peripheral,
      id: id,
      name: name,
      rssi: RSSI.intValue,
      serviceUUIDs: serviceUUIDs,
      isConnectable: connectable)
    emitStateThrottled()
  }

  func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
    guard peripheral === activePeripheral, phase == .connecting else { return }
    opTimeout?.cancel()
    opTimeout = nil
    pendingConnectID = nil
    phase = .discoveringServices
    statusMessage = "Discovering GATT services..."
    emitStateNow()

    scheduleOpTimeout(seconds: Self.discoverTimeout, label: "Service discovery") { [weak self] in
      guard let self, self.activePeripheral === peripheral else { return }
      self.failSetup("Service discovery timed out", cancelPeripheral: peripheral)
    }
    peripheral.discoverServices(nil)
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
    guard peripheral === activePeripheral else { return }
    failSetup(error?.localizedDescription ?? "Could not connect to adapter")
  }

  func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
    guard peripheral === activePeripheral else { return }
    disconnectTimeoutWork?.cancel()
    disconnectTimeoutWork = nil

    let wasConnecting = phase == .connecting || phase == .discoveringServices || phase == .discoveringCharacteristics || phase == .subscribing || phase == .initializing || phase == .healthCheck
    let wasDisconnecting = phase == .disconnecting
    activePeripheral = nil
    phase = .idle

    if wasDisconnecting {
      if reconnecting && autoReconnectEnabled {
        scheduleAutoReconnect()
      }
      return
    }
    if wasConnecting {
      failSetup(error?.localizedDescription ?? "Adapter disconnected during setup")
    } else {
      errorMessage = error?.localizedDescription
      beginDisconnect(
        reason: "Disconnected",
        clearError: error == nil,
        allowReconnect: autoReconnectEnabled)
    }
  }

  // MARK: - CBPeripheralDelegate

  func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
    guard peripheral === activePeripheral, phase == .discoveringServices else { return }
    if let error {
      failSetup(error.localizedDescription, cancelPeripheral: peripheral)
      return
    }
    let services = peripheral.services ?? []
    guard !services.isEmpty else {
      failSetup("Adapter exposed no BLE services", cancelPeripheral: peripheral)
      return
    }
    phase = .discoveringCharacteristics
    pendingServices = Set(services.map(\.uuid))
    for service in services {
      peripheral.discoverCharacteristics(nil, for: service)
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
    guard peripheral === activePeripheral, phase == .discoveringCharacteristics else { return }
    if let error {
      failSetup(error.localizedDescription, cancelPeripheral: peripheral)
      return
    }
    pendingServices.remove(service.uuid)
    guard pendingServices.isEmpty else { return }

    opTimeout?.cancel()
    opTimeout = nil

    let resolved = resolveEndpoints(from: peripheral.services ?? [])
    guard let (endpoints, rx, tx) = resolved else {
      failSetup("Could not detect UART RX/TX characteristics", cancelPeripheral: peripheral)
      return
    }

    selectedEndpoints = endpoints
    rxCharacteristic = rx
    txCharacteristic = tx
    phase = .subscribing
    statusMessage = "Enabling notifications..."
    emitStateNow()

    scheduleOpTimeout(seconds: Self.notifyTimeout, label: "Enable notifications") { [weak self] in
      guard let self, self.activePeripheral === peripheral, self.phase == .subscribing else { return }
      self.failSetup("Notification setup timed out", cancelPeripheral: peripheral)
    }
    if rx.isNotifying {
      beginInitializing(peripheral)
    } else {
      peripheral.setNotifyValue(true, for: rx)
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === activePeripheral, characteristic === rxCharacteristic else { return }
    if phase == .subscribing {
      opTimeout?.cancel()
      opTimeout = nil
      if let error {
        failSetup(error.localizedDescription, cancelPeripheral: peripheral)
        return
      }
      guard characteristic.isNotifying else {
        failSetup("RX notifications were rejected", cancelPeripheral: peripheral)
        return
      }
      beginInitializing(peripheral)
    } else if phase == .polling && !characteristic.isNotifying {
      errorMessage = error?.localizedDescription ?? "Notifications stopped"
      beginDisconnect(reason: "Disconnected", clearError: false)
    }
  }

  func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === activePeripheral, characteristic === rxCharacteristic else { return }
    if let error {
      NSLog("[OBD2] RX update error: %@", error.localizedDescription)
      return
    }
    guard let data = characteristic.value, !data.isEmpty else { return }
    commandQueue.receive(data: data)
  }

  func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
    guard peripheral === activePeripheral, characteristic === txCharacteristic else { return }
    if let error {
      pendingWriteChunks.removeAll()
      let done = activeWriteCompletion
      activeWriteCompletion = nil
      done?(error)
      return
    }
    if !pendingWriteChunks.isEmpty {
      let next = pendingWriteChunks.removeFirst()
      peripheral.writeValue(next, for: characteristic, type: .withResponse)
    } else {
      let done = activeWriteCompletion
      activeWriteCompletion = nil
      done?(nil)
    }
  }

  func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
    guard peripheral === activePeripheral,
          let tx = txCharacteristic,
          selectedEndpoints?.writeWithoutResponse == true
    else { return }
    while peripheral.canSendWriteWithoutResponse && !pendingWriteChunks.isEmpty {
      let chunk = pendingWriteChunks.removeFirst()
      peripheral.writeValue(chunk, for: tx, type: .withoutResponse)
    }
    if pendingWriteChunks.isEmpty, let done = pendingWriteCompletion {
      pendingWriteCompletion = nil
      done(nil)
    }
  }

  // MARK: - Init, health check & polling loop

  private func resolveEndpoints(from services: [CBService]) -> (OBD2UartEndpoints, CBCharacteristic, CBCharacteristic)? {
    if let req = requestedEndpoints {
      let allChars = services.flatMap { $0.characteristics ?? [] }
      if let rx = allChars.first(where: {
        OBD2GattDiscovery.uuidsEqual($0.service?.uuid.uuidString ?? "", req.rxServiceUUID) &&
          OBD2GattDiscovery.uuidsEqual($0.uuid.uuidString, req.rxCharacteristicUUID)
      }), let tx = allChars.first(where: {
        OBD2GattDiscovery.uuidsEqual($0.service?.uuid.uuidString ?? "", req.txServiceUUID) &&
          OBD2GattDiscovery.uuidsEqual($0.uuid.uuidString, req.txCharacteristicUUID)
      }) {
        let noResp = req.writeWithoutResponse ?? (!tx.properties.contains(.write) && tx.properties.contains(.writeWithoutResponse))
        let endpoints = OBD2UartEndpoints(
          rxServiceUUID: rx.service?.uuid.uuidString ?? req.rxServiceUUID,
          rxCharacteristicUUID: rx.uuid.uuidString,
          txServiceUUID: tx.service?.uuid.uuidString ?? req.txServiceUUID,
          txCharacteristicUUID: tx.uuid.uuidString,
          writeWithoutResponse: noResp,
          reason: "Reused saved endpoints")
        return (endpoints, rx, tx)
      }
    }
    return OBD2GattDiscovery.selectEndpoints(from: services)
  }

  private func beginInitializing(_ peripheral: CBPeripheral) {
    phase = .initializing
    statusMessage = "Initializing ELM327..."
    commandQueue.resetForConnection()
    emitStateNow()

    commandQueue.runInitSequence { [weak self] report in
      guard let self, self.activePeripheral === peripheral, self.phase == .initializing else { return }
      if !report.ecuConnected && report.steps.contains(where: { $0.error == .disconnected }) {
        self.failSetup("Disconnected during ELM327 init", cancelPeripheral: peripheral)
        return
      }
      self.initReport = report
      self.supportedPids = ELM327Schedule.sortSupportedPids(report.supportedPids)
      self.pidModes = ELM327Schedule.defaultPidModes(supportedPids: self.supportedPids)
      self.connectedDeviceId = peripheral.identifier.uuidString
      self.connectedDeviceName = self.pendingConnectName ?? peripheral.name
      self.connectingDeviceId = nil
      self.phase = .healthCheck
      self.statusMessage = "Connected (\(report.protocolName ?? "OBD2"))"
      if let endpoints = self.selectedEndpoints {
        self.saveReconnectProfile(peripheral: peripheral, endpoints: endpoints)
      }
      self.emitStateNow()

      self.commandQueue.runHealthCheck(supportedPids: self.supportedPids) { [weak self] health in
        guard let self, self.activePeripheral === peripheral, self.phase == .healthCheck else { return }
        self.healthCheck = health
        self.phase = .polling
        self.consecutiveErrors = 0
        self.pollGeneration += 1
        let gen = self.pollGeneration
        self.emitStateNow()
        self.runPollSweep(generation: gen)
      }
    }
  }

  private func writePayload(_ data: Data, completion: @escaping (Error?) -> Void) {
    guard let peripheral = activePeripheral,
          peripheral.state == .connected,
          let tx = txCharacteristic,
          let endpoints = selectedEndpoints
    else {
      completion(NSError(domain: "OBD2", code: -2, userInfo: [NSLocalizedDescriptionKey: "Not connected"]))
      return
    }

    let writeType: CBCharacteristicWriteType = endpoints.writeWithoutResponse ? .withoutResponse : .withResponse
    pendingWriteChunks.removeAll()
    pendingWriteCompletion = nil
    activeWriteCompletion = nil
    // Dynamic MTU via CoreBluetooth — no hardcoded 20-byte chunking or Thread.sleep.
    let maxLen = max(1, peripheral.maximumWriteValueLength(for: writeType))
    var chunks: [Data] = []
    var offset = 0
    while offset < data.count {
      let end = min(offset + maxLen, data.count)
      chunks.append(data.subdata(in: offset..<end))
      offset = end
    }
    guard let first = chunks.first else {
      completion(nil)
      return
    }
    chunks.removeFirst()

    if writeType == .withoutResponse {
      peripheral.writeValue(first, for: tx, type: .withoutResponse)
      while peripheral.canSendWriteWithoutResponse && !chunks.isEmpty {
        let next = chunks.removeFirst()
        peripheral.writeValue(next, for: tx, type: .withoutResponse)
      }
      if chunks.isEmpty {
        completion(nil)
      } else {
        pendingWriteChunks = chunks
        pendingWriteCompletion = completion
      }
    } else {
      pendingWriteChunks = chunks
      activeWriteCompletion = completion
      peripheral.writeValue(first, for: tx, type: .withResponse)
    }
  }

  private func runPollSweep(generation gen: Int) {
    guard phase == .polling, pollGeneration == gen, activePeripheral != nil else { return }

    let fastPids = supportedPids.filter { pidModes[$0] == "fast" }
    let slowPids = supportedPids.filter { pidModes[$0] == "slow" }
    guard !fastPids.isEmpty else {
      queue.asyncAfter(deadline: .now() + .milliseconds(250)) { [weak self] in
        self?.runPollSweep(generation: gen)
      }
      return
    }

    let sweepStart = Self.nowMs()
    let chunks = ELMPidParser.chunkPids(fastPids)
    var decoded: [ELMDecodedPidValue] = []
    var sweepErrors = 0
    var sawDisconnect = false
    var lastErr: ELMErrorCode?
    var lastInvalidDetail: String?

    func completeSweep(slowPidPolled: String) {
      guard phase == .polling, pollGeneration == gen else { return }

      if sawDisconnect {
        errorMessage = "BLE link lost (DISCONNECTED)"
        beginDisconnect(reason: "Disconnected", clearError: false, allowReconnect: autoReconnectEnabled)
        return
      }

      if decoded.isEmpty && sweepErrors > 0 {
        consecutiveErrors += 1
        let codeStr = lastErr?.rawValue ?? "unknown"
        let detail = lastInvalidDetail.map { ": \($0)" } ?? ""
        errorMessage = "OBD2 read error (\(codeStr)\(detail)) \(consecutiveErrors)/\(ELM327Schedule.maxConsecutivePollErrors)"
        emitStateNow()
        if consecutiveErrors >= ELM327Schedule.maxConsecutivePollErrors {
          beginDisconnect(
            reason: "Link lost (\(codeStr)\(detail))",
            clearError: false,
            allowReconnect: autoReconnectEnabled)
          return
        }
        let backoff = ELM327Schedule.backoffMs(forConsecutiveErrors: consecutiveErrors)
        queue.asyncAfter(deadline: .now() + .milliseconds(backoff)) { [weak self] in
          self?.runPollSweep(generation: gen)
        }
        return
      }

      consecutiveErrors = 0
      let now = Self.nowMs()
      let sweepMs = Int(max(0, now - sweepStart))
      sweepTimestamps.append(now)
      sweepTimestamps.removeAll { now - $0 > 4_000 }
      sweepHz = Self.computeRollingHz(sweepTimestamps, nowMs: now)
      cmdRateHz = Self.computeRollingHz(cmdTimestamps, nowMs: now)

      emitSamples(
        timestampMs: now,
        sweepMs: sweepMs,
        fastPids: fastPids,
        decoded: decoded,
        slowPidPolled: slowPidPolled,
        sweepErrors: sweepErrors)

      // Record directly into native CSV logger so background/locked rides keep logging.
      let valueByPid = Dictionary(decoded.map { ($0.pidNumber, $0) }, uniquingKeysWith: { _, latest in latest })
      if let iat = valueByPid[0x0F]?.numericValue { lastIatC = iat }
      if let oil = valueByPid[0x5C]?.numericValue { lastOilTempC = oil }
      if let fsys = valueByPid[0x03]?.formatted { lastFuelSys = fsys }
      rideLogger.record(OBDRideCsvSample(
        timestampMs: now,
        sweepMs: sweepMs,
        rpm: valueByPid[0x0C]?.numericValue,
        speedKmh: valueByPid[0x0D]?.numericValue,
        mapKpa: valueByPid[0x0B]?.numericValue,
        throttlePct: valueByPid[0x11]?.numericValue,
        stftB1Pct: valueByPid[0x06]?.numericValue,
        iatC: lastIatC,
        oilTempC: lastOilTempC,
        fuelSys: lastFuelSys,
        slowPidPolled: slowPidPolled,
        polledPids: ELMPidParser.formatMultiPidHex(fastPids),
        sweepHz: sweepHz,
        cmdRateHz: cmdRateHz,
        interCmdDelayMs: interCmdDelayMs,
        writeNoResp: selectedEndpoints?.writeWithoutResponse ?? false,
        appState: appStateString,
        screenAwake: screenAwake,
        sweepErrors: sweepErrors))

      emitStateThrottled()

      let nextDelay = max(0, interCmdDelayMs)
      if nextDelay > 0 {
        queue.asyncAfter(deadline: .now() + .milliseconds(nextDelay)) { [weak self] in
          self?.runPollSweep(generation: gen)
        }
      } else {
        queue.async { [weak self] in
          self?.runPollSweep(generation: gen)
        }
      }
    }

    func maybePollSlow() {
      guard sweepErrors == 0,
            let dueSlow = ELM327Schedule.pickNextSlowPid(
              availableSlowPids: slowPids,
              lastPolledAtMs: lastSlowPolledAt,
              nowMs: Self.nowMs())
      else {
        return completeSweep(slowPidPolled: "")
      }
      let t0 = Self.nowMs()
      commandQueue.enqueue(command: ELMPidParser.formatPidHex(dueSlow)) { [weak self] res in
        guard let self, self.phase == .polling, self.pollGeneration == gen else { return }
        let dt = Int(max(0, Self.nowMs() - t0))
        self.recordCommandStats(elapsedMs: dt, errors: res.error == nil ? 0 : 1)
        if res.error == .disconnected {
          sawDisconnect = true
          return completeSweep(slowPidPolled: "")
        }
        self.lastSlowPolledAt[dueSlow] = Self.nowMs()
        if res.error == nil, let val = ELMPidParser.decodePidNumber(dueSlow, rawText: res.cleaned) {
          decoded.append(val)
        }
        completeSweep(slowPidPolled: ELMPidParser.formatPidHex(dueSlow))
      }
    }

    func runChunk(index: Int) {
      guard phase == .polling, pollGeneration == gen, !sawDisconnect else {
        return completeSweep(slowPidPolled: "")
      }
      guard index < chunks.count else {
        return maybePollSlow()
      }
      let chunk = chunks[index]
      let canBatch = chunk.count > 1 && chunk.allSatisfy(ELMPidCatalog.hasKnownByteCount)
      if canBatch {
        let t0 = Self.nowMs()
        let cmd = ELMPidParser.formatMultiPidHex(chunk)
        commandQueue.enqueue(command: cmd) { [weak self] res in
          guard let self, self.phase == .polling, self.pollGeneration == gen else { return }
          let dt = Int(max(0, Self.nowMs() - t0))
          self.recordCommandStats(elapsedMs: dt, errors: res.error == nil ? 0 : 1)
          if res.error == .disconnected {
            sawDisconnect = true
            lastErr = .disconnected
            return completeSweep(slowPidPolled: "")
          }
          if res.error == nil,
             let list = ELMPidParser.parseMultiPidMode01Response(requestedPids: chunk, rawText: res.lines.joined(separator: "\n"))
          {
            decoded.append(contentsOf: list)
          } else {
            sweepErrors += 1
            lastErr = res.error ?? .invalidResponse
            if res.error == nil {
              let compact = res.raw
                .replacingOccurrences(of: "\r", with: "\\r")
                .replacingOccurrences(of: "\n", with: "\\n")
              let snippet = String(compact.prefix(48))
              lastInvalidDetail = "\(cmd) -> \(snippet.isEmpty ? "empty" : snippet)"
              NSLog("[OBD2] INVALID_RESPONSE cmd=%@ raw=%@", cmd, compact)
            }
          }
          runChunk(index: index + 1)
        }
      } else {
        func runSinglePid(pidIndex: Int) {
          guard phase == .polling, pollGeneration == gen, !sawDisconnect else {
            return completeSweep(slowPidPolled: "")
          }
          guard pidIndex < chunk.count else {
            return runChunk(index: index + 1)
          }
          let pid = chunk[pidIndex]
          let t0 = Self.nowMs()
          commandQueue.enqueue(command: ELMPidParser.formatPidHex(pid)) { [weak self] res in
            guard let self, self.phase == .polling, self.pollGeneration == gen else { return }
            let dt = Int(max(0, Self.nowMs() - t0))
            self.recordCommandStats(elapsedMs: dt, errors: res.error == nil ? 0 : 1)
            if res.error == .disconnected {
              sawDisconnect = true
              lastErr = .disconnected
              return completeSweep(slowPidPolled: "")
            }
            if res.error == nil, let val = ELMPidParser.decodePidNumber(pid, rawText: res.cleaned) {
              decoded.append(val)
            } else {
              sweepErrors += 1
              lastErr = res.error ?? .invalidResponse
              if res.error == nil {
                let cmd = ELMPidParser.formatPidHex(pid)
                let compact = res.raw
                  .replacingOccurrences(of: "\r", with: "\\r")
                  .replacingOccurrences(of: "\n", with: "\\n")
                let snippet = String(compact.prefix(48))
                lastInvalidDetail = "\(cmd) -> \(snippet.isEmpty ? "empty" : snippet)"
                NSLog("[OBD2] INVALID_RESPONSE cmd=%@ raw=%@", cmd, compact)
              }
            }
            runSinglePid(pidIndex: pidIndex + 1)
          }
        }
        runSinglePid(pidIndex: 0)
      }
    }

    runChunk(index: 0)
  }

  private func recordCommandStats(elapsedMs: Int, errors: Int) {
    let now = Self.nowMs()
    totalCommands += 1
    totalErrors += errors
    cmdTimestamps.append(now)
    cmdTimestamps.removeAll { now - $0 > 4_000 }
    minLatencyMs = minLatencyMs.map { min($0, elapsedMs) } ?? elapsedMs
    maxLatencyMs = maxLatencyMs.map { max($0, elapsedMs) } ?? elapsedMs
    if let avg = avgLatencyMs {
      avgLatencyMs = Int((Double(avg * max(1, totalCommands - 1) + elapsedMs) / Double(totalCommands)).rounded())
    } else {
      avgLatencyMs = elapsedMs
    }
  }

  // MARK: - Event emission (throttled state + batched parsed samples)

  private var stateSnapshot: [String: Any] {
    let sortedDevices = discovered.values
      .sorted { $0.rssi > $1.rssi }
      .map(\.dictionary)
    var modeMap: [String: String] = [:]
    for (k, v) in pidModes { modeMap[String(k)] = v }

    return [
      "phase": phase.rawValue,
      "bleState": bleState,
      "isScanning": phase == .scanning,
      "isPolling": phase == .polling,
      "reconnecting": reconnecting,
      "reconnectAttempt": reconnectAttempt,
      "devices": sortedDevices,
      "connectedDeviceId": connectedDeviceId ?? NSNull(),
      "connectedDeviceName": connectedDeviceName ?? NSNull(),
      "connectingDeviceId": connectingDeviceId ?? NSNull(),
      "endpoints": selectedEndpoints?.dictionary ?? NSNull(),
      "writeWithoutResponse": selectedEndpoints?.writeWithoutResponse ?? false,
      "initReport": initReport?.dictionary ?? NSNull(),
      "healthCheck": healthCheck?.dictionary ?? NSNull(),
      "supportedPids": supportedPids,
      "pidModes": modeMap,
      "statusMessage": statusMessage,
      "errorMessage": errorMessage ?? NSNull(),
      "sweepHz": sweepHz,
      "cmdRateHz": cmdRateHz,
      "avgLatencyMs": avgLatencyMs ?? NSNull(),
      "minLatencyMs": minLatencyMs ?? NSNull(),
      "maxLatencyMs": maxLatencyMs ?? NSNull(),
      "totalCommands": totalCommands,
      "totalErrors": totalErrors,
    ]
  }

  private func emitStateThrottled() {
    guard isObserving else { return }
    let now = ProcessInfo.processInfo.systemUptime
    let elapsed = now - lastStateEmitTime
    if elapsed >= Self.stateThrottleInterval {
      emitStateNow()
      return
    }
    guard stateEmitWork == nil else { return }
    let delay = Self.stateThrottleInterval - elapsed
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.stateEmitWork = nil
      self.emitStateNow()
    }
    stateEmitWork = work
    queue.asyncAfter(deadline: .now() + delay, execute: work)
  }

  private func emitStateNow() {
    stateEmitWork?.cancel()
    stateEmitWork = nil
    guard isObserving, let bridge else { return }
    lastStateEmitTime = ProcessInfo.processInfo.systemUptime
    let body = stateSnapshot
    bridge.sendEvent(withName: "obd2State", body: body)
  }

  private func emitSamples(
    timestampMs: Int64,
    sweepMs: Int,
    fastPids: [Int],
    decoded: [ELMDecodedPidValue],
    slowPidPolled: String,
    sweepErrors: Int
  ) {
    guard isObserving, let bridge else { return }
    let body: [String: Any] = [
      "timestampMs": timestampMs,
      "sweepMs": sweepMs,
      "fastPids": fastPids,
      "decoded": decoded.map(\.dictionary),
      "slowPidPolled": slowPidPolled,
      "sweepErrors": sweepErrors,
      "sweepHz": sweepHz,
      "cmdRateHz": cmdRateHz,
      "avgLatencyMs": avgLatencyMs ?? NSNull(),
      "minLatencyMs": minLatencyMs ?? NSNull(),
      "maxLatencyMs": maxLatencyMs ?? NSNull(),
      "totalCommands": totalCommands,
      "totalErrors": totalErrors,
      "writeWithoutResponse": selectedEndpoints?.writeWithoutResponse ?? false,
    ]
    bridge.sendEvent(withName: "obd2Samples", body: body)
  }

  // MARK: - Helpers

  private static func parseEndpoints(_ raw: NSDictionary?) -> PendingEndpoints? {
    guard let raw,
          let rx = raw["rx"] as? NSDictionary,
          let tx = raw["tx"] as? NSDictionary,
          let rxSvc = rx["serviceUUID"] as? String,
          let rxChar = rx["characteristicUUID"] as? String,
          let txSvc = tx["serviceUUID"] as? String,
          let txChar = tx["characteristicUUID"] as? String
    else { return nil }
    return PendingEndpoints(
      rxServiceUUID: rxSvc,
      rxCharacteristicUUID: rxChar,
      txServiceUUID: txSvc,
      txCharacteristicUUID: txChar,
      writeWithoutResponse: raw["writeWithoutResponse"] as? Bool)
  }

  private static func stateString(_ state: CBManagerState) -> String {
    switch state {
    case .poweredOn: return "on"
    case .poweredOff: return "off"
    case .unauthorized: return "unauthorized"
    case .unsupported: return "unsupported"
    case .resetting: return "resetting"
    default: return "unknown"
    }
  }

  private func bleStateErrorMessage(_ state: CBManagerState) -> String {
    switch state {
    case .unauthorized: return "Bluetooth permission denied"
    case .poweredOff: return "Bluetooth is turned off"
    default: return "Bluetooth is unavailable"
    }
  }

  private static func nowMs() -> Int64 {
    Int64(Date().timeIntervalSince1970 * 1000)
  }

  private static func computeRollingHz(_ timestamps: [Int64], nowMs: Int64) -> Double {
    guard timestamps.count >= 2 else { return 0 }
    let oldest = timestamps[0]
    let spanSec = Double(max(1, nowMs - oldest)) / 1000.0
    return ((Double(timestamps.count - 1) / spanSec) * 10).rounded() / 10
  }
}
