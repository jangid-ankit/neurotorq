import {telemetryStore} from '../TelemetryStore';
import {
  obd2Native,
  type NativeObd2SampleBatch,
  type NativeObd2State,
} from '../../native/obd2Native';
import {appendRideRows, saveAppState, upsertRideSummary} from '../rideStorage';
import {upsertRideInDb} from '../rideDatabase';
import type {UartEndpoints} from '../../bluetooth/types';

let mockStateListener: ((state: NativeObd2State) => void) | null = null;
let mockSamplesListener: ((batch: NativeObd2SampleBatch) => void) | null = null;
const mockUnsubState = jest.fn(() => {
  mockStateListener = null;
});
const mockUnsubSamples = jest.fn(() => {
  mockSamplesListener = null;
});

jest.mock('../../native/obd2Native', () => ({
  USE_NATIVE_OBD2: true,
  obd2Native: {
    supported: true,
    refresh: jest.fn(),
    startScan: jest.fn(),
    stopScan: jest.fn(),
    connect: jest.fn(),
    disconnect: jest.fn(),
    setPidMode: jest.fn(),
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
  },
}));

jest.mock('../rideStorage', () => ({
  appendRideRows: jest.fn(async () => {}),
  createRideFile: jest.fn(),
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

describe('TelemetryStore native OBD2 adapter', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    telemetryStore.dispose();
    telemetryStore.useNativeObd2 = true;
    telemetryStore.isMockMode = false;
    telemetryStore.isRecording = false;
    telemetryStore.activeRide = null;
    telemetryStore.connectedDeviceId = null;
    telemetryStore.connectingDeviceId = null;
    telemetryStore.ringBuffer.clear();
    await telemetryStore.init();
  });

  afterEach(() => {
    telemetryStore.dispose();
  });

  it('delegates scan/stopScan/setPidMode and connects via obd2Native', async () => {
    expect(obd2Native.observeState).toHaveBeenCalledTimes(1);
    expect(obd2Native.observeSamples).toHaveBeenCalledTimes(1);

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
        statusMessage: 'Connected (CAN 11/500)',
      }),
    );

    await expect(connectPromise).resolves.toBe(true);
    expect(telemetryStore.connectedDeviceId).toBe('UUID-1');
    expect(telemetryStore.supportedPids).toEqual([0x0c, 0x0d, 0x0b]);
    expect(telemetryStore.pidModes[0x0c]).toBe('fast');
    expect(saveAppState).toHaveBeenCalled();

    telemetryStore.setPidMode(0x0c, 'slow');
    expect(obd2Native.setPidMode).toHaveBeenCalledWith(0x0c, 'slow');
  });

  it('cancels an in-flight native connect and cleans up via obd2Native.disconnect()', async () => {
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

  it('ingests batched parsed samples and finalizes active ride on native disconnect', async () => {
    mockStateListener?.(
      makeState({
        phase: 'polling',
        isPolling: true,
        connectedDeviceId: 'UUID-3',
        connectedDeviceName: 'OBDII',
        endpoints: ENDPOINTS,
        supportedPids: [0x0c, 0x0d],
        pidModes: {'12': 'fast', '13': 'fast'},
      }),
    );

    telemetryStore.isRecording = true;
    telemetryStore.activeRide = {
      id: 'ride_native',
      fileName: 'ride_native.csv',
      filePath: '/tmp/ride_native.csv',
      startedAtMs: 1000,
      endedAtMs: null,
      rowCount: 0,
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
        {
          pidNumber: 0x0d,
          command: '010D',
          name: 'Vehicle Speed',
          unit: 'km/h',
          numericValue: 55,
          formatted: '55 km/h',
          rawHex: '37',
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
    expect(telemetryStore.ringBuffer.getLatest()?.speedKmh).toBe(55);
    expect(telemetryStore.sweepHz).toBe(5.0);

    // Unexpected native disconnect
    mockStateListener?.(
      makeState({
        phase: 'idle',
        connectedDeviceId: null,
        statusMessage: 'Link lost (TIMEOUT)',
        errorMessage: 'OBD2 read error (TIMEOUT) 4/4',
      }),
    );

    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.isRecording).toBe(false);
    expect(telemetryStore.activeRide).toBeNull();
    expect(telemetryStore.errorMessage).toBe('OBD2 read error (TIMEOUT) 4/4');

    // Allow background finalizeRideSnapshot microtasks to flush
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(appendRideRows).toHaveBeenCalledTimes(1);
    expect(upsertRideSummary).toHaveBeenCalledTimes(1);
    expect(upsertRideInDb).toHaveBeenCalledTimes(1);

    telemetryStore.dispose();
    expect(mockUnsubState).toHaveBeenCalled();
    expect(mockUnsubSamples).toHaveBeenCalled();
  });
});
