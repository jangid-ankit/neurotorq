import {telemetryStore} from '../TelemetryStore';
import {
  obd2Native,
  type NativeObd2Rollup,
  type NativeObd2SampleBatch,
  type NativeObd2State,
} from '../../native/obd2Native';
import {saveAppState, upsertRideSummary} from '../rideStorage';
import {insertRideBucketInDb, upsertRideInDb} from '../rideDatabase';
import type {RideSummary} from '../csvFormat';
import type {UartEndpoints} from '../../bluetooth/types';

let mockStateListener: ((state: NativeObd2State) => void) | null = null;
let mockSamplesListener: ((batch: NativeObd2SampleBatch) => void) | null = null;
let mockRollupListener: ((rollup: NativeObd2Rollup) => void) | null = null;
let mockRideUpdateListener: ((summary: RideSummary) => void) | null = null;

const mockUnsubState = jest.fn(() => {
  mockStateListener = null;
});
const mockUnsubSamples = jest.fn(() => {
  mockSamplesListener = null;
});
const mockUnsubRollup = jest.fn(() => {
  mockRollupListener = null;
});
const mockUnsubRideUpdate = jest.fn(() => {
  mockRideUpdateListener = null;
});

jest.mock('../../native/obd2Native', () => ({
  obd2Native: {
    supported: true,
    refresh: jest.fn(),
    startScan: jest.fn(),
    stopScan: jest.fn(),
    connect: jest.fn(),
    disconnect: jest.fn(),
    setPidMode: jest.fn(),
    startRide: jest.fn(),
    stopRide: jest.fn(),
    setFuelModel: jest.fn(),
    setAppContext: jest.fn(),
    observeState: jest.fn((handler: (state: NativeObd2State) => void) => {
      mockStateListener = handler;
      return mockUnsubState;
    }),
    observeSamples: jest.fn(
      (handler: (batch: NativeObd2SampleBatch) => void) => {
        mockSamplesListener = handler;
        return mockUnsubSamples;
      },
    ),
    observeRollup: jest.fn((handler: (rollup: NativeObd2Rollup) => void) => {
      mockRollupListener = handler;
      return mockUnsubRollup;
    }),
    observeRideUpdate: jest.fn((handler: (summary: RideSummary) => void) => {
      mockRideUpdateListener = handler;
      return mockUnsubRideUpdate;
    }),
  },
}));

jest.mock('../rideStorage', () => ({
  deleteRide: jest.fn(async () => []),
  inspectRideCsvTail: jest.fn(async () => ({
    rowCount: 0,
    lastTimestampMs: null,
  })),
  loadAppState: jest.fn(async () => ({
    fuelTank: {capacityL: 15, remainingL: 12, reserveL: 2, lastRefillAtMs: 0},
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
  rx: {serviceUUID: 'FFF0', characteristicUUID: 'FFF1', properties: ['notify']},
  tx: {serviceUUID: 'FFF0', characteristicUUID: 'FFF2', properties: ['write']},
  writeWithoutResponse: false,
  reason: 'Matched known OBD/UART service FFF0',
};

function makeState(overrides: Partial<NativeObd2State> = {}): NativeObd2State {
  return {
    phase: 'idle',
    bleState: 'on',
    isScanning: false,
    isPolling: false,
    reconnecting: false,
    reconnectAttempt: 0,
    devices: [],
    connectedDeviceId: null,
    connectedDeviceName: null,
    connectingDeviceId: null,
    endpoints: null,
    writeWithoutResponse: false,
    initReport: null,
    healthCheck: null,
    supportedPids: [],
    pidModes: {},
    statusMessage: 'Ready to scan',
    errorMessage: null,
    sweepHz: 0,
    cmdRateHz: 0,
    avgLatencyMs: null,
    minLatencyMs: null,
    maxLatencyMs: null,
    totalCommands: 0,
    totalErrors: 0,
    ...overrides,
  };
}

describe('TelemetryStore native OBD2 Phase 2', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    telemetryStore.dispose();
    telemetryStore.isMockMode = false;
    telemetryStore.isRecording = false;
    telemetryStore.activeRide = null;
    telemetryStore.connectedDeviceId = null;
    telemetryStore.connectingDeviceId = null;
    telemetryStore.reconnecting = false;
    telemetryStore.reconnectAttempt = 0;
    telemetryStore.ringBuffer.clear();
    await telemetryStore.init();
  });

  afterEach(() => {
    telemetryStore.dispose();
  });

  it('delegates scan/stopScan/connect/setPidMode/startRide/stopRide to obd2Native', async () => {
    expect(obd2Native.observeState).toHaveBeenCalledTimes(1);
    expect(obd2Native.observeSamples).toHaveBeenCalledTimes(1);
    expect(obd2Native.observeRollup).toHaveBeenCalledTimes(1);
    expect(obd2Native.observeRideUpdate).toHaveBeenCalledTimes(1);

    await telemetryStore.startScan();
    expect(obd2Native.startScan).toHaveBeenCalledWith(8);

    await telemetryStore.stopScan();
    expect(obd2Native.stopScan).toHaveBeenCalledTimes(1);

    const connectPromise = telemetryStore.connectDevice(
      {id: 'UUID-1', name: 'OBDII', rssi: -55, serviceUUIDs: ['FFF0']},
      ENDPOINTS,
    );
    expect(obd2Native.connect).toHaveBeenCalledWith(
      'UUID-1',
      'OBDII',
      ENDPOINTS,
    );

    mockStateListener?.(
      makeState({
        phase: 'polling',
        isPolling: true,
        connectedDeviceId: 'UUID-1',
        connectedDeviceName: 'OBDII',
        endpoints: ENDPOINTS,
        supportedPids: [0x0c, 0x0d, 0x0b],
        pidModes: {'12': 'fast', '13': 'fast', '11': 'fast'},
        statusMessage: 'Connected (CAN 29/500)',
      }),
    );

    await expect(connectPromise).resolves.toBe(true);
    expect(saveAppState).toHaveBeenCalled();

    telemetryStore.setPidMode(0x0c, 'slow');
    expect(obd2Native.setPidMode).toHaveBeenCalledWith(0x0c, 'slow');

    await telemetryStore.startRideRecording();
    expect(obd2Native.startRide).toHaveBeenCalled();

    const startedRide: RideSummary = {
      id: 'ride_native_1',
      fileName: 'ride_native_1.csv',
      filePath: '/docs/neurotorq/rides/ride_native_1.csv',
      startedAtMs: 1000,
      endedAtMs: null,
      rowCount: 0,
      errorCount: 0,
      estFuelUsedL: 0,
      distanceEstKm: 0,
      maxRpm: 0,
      maxSpeedKmh: 0,
      maxOilTempC: null,
      milOn: false,
      dtcCount: 0,
      milDistanceKm: 0,
    };
    mockRideUpdateListener?.(startedRide);
    expect(telemetryStore.isRecording).toBe(true);
    expect(telemetryStore.activeRide?.id).toBe('ride_native_1');

    mockRollupListener?.({
      rideId: 'ride_native_1',
      bucketStartMs: 1000,
      windowSeconds: 60,
      sampleCount: 30,
      avgRpm: 3200,
      maxRpm: 4500,
      avgSpeedKmh: 50,
      maxSpeedKmh: 65,
      avgMapKpa: 55,
      avgFuelLh: 1.5,
      avgKmpl: 33.3,
      avgStftPct: 0.5,
      maxOilTempC: 85,
      latestOilTempC: 85,
      latestIatC: 30,
      stateBreakdownPct: {
        acceleration: 20,
        constant: 60,
        deceleration: 10,
        stopped: 10,
      },
    });
    expect(insertRideBucketInDb).toHaveBeenCalledWith(
      'ride_native_1',
      1000,
      expect.objectContaining({sampleCount: 30}),
    );

    await telemetryStore.stopRideRecording();
    expect(obd2Native.stopRide).toHaveBeenCalled();

    mockRideUpdateListener?.({...startedRide, endedAtMs: 65_000, rowCount: 30});
    expect(telemetryStore.isRecording).toBe(false);
    expect(telemetryStore.activeRide).toBeNull();
    expect(upsertRideSummary).toHaveBeenCalledWith(
      expect.objectContaining({endedAtMs: 65_000, rowCount: 30}),
    );
    expect(upsertRideInDb).toHaveBeenCalled();
  });

  it('tracks auto-reconnect state on unexpected drop and cleans up on manual disconnect', async () => {
    mockStateListener?.(
      makeState({
        phase: 'polling',
        isPolling: true,
        connectedDeviceId: 'UUID-3',
        connectedDeviceName: 'OBDII',
        endpoints: ENDPOINTS,
      }),
    );

    mockSamplesListener?.({
      timestampMs: 2000,
      sweepMs: 140,
      fastPids: [0x0c, 0x0d],
      decoded: [
        {
          pidNumber: 0x0c,
          command: '010C',
          name: 'Engine RPM',
          unit: 'rpm',
          numericValue: 3200,
          formatted: '3,200',
          rawHex: '32 00',
          known: true,
        },
      ],
      slowPidPolled: '',
      sweepErrors: 0,
      sweepHz: 5.0,
      cmdRateHz: 5.0,
      avgLatencyMs: 140,
      minLatencyMs: 140,
      maxLatencyMs: 140,
      totalCommands: 1,
      totalErrors: 0,
      writeWithoutResponse: false,
    });
    expect(telemetryStore.metrics[0x0c]?.numericValue).toBe(3200);

    // Ignition-off unexpected drop -> Swift enters reconnecting state
    mockStateListener?.(
      makeState({
        phase: 'connecting',
        connectedDeviceId: null,
        reconnecting: true,
        reconnectAttempt: 1,
        statusMessage: 'Reconnecting to adapter...',
      }),
    );
    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.reconnecting).toBe(true);
    expect(telemetryStore.reconnectAttempt).toBe(1);

    // Manual disconnect clears reconnecting state and calls native disconnect
    await telemetryStore.disconnect();
    expect(obd2Native.disconnect).toHaveBeenCalled();
    expect(telemetryStore.reconnecting).toBe(false);
    expect(telemetryStore.reconnectAttempt).toBe(0);

    telemetryStore.dispose();
    expect(mockUnsubState).toHaveBeenCalled();
    expect(mockUnsubSamples).toHaveBeenCalled();
    expect(mockUnsubRollup).toHaveBeenCalled();
    expect(mockUnsubRideUpdate).toHaveBeenCalled();
  });

  it('cancels an in-flight native connect via obd2Native.disconnect()', async () => {
    const connectPromise = telemetryStore.connectDevice(
      {id: 'UUID-2', name: 'OBDII', rssi: -60, serviceUUIDs: []},
      ENDPOINTS,
    );

    await telemetryStore.cancelConnect();
    await expect(connectPromise).resolves.toBe(false);

    expect(obd2Native.disconnect).toHaveBeenCalledTimes(1);
    expect(telemetryStore.connectingDeviceId).toBeNull();
    expect(telemetryStore.statusMessage).toBe('Connection cancelled');
  });
});
