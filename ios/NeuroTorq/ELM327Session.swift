import Foundation

enum ELMErrorCode: String {
  case noData = "NO_DATA"
  case unableToConnect = "UNABLE_TO_CONNECT"
  case unknownCommand = "UNKNOWN_COMMAND"
  case canError = "CAN_ERROR"
  case busError = "BUS_ERROR"
  case stopped = "STOPPED"
  case bufferFull = "BUFFER_FULL"
  case adapterError = "ADAPTER_ERROR"
  case timeout = "TIMEOUT"
  case disconnected = "DISCONNECTED"
  case invalidResponse = "INVALID_RESPONSE"
}

struct ELMRawCommandResult {
  let command: String
  let raw: String
  let cleaned: String
  let lines: [String]
  let error: ELMErrorCode?
  let elapsedMs: Int
  let timestampMs: Int64
}

struct ELMInitStepResult {
  let command: String
  let optional: Bool
  let ok: Bool
  let raw: String
  let error: ELMErrorCode?

  var dictionary: [String: Any] {
    var dict: [String: Any] = [
      "command": command,
      "optional": optional,
      "ok": ok,
      "raw": raw,
    ]
    dict["error"] = error?.rawValue ?? NSNull()
    return dict
  }
}

struct ELMInitReport {
  let adapterVersion: String?
  let protocolName: String?
  let supportedPids01To20: [Int]?
  let supportedPids: [Int]
  let supportedPidBlocks: [String: [Int]]
  let ecuConnected: Bool
  let steps: [ELMInitStepResult]

  var dictionary: [String: Any] {
    [
      "adapterVersion": adapterVersion ?? NSNull(),
      "protocol": protocolName ?? NSNull(),
      "supportedPids01To20": supportedPids01To20 ?? NSNull(),
      "supportedPids": supportedPids,
      "supportedPidBlocks": supportedPidBlocks,
      "ecuConnected": ecuConnected,
      "steps": steps.map { $0.dictionary },
    ]
  }
}

struct ELMDecodedPidValue: Equatable {
  let pidNumber: Int
  let command: String
  let name: String
  let unit: String
  let numericValue: Double?
  let formatted: String
  let rawHex: String
  let known: Bool

  var dictionary: [String: Any] {
    [
      "pidNumber": pidNumber,
      "command": command,
      "name": name,
      "unit": unit,
      "numericValue": numericValue ?? NSNull(),
      "formatted": formatted,
      "rawHex": rawHex,
      "known": known,
    ]
  }
}

struct ELMHealthCheck {
  var milOn: Bool?
  var dtcCount: Int?
  var milDistanceKm: Double?
  var obdStandard: String?
  var checkedAtMs: Int64

  var dictionary: [String: Any] {
    [
      "milOn": milOn ?? NSNull(),
      "dtcCount": dtcCount ?? NSNull(),
      "milDistanceKm": milDistanceKm ?? NSNull(),
      "obdStandard": obdStandard ?? NSNull(),
      "checkedAtMs": checkedAtMs,
    ]
  }
}

// MARK: - Error backoff & schedule constants

enum ELM327Schedule {
  static let onceOnConnectPids: [Int] = [0x01, 0x21, 0x1C]
  static let corePidNumbers: [Int] = [0x0C, 0x0D, 0x0B, 0x11]
  static let fastTierPids: Set<Int> = [0x0C, 0x0D, 0x0B, 0x06, 0x11]
  static let slowTierPids: Set<Int> = [0x03, 0x5C, 0x0F]
  static let maxPidsPerBatch = 6
  static let defaultSlowIntervalMs: Int64 = 5_000
  static let slowPidIntervalMs: [Int: Int64] = [
    0x06: 5_000,   // STFT B1
    0x03: 10_000,  // Fuel System Status
    0x5C: 20_000,  // Engine Oil Temp
    0x0F: 20_000,  // Intake Air Temp
  ]

  static let defaultTimeoutMs = 2_500
  static let resetTimeoutMs = 3_500
  static let ecuProbeTimeoutMs = 6_000
  static let bitmapOffsets: [Int] = [0x00, 0x20, 0x40, 0x60]

  static let initSequence: [(command: String, optional: Bool, timeoutMs: Int)] = [
    ("ATZ", false, resetTimeoutMs),
    ("ATE0", false, defaultTimeoutMs),
    ("ATL0", false, defaultTimeoutMs),
    ("ATS0", true, defaultTimeoutMs),
    ("ATH0", true, defaultTimeoutMs),
    ("ATSP0", false, defaultTimeoutMs),
    ("ATAT2", true, defaultTimeoutMs),
  ]

  static let errorBackoffBaseMs = 250
  static let errorBackoffMaxMs = 2_000
  static let maxConsecutivePollErrors = 4

  static func backoffMs(forConsecutiveErrors count: Int) -> Int {
    guard count > 0 else { return 0 }
    let exponent = min(count - 1, 3)
    return min(errorBackoffMaxMs, errorBackoffBaseMs * (1 << exponent))
  }

  static func slowIntervalMs(for pid: Int) -> Int64 {
    slowPidIntervalMs[pid] ?? defaultSlowIntervalMs
  }

  static func sortSupportedPids(_ pidNumbers: [Int]) -> [Int] {
    var coreOrder: [Int: Int] = [:]
    for (idx, pid) in corePidNumbers.enumerated() {
      coreOrder[pid] = idx
    }
    return pidNumbers.sorted { a, b in
      let aCore = coreOrder[a]
      let bCore = coreOrder[b]
      if let aCore, let bCore { return aCore < bCore }
      if aCore != nil { return true }
      if bCore != nil { return false }
      let aKnown = ELMPidCatalog.entries[a] != nil ? 0 : 1
      let bKnown = ELMPidCatalog.entries[b] != nil ? 0 : 1
      if aKnown != bKnown { return aKnown < bKnown }
      return a < b
    }
  }

  static func defaultPidModes(supportedPids: [Int]) -> [Int: String] {
    var modes: [Int: String] = [:]
    for pid in supportedPids {
      if fastTierPids.contains(pid) {
        modes[pid] = "fast"
      } else if slowTierPids.contains(pid) {
        modes[pid] = "slow"
      } else {
        modes[pid] = "off"
      }
    }
    return modes
  }

  static func pickNextSlowPid(
    availableSlowPids: [Int],
    lastPolledAtMs: [Int: Int64],
    nowMs: Int64
  ) -> Int? {
    var bestPid: Int?
    var bestOverdue: Int64 = -1
    for pid in availableSlowPids {
      let interval = slowIntervalMs(for: pid)
      let last = lastPolledAtMs[pid] ?? 0
      let overdue = nowMs - last - interval
      if overdue >= 0 && overdue > bestOverdue {
        bestOverdue = overdue
        bestPid = pid
      }
    }
    return bestPid
  }
}

// MARK: - Frame buffer

final class ELMFrameBuffer {
  private var buffer = ""

  func pushBytes(_ data: Data) -> [String] {
    pushText(ELMPidParser.decodeAscii(data))
  }

  func pushText(_ chunk: String) -> [String] {
    buffer.append(chunk)
    var frames: [String] = []
    while let range = buffer.range(of: ">") {
      let frame = String(buffer[..<range.lowerBound])
      frames.append(frame)
      buffer.removeSubrange(...range.lowerBound)
    }
    return frames
  }

  func peek() -> String { buffer }

  func clear() { buffer.removeAll(keepingCapacity: true) }
}

// MARK: - PID catalog (parity with src/obd/pids.ts)

struct ELMPidCatalogEntry {
  let pidNumber: Int
  let name: String
  let shortName: String
  let byteCount: Int
  let unit: String
  let core: Bool
  let decodeNumeric: (([UInt8]) -> Double)?
  let format: (([UInt8]) -> String)?
}

enum ELMPidCatalog {
  static let supportedBitmapPids: Set<Int> = [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0]

  private static let obdStandards: [UInt8: String] = [
    1: "OBD-II CARB", 2: "OBD EPA", 3: "OBD + OBD-II", 4: "OBD-I",
    5: "Not OBD", 6: "EOBD", 7: "EOBD + OBD-II", 8: "EOBD + OBD",
    9: "EOBD + OBD + OBD-II", 10: "JOBD", 11: "JOBD + OBD-II", 12: "JOBD + EOBD",
    13: "JOBD + EOBD + OBD-II", 17: "EMD", 18: "EMD+", 28: "OBDBr-1",
    29: "OBDBr-2", 30: "KOBD", 31: "IOBD I", 32: "IOBD II",
    33: "HD EOBD-IV", 35: "EURO V / BS6+",
  ]

  private static let fuelSystemStatus: [UInt8: String] = [
    0: "Off", 1: "Open (cold)", 2: "Closed (O2)",
    4: "Open (load/cut)", 8: "Open (fault)", 16: "Closed (O2 fault)",
  ]

  private static let fuelTypeMap: [UInt8: String] = [
    1: "Gasoline", 2: "Methanol", 3: "Ethanol", 4: "Diesel",
    5: "LPG", 6: "CNG", 8: "Electric", 9: "Bifuel Gas",
  ]

  private static func round1(_ v: Double) -> Double { (v * 10).rounded() / 10 }
  private static func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }
  private static func fuelTrim(_ b: UInt8) -> Double { round1(((Double(b) - 128) * 100) / 128) }
  private static func u16(_ a: UInt8, _ b: UInt8) -> Double { Double(Int(a) * 256 + Int(b)) }
  private static func hexBytes(_ bytes: [UInt8]) -> String {
    bytes.map { String(format: "%02X", $0) }.joined(separator: " ")
  }
  private static func formatO2Narrow(_ b: [UInt8]) -> String {
    let v = round2(Double(b[0]) / 200)
    if b[1] == 0xFF { return String(format: "%.2f V (no trim)", v) }
    let trim = fuelTrim(b[1])
    let sign = trim >= 0 ? "+" : ""
    return String(format: "%.2f V / %@%.1f%%", v, sign, trim)
  }
  private static func formatO2Wide(_ b: [UInt8]) -> String {
    let lambda = round2((u16(b[0], b[1]) * 2) / 65536)
    let v = round2((u16(b[2], b[3]) * 8) / 65536)
    return String(format: "λ %.2f / %.2f V", lambda, v)
  }
  private static func formatMonitor(_ b: [UInt8]) -> String {
    let mil = (b[0] & 0x80) != 0 ? "ON" : "OFF"
    let dtc = Int(b[0] & 0x7F)
    return "MIL \(mil) · \(dtc) DTC"
  }
  private static func formatRpm(_ b: [UInt8]) -> String {
    let val = Int((u16(b[0], b[1]) / 4).rounded())
    let fmt = NumberFormatter()
    fmt.numberStyle = .decimal
    return fmt.string(from: NSNumber(value: val)) ?? "\(val)"
  }
  private static func formatNumeric(_ val: Double, unit: String) -> String {
    let formatted: String
    if val.rounded() == val {
      formatted = String(format: "%.0f", val)
    } else {
      formatted = String(val)
    }
    return unit.isEmpty ? formatted : "\(formatted) \(unit)"
  }

  static let entries: [Int: ELMPidCatalogEntry] = {
    let list: [ELMPidCatalogEntry] = [
      .init(pidNumber: 0x01, name: "Monitor Status", shortName: "Monitor", byteCount: 4, unit: "", core: false, decodeNumeric: nil, format: formatMonitor),
      .init(pidNumber: 0x02, name: "Freeze DTC", shortName: "Freeze DTC", byteCount: 2, unit: "", core: false, decodeNumeric: nil, format: hexBytes),
      .init(pidNumber: 0x03, name: "Fuel System Status", shortName: "Fuel Sys", byteCount: 2, unit: "", core: false, decodeNumeric: nil, format: { fuelSystemStatus[$0[0]] ?? "Code \($0[0])" }),
      .init(pidNumber: 0x04, name: "Calculated Engine Load", shortName: "Load", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x05, name: "Coolant Temp", shortName: "Coolant", byteCount: 1, unit: "°C", core: false, decodeNumeric: { Double($0[0]) - 40 }, format: nil),
      .init(pidNumber: 0x06, name: "Short-Term Fuel Trim B1", shortName: "STFT B1", byteCount: 1, unit: "%", core: false, decodeNumeric: { fuelTrim($0[0]) }, format: nil),
      .init(pidNumber: 0x07, name: "Long-Term Fuel Trim B1", shortName: "LTFT B1", byteCount: 1, unit: "%", core: false, decodeNumeric: { fuelTrim($0[0]) }, format: nil),
      .init(pidNumber: 0x0A, name: "Fuel Pressure", shortName: "Fuel P", byteCount: 1, unit: "kPa", core: false, decodeNumeric: { Double($0[0]) * 3 }, format: nil),
      .init(pidNumber: 0x0B, name: "Intake MAP", shortName: "MAP", byteCount: 1, unit: "kPa", core: true, decodeNumeric: { Double($0[0]) }, format: nil),
      .init(pidNumber: 0x0C, name: "Engine RPM", shortName: "RPM", byteCount: 2, unit: "rpm", core: true, decodeNumeric: { u16($0[0], $0[1]) / 4 }, format: formatRpm),
      .init(pidNumber: 0x0D, name: "Vehicle Speed", shortName: "Speed", byteCount: 1, unit: "km/h", core: true, decodeNumeric: { Double($0[0]) }, format: nil),
      .init(pidNumber: 0x0E, name: "Timing Advance", shortName: "Timing", byteCount: 1, unit: "°", core: false, decodeNumeric: { round1(Double($0[0]) / 2 - 64) }, format: nil),
      .init(pidNumber: 0x0F, name: "Intake Air Temp", shortName: "IAT", byteCount: 1, unit: "°C", core: false, decodeNumeric: { Double($0[0]) - 40 }, format: nil),
      .init(pidNumber: 0x10, name: "MAF Air Flow Rate", shortName: "MAF", byteCount: 2, unit: "g/s", core: false, decodeNumeric: { round2(u16($0[0], $0[1]) / 100) }, format: nil),
      .init(pidNumber: 0x11, name: "Throttle Position", shortName: "Throttle", byteCount: 1, unit: "%", core: true, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x13, name: "O2 Sensors Present", shortName: "O2 Map", byteCount: 1, unit: "", core: false, decodeNumeric: nil, format: { String(format: "0x%02X", $0[0]) }),
      .init(pidNumber: 0x14, name: "O2 Sensor B1S1", shortName: "O2 B1S1", byteCount: 2, unit: "", core: false, decodeNumeric: { round2(Double($0[0]) / 200) }, format: formatO2Narrow),
      .init(pidNumber: 0x15, name: "O2 Sensor B1S2", shortName: "O2 B1S2", byteCount: 2, unit: "", core: false, decodeNumeric: { round2(Double($0[0]) / 200) }, format: formatO2Narrow),
      .init(pidNumber: 0x1C, name: "OBD Standard", shortName: "OBD Std", byteCount: 1, unit: "", core: false, decodeNumeric: nil, format: { obdStandards[$0[0]] ?? "Std \($0[0])" }),
      .init(pidNumber: 0x1F, name: "Engine Run Time", shortName: "Run Time", byteCount: 2, unit: "s", core: false, decodeNumeric: { u16($0[0], $0[1]) }, format: nil),
      .init(pidNumber: 0x21, name: "Distance w/ MIL On", shortName: "MIL Dist", byteCount: 2, unit: "km", core: false, decodeNumeric: { u16($0[0], $0[1]) }, format: nil),
      .init(pidNumber: 0x24, name: "Wideband O2 B1S1", shortName: "WB O2 B1S1", byteCount: 4, unit: "", core: false, decodeNumeric: { round2((u16($0[0], $0[1]) * 2) / 65536) }, format: formatO2Wide),
      .init(pidNumber: 0x2E, name: "Commanded Evap Purge", shortName: "Evap Purge", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x2F, name: "Fuel Tank Level", shortName: "Fuel Lvl", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x30, name: "Warmups Since Clear", shortName: "Warmups", byteCount: 1, unit: "", core: false, decodeNumeric: { Double($0[0]) }, format: nil),
      .init(pidNumber: 0x31, name: "Distance Since Clear", shortName: "Dist Clr", byteCount: 2, unit: "km", core: false, decodeNumeric: { u16($0[0], $0[1]) }, format: nil),
      .init(pidNumber: 0x33, name: "Barometric Pressure", shortName: "Baro", byteCount: 1, unit: "kPa", core: false, decodeNumeric: { Double($0[0]) }, format: nil),
      .init(pidNumber: 0x34, name: "Wideband O2 B1S1 (Current)", shortName: "WB O2 I", byteCount: 4, unit: "", core: false, decodeNumeric: { round2((u16($0[0], $0[1]) * 2) / 65536) }, format: {
        let lambda = round2((u16($0[0], $0[1]) * 2) / 65536)
        let ma = round2(u16($0[2], $0[3]) / 256 - 128)
        return String(format: "λ %.2f / %.1f mA", lambda, ma)
      }),
      .init(pidNumber: 0x3C, name: "Catalyst Temp B1S1", shortName: "Cat Temp", byteCount: 2, unit: "°C", core: false, decodeNumeric: { round1(u16($0[0], $0[1]) / 10 - 40) }, format: nil),
      .init(pidNumber: 0x41, name: "Monitor Status (Drive Cycle)", shortName: "Mon Cycle", byteCount: 4, unit: "", core: false, decodeNumeric: nil, format: hexBytes),
      .init(pidNumber: 0x42, name: "Control Module Voltage", shortName: "Battery V", byteCount: 2, unit: "V", core: false, decodeNumeric: { round2(u16($0[0], $0[1]) / 1000) }, format: nil),
      .init(pidNumber: 0x43, name: "Absolute Load Value", shortName: "Abs Load", byteCount: 2, unit: "%", core: false, decodeNumeric: { round1(u16($0[0], $0[1]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x44, name: "Commanded Equivalence Ratio", shortName: "Cmd Lambda", byteCount: 2, unit: "λ", core: false, decodeNumeric: { round2((u16($0[0], $0[1]) * 2) / 65536) }, format: nil),
      .init(pidNumber: 0x45, name: "Relative Throttle Pos", shortName: "Rel TPS", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x46, name: "Ambient Air Temp", shortName: "Ambient", byteCount: 1, unit: "°C", core: false, decodeNumeric: { Double($0[0]) - 40 }, format: nil),
      .init(pidNumber: 0x47, name: "Absolute Throttle B", shortName: "TPS B", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x49, name: "Accelerator Pedal D", shortName: "Pedal D", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x4A, name: "Accelerator Pedal E", shortName: "Pedal E", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x4C, name: "Commanded Throttle", shortName: "Cmd TPS", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x4D, name: "Time Run w/ MIL On", shortName: "MIL Time", byteCount: 2, unit: "min", core: false, decodeNumeric: { u16($0[0], $0[1]) }, format: nil),
      .init(pidNumber: 0x4E, name: "Time Since Clear", shortName: "Clr Time", byteCount: 2, unit: "min", core: false, decodeNumeric: { u16($0[0], $0[1]) }, format: nil),
      .init(pidNumber: 0x51, name: "Fuel Type", shortName: "Fuel Type", byteCount: 1, unit: "", core: false, decodeNumeric: nil, format: { fuelTypeMap[$0[0]] ?? "Type \($0[0])" }),
      .init(pidNumber: 0x5A, name: "Relative Pedal Position", shortName: "Rel Pedal", byteCount: 1, unit: "%", core: false, decodeNumeric: { round1(Double($0[0]) * 100 / 255) }, format: nil),
      .init(pidNumber: 0x5C, name: "Engine Oil Temp", shortName: "Oil Temp", byteCount: 1, unit: "°C", core: false, decodeNumeric: { Double($0[0]) - 40 }, format: nil),
      .init(pidNumber: 0x5E, name: "Engine Fuel Rate", shortName: "Fuel Rate", byteCount: 2, unit: "L/h", core: false, decodeNumeric: { round2(u16($0[0], $0[1]) / 20) }, format: nil),
    ]
    var map: [Int: ELMPidCatalogEntry] = [:]
    for entry in list { map[entry.pidNumber] = entry }
    return map
  }()

  static func hasKnownByteCount(_ pidNumber: Int) -> Bool {
    entries[pidNumber] != nil
  }

  fileprivate static func decode(pidNumber: Int, bytes: [UInt8]) -> ELMDecodedPidValue {
    let hex = String(format: "%02X", pidNumber)
    let rawHex = hexBytes(bytes)
    let command = "01\(hex)"
    guard let entry = entries[pidNumber] else {
      return ELMDecodedPidValue(
        pidNumber: pidNumber, command: command, name: "PID 0x\(hex) (raw)",
        unit: "", numericValue: nil, formatted: rawHex, rawHex: rawHex, known: false)
    }
    let numeric = entry.decodeNumeric?(bytes)
    let formatted: String
    if let custom = entry.format?(bytes) {
      formatted = custom
    } else if let numeric {
      formatted = formatNumeric(numeric, unit: entry.unit)
    } else {
      formatted = rawHex
    }
    return ELMDecodedPidValue(
      pidNumber: pidNumber, command: command, name: entry.name,
      unit: entry.unit, numericValue: numeric, formatted: formatted,
      rawHex: rawHex, known: true)
  }
}

// MARK: - Framing & PID parsing

enum ELMPidParser {
  private static let noisePatterns: [NSRegularExpression] = [
    try! NSRegularExpression(pattern: "^SEARCHING\\.{0,3}$", options: [.caseInsensitive]),
    try! NSRegularExpression(pattern: "^BUS INIT:\\s*\\.{0,3}\\s*OK$", options: [.caseInsensitive]),
    try! NSRegularExpression(pattern: "^BUS INIT:\\s*\\.{0,3}$", options: [.caseInsensitive]),
    try! NSRegularExpression(pattern: "^OK$", options: [.caseInsensitive]),
  ]

  private static let isoTpLineRegex = try! NSRegularExpression(
    pattern: "^([0-9A-F]{1,2}):\\s*([0-9A-F\\s]+)$", options: [.caseInsensitive])
  private static let errorWordRegex = try! NSRegularExpression(
    pattern: "\\bERROR\\b", options: [.caseInsensitive])

  static func encodeCommand(_ command: String) -> Data {
    let normalized = command
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .uppercased()
      .replacingOccurrences(of: "\r", with: "")
      .replacingOccurrences(of: "\n", with: "")
    let full = normalized + "\r"
    let bytes = full.utf8.filter { $0 <= 0x7F }
    return Data(bytes)
  }

  static func decodeAscii(_ data: Data) -> String {
    var scalars = String.UnicodeScalarView()
    scalars.reserveCapacity(data.count)
    for byte in data where byte != 0 {
      if let scalar = UnicodeScalar(Int(byte & 0x7F)) {
        scalars.append(scalar)
      }
    }
    return String(scalars)
  }

  static func stripEchoAndSplitLines(raw: String, command: String) -> [String] {
    let cmdCompact = command
      .trimmingCharacters(in: .whitespacesAndNewlines)
      .uppercased()
      .replacingOccurrences(of: " ", with: "")
    let lines = raw
      .replacingOccurrences(of: "\r", with: "\n")
      .split(separator: "\n")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { !$0.isEmpty }
    return lines.enumerated().compactMap { idx, line in
      if idx == 0 && line.uppercased().replacingOccurrences(of: " ", with: "") == cmdCompact {
        return nil
      }
      return line
    }
  }

  static func classifyError(_ lines: [String]) -> ELMErrorCode? {
    let joined = lines.joined(separator: " ").uppercased()
    if joined.contains("UNABLE TO CONNECT") { return .unableToConnect }
    if joined.contains("NO DATA") { return .noData }
    if joined.contains("CAN ERROR") { return .canError }
    if joined.contains("BUS ERROR") || joined.contains("BUS BUSY") { return .busError }
    if joined.contains("BUFFER FULL") { return .bufferFull }
    if joined.contains("STOPPED") { return .stopped }
    if lines.contains(where: { $0.trimmingCharacters(in: .whitespaces) == "?" }) {
      return .unknownCommand
    }
    let nsRange = NSRange(joined.startIndex..<joined.endIndex, in: joined)
    if errorWordRegex.firstMatch(in: joined, range: nsRange) != nil && !joined.contains("ELM") {
      return .adapterError
    }
    return nil
  }

  static func cleanResponse(raw: String, command: String) -> (cleaned: String, lines: [String], error: ELMErrorCode?) {
    let lines = stripEchoAndSplitLines(raw: raw, command: command)
    let error = classifyError(lines)
    let dataLines = lines.filter { line in
      let range = NSRange(line.startIndex..<line.endIndex, in: line)
      return !noisePatterns.contains { $0.firstMatch(in: line, range: range) != nil }
    }
    return (dataLines.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines), lines, error)
  }

  static func formatPidHex(_ pid: Int) -> String {
    String(format: "01%02X", pid)
  }

  static func formatMultiPidHex(_ pids: [Int]) -> String {
    "01" + pids.map { String(format: "%02X", $0) }.joined()
  }

  static func chunkPids(_ pids: [Int], maxPerRequest: Int = ELM327Schedule.maxPidsPerBatch) -> [[Int]] {
    guard maxPerRequest > 0, !pids.isEmpty else { return [] }
    return stride(from: 0, to: pids.count, by: maxPerRequest).map {
      Array(pids[$0..<min($0 + maxPerRequest, pids.count)])
    }
  }

  static func extractMode01Payload(
    rawText: String,
    expectedPid: Int,
    expectedByteCount: Int? = nil
  ) -> [UInt8]? {
    let header = String(format: "41%02X", expectedPid)
    let compact = rawText.uppercased().filter { !$0.isWhitespace }
    guard let headerRange = compact.range(of: header) else { return nil }
    let tail = compact[headerRange.upperBound...]
    let hexChars = String(tail.prefix { $0.isHexDigit })
    let neededLen: Int
    if let expectedByteCount {
      neededLen = expectedByteCount * 2
    } else {
      neededLen = (hexChars.count / 2) * 2
    }
    guard neededLen > 0, hexChars.count >= neededLen else { return nil }
    return parseHexBytes(String(hexChars.prefix(neededLen)))
  }

  static func parseSupportedPidsBlock(rawText: String, baseOffset: Int) -> [Int]? {
    guard let bytes = extractMode01Payload(rawText: rawText, expectedPid: baseOffset, expectedByteCount: 4) else {
      return nil
    }
    var supported: [Int] = []
    for byteIndex in 0..<4 {
      let value = bytes[byteIndex]
      for bit in 0..<8 {
        if (value & (1 << (7 - bit))) != 0 {
          supported.append(baseOffset + byteIndex * 8 + bit + 1)
        }
      }
    }
    return supported
  }

  static func decodePidNumber(_ pidNumber: Int, rawText: String) -> ELMDecodedPidValue? {
    let expected = ELMPidCatalog.entries[pidNumber]?.byteCount
    guard let bytes = extractMode01Payload(rawText: rawText, expectedPid: pidNumber, expectedByteCount: expected) else {
      return nil
    }
    return ELMPidCatalog.decode(pidNumber: pidNumber, bytes: bytes)
  }

  static func reassembleIsoTpHex(_ rawText: String) -> String {
    let lines = rawText
      .replacingOccurrences(of: "\r", with: "\n")
      .split(separator: "\n")
      .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
      .filter { line in
        guard !line.isEmpty else { return false }
        let range = NSRange(line.startIndex..<line.endIndex, in: line)
        return noisePatterns[0].firstMatch(in: line, range: range) == nil
      }

    var frames: [(index: Int, hex: String)] = []
    for line in lines {
      let nsLine = line as NSString
      let range = NSRange(location: 0, length: nsLine.length)
      if let match = isoTpLineRegex.firstMatch(in: line, range: range),
         let index = Int(nsLine.substring(with: match.range(at: 1)), radix: 16)
      {
        let body = nsLine.substring(with: match.range(at: 2))
          .uppercased()
          .filter { !$0.isWhitespace }
        frames.append((index, body))
      }
    }

    if !frames.isEmpty {
      frames.sort { $0.index < $1.index }
      return frames.map(\.hex).joined()
    }

    return lines.joined().uppercased().filter { !$0.isWhitespace }
  }

  static func parseMultiPidMode01Response(requestedPids: [Int], rawText: String) -> [ELMDecodedPidValue]? {
    guard !requestedPids.isEmpty else { return [] }
    guard requestedPids.allSatisfy(ELMPidCatalog.hasKnownByteCount) else { return nil }

    let stream = reassembleIsoTpHex(rawText)
    // Try exact requested order first (matches JS parser), then fall back to
    // accepting the exact requested PID set in any order returned by the ECU.
    if let exact = parseMultiPidStream(stream: stream, expectedPids: requestedPids, allowAnyOrder: false) {
      return exact
    }
    return parseMultiPidStream(stream: stream, expectedPids: requestedPids, allowAnyOrder: true)
  }

  private static func parseMultiPidStream(
    stream: String,
    expectedPids: [Int],
    allowAnyOrder: Bool
  ) -> [ELMDecodedPidValue]? {
    let expectedSet = Set(expectedPids)
    var searchStart = stream.startIndex

    while let startRange = stream.range(of: "41", range: searchStart..<stream.endIndex) {
      var cursor = startRange.upperBound
      var results: [ELMDecodedPidValue] = []
      var seen = Set<Int>()
      results.reserveCapacity(expectedPids.count)
      var failed = false

      for index in 0..<expectedPids.count {
        guard stream.distance(from: cursor, to: stream.endIndex) >= 2 else {
          failed = true
          break
        }
        let pidEnd = stream.index(cursor, offsetBy: 2)
        let actualHex = String(stream[cursor..<pidEnd])
        guard let actualPid = Int(actualHex, radix: 16) else {
          failed = true
          break
        }
        if allowAnyOrder {
          guard expectedSet.contains(actualPid), !seen.contains(actualPid) else {
            failed = true
            break
          }
        } else if actualPid != expectedPids[index] {
          failed = true
          break
        }
        guard let entry = ELMPidCatalog.entries[actualPid] else {
          failed = true
          break
        }
        cursor = pidEnd

        let neededLen = entry.byteCount * 2
        guard stream.distance(from: cursor, to: stream.endIndex) >= neededLen else {
          failed = true
          break
        }
        let dataEnd = stream.index(cursor, offsetBy: neededLen)
        let dataHex = String(stream[cursor..<dataEnd])
        guard let bytes = parseHexBytes(dataHex) else {
          failed = true
          break
        }
        cursor = dataEnd
        seen.insert(actualPid)
        results.append(ELMPidCatalog.decode(pidNumber: actualPid, bytes: bytes))
      }

      if !failed && results.count == expectedPids.count {
        return results
      }
      searchStart = stream.index(after: startRange.lowerBound)
    }

    return nil
  }

  static func parseMonitorStatusHex(_ rawHex: String) -> (milOn: Bool, dtcCount: Int)? {
    guard let first = rawHex.trimmingCharacters(in: .whitespaces).split(separator: " ").first,
          first.count == 2,
          let byte0 = UInt8(first, radix: 16)
    else { return nil }
    return ((byte0 & 0x80) != 0, Int(byte0 & 0x7F))
  }

  static func parseHexBytes(_ hex: String) -> [UInt8]? {
    guard hex.count % 2 == 0, !hex.isEmpty else { return nil }
    var out: [UInt8] = []
    out.reserveCapacity(hex.count / 2)
    var idx = hex.startIndex
    while idx < hex.endIndex {
      let next = hex.index(idx, offsetBy: 2)
      guard let byte = UInt8(hex[idx..<next], radix: 16) else { return nil }
      out.append(byte)
      idx = next
    }
    return out
  }
}

// MARK: - Serial command queue & init/health flow

/// Runs strictly on an injected serial `DispatchQueue` (never `.main` in production).
final class ELM327CommandQueue {
  typealias Writer = (Data, @escaping (Error?) -> Void) -> Void

  private struct Pending {
    let command: String
    let timeoutMs: Int
    let completion: (ELMRawCommandResult) -> Void
  }

  private let queue: DispatchQueue
  private let writer: Writer
  private let nowMs: () -> Int64
  private let frameBuffer = ELMFrameBuffer()

  private var pending: [Pending] = []
  private var active: Pending?
  private var activeStartMs: Int64 = 0
  private var activeTimer: DispatchWorkItem?
  private var disconnected = false

  init(
    queue: DispatchQueue,
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    writer: @escaping Writer
  ) {
    self.queue = queue
    self.nowMs = nowMs
    self.writer = writer
  }

  func resetForConnection() {
    dispatchPrecondition(condition: .onQueue(queue))
    disconnected = false
    frameBuffer.clear()
  }

  func enqueue(
    command: String,
    timeoutMs: Int = ELM327Schedule.defaultTimeoutMs,
    completion: @escaping (ELMRawCommandResult) -> Void
  ) {
    dispatchPrecondition(condition: .onQueue(queue))
    if disconnected {
      completion(makeError(command: command, error: .disconnected, elapsedMs: 0))
      return
    }
    pending.append(Pending(command: command, timeoutMs: timeoutMs, completion: completion))
    drainNext()
  }

  func receive(data: Data) {
    dispatchPrecondition(condition: .onQueue(queue))
    let frames = frameBuffer.pushBytes(data)
    guard let frame = frames.first, let current = active else { return }
    active = nil
    activeTimer?.cancel()
    activeTimer = nil

    let parsed = ELMPidParser.cleanResponse(raw: frame, command: current.command)
    let now = nowMs()
    current.completion(ELMRawCommandResult(
      command: current.command,
      raw: frame,
      cleaned: parsed.cleaned,
      lines: parsed.lines,
      error: parsed.error,
      elapsedMs: Int(max(0, now - activeStartMs)),
      timestampMs: now))
    drainNext()
  }

  func disconnect() {
    dispatchPrecondition(condition: .onQueue(queue))
    disconnected = true
    frameBuffer.clear()
    activeTimer?.cancel()
    activeTimer = nil

    let current = active
    active = nil
    let queued = pending
    pending.removeAll()

    if let current {
      let elapsed = Int(max(0, nowMs() - activeStartMs))
      current.completion(makeError(command: current.command, error: .disconnected, elapsedMs: elapsed))
    }
    for item in queued {
      item.completion(makeError(command: item.command, error: .disconnected, elapsedMs: 0))
    }
  }

  private func drainNext() {
    guard active == nil, !disconnected, !pending.isEmpty else { return }
    let next = pending.removeFirst()
    active = next
    frameBuffer.clear()
    let start = nowMs()
    activeStartMs = start

    let timer = DispatchWorkItem { [weak self] in
      guard let self, let current = self.active, current.command == next.command, self.activeStartMs == start else {
        return
      }
      let partial = self.frameBuffer.peek()
      self.frameBuffer.clear()
      self.active = nil
      self.activeTimer = nil
      let parsed = ELMPidParser.cleanResponse(raw: partial, command: current.command)
      let now = self.nowMs()
      current.completion(ELMRawCommandResult(
        command: current.command,
        raw: partial,
        cleaned: parsed.cleaned,
        lines: parsed.lines,
        error: .timeout,
        elapsedMs: Int(max(0, now - start)),
        timestampMs: now))
      self.drainNext()
    }
    activeTimer = timer
    queue.asyncAfter(deadline: .now() + .milliseconds(next.timeoutMs), execute: timer)

    let payload = ELMPidParser.encodeCommand(next.command)
    writer(payload) { [weak self] error in
      guard let self else { return }
      self.queue.async {
        guard error != nil, let current = self.active, self.activeStartMs == start else { return }
        self.activeTimer?.cancel()
        self.activeTimer = nil
        self.active = nil
        let errCode: ELMErrorCode = self.disconnected ? .disconnected : .adapterError
        let elapsed = Int(max(0, self.nowMs() - start))
        current.completion(self.makeError(command: current.command, error: errCode, elapsedMs: elapsed))
        self.drainNext()
      }
    }
  }

  private func makeError(command: String, error: ELMErrorCode, elapsedMs: Int) -> ELMRawCommandResult {
    ELMRawCommandResult(
      command: command,
      raw: "",
      cleaned: "",
      lines: [],
      error: error,
      elapsedMs: elapsedMs,
      timestampMs: nowMs())
  }

  // MARK: Init & health sequences

  func runInitSequence(completion: @escaping (ELMInitReport) -> Void) {
    dispatchPrecondition(condition: .onQueue(queue))
    var steps: [ELMInitStepResult] = []
    var adapterVersion: String?
    var supportedBlocks: [String: [Int]] = [:]
    var supported01To20: [Int]?
    var allPollable = Set<Int>()

    func finish(protocolName: String?) {
      let report = ELMInitReport(
        adapterVersion: adapterVersion,
        protocolName: protocolName,
        supportedPids01To20: supported01To20,
        supportedPids: allPollable.sorted(),
        supportedPidBlocks: supportedBlocks,
        ecuConnected: supported01To20 != nil,
        steps: steps)
      completion(report)
    }

    func queryProtocol() {
      guard !disconnected else { return finish(protocolName: nil) }
      enqueue(command: "ATDP", timeoutMs: ELM327Schedule.defaultTimeoutMs) { res in
        let proto = (res.error == nil && !res.cleaned.isEmpty) ? res.cleaned : nil
        finish(protocolName: proto)
      }
    }

    func probeBitmap(index: Int) {
      guard index < ELM327Schedule.bitmapOffsets.count, !disconnected else {
        return queryProtocol()
      }
      let offset = ELM327Schedule.bitmapOffsets[index]
      if index > 0 {
        let prevCmd = ELMPidParser.formatPidHex(ELM327Schedule.bitmapOffsets[index - 1])
        let prevList = supportedBlocks[prevCmd] ?? []
        if !prevList.contains(offset) {
          return queryProtocol()
        }
      }
      let cmd = ELMPidParser.formatPidHex(offset)
      let timeout = index == 0 ? ELM327Schedule.ecuProbeTimeoutMs : ELM327Schedule.defaultTimeoutMs
      enqueue(command: cmd, timeoutMs: timeout) { res in
        if res.error == .disconnected {
          return finish(protocolName: nil)
        }
        let block = res.error == nil
          ? ELMPidParser.parseSupportedPidsBlock(rawText: res.cleaned, baseOffset: offset)
          : nil
        steps.append(ELMInitStepResult(
          command: cmd,
          optional: index > 0,
          ok: block != nil,
          raw: res.raw,
          error: res.error ?? (block == nil ? .invalidResponse : nil)))
        guard let block else { return queryProtocol() }
        supportedBlocks[cmd] = block
        if offset == 0x00 { supported01To20 = block }
        for pid in block where !ELMPidCatalog.supportedBitmapPids.contains(pid) {
          allPollable.insert(pid)
        }
        probeBitmap(index: index + 1)
      }
    }

    func runStep(index: Int) {
      guard index < ELM327Schedule.initSequence.count else {
        return probeBitmap(index: 0)
      }
      let step = ELM327Schedule.initSequence[index]
      enqueue(command: step.command, timeoutMs: step.timeoutMs) { [weak self] res in
        guard let self else { return }
        let ok = res.error == nil || (step.command == "ATZ" && !res.cleaned.isEmpty)
        if step.command == "ATZ" && !res.cleaned.isEmpty {
          adapterVersion = res.cleaned
        }
        steps.append(ELMInitStepResult(
          command: step.command,
          optional: step.optional,
          ok: ok,
          raw: res.raw,
          error: res.error))
        if res.error == .disconnected {
          return finish(protocolName: nil)
        }
        if step.command == "ATZ" {
          self.queue.asyncAfter(deadline: .now() + .milliseconds(300)) {
            runStep(index: index + 1)
          }
        } else {
          runStep(index: index + 1)
        }
      }
    }

    runStep(index: 0)
  }

  func runHealthCheck(supportedPids: [Int], completion: @escaping (ELMHealthCheck) -> Void) {
    dispatchPrecondition(condition: .onQueue(queue))
    let supportedSet = Set(supportedPids)
    let pids = ELM327Schedule.onceOnConnectPids.filter { supportedSet.contains($0) }
    var snapshot = ELMHealthCheck(checkedAtMs: nowMs())

    func step(index: Int) {
      guard index < pids.count, !disconnected else {
        snapshot.checkedAtMs = nowMs()
        completion(snapshot)
        return
      }
      let pid = pids[index]
      enqueue(command: ELMPidParser.formatPidHex(pid), timeoutMs: ELM327Schedule.defaultTimeoutMs) { res in
        if res.error == nil, let decoded = ELMPidParser.decodePidNumber(pid, rawText: res.cleaned) {
          if pid == 0x01, let status = ELMPidParser.parseMonitorStatusHex(decoded.rawHex) {
            snapshot.milOn = status.milOn
            snapshot.dtcCount = status.dtcCount
          } else if pid == 0x21 {
            snapshot.milDistanceKm = decoded.numericValue
          } else if pid == 0x1C {
            snapshot.obdStandard = decoded.formatted
          }
        }
        step(index: index + 1)
      }
    }

    step(index: 0)
  }
}
