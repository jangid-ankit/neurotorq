import {
  formatRideFileName,
  RIDE_CSV_HEADER,
  serializeRideCsvRow,
} from '../src/telemetry/csvFormat';
import {
  estimateConservativeRangeKm,
  estimateFuelRate,
  integrateDistanceKm,
  integrateFuelUsedL,
} from '../src/telemetry/fuelEstimator';
import {
  createDefaultPidModes,
  DEFAULT_INTER_CMD_DELAY_MS,
  estimateSweepHz,
  FAST_TIER_PIDS,
  filterSupported,
  getSlowIntervalMs,
  ONCE_ON_CONNECT_PIDS,
  parseMonitorStatusHex,
  pickNextSlowPid,
  SLOW_TIER_PIDS,
} from '../src/telemetry/tieredPoller';

describe('fuelEstimator', () => {
  test('returns null when RPM or MAP missing and zero when engine stopped', () => {
    expect(
      estimateFuelRate({
        rpm: null,
        mapKpa: 68,
        speedKmh: 0,
        iatC: 30,
        stftPct: 0,
      }).fuelRateLh,
    ).toBeNull();
    expect(
      estimateFuelRate({
        rpm: 0,
        mapKpa: 98,
        speedKmh: 0,
        iatC: 30,
        stftPct: 0,
      }).fuelRateLh,
    ).toBe(0);
  });

  test('computes realistic Speed-Density fuel rate and km/L at cruise', () => {
    const out = estimateFuelRate({
      rpm: 4000,
      mapKpa: 65,
      speedKmh: 60,
      iatC: 30,
      stftPct: 0,
    });
    expect(out.mafEstGs).toBeGreaterThan(2);
    expect(out.fuelRateLh).toBeGreaterThan(1.0);
    expect(out.fuelRateLh).toBeLessThan(4.0);
    expect(out.kmpl).toBeGreaterThan(15);
    expect(out.kmpl).toBeLessThan(55);
  });

  test('integrates fuel & distance safely and caps large gaps', () => {
    // 1.8 L/h for 1 second = 0.0005 L
    expect(integrateFuelUsedL(1.8, 1.8, 1000)).toBeCloseTo(0.0005, 6);
    // Gap > 10s (disconnect/sleep) yields 0
    expect(integrateFuelUsedL(1.8, 1.8, 15000)).toBe(0);
    // 36 km/h for 1 second = 0.01 km
    expect(integrateDistanceKm(36, 36, 1000)).toBeCloseTo(0.01, 6);
    // Conservative range subtracts reserve & applies 0.85 factor
    expect(estimateConservativeRangeKm(12, 35, 2, 0.85)).toBe(298);
    expect(estimateConservativeRangeKm(1.5, 35, 2, 0.85)).toBe(0);
  });
});

describe('tieredPoller', () => {
  test('uses 0ms delay, Fast 4 batch defaults, Throttle & Load off by default', () => {
    expect(DEFAULT_INTER_CMD_DELAY_MS).toBe(0);
    expect(FAST_TIER_PIDS).toEqual([0x0c, 0x0d, 0x0b, 0x06]);
    expect(SLOW_TIER_PIDS).toEqual([0x03, 0x5c, 0x0f]);
    expect(FAST_TIER_PIDS).not.toContain(0x04);
    expect(SLOW_TIER_PIDS).not.toContain(0x04);
    expect(ONCE_ON_CONNECT_PIDS).not.toContain(0x04);

    const defaults = createDefaultPidModes([0x0b, 0x0c, 0x0d, 0x11, 0x06, 0x5c, 0x04]);
    expect(defaults[0x0c]).toBe('fast');
    expect(defaults[0x0d]).toBe('fast');
    expect(defaults[0x0b]).toBe('fast');
    expect(defaults[0x06]).toBe('fast');
    expect(defaults[0x5c]).toBe('slow');
    expect(defaults[0x11]).toBe('off');
    expect(defaults[0x04]).toBe('off');
    expect(getSlowIntervalMs(0x5c)).toBe(20000);
    expect(getSlowIntervalMs(0x06)).toBe(5000);
    // Multi-PID batching: up to 6 fast PIDs fit in 1 request
    expect(estimateSweepHz(4, 250, 0)).toBe(4);
    expect(estimateSweepHz(7, 250, 0)).toBe(2);
  });

  test('interleaves one due slow PID at a time', () => {
    const slow = filterSupported(SLOW_TIER_PIDS, [0x5c, 0x0f, 0x03]);
    expect(pickNextSlowPid(slow, {}, 10_000, 5000)).toBe(0x03);
    expect(pickNextSlowPid(slow, { 0x5c: 10_000, 0x0f: 9_000, 0x03: 8_000 }, 10_500, 5000)).toBeNull();
    expect(pickNextSlowPid(slow, { 0x5c: 10_000, 0x0f: 4_000, 0x03: 8_000 }, 10_500, 5000)).toBe(0x0f);
  });

  test('parses 0101 MIL and DTC count from hex byte', () => {
    expect(parseMonitorStatusHex('00 04 21 00')).toEqual({
      milOn: false,
      dtcCount: 0,
    });
    expect(parseMonitorStatusHex('82 04 21 00')).toEqual({
      milOn: true,
      dtcCount: 2,
    });
  });
});

describe('csvFormat', () => {
  test('serializes ride CSV header and row safely', () => {
    expect(RIDE_CSV_HEADER).toBe(
      'timestamp_ms,dt_ms,sweep_ms,rpm,speed_kmh,map_kpa,throttle_pct,stft_b1_pct,iat_c,oil_temp_c,fuel_sys,est_fuel_lh,est_kmpl,slow_pid_polled,polled_pids,sweep_hz,cmd_rate_hz,inter_cmd_delay_ms,write_no_resp,app_state,screen_awake,extra_pids,raw_errors',
    );
    const line = serializeRideCsvRow({
      timestampMs: 1700000000000,
      dtMs: 450,
      sweepMs: 420,
      rpm: 1500,
      speedKmh: 0,
      mapKpa: 68,
      throttlePct: null,
      stftB1Pct: -1.6,
      iatC: 29,
      oilTempC: 50,
      fuelSys: 'Closed (O2)',
      estFuelLh: 0.912,
      estKmpl: null,
      slowPidPolled: '015C',
      polledPids: '010C+010D+010B+015C',
      sweepHz: 2.2,
      cmdRateHz: 6.7,
      interCmdDelayMs: 0,
      writeNoResp: 1,
      appState: 'active',
      screenAwake: 0,
      extraPids: '010E:8.5',
      rawErrors: '',
    });
    expect(line).toBe(
      '1700000000000,450,420,1500,0,68,,-1.6,29,50,Closed (O2),0.912,,015C,010C+010D+010B+015C,2.2,6.7,0,1,active,0,010E:8.5,',
    );
    expect(formatRideFileName(Date.UTC(2026, 11, 22, 10, 5, 9))).toMatch(
      /^ride_\d{8}_\d{6}\.csv$/,
    );
  });
});
