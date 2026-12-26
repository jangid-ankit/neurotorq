import CoreBluetooth
import Security
import UIKit

/// App-owned so an iOS Bluetooth restoration launch works before React mounts.
final class HondaBTUManager: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
  static let shared = HondaBTUManager()
  static let restorationID = "NeuroTorq.HondaBTU.central"
  private static let targetName = "HONDA BTU F7EB"
  private static let vehicle = CBUUID(string: "4D87B1EA-528B-4798-B002-E2E1442A2E86")
  private static let security = CBUUID(string: "592C1017-9C7B-4A35-ABA6-F268592FB8FC")
  private static let assignment = CBUUID(string: "F0746E98-61D6-4570-BE7E-7635C65C21CB")
  private static let data = CBUUID(string: "8536E103-6771-4D4B-9702-287CB5E1340F")

  private enum Channel: String, CaseIterable {
    case status = "A65B7152"
    case control = "4FA28B27"
    case source = "EBB3656F"
    case assign = "4F5FBE6B"
    case buttons = "6C060578"
    case mode = "D2E23443"

    var service: CBUUID {
      switch self {
      case .status, .control, .source: return security
      case .assign: return assignment
      case .buttons, .mode: return data
      }
    }

    var properties: CBCharacteristicProperties {
      switch self {
      case .status, .source: return .read
      case .control: return .write
      case .buttons: return .notify
      case .assign, .mode: return [.notify, .writeWithoutResponse]
      }
    }
  }

  private enum Phase {
    case idle, discovering, status
    case exchange(SecKey)
    case validate(Data)
    case subscribing, assigning, assigned, requestingMode, ready
  }

  private let defaults = UserDefaults.standard
  // Connection consent is scoped to this process. A persisted switch from
  // an earlier ride must never initiate BLE work on a normal app launch.
  private var enabled = false
  private var pairingAllowed = false
  private var canRequestMode: Bool {
    if case .assigned = phase { return true }
    return false
  }
  private var savedID: UUID? {
    defaults.string(forKey: "honda.id").flatMap(UUID.init(uuidString:))
  }
  private var central: CBCentralManager?
  private var bike: CBPeripheral?
  private var phase = Phase.idle
  private var channels: [Channel: CBCharacteristic] = [:]
  private var remaining = Set<CBUUID>()
  private var subscriptions = Set<Channel>()
  private var writes: [(Channel, Data)] = []
  private var timeout: DispatchWorkItem?
  private var release: DispatchWorkItem?
  private var reconnectWork: DispatchWorkItem?
  private var lastDisconnectAt: TimeInterval = 0
  private var ent = HondaENT()
  private var trace = HondaButtonTrace()
  private var allowTap: Bool { defaults.object(forKey: "honda.allowTap") as? Bool ?? true }
  private var state = "Off"
  private var packet = "—"
  private var gesture = "—"
  weak var bridge: HondaBTUModule?

  var snapshot: [String: Any] {
    [
      "canRequestMode": canRequestMode,
      "enabled": enabled, "state": state, "packet": packet, "gesture": gesture,
      "allowTap": allowTap, "recent": trace.recent, "count": trace.count,
      "device": bike?.name ?? Self.targetName,
    ]
  }

  private func update(_ message: String? = nil) {
    if let message { state = message }
    bridge?.sendEvent(withName: "hondaState", body: snapshot)
  }

  static func shouldRestore(_ identifiers: [String]?, wasEnabled: Bool, savedID: UUID?) -> Bool {
    wasEnabled && savedID != nil && identifiers?.contains(restorationID) == true
  }

  func restoreIfEnabled(_ identifiers: [String]?) {
    guard Self.shouldRestore(identifiers, wasEnabled: defaults.bool(forKey: "honda.enabled"),
                             savedID: savedID) else { return }
    enabled = true
    start()
  }

  func setAllowTap(_ value: Bool) {
    // Do not reinterpret a pending press when the rider changes the setting.
    release?.cancel()
    release = nil
    _ = ent.release()
    defaults.set(value, forKey: "honda.allowTap")
    update()
  }

  func setEnabled(_ value: Bool) {
    guard enabled != value else { return }
    if value {
      enabled = true
      pairingAllowed = true
      defaults.set(true, forKey: "honda.enabled")
      start()
    } else {
      stopConnection()
      update("Off")
    }
  }

  private func stopConnection() {
    enabled = false
    pairingAllowed = false
    defaults.set(false, forKey: "honda.enabled")
    // Keep the peripheral identity and Keychain binding across retries.
    central?.stopScan()
    if let bike { central?.cancelPeripheralConnection(bike) }
    bike = nil
    reset()
  }

  private func start() {
    if let central {
      centralManagerDidUpdateState(central)
      return
    }
    NotificationCenter.default.addObserver(
      self, selector: #selector(refreshScan),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(refreshScan),
      name: UIApplication.didBecomeActiveNotification, object: nil)
    central = CBCentralManager(
      delegate: self, queue: .main,
      options: [
        CBCentralManagerOptionRestoreIdentifierKey: Self.restorationID
      ])
  }

  @objc private func refreshScan() {
    guard enabled, bike == nil, let central, central.state == .poweredOn else { return }
    central.stopScan()
    // Background scans require the advertised service. Foreground also accepts name-only ads.
    let foreground = UIApplication.shared.applicationState == .active
    central.scanForPeripherals(withServices: foreground ? nil : [Self.vehicle])
    update("Scanning")
  }

  func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
    let restored = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral]
    bike = restored?.first { $0.identifier == savedID }
    bike?.delegate = self
  }

  func centralManagerDidUpdateState(_ central: CBCentralManager) {
    guard enabled else { return }
    guard central.state == .poweredOn else {
      reset()
      bike = nil
      update(
        central.state == .unauthorized ? "Bluetooth permission denied" : "Bluetooth unavailable")
      return
    }
    if bike == nil, let savedID {
      bike = central.retrievePeripherals(withIdentifiers: [savedID]).first
    }
    if let bike { connect(bike) } else { refreshScan() }
  }

  func centralManager(
    _ central: CBCentralManager, didDiscover p: CBPeripheral,
    advertisementData ad: [String: Any], rssi RSSI: NSNumber
  ) {
    guard enabled, bike == nil else { return }
    let name = ad[CBAdvertisementDataLocalNameKey] as? String ?? p.name
    let services = ad[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
    guard name?.hasPrefix("HONDA BTU") == true || services.contains(Self.vehicle) else { return }
    // Never provision an arbitrary nearby rider's BTU.
    if let savedID {
      guard p.identifier == savedID else { return }
    } else if name != Self.targetName {
      return
    }
    connect(p)
  }

  private func connect(_ p: CBPeripheral) {
    guard let central else { return }
    central.stopScan()
    bike = p
    defaults.set(p.identifier.uuidString, forKey: "honda.id")
    p.delegate = self
    update("Connecting")
    if p.state == .connected {
      centralManager(central, didConnect: p)
    } else if p.state != .connecting {
      central.connect(p)
    }
  }

  func centralManager(_ central: CBCentralManager, didConnect p: CBPeripheral) {
    guard enabled, p === bike, case .idle = phase else { return }
    reset()
    trace = HondaButtonTrace()
    packet = "—"
    gesture = "—"
    phase = .discovering
    update("Discovering services")
    remaining = [Self.security, Self.assignment, Self.data]
    p.discoverServices(Array(remaining))
    let work = DispatchWorkItem { [weak self] in
      self?.fail("Setup timed out. Toggle the switch to retry.")
    }
    timeout = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 45, execute: work)
  }

  func centralManager(_ central: CBCentralManager, didFailToConnect p: CBPeripheral, error: Error?)
  {
    guard p === bike else { return }
    fail(error?.localizedDescription ?? "Could not connect. Toggle the switch to retry.")
  }

  func centralManager(
    _ central: CBCentralManager, didDisconnectPeripheral p: CBPeripheral, error: Error?
  ) {
    guard p === bike else { return }
    // Keep ignition-cycle reconnect after a working session or mode request.
    // A disconnect during initial auth/setup must not cause a tight retry loop.
    switch phase {
    case .ready, .assigned, .requestingMode:
      let now = ProcessInfo.processInfo.systemUptime
      let rapidDrop = now - lastDisconnectAt < 5.0
      lastDisconnectAt = now
      reset()
      bike = nil
      guard enabled && central.state == .poweredOn else { return }
      if rapidDrop {
        update("Disconnected · reconnecting")
        let work = DispatchWorkItem { [weak self] in
          guard let self, self.enabled, let central = self.central,
                central.state == .poweredOn, self.bike == nil
          else { return }
          self.reconnectWork = nil
          self.connect(p)
        }
        reconnectWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
      } else {
        connect(p)
      }
    default:
      fail(error?.localizedDescription ?? "Disconnected during setup. Toggle the switch to retry.")
    }
  }

  private func reset() {
    timeout?.cancel()
    timeout = nil
    release?.cancel()
    release = nil
    reconnectWork?.cancel()
    reconnectWork = nil
    _ = ent.release()
    phase = .idle
    channels.removeAll()
    remaining.removeAll()
    subscriptions.removeAll()
    writes.removeAll()
  }

  // During ignition-off, pending GATT operations can fail before didDisconnect.
  // Keep the reconnect preference and let the central handle the disconnect.
  private func handleError(_ error: Error, from p: CBPeripheral) {
    guard p.state == .connected else { return }
    fail(error.localizedDescription)
  }

  private func fail(_ message: String) {
    let stage = state
    stopConnection()
    update("\(stage) · \(message)")
  }

  func peripheral(_ p: CBPeripheral, didDiscoverServices error: Error?) {
    guard p === bike, case .discovering = phase else { return }
    let services = (p.services ?? []).filter { remaining.contains($0.uuid) }
    if let error { return handleError(error, from: p) }
    guard services.count == remaining.count else {
      return fail("Missing Honda SAB services")
    }
    for service in services { p.discoverCharacteristics(nil, for: service) }
  }

  func peripheral(
    _ p: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?
  ) {
    guard p === bike, remaining.remove(service.uuid) != nil else { return }
    if let error { return handleError(error, from: p) }
    for channel in Channel.allCases where channel.service == service.uuid {
      let matches = (service.characteristics ?? []).filter {
        $0.uuid.uuidString.hasPrefix(channel.rawValue + "-")
          && $0.properties.contains(channel.properties)
      }
      guard matches.count == 1 else {
        return fail("Unexpected SAB characteristic \(channel.rawValue)")
      }
      channels[channel] = matches[0]
    }
    guard remaining.isEmpty, let status = channels[.status] else { return }
    phase = .status
    update("Authenticating")
    p.readValue(for: status)
  }

  private func authenticate(_ p: CBPeripheral, _ c: CBCharacteristic, _ value: Data) throws {
    guard let control = channels[.control] else { return }
    let key: Data
    switch phase {
    case .status where c === channels[.status]:
      if value == Data([0]) {
        guard pairingAllowed else {
          return fail("Bike has no pairing. Connect manually while parked.")
        }
        let rsa = try HondaCrypto.makeRSAKey()
        let command = try HondaCrypto.secureExchangeCommand(privateKey: rsa)
        guard command.count == 129, p.maximumWriteValueLength(for: .withResponse) >= command.count
        else {
          return fail("Cannot send SAB key exchange")
        }
        phase = .exchange(rsa)
        p.writeValue(command, for: control, type: .withResponse)
        return
      }
      guard value == Data([1]) else { return fail("Unknown BTU security status") }
      key = try HondaKeychain.load(p.identifier)
    case .exchange(let rsa) where c === channels[.source]:
      key = try HondaCrypto.aesKey(fromExchangeResponse: value, privateKey: rsa)
      try HondaKeychain.save(key, for: p.identifier)
    case .validate(let session) where c === channels[.source]:
      _ = try HondaCrypto.checkValidationResponse(value, key: session)
      pairingAllowed = false
      phase = .subscribing
      update("Setting up buttons")
      subscriptions = [.buttons, .mode, .assign]
      for channel in subscriptions {
        guard let characteristic = channels[channel] else {
          return fail("Missing notification channel")
        }
        if characteristic.isNotifying {
          // Restored peripherals may still have their previous subscriptions.
          subscriptions.remove(channel)
        } else {
          p.setNotifyValue(true, for: characteristic)
        }
      }
      if subscriptions.isEmpty { assignSelect(p) }
      return
    default: return
    }
    phase = .validate(key)
    p.writeValue(try HondaCrypto.validationCommand(key: key), for: control, type: .withResponse)
  }

  func peripheral(_ p: CBPeripheral, didWriteValueFor c: CBCharacteristic, error: Error?) {
    guard p === bike, c === channels[.control], let source = channels[.source] else { return }
    if let error { return handleError(error, from: p) }
    p.readValue(for: source)
  }

  func peripheral(
    _ p: CBPeripheral, didUpdateNotificationStateFor c: CBCharacteristic, error: Error?
  ) {
    guard p === bike, let channel = channels.first(where: { $0.value === c })?.key else { return }
    if let error { return handleError(error, from: p) }
    guard c.isNotifying else { return fail("Notifications stopped") }
    guard subscriptions.remove(channel) != nil, subscriptions.isEmpty else { return }
    assignSelect(p)
  }

  private func assignSelect(_ p: CBPeripheral) {
    phase = .assigning
    update("Registering ENT")
    // Function registration, little-endian request 1, Select, simple assignment.
    writes = [(.assign, Data([1, 1, 0, 4, 2]))]
    peripheralIsReady(toSendWriteWithoutResponse: p)
  }

  // Requesting SAB mode changes the dash. Never send it as a side effect
  // of authentication, restoration, or an ignition-cycle reconnect.
  func requestPhoneMode() {
    guard canRequestMode, let bike, bike.state == .connected,
          UIApplication.shared.applicationState == .active else { return }
    timeout?.cancel()
    phase = .requestingMode
    update("Requesting phone mode")
    writes.append((.mode, Data([10, 2])))
    peripheralIsReady(toSendWriteWithoutResponse: bike)
    let work = DispatchWorkItem { [weak self] in
      guard let self, case .requestingMode = self.phase else { return }
      self.waitForMode("Phone mode timed out. Check the bike and retry.")
    }
    timeout = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: work)
  }

  private func waitForMode(_ message: String) {
    timeout?.cancel()
    writes.removeAll { $0.0 == .mode }
    phase = .assigned
    update(message)
  }

  func peripheralIsReady(toSendWriteWithoutResponse p: CBPeripheral) {
    guard p === bike else { return }
    while p.canSendWriteWithoutResponse, let (channel, bytes) = writes.first,
      let c = channels[channel]
    {
      writes.removeFirst()
      p.writeValue(bytes, for: c, type: .withoutResponse)
    }
  }

  func peripheral(_ p: CBPeripheral, didUpdateValueFor c: CBCharacteristic, error: Error?) {
    guard p === bike else { return }
    if let error { return handleError(error, from: p) }
    guard let bytes = c.value else { return fail("Empty BTU response") }
    if c === channels[.status] || c === channels[.source] {
      do { try authenticate(p, c, bytes) } catch { fail(String(describing: error)) }
    } else if c === channels[.assign], case .assigning = phase, bytes.starts(with: [1, 1, 0]) {
      guard bytes.count >= 4, [1, 13].contains(bytes[3]) else {
        return fail("ENT assignment rejected")
      }
      writes = [(.assign, Data([3]))]
      peripheralIsReady(toSendWriteWithoutResponse: p)
      waitForMode("Connected · ENT registered")
    } else if c === channels[.mode], case .requestingMode = phase, bytes.starts(with: [10, 2]) {
      guard bytes.count >= 3, bytes[2] == 1 else {
        return waitForMode("Phone mode rejected. Check the bike and retry.")
      }
      timeout?.cancel()
      phase = .ready
      update("Ready")
    } else if c === channels[.buttons] {
      switch phase {
      case .assigned, .requestingMode, .ready: break
      default: return
      }
      if bytes == Data([10]) {
        // Clear any in-flight tap press so a ghost ENT short cannot fire 0.5s later.
        release?.cancel()
        release = nil
        _ = ent.release()
        waitForMode("Connected · bike mode")
        return
      } else if bytes == Data([9]) || bytes == Data([4]) {
        // A real Select notification proves the BTU already forwards ENT.
        timeout?.cancel()
        writes.removeAll { $0.0 == .mode }
        phase = .ready
        state = "Ready"
      }
      handleButton(bytes)
    }
  }

  private func handleButton(_ bytes: Data) {
    packet = bytes.map { String(format: "%02X", $0) }.joined(separator: " ")
    release?.cancel()
    let now = ProcessInfo.processInfo.systemUptime
    trace.record(packet, at: now)
    report(ent.receive(bytes, at: now))
    if bytes == Data([4]) {
      let work = DispatchWorkItem { [weak self] in
        guard let self else { return }
        self.report(self.ent.release())
      }
      release = work
      DispatchQueue.main.asyncAfter(deadline: .now() + HondaENT.releaseGap, execute: work)
    }
  }

  private func report(_ result: HondaENT.Gesture?) {
    if let result { gesture = "ENT " + result.rawValue }
    update()
    if result?.requestsVoice(allowTap: allowTap) == true { requestVoice() }
  }

  func requestVoice() {
    bridge?.sendEvent(withName: "hondaVoice", body: nil)
  }
}
