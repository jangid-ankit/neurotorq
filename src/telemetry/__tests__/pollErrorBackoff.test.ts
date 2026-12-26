import {
  computeErrorBackoffMs,
  MAX_CONSECUTIVE_POLL_ERRORS,
  telemetryStore,
} from '../TelemetryStore';
import {appendRideRows, upsertRideSummary} from '../rideStorage';
import {upsertRideInDb} from '../rideDatabase';

jest.mock('../rideStorage', () => ({
  appendRideRows: jest.fn(async () => {}),
  createRideFile: jest.fn(),
  deleteRide: jest.fn(async () => []),
  inspectRideCsvTail: jest.fn(async () => ({
    rowCount: 0,
    lastTimestampMs: null,
  })),
  loadAppState: jest.fn(),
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

function makeErrorResult(error: 'DISCONNECTED' | 'ADAPTER_ERROR' | 'TIMEOUT') {
  return {
    decodedList: null,
    rawResult: {
      command: '010C0D0B0611',
      raw: '',
      cleaned: '',
      lines: [],
      error,
      elapsedMs: 0,
      timestampMs: Date.now(),
    },
  };
}

function makeGoodResult(rpm: number) {
  return {
    decodedList: [
      {
        pidNumber: 0x0c,
        name: 'RPM',
        shortName: 'RPM',
        numericValue: rpm,
        formatted: `${rpm} rpm`,
        unit: 'rpm',
        rawHex: '1AF8',
      },
    ],
    rawResult: {
      command: '010C0D0B0611',
      raw: '41 0C 1A F8',
      cleaned: '410C1AF8',
      lines: ['41 0C 1A F8'],
      error: null,
      elapsedMs: 120,
      timestampMs: Date.now(),
    },
  };
}

describe('computeErrorBackoffMs', () => {
  it('returns exponential backoff capped at 2000 ms', () => {
    expect(computeErrorBackoffMs(0)).toBe(0);
    expect(computeErrorBackoffMs(1)).toBe(250);
    expect(computeErrorBackoffMs(2)).toBe(500);
    expect(computeErrorBackoffMs(3)).toBe(1000);
    expect(computeErrorBackoffMs(4)).toBe(2000);
    expect(computeErrorBackoffMs(10)).toBe(2000);
  });
});

describe('TelemetryStore poll error handling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    telemetryStore.stopPolling();
    telemetryStore.ringBuffer.clear();
    telemetryStore.supportedPids = [0x0c, 0x0d, 0x0b, 0x06, 0x11];
    telemetryStore.pidModes = {
      0x0c: 'fast',
      0x0d: 'fast',
      0x0b: 'fast',
      0x06: 'fast',
      0x11: 'fast',
    };
    telemetryStore.interCmdDelayMs = 0;
    telemetryStore.connectedDeviceId = 'ELM-1';
    telemetryStore.errorMessage = null;
    telemetryStore.isRecording = true;
    telemetryStore.activeRide = {
      id: 'ride_test',
      fileName: 'ride_test.csv',
      filePath: '/tmp/ride_test.csv',
      startedAtMs: Date.now(),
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
    jest
      .spyOn(telemetryStore.transport, 'disconnect')
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    telemetryStore.stopPolling();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('halts immediately on DISCONNECTED without writing stale CSV rows', async () => {
    const queryMultiPids = jest
      .fn()
      .mockResolvedValue(makeErrorResult('DISCONNECTED'));
    const detach = jest.fn(async () => {});
    telemetryStore.elmClient = {queryMultiPids, detach} as any;

    telemetryStore.startPolling();
    await jest.runAllTimersAsync();

    expect(queryMultiPids).toHaveBeenCalledTimes(1);
    expect(detach).toHaveBeenCalledTimes(1);
    expect(telemetryStore.transport.disconnect).toHaveBeenCalledWith('ELM-1');
    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.isPolling).toBe(false);
    expect(telemetryStore.isRecording).toBe(false);
    expect(appendRideRows).not.toHaveBeenCalled();
    expect(upsertRideSummary).toHaveBeenCalled();
    expect(upsertRideInDb).toHaveBeenCalled();
  });

  it('backs off exponentially, skips stale rows, and disconnects after MAX_CONSECUTIVE_POLL_ERRORS', async () => {
    const queryMultiPids = jest
      .fn()
      .mockResolvedValueOnce(makeGoodResult(2500))
      .mockResolvedValue(makeErrorResult('ADAPTER_ERROR'));
    const detach = jest.fn(async () => {});
    telemetryStore.elmClient = {queryMultiPids, detach} as any;

    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');

    telemetryStore.startPolling();
    await jest.runAllTimersAsync();

    // 1 good sweep + 4 consecutive failed sweeps -> halt & disconnect
    expect(queryMultiPids).toHaveBeenCalledTimes(
      1 + MAX_CONSECUTIVE_POLL_ERRORS,
    );
    const backoffDelays = setTimeoutSpy.mock.calls
      .map(call => call[1])
      .filter(ms => ms === 250 || ms === 500 || ms === 1000);
    expect(backoffDelays).toEqual([250, 500, 1000]);

    expect(telemetryStore.connectedDeviceId).toBeNull();
    expect(telemetryStore.isPolling).toBe(false);
    expect(telemetryStore.isRecording).toBe(false);

    // Only the 1 valid sweep was logged to CSV; none of the 4 error sweeps were
    expect(appendRideRows).toHaveBeenCalledTimes(1);
    const writtenBatch = (appendRideRows as jest.Mock).mock.calls[0][1];
    expect(writtenBatch).toHaveLength(1);
    expect(writtenBatch[0].rpm).toBe(2500);
  });

  it('resets consecutive error counter after a healthy sweep', async () => {
    const queryMultiPids = jest
      .fn()
      .mockResolvedValueOnce(makeErrorResult('TIMEOUT'))
      .mockResolvedValueOnce(makeErrorResult('TIMEOUT'))
      .mockResolvedValueOnce(makeGoodResult(3000))
      .mockResolvedValueOnce(makeErrorResult('DISCONNECTED'));
    const detach = jest.fn(async () => {});
    telemetryStore.elmClient = {queryMultiPids, detach} as any;

    telemetryStore.startPolling();
    await jest.runAllTimersAsync();

    expect(queryMultiPids).toHaveBeenCalledTimes(4);
    expect(appendRideRows).toHaveBeenCalledTimes(1);
    const writtenBatch = (appendRideRows as jest.Mock).mock.calls[0][1];
    expect(writtenBatch).toHaveLength(1);
    expect(writtenBatch[0].rpm).toBe(3000);
    expect(telemetryStore.connectedDeviceId).toBeNull();
  });
});
