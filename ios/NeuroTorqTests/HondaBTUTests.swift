import Security
import XCTest
@testable import NeuroTorq

final class HondaBTUTests: XCTestCase {
  let select = Data([4])

  func testOnlyExplicitCoreBluetoothRestorationCanResumeASavedRide() {
    let id = UUID()
    let ours = [HondaBTUManager.restorationID]
    XCTAssertFalse(HondaBTUManager.shouldRestore(nil, wasEnabled: true, savedID: id))
    XCTAssertFalse(HondaBTUManager.shouldRestore([], wasEnabled: true, savedID: id))
    XCTAssertFalse(HondaBTUManager.shouldRestore(["other"], wasEnabled: true, savedID: id))
    XCTAssertFalse(HondaBTUManager.shouldRestore(ours, wasEnabled: false, savedID: id))
    XCTAssertFalse(HondaBTUManager.shouldRestore(ours, wasEnabled: true, savedID: nil))
    XCTAssertTrue(HondaBTUManager.shouldRestore(ours, wasEnabled: true, savedID: id))
  }

  func testNormalLaunchAndPrematureModeRequestStayOff() {
    let manager = HondaBTUManager()
    manager.restoreIfEnabled(nil)
    manager.requestPhoneMode()
    XCTAssertEqual(manager.snapshot["enabled"] as? Bool, false)
    XCTAssertEqual(manager.snapshot["canRequestMode"] as? Bool, false)
    XCTAssertEqual(manager.snapshot["state"] as? String, "Off")
  }

  func testTapOptInAndNoDuplicateOnHoldRelease() {
    var ent = HondaENT()
    XCTAssertNil(ent.receive(select, at: 1))
    let tap = ent.release()
    XCTAssertEqual(tap?.requestsVoice(allowTap: false), false)
    XCTAssertEqual(tap?.requestsVoice(allowTap: true), true)
    let results = [2.0, 2.3, 2.6, 2.9].compactMap { ent.receive(select, at: $0) }
    XCTAssertEqual(results, [.long])
    XCTAssertEqual(results.first?.requestsVoice(allowTap: false), false)
    XCTAssertEqual(results.first?.requestsVoice(allowTap: true), false)
    XCTAssertNil(ent.release())
  }

  func testTraceShowsIdenticalPacketsAndSlowRepeats() {
    var trace = HondaButtonTrace()
    for i in 0..<12 { trace.record("04", at: Double(i) * 0.65) }
    XCTAssertEqual(trace.count, 12)
    XCTAssertEqual(trace.recent.count, 10)
    XCTAssertEqual(trace.recent.first, "#12   04   +650 ms")
  }

  func testShortAndRepeatedHold() {
    var ent = HondaENT()
    XCTAssertNil(ent.receive(select, at: 1))
    XCTAssertEqual(ent.release(), .short)
    for time in [2.0, 2.3, 2.599] { XCTAssertNil(ent.receive(select, at: time)) }
    XCTAssertEqual(ent.receive(select, at: 2.6), .long)
    for time in [2.8, 3.1, 3.5] { XCTAssertNil(ent.receive(select, at: time)) }
    XCTAssertNil(ent.release())
  }

  func testGapsAndOtherButtonsBreakHold() {
    var ent = HondaENT(thresholdMS: 800)
    XCTAssertNil(ent.receive(select, at: 0))
    XCTAssertEqual(ent.receive(select, at: 0.6), .short)
    XCTAssertNil(ent.receive(select, at: 0.9))
    XCTAssertEqual(ent.receive(Data([9]), at: 1.0), .short)
    XCTAssertNil(ent.receive(Data([4, 4]), at: 1.1))
    for time in [1.2, 1.6, 1.9] { XCTAssertNil(ent.receive(select, at: time)) }
    XCTAssertEqual(ent.receive(select, at: 2.0), .long)
  }

  func testKeychainRoundTripAndReplacement() throws {
    let id = UUID()
    defer {
      let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "NeuroTorq.HondaBTU",
        kSecAttrAccount as String: id.uuidString,
      ]
      SecItemDelete(query as CFDictionary)
    }
    XCTAssertThrowsError(try HondaKeychain.load(id))
    for key in [Data(0..<16), Data(16..<32)] {
      try HondaKeychain.save(key, for: id)
      XCTAssertEqual(try HondaKeychain.load(id), key)
      XCTAssertThrowsError(try HondaKeychain.load(UUID()))
    }
  }

  func testExchangeAndValidation() throws {
    XCTAssertEqual(HondaCrypto.crc16(Array("123456789".utf8)), 0xBB3D)
    let rsa = try HondaCrypto.makeRSAKey()
    let request = try HondaCrypto.secureExchangeCommand(privateKey: rsa)
    XCTAssertEqual(request.count, 129)
    XCTAssertEqual(request.first, 2)
    let key = Data(0..<16)
    let pub = try XCTUnwrap(SecKeyCopyPublicKey(rsa))
    func exchange(_ crc: [UInt8]) throws -> Data {
      let block = Data(repeating: 1, count: 110) + key + Data(crc)
      let cipher = try XCTUnwrap(
        SecKeyCreateEncryptedData(pub, .rsaEncryptionRaw, block as CFData, nil))
      return try HondaCrypto.aesKey(fromExchangeResponse: cipher as Data, privateKey: rsa)
    }
    XCTAssertEqual(try exchange(HondaCrypto.crc16LE(Array(key))), key)
    XCTAssertThrowsError(try exchange([0, 0]))
    let command = try HondaCrypto.validationCommand(key: key)
    XCTAssertEqual(command.count, 18)
    XCTAssertEqual(command.prefix(2), Data([1, 0]))
    let reply = try HondaCrypto.aes(
      encrypt: true, key: key, data: Data([1, 42, 0, 0, 0]), padding: true)
    XCTAssertEqual(try HondaCrypto.checkValidationResponse(Data([1, 0]) + reply, key: key), 42)
    XCTAssertThrowsError(try HondaCrypto.checkValidationResponse(Data(), key: key))
  }
}
