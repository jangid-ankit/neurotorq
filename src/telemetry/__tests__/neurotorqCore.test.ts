import {selectObdUartEndpoints} from '../../bluetooth/gattDiscovery';
import {Elm327Client} from '../../obd/elm327Client';
import {
  createCb350MockResponder,
  MockBluetoothTransport,
} from '../../obd/mockTransport';
import {
  classifyRidingState,
  estimateFuelRate,
  estimateFuelRateOls,
  estimateFuelRateWithMode,
} from '../fuelEstimator';
import {
  formatRecentRidesSummary,
  isBikeTelemetryQuery,
  isSimplePastRidesSummaryQuery,
  parseRequestedPastRidesLimit,
  parseRequestedWindowSeconds,
  tryDeterministicRideAnswer,
} from '../deterministicIntent';
import {
  formatLiveSnapshotForPrompt,
  TelemetryRingBuffer,
} from '../rollingAggregator';
import {
  inspectRideCsvTail,
  resolveRideFilePath,
  shareRideCsv,
} from '../rideStorage';
import {
  DocumentDirectoryPath,
  exists,
  readFile,
} from '@dr.pogodin/react-native-fs';
import Share from 'react-native-share';

jest.mock('react-native-share', () => ({
  __esModule: true,
  default: {open: jest.fn()},
}));

describe('OLS fuel model & riding state (ride_signature)', () => {
  it('computes empirical OLS fuel rate from RPM and MAP (kPa -> psi)', () => {
    // 2000 rpm, 60 kPa (~8.702 psi) => 0.009 + 0.00006722 * (2000 * 8.70226) ≈ 1.179 L/h
    const out = estimateFuelRateOls({
      rpm: 2000,
      mapKpa: 60,
      speedKmh: 30,
      iatC: 30,
      stftPct: 0,
    });
    expect(out.fuelRateLh).toBeCloseTo(1.179, 2);
    expect(out.kmpl).toBeCloseTo(25.4, 0);
  });

  it('toggles cleanly between OLS and Speed-Density modes', () => {
    const input = {
      rpm: 3000,
      mapKpa: 55,
      speedKmh: 45,
      iatC: 32,
      stftPct: 2,
    };
    const ols = estimateFuelRateWithMode(input, 'ols');
    const sd = estimateFuelRateWithMode(input, 'speed-density');
    expect(ols).toEqual(estimateFuelRateOls(input));
    expect(sd).toEqual(estimateFuelRate(input));
  });

  it('classifies riding state with ±1 km/h cruise threshold', () => {
    expect(classifyRidingState(20, 23)).toBe('acceleration');
    expect(classifyRidingState(20, 17)).toBe('deceleration');
    expect(classifyRidingState(20, 20.5)).toBe('constant');
    expect(classifyRidingState(10, 0)).toBe('stopped');
  });
});

describe('TelemetryRingBuffer & prompt snapshot', () => {
  it('computes rolling window stats without disk I/O', () => {
    const buf = new TelemetryRingBuffer(10);
    const now = Date.now();
    buf.push({
      timestampMs: now - 2000,
      rpm: 3000,
      speedKmh: 40,
      mapKpa: 50,
      throttlePct: 20,
      stftB1Pct: 1,
      iatC: 30,
      oilTempC: 85,
      fuelRateLh: 1.0,
      kmpl: 40,
      ridingState: 'constant',
    });
    buf.push({
      timestampMs: now - 1000,
      rpm: 4000,
      speedKmh: 50,
      mapKpa: 60,
      throttlePct: 30,
      stftB1Pct: 3,
      iatC: 31,
      oilTempC: 87,
      fuelRateLh: 1.5,
      kmpl: 33.3,
      ridingState: 'acceleration',
    });
    const stats = buf.computeWindowStats(10, now);
    expect(stats.sampleCount).toBe(2);
    expect(stats.avgRpm).toBe(3500);
    expect(stats.maxRpm).toBe(4000);
    expect(stats.maxOilTempC).toBe(87);
    expect(stats.stateBreakdownPct.acceleration).toBe(50);
    expect(stats.stateBreakdownPct.constant).toBe(50);
  });

  it('answers fast-path riding queries deterministically and skips analytical ones', () => {
    const snap = {
      connected: true,
      riding: true,
      fuelModel: 'ols' as const,
      latest: {
        timestampMs: Date.now(),
        rpm: 4200,
        speedKmh: 62,
        mapKpa: 58,
        throttlePct: 28,
        stftB1Pct: 0,
        iatC: 30,
        oilTempC: 92,
        fuelRateLh: 1.4,
        kmpl: 44.2,
        ridingState: 'constant' as const,
      },
      remainingFuelL: 10.5,
      tankCapacityL: 15,
      estRangeKm: 280,
      rideDistanceKm: 12.4,
      rideFuelUsedL: 0.3,
      rideDurationSec: 900,
      rideAvgKmpl: 41.3,
      rideAvgRpm: 3650,
      milOn: false,
      dtcCount: 0,
      milDistanceKm: 0,
      sweepHz: 4.8,
    };
    expect(tryDeterministicRideAnswer('rpm', snap)?.intent).toBe('rpm');
    // Curly apostrophes from iOS keyboard must hit deterministic fast-path.
    expect(tryDeterministicRideAnswer('What’s my rpm', snap)?.text).toContain(
      '4,200',
    );
    expect(tryDeterministicRideAnswer('What’s my Speed', snap)?.text).toContain(
      '62 km/h',
    );
    expect(tryDeterministicRideAnswer('oil temp?', snap)?.text).toContain('92°C');
    expect(
      tryDeterministicRideAnswer('What is my oil temperature?', snap)?.text,
    ).toContain('92°C');
    expect(tryDeterministicRideAnswer("What's my iat", snap)?.text).toContain(
      '30°C',
    );
    expect(tryDeterministicRideAnswer("What's the map", snap)?.text).toContain(
      '58 kPa',
    );
    expect(
      tryDeterministicRideAnswer('What is my throttle position?', snap)?.text,
    ).toContain('28.0%');
    expect(
      tryDeterministicRideAnswer(
        'Are there any fault codes on my diagnostic',
        snap,
      )?.text,
    ).toContain('No check engine light');
    const summary = tryDeterministicRideAnswer('Summarise the ride so far', snap);
    expect(summary?.intent).toBe('ride_summary');
    expect(summary?.text).toContain('12.40 km');
    expect(summary?.text).toContain('10.5 L of 15 L');
    expect(summary?.text).not.toContain('|');

    // Analytical / windowed / shift queries must escalate to LLM.
    expect(
      tryDeterministicRideAnswer('why is my mileage dropping on climbs?', snap),
    ).toBeNull();
    expect(
      tryDeterministicRideAnswer(
        'What was my average fuel economy over the last 3 minutes',
        snap,
      ),
    ).toBeNull();
    expect(
      tryDeterministicRideAnswer('Shall I shift a gear up now?', snap),
    ).toBeNull();

    // Exact active-ride averages hit fast-path (no LLM hallucination).
    expect(
      tryDeterministicRideAnswer('What’s my average rpm for this ride', snap)
        ?.text,
    ).toContain('3,650');
    expect(
      tryDeterministicRideAnswer('What is my average fuel economy so far', snap)
        ?.text,
    ).toContain('41.3 km/L');

    // Deterministic pre-fetch parsers.
    expect(
      parseRequestedWindowSeconds(
        'What was my average fuel economy over the last 3 minutes',
      ),
    ).toBe(180);
    expect(parseRequestedPastRidesLimit('Summarise my last two rides')).toBe(2);
    expect(isSimplePastRidesSummaryQuery('Summarise my last two rides')).toBe(
      true,
    );
    expect(isSimplePastRidesSummaryQuery('Compare my last two rides')).toBe(
      false,
    );
    expect(formatRecentRidesSummary([])).toContain('No saved rides');

    // Option B bike-query gate.
    expect(isBikeTelemetryQuery('Shall I shift a gear up now?')).toBe(true);
    expect(isBikeTelemetryQuery('What’s my average rpm for this ride')).toBe(
      true,
    );
    expect(isBikeTelemetryQuery('Turn on low power mode')).toBe(false);
    expect(isBikeTelemetryQuery('Tell me a joke')).toBe(false);

    const prompt = formatLiveSnapshotForPrompt(snap);
    expect(prompt).toContain('RPM=4200');
    expect(prompt).toContain('Throttle=28.0%');
    expect(prompt).toContain('FuelRemaining=10.5L(tankCapacity=15L)');
    expect(prompt).toContain('ManifoldPressure(MAP)=58kPa');
    expect(prompt).toContain('InstantFuelEcon=44.2km/L');
    expect(prompt).toContain('CheckEngineLight(MIL)=OFF, DTCs=0');
  });
});

describe('createCb350MockResponder', () => {
  it('initializes Elm327Client, discovers PIDs, and answers batched sweeps', async () => {
    const transport = new MockBluetoothTransport(createCb350MockResponder());
    const profile = await transport.discoverGatt('MOCK-ELM327');
    const endpoints = selectObdUartEndpoints(profile)!;
    const client = new Elm327Client(transport, {
      deviceId: 'MOCK-ELM327',
      endpoints: {...endpoints, writeWithoutResponse: true},
      interCommandDelayMs: 0,
    });

    await client.attach();
    const report = await client.initialize();
    expect(report.ecuConnected).toBe(true);
    expect(report.supportedPids).toEqual(
      expect.arrayContaining([
        0x01, 0x03, 0x06, 0x0b, 0x0c, 0x0d, 0x0f, 0x11, 0x5c,
      ]),
    );

    const multi = await client.queryMultiPids([0x0b, 0x0c, 0x0d, 0x11]);
    expect(multi.rawResult.error).toBeNull();
    expect(multi.decodedList?.map(d => d.pidNumber)).toEqual([
      0x0b, 0x0c, 0x0d, 0x11,
    ]);

    await client.detach();
  });
});

describe('inspectRideCsvTail', () => {
  it('recovers row count and last timestamp from a saved ride CSV', async () => {
    (exists as jest.Mock).mockResolvedValueOnce(true);
    (readFile as jest.Mock).mockResolvedValueOnce(
      'timestamp_ms,dt_ms,sweep_ms\n1798087204920,,614\n1798087243064,400,398\n',
    );

    await expect(inspectRideCsvTail('/tmp/ride.csv')).resolves.toEqual({
      rowCount: 2,
      lastTimestampMs: 1798087243064,
    });
  });

  it('returns zero rows and null timestamp for header-only or missing files', async () => {
    (exists as jest.Mock).mockResolvedValueOnce(true);
    (readFile as jest.Mock).mockResolvedValueOnce(
      'timestamp_ms,dt_ms,sweep_ms\n',
    );
    await expect(inspectRideCsvTail('/tmp/empty.csv')).resolves.toEqual({
      rowCount: 0,
      lastTimestampMs: null,
    });

    (exists as jest.Mock).mockResolvedValueOnce(false);
    await expect(inspectRideCsvTail('/tmp/missing.csv')).resolves.toEqual({
      rowCount: 0,
      lastTimestampMs: null,
    });
  });
});

describe('resolveRideFilePath & shareRideCsv', () => {
  const baseRide = {
    id: 'ride_1',
    fileName: 'ride_20261225_120000.csv',
    filePath:
      '/var/mobile/Containers/Data/Application/OLD-UUID/Documents/neurotorq/rides/ride_20261225_120000.csv',
    startedAtMs: 1798180200000,
    endedAtMs: 1798180800000,
    rowCount: 100,
    errorCount: 0,
    estFuelUsedL: 0.1,
    distanceEstKm: 3.5,
    maxRpm: 5000,
    maxSpeedKmh: 72,
    maxOilTempC: 90,
    milOn: false,
    dtcCount: 0,
    milDistanceKm: 0,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resolves stale container UUID paths to current RIDES_DIR and shares CSV for Files/WhatsApp', async () => {
    const expectedPath = `${DocumentDirectoryPath}/neurotorq/rides/${baseRide.fileName}`;
    (exists as jest.Mock).mockImplementation(
      async (path: string) => path === expectedPath,
    );
    (Share.open as jest.Mock).mockResolvedValueOnce({success: true});

    await expect(resolveRideFilePath(baseRide)).resolves.toBe(expectedPath);
    await shareRideCsv(baseRide);

    expect(Share.open).toHaveBeenCalledWith({
      title: baseRide.fileName,
      subject: baseRide.fileName,
      url: encodeURI(`file://${expectedPath}`),
      type: 'text/csv',
      filename: baseRide.fileName,
      failOnCancel: false,
    });
  });

  it('strips a leading file:// scheme on fallback and throws when missing', async () => {
    const rawFallback = '/tmp/legacy/ride_20261225_120000.csv';
    const rideWithScheme = {...baseRide, filePath: `file://${rawFallback}`};
    (exists as jest.Mock).mockImplementation(
      async (path: string) => path === rawFallback,
    );
    await expect(resolveRideFilePath(rideWithScheme)).resolves.toBe(
      rawFallback,
    );

    (exists as jest.Mock).mockResolvedValue(false);
    await expect(shareRideCsv(baseRide)).rejects.toThrow(
      `Ride CSV file not found: ${baseRide.fileName}`,
    );
    expect(Share.open).not.toHaveBeenCalled();
  });
});
