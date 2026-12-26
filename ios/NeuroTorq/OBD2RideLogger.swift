import Foundation

// MARK: - Pure fuel estimator & riding state (parity with src/telemetry/fuelEstimator.ts)

enum OBDRidingState: String {
  case acceleration
  case constant
  case deceleration
  case stopped
}

enum OBDFuelModelMode: String {
  case ols
  case speedDensity = "speed-density"
}

enum OBDFuelEstimator {
  static let displacementL = 0.34836
  static let volumetricEfficiency = 0.8
  static let afr = 14.7
  static let fuelDensityGPerL = 745.0
  static let defaultIatC = 30.0
  static let rSpecificAir = 0.28705
  static let maxIntegrationDtMs: Int64 = 10_000

  static let olsInterceptLh = 0.009
  static let olsRpmMapPsiSlope = 0.00006722
  static let kpaToPsi = 0.1450377377

  static func classifyRidingState(
    prevSpeedKmh: Double?,
    nextSpeedKmh: Double?,
    thresholdKmh: Double = 1.0
  ) -> OBDRidingState {
    if let nextSpeedKmh, nextSpeedKmh < 2.0 { return .stopped }
    guard let prevSpeedKmh, let nextSpeedKmh else { return .constant }
    let diff = nextSpeedKmh - prevSpeedKmh
    if diff > thresholdKmh { return .acceleration }
    if diff < -thresholdKmh { return .deceleration }
    return .constant
  }

  static func estimate(
    rpm: Double?,
    mapKpa: Double?,
    speedKmh: Double?,
    iatC: Double?,
    stftPct: Double?,
    mode: OBDFuelModelMode
  ) -> (fuelRateLh: Double?, kmpl: Double?) {
    guard let rpm, let mapKpa, rpm >= 0, mapKpa > 0 else { return (nil, nil) }
    if rpm == 0 { return (0, nil) }

    let rawLh: Double
    switch mode {
    case .ols:
      rawLh = max(0, olsInterceptLh + olsRpmMapPsiSlope * (rpm * mapKpa * kpaToPsi))
    case .speedDensity:
      let iatKelvin = max(200.0, (iatC ?? defaultIatC) + 273.15)
      let maf = (mapKpa * displacementL * volumetricEfficiency * (rpm / 120.0)) / (rSpecificAir * iatKelvin)
      let clampedTrim = max(-30.0, min(30.0, stftPct ?? 0.0))
      rawLh = ((maf / (afr * fuelDensityGPerL)) * 3600.0) * (1.0 + clampedTrim / 100.0)
    }

    let fuelLh = (rawLh * 1000).rounded() / 1000
    let kmpl: Double?
    if let speedKmh, speedKmh > 0, fuelLh > 0 {
      kmpl = (min(150.0, speedKmh / fuelLh) * 10).rounded() / 10
    } else {
      kmpl = nil
    }
    return (fuelLh, kmpl)
  }

  static func integrateFuelUsedL(prevRateLh: Double?, nextRateLh: Double?, deltaMs: Int64) -> Double {
    guard let prevRateLh, let nextRateLh, deltaMs > 0, deltaMs <= maxIntegrationDtMs else { return 0 }
    return (((prevRateLh + nextRateLh) / 2.0) * Double(deltaMs)) / 3_600_000.0
  }

  static func integrateDistanceKm(prevSpeedKmh: Double?, nextSpeedKmh: Double?, deltaMs: Int64) -> Double {
    guard let prevSpeedKmh, let nextSpeedKmh, deltaMs > 0, deltaMs <= maxIntegrationDtMs else { return 0 }
    return (((prevSpeedKmh + nextSpeedKmh) / 2.0) * Double(deltaMs)) / 3_600_000.0
  }
}

// MARK: - CSV ride logger + 60s rollups on a private serial IO queue

struct OBDRideCsvSample {
  let timestampMs: Int64
  let sweepMs: Int
  let rpm: Double?
  let speedKmh: Double?
  let mapKpa: Double?
  let throttlePct: Double?
  let stftB1Pct: Double?
  let iatC: Double?
  let oilTempC: Double?
  let fuelSys: String?
  let slowPidPolled: String
  let polledPids: String
  let sweepHz: Double
  let cmdRateHz: Double
  let interCmdDelayMs: Int
  let writeNoResp: Bool
  let appState: String
  let screenAwake: Bool
  let sweepErrors: Int
}

struct OBDRideSummaryPayload {
  let id: String
  let fileName: String
  let filePath: String
  let startedAtMs: Int64
  var endedAtMs: Int64?
  var rowCount: Int
  var errorCount: Int
  var estFuelUsedL: Double
  var distanceEstKm: Double
  var maxRpm: Double
  var maxSpeedKmh: Double
  var maxOilTempC: Double?
  var milOn: Bool?
  var dtcCount: Int?
  var milDistanceKm: Double?

  var dictionary: [String: Any] {
    [
      "id": id,
      "fileName": fileName,
      "filePath": filePath,
      "startedAtMs": startedAtMs,
      "endedAtMs": endedAtMs ?? NSNull(),
      "rowCount": rowCount,
      "errorCount": errorCount,
      "estFuelUsedL": estFuelUsedL,
      "distanceEstKm": distanceEstKm,
      "maxRpm": maxRpm,
      "maxSpeedKmh": maxSpeedKmh,
      "maxOilTempC": maxOilTempC ?? NSNull(),
      "milOn": milOn ?? NSNull(),
      "dtcCount": dtcCount ?? NSNull(),
      "milDistanceKm": milDistanceKm ?? NSNull(),
    ]
  }
}

/// Buffers and flushes CSV ride logs on a dedicated serial IO queue so recording
/// survives screen lock/backgrounding and a new ride never races an in-flight flush.
final class OBD2RideLogger {
  static let csvHeader =
    "timestamp_ms,dt_ms,sweep_ms,rpm,speed_kmh,map_kpa,throttle_pct,stft_b1_pct,iat_c,oil_temp_c,fuel_sys,est_fuel_lh,est_kmpl,slow_pid_polled,polled_pids,sweep_hz,cmd_rate_hz,inter_cmd_delay_ms,write_no_resp,app_state,screen_awake,extra_pids,raw_errors"
  static let flushRowThreshold = 15
  static let flushIntervalMs: Int64 = 3_000
  static let bucketIntervalMs: Int64 = 60_000

  let ioQueue = DispatchQueue(label: "NeuroTorq.OBD2.csvIO", qos: .utility)
  private let baseRidesURL: URL
  private let fileManager = FileManager.default

  private var activeSummary: OBDRideSummaryPayload?
  private var activeFileURL: URL?
  private var fuelModel: OBDFuelModelMode = .ols
  private var csvBuffer: [String] = []
  private var lastFlushMs: Int64 = 0
  private var lastSampleAtMs: Int64 = 0
  private var lastSpeedKmh: Double?
  private var lastFuelRateLh: Double?

  // 60s bucket accumulator
  private var bucketStartMs: Int64 = 0
  private var bucketSamples = 0
  private var bucketRpmSum = 0.0
  private var bucketRpmCount = 0
  private var bucketMaxRpm: Double?
  private var bucketSpeedSum = 0.0
  private var bucketSpeedCount = 0
  private var bucketMaxSpeed: Double?
  private var bucketMapSum = 0.0
  private var bucketMapCount = 0
  private var bucketFuelSum = 0.0
  private var bucketFuelCount = 0
  private var bucketKmplSum = 0.0
  private var bucketKmplCount = 0
  private var bucketStftSum = 0.0
  private var bucketStftCount = 0
  private var bucketMaxOil: Double?
  private var bucketLatestOil: Double?
  private var bucketLatestIat: Double?
  private var bucketStates: [OBDRidingState: Int] = [:]

  var onRideUpdate: (([String: Any]) -> Void)?
  var onRollup: (([String: Any]) -> Void)?

  init(ridesDirectoryURL: URL? = nil) {
    if let ridesDirectoryURL {
      baseRidesURL = ridesDirectoryURL
    } else {
      let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      baseRidesURL = docs.appendingPathComponent("neurotorq/rides", isDirectory: true)
    }
  }

  func setFuelModel(_ raw: String) {
    ioQueue.async { [weak self] in
      if let mode = OBDFuelModelMode(rawValue: raw) {
        self?.fuelModel = mode
      }
    }
  }

  func startRide(
    startedAtMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
    fuelModelRaw: String? = nil,
    milOn: Bool? = nil,
    dtcCount: Int? = nil,
    milDistanceKm: Double? = nil,
    completion: ((OBDRideSummaryPayload?) -> Void)? = nil
  ) {
    ioQueue.async { [weak self] in
      guard let self else { completion?(nil); return }
      // Serialized on ioQueue: any in-flight flush/stop finishes before starting.
      if self.activeSummary != nil {
        completion?(self.activeSummary)
        return
      }
      if let fuelModelRaw, let mode = OBDFuelModelMode(rawValue: fuelModelRaw) {
        self.fuelModel = mode
      }
      do {
        try self.fileManager.createDirectory(at: self.baseRidesURL, withIntermediateDirectories: true)
        let fileName = Self.formatFileName(startedAtMs: startedAtMs)
        let fileURL = self.baseRidesURL.appendingPathComponent(fileName)
        let headerData = Data((Self.csvHeader + "\n").utf8)
        try headerData.write(to: fileURL, options: .atomic)

        let summary = OBDRideSummaryPayload(
          id: "ride_\(startedAtMs)",
          fileName: fileName,
          filePath: fileURL.path,
          startedAtMs: startedAtMs,
          endedAtMs: nil,
          rowCount: 0,
          errorCount: 0,
          estFuelUsedL: 0,
          distanceEstKm: 0,
          maxRpm: 0,
          maxSpeedKmh: 0,
          maxOilTempC: nil,
          milOn: milOn,
          dtcCount: dtcCount,
          milDistanceKm: milDistanceKm)

        self.activeSummary = summary
        self.activeFileURL = fileURL
        self.csvBuffer.removeAll(keepingCapacity: true)
        self.lastFlushMs = startedAtMs
        self.lastSampleAtMs = 0
        self.lastSpeedKmh = nil
        self.lastFuelRateLh = nil
        self.resetBucket(startMs: startedAtMs)

        self.onRideUpdate?(summary.dictionary)
        completion?(summary)
      } catch {
        NSLog("[OBD2] Failed to create ride CSV: %@", error.localizedDescription)
        completion?(nil)
      }
    }
  }

  func record(_ sample: OBDRideCsvSample) {
    ioQueue.async { [weak self] in
      self?.recordUnlocked(sample)
    }
  }

  func flush(completion: (() -> Void)? = nil) {
    ioQueue.async { [weak self] in
      self?.flushUnlocked()
      completion?()
    }
  }

  func stopRide(
    endedAtMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000),
    completion: ((OBDRideSummaryPayload?) -> Void)? = nil
  ) {
    ioQueue.async { [weak self] in
      guard let self else { completion?(nil); return }
      guard var summary = self.activeSummary else {
        completion?(nil)
        return
      }
      self.flushUnlocked()
      self.emitBucketIfNeeded(rideId: summary.id, nowMs: endedAtMs, force: true)
      summary.endedAtMs = endedAtMs
      self.activeSummary = nil
      self.activeFileURL = nil
      self.csvBuffer.removeAll(keepingCapacity: false)
      self.lastSampleAtMs = 0
      self.lastSpeedKmh = nil
      self.lastFuelRateLh = nil
      self.onRideUpdate?(summary.dictionary)
      completion?(summary)
    }
  }

  private func recordUnlocked(_ s: OBDRideCsvSample) {
    guard var summary = activeSummary else { return }
    let ridingState = OBDFuelEstimator.classifyRidingState(
      prevSpeedKmh: lastSpeedKmh,
      nextSpeedKmh: s.speedKmh)
    let est = OBDFuelEstimator.estimate(
      rpm: s.rpm,
      mapKpa: s.mapKpa,
      speedKmh: s.speedKmh,
      iatC: s.iatC,
      stftPct: s.stftB1Pct,
      mode: fuelModel)

    let dtMs: Int64? = lastSampleAtMs > 0 ? (s.timestampMs - lastSampleAtMs) : nil
    if let dtMs, dtMs > 0 {
      let usedL = OBDFuelEstimator.integrateFuelUsedL(
        prevRateLh: lastFuelRateLh, nextRateLh: est.fuelRateLh, deltaMs: dtMs)
      let distKm = OBDFuelEstimator.integrateDistanceKm(
        prevSpeedKmh: lastSpeedKmh, nextSpeedKmh: s.speedKmh, deltaMs: dtMs)
      summary.rowCount += 1
      summary.errorCount += s.sweepErrors
      summary.estFuelUsedL += usedL
      summary.distanceEstKm += distKm
      if let rpm = s.rpm, rpm > summary.maxRpm { summary.maxRpm = rpm }
      if let spd = s.speedKmh, spd > summary.maxSpeedKmh { summary.maxSpeedKmh = spd }
      if let oil = s.oilTempC, (summary.maxOilTempC == nil || oil > summary.maxOilTempC!) {
        summary.maxOilTempC = oil
      }
      activeSummary = summary
    }

    lastSampleAtMs = s.timestampMs
    lastSpeedKmh = s.speedKmh
    lastFuelRateLh = est.fuelRateLh

    let row = serializeRow(sample: s, dtMs: dtMs, estFuelLh: est.fuelRateLh, estKmpl: est.kmpl)
    csvBuffer.append(row)
    accumulateBucket(sample: s, estFuelLh: est.fuelRateLh, estKmpl: est.kmpl, ridingState: ridingState)

    if csvBuffer.count >= Self.flushRowThreshold || (s.timestampMs - lastFlushMs) >= Self.flushIntervalMs {
      flushUnlocked()
      onRideUpdate?(summary.dictionary)
    }

    if (s.timestampMs - bucketStartMs) >= Self.bucketIntervalMs {
      emitBucketIfNeeded(rideId: summary.id, nowMs: s.timestampMs, force: false)
      onRideUpdate?(summary.dictionary)
    }
  }

  private func flushUnlocked() {
    guard let fileURL = activeFileURL, !csvBuffer.isEmpty else { return }
    let chunk = csvBuffer.joined(separator: "\n") + "\n"
    csvBuffer.removeAll(keepingCapacity: true)
    lastFlushMs = Int64(Date().timeIntervalSince1970 * 1000)

    guard let data = chunk.data(using: .utf8) else { return }
    do {
      if fileManager.fileExists(atPath: fileURL.path) {
        let handle = try FileHandle(forWritingTo: fileURL)
        defer { try? handle.close() }
        try handle.seekToEnd()
        try handle.write(contentsOf: data)
      } else {
        try Data((Self.csvHeader + "\n").utf8 + data).write(to: fileURL, options: .atomic)
      }
    } catch {
      NSLog("[OBD2] CSV flush failed: %@", error.localizedDescription)
    }
  }

  private func resetBucket(startMs: Int64) {
    bucketStartMs = startMs
    bucketSamples = 0
    bucketRpmSum = 0; bucketRpmCount = 0; bucketMaxRpm = nil
    bucketSpeedSum = 0; bucketSpeedCount = 0; bucketMaxSpeed = nil
    bucketMapSum = 0; bucketMapCount = 0
    bucketFuelSum = 0; bucketFuelCount = 0
    bucketKmplSum = 0; bucketKmplCount = 0
    bucketStftSum = 0; bucketStftCount = 0
    bucketMaxOil = nil; bucketLatestOil = nil; bucketLatestIat = nil
    bucketStates = [:]
  }

  private func accumulateBucket(
    sample s: OBDRideCsvSample,
    estFuelLh: Double?,
    estKmpl: Double?,
    ridingState: OBDRidingState
  ) {
    bucketSamples += 1
    bucketStates[ridingState, default: 0] += 1
    if let rpm = s.rpm {
      bucketRpmSum += rpm; bucketRpmCount += 1
      bucketMaxRpm = bucketMaxRpm.map { max($0, rpm) } ?? rpm
    }
    if let spd = s.speedKmh {
      bucketSpeedSum += spd; bucketSpeedCount += 1
      bucketMaxSpeed = bucketMaxSpeed.map { max($0, spd) } ?? spd
    }
    if let map = s.mapKpa { bucketMapSum += map; bucketMapCount += 1 }
    if let fuel = estFuelLh { bucketFuelSum += fuel; bucketFuelCount += 1 }
    if let kmpl = estKmpl { bucketKmplSum += kmpl; bucketKmplCount += 1 }
    if let stft = s.stftB1Pct { bucketStftSum += stft; bucketStftCount += 1 }
    if let oil = s.oilTempC {
      bucketLatestOil = oil
      bucketMaxOil = bucketMaxOil.map { max($0, oil) } ?? oil
    }
    if let iat = s.iatC { bucketLatestIat = iat }
  }

  private func emitBucketIfNeeded(rideId: String, nowMs: Int64, force: Bool) {
    guard bucketSamples > 0 else {
      resetBucket(startMs: nowMs)
      return
    }
    let durationSec = max(1, Int((nowMs - bucketStartMs) / 1000))
    let total = Double(bucketSamples)
    func pct(_ st: OBDRidingState) -> Int {
      Int(((Double(bucketStates[st] ?? 0) / total) * 100.0).rounded())
    }
    func avg(_ sum: Double, _ count: Int) -> Any {
      count > 0 ? ((sum / Double(count)) * 10).rounded() / 10 : NSNull()
    }
    let payload: [String: Any] = [
      "rideId": rideId,
      "bucketStartMs": bucketStartMs,
      "windowSeconds": force ? durationSec : 60,
      "sampleCount": bucketSamples,
      "avgRpm": avg(bucketRpmSum, bucketRpmCount),
      "maxRpm": bucketMaxRpm ?? NSNull(),
      "avgSpeedKmh": avg(bucketSpeedSum, bucketSpeedCount),
      "maxSpeedKmh": bucketMaxSpeed ?? NSNull(),
      "avgMapKpa": avg(bucketMapSum, bucketMapCount),
      "avgFuelLh": avg(bucketFuelSum, bucketFuelCount),
      "avgKmpl": avg(bucketKmplSum, bucketKmplCount),
      "avgStftPct": avg(bucketStftSum, bucketStftCount),
      "maxOilTempC": bucketMaxOil ?? NSNull(),
      "latestOilTempC": bucketLatestOil ?? NSNull(),
      "latestIatC": bucketLatestIat ?? NSNull(),
      "stateBreakdownPct": [
        "acceleration": pct(.acceleration),
        "constant": pct(.constant),
        "deceleration": pct(.deceleration),
        "stopped": pct(.stopped),
      ],
    ]
    resetBucket(startMs: nowMs)
    onRollup?(payload)
  }

  static func formatFileName(startedAtMs: Int64) -> String {
    let date = Date(timeIntervalSince1970: Double(startedAtMs) / 1000.0)
    let fmt = DateFormatter()
    fmt.locale = Locale(identifier: "en_US_POSIX")
    fmt.dateFormat = "yyyyMMdd_HHmmss"
    return "ride_\(fmt.string(from: date)).csv"
  }

  private static func csvCell(_ value: String?) -> String {
    guard let value else { return "" }
    if value.contains(",") || value.contains("\"") || value.contains("\n") {
      return "\"\(value.replacingOccurrences(of: "\"", with: "\"\""))\""
    }
    return value
  }

  private static func numCell(_ value: Double?) -> String {
    guard let value else { return "" }
    return value.rounded() == value ? String(format: "%.0f", value) : String(value)
  }

  private func serializeRow(
    sample s: OBDRideCsvSample,
    dtMs: Int64?,
    estFuelLh: Double?,
    estKmpl: Double?
  ) -> String {
    let cells: [String] = [
      String(s.timestampMs),
      dtMs.map(String.init) ?? "",
      String(s.sweepMs),
      Self.numCell(s.rpm),
      Self.numCell(s.speedKmh),
      Self.numCell(s.mapKpa),
      Self.numCell(s.throttlePct),
      Self.numCell(s.stftB1Pct),
      Self.numCell(s.iatC),
      Self.numCell(s.oilTempC),
      Self.csvCell(s.fuelSys),
      Self.numCell(estFuelLh),
      Self.numCell(estKmpl),
      Self.csvCell(s.slowPidPolled),
      Self.csvCell(s.polledPids),
      String(s.sweepHz),
      String(s.cmdRateHz),
      String(s.interCmdDelayMs),
      s.writeNoResp ? "1" : "0",
      Self.csvCell(s.appState),
      s.screenAwake ? "1" : "0",
      "",
      s.sweepErrors > 0 ? String(s.sweepErrors) : "",
    ]
    return cells.joined(separator: ",")
  }
}
