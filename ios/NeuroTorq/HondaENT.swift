import Foundation

/// The CB350RS sends 04 for a tap. A hardware hold can change dash mode.
/// Only observed repeats count toward a hold. Silence can only end a press.
struct HondaENT {
  enum Gesture: String {
    case short, long

    func requestsVoice(allowTap: Bool) -> Bool {
      self == .short && allowTap
    }
  }
  static let releaseGap: TimeInterval = 0.5
  var thresholdMS = 600
  private var start: TimeInterval?
  private var last: TimeInterval?
  private var fired = false

  mutating func receive(_ packet: Data, at now: TimeInterval) -> Gesture? {
    guard packet == Data([4]) else { return release() }
    if let last, now - last < Self.releaseGap, let start {
      self.last = now
      if !fired && now >= start + Double(thresholdMS) / 1000 {
        fired = true
        return .long
      }
      return nil
    }
    let previous = release()
    start = now
    last = now
    return previous
  }

  mutating func release() -> Gesture? {
    defer {
      start = nil
      last = nil
      fired = false
    }
    return start != nil && !fired ? .short : nil
  }
}

/// Retain only button notifications, never security or telemetry data.
struct HondaButtonTrace {
  private(set) var count = 0
  private(set) var recent: [String] = []
  private var last: TimeInterval?

  mutating func record(_ hex: String, at now: TimeInterval) {
    let gap = last.map { "+\(Int(((now - $0) * 1000).rounded())) ms" } ?? "first"
    last = now
    count += 1
    recent.insert("#\(count)   \(hex)   \(gap)", at: 0)
    if recent.count > 10 { recent.removeLast() }
  }
}
