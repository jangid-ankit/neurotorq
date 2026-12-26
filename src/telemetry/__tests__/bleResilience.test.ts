import {
  CONNECT_TIMEOUT_MS,
  DETACH_TIMEOUT_MS,
  DISCONNECT_TIMEOUT_MS,
  telemetryStore,
} from '../TelemetryStore';
import {Elm327Client} from '../../obd/elm327Client';
import {appendRideRows, saveAppState, upsertRideSummary} from '../rideStorage';
import {upsertRideInDb} from '../rideDatabase';
import type {BluetoothTransport, UartEndpoints} from '../../bluetooth/types';

jest.mock('../rideStorage', () => ({
  appendRideRows: jest.fn(async () => {}),
  createRideFile: jest.fn(),
  deleteRide: jest.fn(async () => []),
  inspectRideCsvTail: jest.fn(async () => ({
    rowCount: 0,
    lastTimestampMs: null,
  })),
  loadAppState: jest.fn(async () => ({
    fuelTank: {capacityL: 15, remainingL: 10, reserveL: 2, lastRefillAtMs: 0},
    lastAdapter: null,
  })),
  loadRidesIndex: jest.fn(async () => []),
  resolveRideFilePath: jest.fn(async () => null),
  saveAppState: jest.fn(async () => {}),
  saveRidesIndex: jest.fn(async () => {}),
  shareRideCsv: jest.fn(async () => {}),
  upsertRideSummary: jest.fn(async () => {}),
}));

jest.mock('../rideDatabase', () => ({
  deleteRideFromDb: jest.fn(async () => {}),
  insertRideBucketInDb: jest.fn(async () => {}),
  upsertRideInDb: jest.fn(async () => {}),
}));

const ENDPOINTS: UartEndpoints = {
  rx: {serviceUUID: 'FFF0', characteristicUUID: 'FFF1', properties: ['Notify']},
  tx: {serviceUUID: 'FFF0', characteristicUUID: 'FFF2', properties: ['Write']},
  writeWithoutResponse: false,
  reason: 'test',
};

function makeMockTransport(
  overrides: Partial<BluetoothTransport> = {},
): BluetoothTransport {
  return {
    start: jest.fn(async () => {}),
    checkState: jest.fn(async () => 'on'),
    onStateChange: jest.fn(() => () => {}),
    scan: jest.fn(async () => {}),
    stopScan: jest.fn(async () => {}),
    connect: jest.fn(async () => {}),
    disconnect: jest.fn(async () => {}),
    discoverGatt: jest.fn(async deviceId => ({
      deviceId,
      characteristics: [ENDPOINTS.rx, ENDPOINTS.tx],
    })),
    startNotifications: jest.fn(async () => {}),
    stopNotifications: jest.fn(async () => {}),
    writeBytes: jest.fn(async () => {}),
    onDisconnect: jest.fn(() => () => {}),
    dispose: jest.fn(),
    ...overrides,
  };
}

describe('Elm327Client attach/detach resilience', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('removes disconnect listener if startNotifications fails', async () => {
    const removeListener = jest.fn();
    const transport = makeMockTransport({
      onDisconnect: jest.fn(() => removeListener),
      startNotifications: jest.fn(async () => {
        throw new Error('notify denied');
      }),
    });
    const client = new Elm327Client(transport, {
      deviceId: 'ELM-1',
      endpoints: ENDPOINTS,
    });

    await expect(client.attach()).rejects.toThrow('notify denied');
    expect(removeListener).toHaveBeenCalledTimes(1);
  });

  it('bounds detach() when stopNotifications hangs forever', async () => {
    const transport = makeMockTransport({
      stopNotifications: jest.fn(() => new Promise<void>(() => {})),
    });
    const client = new Elm327Client(transport, {
      deviceId: 'ELM-1',
      endpoints: ENDPOINTS,
    });

    await client.attach();
    const detachPromise = client.detach();
    await jest.advanceTimersByTimeAsync(1500);
    await expect(detachPromise).resolves.toBeUndefined();
    expect(transport.stopNotifications).toHaveBeenCalledTimes(1);
  });
});

describe('TelemetryStore BLE resilience', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    telemetryStore.stopPolling();
    telemetryStore.bleState = 'on';
    telemetryStore.connectedDeviceId = null;
    telemetryStore.connectingDeviceId = null;
    telemetryStore.errorMessage = null;
    telemetryStore.elmClient = null;
    telemetryStore.isRecording = false;
    telemetryStore.activeRide = null;
    telemetryStore.isMockMode = false;
  });

  afterEach(() => {
    telemetryStore.stopPolling();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('times out hung connect() and explicitly calls transport.disconnect()', async () => {
    const disconnectSpy = jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockResolvedValue(undefined);
    jest
      .spyOn(telemetryStore.transport, 'stopScan')
      .mockResolvedValue(undefined);
    jest
      .spyOn(telemetryStore.transport, 'connect')
      .mockImplementation(() => new Promise<void>(() => {}));

    const connectPromise = telemetryStore.connectDevice(
      {id: 'ELM-HUNG', name: 'OBDII', rssi: -60, serviceUUIDs: []},
      ENDPOINTS,
    );

    await jest.advanceTimersByTimeAsync(CONNECT_TIMEOUT_MS);
    await expect(connectPromise).resolves.toBe(false);

    expect(disconnectSpy).toHaveBeenCalledWith('ELM-HUNG');
    expect(telemetryStore.connectingDeviceId).toBeNull();
    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.errorMessage).toContain('timed out');
  });

  it('cancelConnect() cancels pending connect() and calls transport.disconnect()', async () => {
    let rejectConnect!: (err: Error) => void;
    const disconnectSpy = jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockImplementation(async () => {
        // Mirror CoreBluetooth's didDisconnectPeripheral rejecting pending connect
        rejectConnect?.(new Error('Peripheral did disconnect'));
      });
    jest
      .spyOn(telemetryStore.transport, 'stopScan')
      .mockResolvedValue(undefined);
    jest.spyOn(telemetryStore.transport, 'connect').mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectConnect = reject;
        }),
    );

    const connectPromise = telemetryStore.connectDevice(
      {id: 'ELM-CANCEL', name: 'OBDII', rssi: -60, serviceUUIDs: []},
      ENDPOINTS,
    );

    // Flush stopScan() microtasks so connect() is actually in flight
    await jest.advanceTimersByTimeAsync(0);
    await telemetryStore.cancelConnect();
    await expect(connectPromise).resolves.toBe(false);

    expect(disconnectSpy).toHaveBeenCalledWith('ELM-CANCEL');
    expect(telemetryStore.connectingDeviceId).toBeNull();
    expect(telemetryStore.statusMessage).toBe('Connection cancelled');
  });

  it('ignores concurrent connectDevice() calls while already connecting', async () => {
    let rejectConnect!: (err: Error) => void;
    jest
      .spyOn(telemetryStore.transport, 'stopScan')
      .mockResolvedValue(undefined);
    const connectSpy = jest
      .spyOn(telemetryStore.transport, 'connect')
      .mockImplementation(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectConnect = reject;
          }),
      );
    jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockImplementation(async () => {
        rejectConnect?.(new Error('Peripheral did disconnect'));
      });

    const first = telemetryStore.connectDevice(
      {id: 'ELM-1', name: 'OBDII', rssi: -60, serviceUUIDs: []},
      ENDPOINTS,
    );
    const second = await telemetryStore.connectDevice(
      {id: 'ELM-2', name: 'OBDII', rssi: -60, serviceUUIDs: []},
      ENDPOINTS,
    );

    await jest.advanceTimersByTimeAsync(0);
    expect(second).toBe(false);
    expect(connectSpy).toHaveBeenCalledTimes(1);

    await telemetryStore.cancelConnect();
    await first;
  });

  it('flips state off immediately and bounds hung detach()/disconnect()/storage flush on disconnect()', async () => {
    // Make ride finalization hang so we prove disconnect does not block on disk/DB
    (upsertRideSummary as jest.Mock).mockImplementation(
      () => new Promise<void>(() => {}),
    );
    const hangDetach = jest.fn(() => new Promise<void>(() => {}));
    const hangDisconnect = jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockImplementation(() => new Promise<void>(() => {}));

    telemetryStore.connectedDeviceId = 'ELM-1';
    telemetryStore.errorMessage = 'OBD2 read error (TIMEOUT) 2/4';
    telemetryStore.elmClient = {detach: hangDetach} as any;
    telemetryStore.isRecording = true;
    telemetryStore.activeRide = {
      id: 'ride_hung',
      fileName: 'ride_hung.csv',
      filePath: '/tmp/ride_hung.csv',
      startedAtMs: 1000,
      endedAtMs: null,
      rowCount: 1,
      errorCount: 0,
      estFuelUsedL: 0,
      distanceEstKm: 0,
      maxRpm: 0,
      maxSpeedKmh: 0,
      maxOilTempC: null,
      milOn: null,
      dtcCount: null,
      milDistanceKm: null,
    };

    const disconnectPromise = telemetryStore.disconnect();

    // Synchronous flip happened before detach/storage/disconnect resolved
    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.isRecording).toBe(false);
    expect(telemetryStore.activeRide).toBeNull();
    expect(telemetryStore.errorMessage).toBeNull();

    await jest.advanceTimersByTimeAsync(
      DETACH_TIMEOUT_MS + DISCONNECT_TIMEOUT_MS,
    );
    await expect(disconnectPromise).resolves.toBeUndefined();

    expect(hangDetach).toHaveBeenCalledTimes(1);
    expect(hangDisconnect).toHaveBeenCalledWith('ELM-1');
  });

  it('finalizes ride snapshot in background on disconnect without blocking transport.disconnect()', async () => {
    (upsertRideSummary as jest.Mock).mockResolvedValue(undefined);
    const disconnectSpy = jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockResolvedValue(undefined);
    telemetryStore.connectedDeviceId = 'ELM-2';
    telemetryStore.elmClient = {detach: jest.fn(async () => {})} as any;
    telemetryStore.isRecording = true;
    telemetryStore.activeRide = {
      id: 'ride_bg',
      fileName: 'ride_bg.csv',
      filePath: '/tmp/ride_bg.csv',
      startedAtMs: 2000,
      endedAtMs: null,
      rowCount: 2,
      errorCount: 0,
      estFuelUsedL: 0.1,
      distanceEstKm: 1.2,
      maxRpm: 4500,
      maxSpeedKmh: 60,
      maxOilTempC: 85,
      milOn: false,
      dtcCount: 0,
      milDistanceKm: 0,
    };

    await telemetryStore.disconnect();
    await jest.runAllTimersAsync();

    expect(disconnectSpy).toHaveBeenCalledWith('ELM-2');
    expect(appendRideRows).not.toHaveBeenCalled();
    expect(upsertRideSummary).toHaveBeenCalled();
    expect(upsertRideInDb).toHaveBeenCalled();
    expect(saveAppState).toHaveBeenCalled();
  });
});
