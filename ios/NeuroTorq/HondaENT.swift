import Foundation

/// SAB Select is a train of 04 notifications without a release event.
/// Only observed repeats count toward a hold. Silence can only end a press.
struct HondaENT {
  enum Gesture: String { case short, long }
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
