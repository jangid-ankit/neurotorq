import Foundation
import XCTest
@testable import NeuroTorq

final class OBD2ManagerTests: XCTestCase {
  func testFrameBufferReassemblesFragmentedChunksAndFiltersNulls() {
    let buffer = ELMFrameBuffer()
    XCTAssertEqual(buffer.pushBytes(Data([0x34, 0x00, 0x31, 0x20, 0x30])), [])
    XCTAssertEqual(buffer.peek(), "41 0")
    XCTAssertEqual(buffer.pushText("C 1A F8\r>410D"), ["41 0C 1A F8\r"])
    XCTAssertEqual(buffer.peek(), "410D")
    XCTAssertEqual(buffer.pushText("3C>"), ["410D3C"])
    buffer.clear()
    XCTAssertEqual(buffer.peek(), "")
  }

  func testCleanResponseStripsEchoNoiseAndClassifiesErrors() {
    let ok = ELMPidParser.cleanResponse(raw: "010C\rSEARCHING...\r41 0C 1A F8\rOK\r", command: "010C")
    XCTAssertNil(ok.error)
    XCTAssertEqual(ok.cleaned, "41 0C 1A F8")

    XCTAssertEqual(ELMPidParser.cleanResponse(raw: "NO DATA\r", command: "010C").error, .noData)
    XCTAssertEqual(ELMPidParser.cleanResponse(raw: "UNABLE TO CONNECT\r", command: "0100").error, .unableToConnect)
    XCTAssertEqual(ELMPidParser.cleanResponse(raw: "CAN ERROR\r", command: "010C").error, .canError)
    XCTAssertEqual(ELMPidParser.cleanResponse(raw: "?\r", command: "ATFOO").error, .unknownCommand)
    XCTAssertEqual(ELMPidParser.cleanResponse(raw: "ERROR\r", command: "ATZ").error, .adapterError)
    XCTAssertNil(ELMPidParser.cleanResponse(raw: "ELM327 v1.5\r", command: "ATZ").error)
  }

  func testMultiPidSingleFrameAndIsoTpMultiFrameParsing() {
    // Single-frame: RPM=1726 (1AF8 -> 6904/4), Speed=60 (3C), MAP=52 (34), STFT=0% (80), Throttle=20% (33)
    let single = ELMPidParser.parseMultiPidMode01Response(
      requestedPids: [0x0C, 0x0D, 0x0B, 0x06, 0x11],
      rawText: "410C1AF80D3C0B3406801133")
    XCTAssertEqual(single?.count, 5)
    XCTAssertEqual(single?[0].numericValue, 1726)
    XCTAssertEqual(single?[1].numericValue, 60)
    XCTAssertEqual(single?[2].numericValue, 52)
    XCTAssertEqual(single?[3].numericValue, 0)
    XCTAssertEqual(single?[4].numericValue, 20)

    // ISO-TP multi-frame with trailing padding byte 00
    let multi = ELMPidParser.parseMultiPidMode01Response(
      requestedPids: [0x0C, 0x0D, 0x0B, 0x06],
      rawText: "00B\r0: 41 0C 00 00 0D 00\r1: 0B 64 06 80 00")
    XCTAssertEqual(multi?.count, 4)
    XCTAssertEqual(multi?[0].numericValue, 0)
    XCTAssertEqual(multi?[1].numericValue, 0)
    XCTAssertEqual(multi?[2].numericValue, 100)
    XCTAssertEqual(multi?[3].numericValue, 0)

    // Reordered valid PID set is accepted
    let reordered = ELMPidParser.parseMultiPidMode01Response(
      requestedPids: [0x0C, 0x0D],
      rawText: "410D3C0C1AF8")
    XCTAssertEqual(reordered?.count, 2)
    XCTAssertEqual(reordered?[0].pidNumber, 0x0D)
    XCTAssertEqual(reordered?[1].pidNumber, 0x0C)

    // Unknown/missing PID still returns nil
    XCTAssertNil(ELMPidParser.parseMultiPidMode01Response(
      requestedPids: [0x0C, 0x0D],
      rawText: "410E3C0C1AF8"))
  }

  func testSortSupportedPidsMatchesJsCoreOrder() {
    let sorted = ELM327Schedule.sortSupportedPids([0x01, 0x06, 0x0B, 0x0C, 0x0D, 0x11, 0x5C])
    XCTAssertEqual(sorted, [0x0C, 0x0D, 0x0B, 0x11, 0x01, 0x06, 0x5C])
    let fast = sorted.filter { ELM327Schedule.fastTierPids.contains($0) }
    XCTAssertEqual(ELMPidParser.formatMultiPidHex(fast), "010C0D0B1106")
  }

  func testSupportedPidBitmapAndMonitorStatusAndChunking() {
    let block0 = ELMPidParser.parseSupportedPidsBlock(rawText: "4100A43A8001", baseOffset: 0x00)
    XCTAssertEqual(block0, [0x01, 0x03, 0x06, 0x0B, 0x0C, 0x0D, 0x0F, 0x11, 0x20])

    let monitor = ELMPidParser.parseMonitorStatusHex("82 07 61 00")
    XCTAssertEqual(monitor?.milOn, true)
    XCTAssertEqual(monitor?.dtcCount, 2)

    XCTAssertEqual(ELMPidParser.chunkPids([1, 2, 3, 4, 5, 6, 7]), [[1, 2, 3, 4, 5, 6], [7]])
    XCTAssertEqual(ELMPidParser.formatMultiPidHex([0x0C, 0x0D, 0x0B, 0x06, 0x11]), "010C0D0B0611")
  }

  func testErrorBackoffAndSlowPidScheduling() {
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 0), 0)
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 1), 250)
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 2), 500)
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 3), 1000)
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 4), 2000)
    XCTAssertEqual(ELM327Schedule.backoffMs(forConsecutiveErrors: 10), 2000)

    let due = ELM327Schedule.pickNextSlowPid(
      availableSlowPids: [0x03, 0x5C, 0x0F],
      lastPolledAtMs: [0x03: 10_000, 0x5C: 5_000, 0x0F: 20_000],
      nowMs: 26_000)
    XCTAssertEqual(due, 0x03) // 0x03 interval=10s overdue by 6s; 0x5C interval=20s overdue by 1s
  }

  func testCommandQueueSerializesFramesTimesOutAndDrainsOnDisconnect() {
    let q = DispatchQueue(label: "test.elm.queue")
    var sent: [String] = []
    var queueRef: ELM327CommandQueue!

    queueRef = ELM327CommandQueue(queue: q) { data, done in
      let cmd = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      sent.append(cmd)
      done(nil)
      if cmd == "010C" {
        q.asyncAfter(deadline: .now() + .milliseconds(10)) {
          queueRef.receive(data: Data("41 0C ".utf8))
        }
        q.asyncAfter(deadline: .now() + .milliseconds(20)) {
          queueRef.receive(data: Data("1A F8>".utf8))
        }
      }
      // "TIMEOUT" intentionally sends no response
    }

    let okExp = expectation(description: "010C response")
    let timeoutExp = expectation(description: "timeout")
    let disconnectExp = expectation(description: "queued disconnect")

    q.async {
      queueRef.enqueue(command: "010C", timeoutMs: 500) { res in
        XCTAssertNil(res.error)
        XCTAssertEqual(res.cleaned, "41 0C 1A F8")
        okExp.fulfill()
      }
      queueRef.enqueue(command: "SILENT", timeoutMs: 60) { res in
        XCTAssertEqual(res.error, .timeout)
        timeoutExp.fulfill()
        queueRef.enqueue(command: "AFTER1", timeoutMs: 500) { r in
          XCTAssertEqual(r.error, .disconnected)
          disconnectExp.fulfill()
        }
        queueRef.disconnect()
      }
    }

    wait(for: [okExp, timeoutExp, disconnectExp], timeout: 2.0)
    XCTAssertEqual(sent.prefix(2), ["010C", "SILENT"])
  }

  func testCommandQueueInitSequenceAndHealthCheck() {
    let q = DispatchQueue(label: "test.elm.init")
    var queueRef: ELM327CommandQueue!
    let replies: [String: String] = [
      "ATZ": "ELM327 v1.5\r>",
      "ATE0": "OK\r>",
      "ATL0": "OK\r>",
      "ATS0": "OK\r>",
      "ATH0": "OK\r>",
      "ATSP0": "OK\r>",
      "ATAT2": "OK\r>",
      "0100": "4100A43A8001>",
      "0120": "412000000001>",
      "0140": "414000000010>",
      "ATDP": "AUTO, ISO 15765-4 (CAN 11/500)\r>",
      "0101": "410100076100>",
    ]

    queueRef = ELM327CommandQueue(queue: q) { data, done in
      let cmd = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      done(nil)
      let reply = replies[cmd] ?? "OK\r>"
      q.async { queueRef.receive(data: Data(reply.utf8)) }
    }

    let exp = expectation(description: "init + health")
    q.async {
      queueRef.runInitSequence { report in
        XCTAssertEqual(report.adapterVersion, "ELM327 v1.5")
        XCTAssertEqual(report.protocolName, "AUTO, ISO 15765-4 (CAN 11/500)")
        XCTAssertTrue(report.ecuConnected)
        XCTAssertEqual(report.supportedPids, [0x01, 0x03, 0x06, 0x0B, 0x0C, 0x0D, 0x0F, 0x11, 0x5C])
        queueRef.runHealthCheck(supportedPids: report.supportedPids) { health in
          XCTAssertEqual(health.milOn, false)
          XCTAssertEqual(health.dtcCount, 0)
          exp.fulfill()
        }
      }
    }

    wait(for: [exp], timeout: 3.0)
  }
}
