import React

@objc(OBD2Module)
final class OBD2Module: RCTEventEmitter {
  override static func requiresMainQueueSetup() -> Bool { true }
  override func supportedEvents() -> [String]! {
    ["obd2State", "obd2Samples", "obd2Rollup", "obd2RideUpdate"]
  }

  override func startObserving() {
    OBD2Manager.shared.setObserving(true, bridge: self)
  }

  override func stopObserving() {
    OBD2Manager.shared.setObserving(false, bridge: nil)
  }

  @objc func refresh() {
    OBD2Manager.shared.refresh()
  }

  @objc func startScan(_ durationSeconds: NSNumber) {
    OBD2Manager.shared.startScan(durationSeconds: durationSeconds.doubleValue)
  }

  @objc func stopScan() {
    OBD2Manager.shared.stopScan()
  }

  @objc func connect(_ deviceId: String, name: String?, endpoints: NSDictionary?) {
    OBD2Manager.shared.connect(deviceId: deviceId, name: name, endpoints: endpoints)
  }

  @objc func disconnect() {
    OBD2Manager.shared.disconnect()
  }

  @objc func setPidMode(_ pid: NSNumber, mode: String) {
    OBD2Manager.shared.setPidMode(pid: pid.intValue, mode: mode)
  }

  @objc func startRide(
    _ fuelModel: String?,
    milOn: NSNumber?,
    dtcCount: NSNumber?,
    milDistanceKm: NSNumber?
  ) {
    OBD2Manager.shared.startRide(
      fuelModel: fuelModel,
      milOn: milOn?.boolValue,
      dtcCount: dtcCount?.intValue,
      milDistanceKm: milDistanceKm?.doubleValue)
  }

  @objc func stopRide() {
    OBD2Manager.shared.stopRide()
  }

  @objc func setFuelModel(_ fuelModel: String) {
    OBD2Manager.shared.setFuelModel(fuelModel)
  }

  @objc func setAppContext(_ appState: String, screenAwake: Bool) {
    OBD2Manager.shared.setAppContext(appState: appState, screenAwake: screenAwake)
  }
}
