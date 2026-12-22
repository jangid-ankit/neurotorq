import { decodePidNumber } from '../src/obd/pids';
import {
  computeRollingHz,
  formatBenchmarkReport,
  sortSupportedPids,
  updateMetricSample,
} from '../src/telemetry/telemetryProfiler';

describe('telemetryProfiler', () => {
  test('sorts Core 4 PIDs first, then known decoded PIDs, then unknown raw PIDs', () => {
    const sorted = sortSupportedPids([0x1e, 0x04, 0x11, 0x0f, 0x0c, 0x0b, 0x0d]);
    expect(sorted).toEqual([0x0c, 0x0d, 0x0b, 0x11, 0x04, 0x0f, 0x1e]);
  });

  test('tracks average, min, max latency and error counts per PID', () => {
    const d1 = decodePidNumber(0x0c, '410C14A0');
    const s1 = updateMetricSample(undefined, 0x0c, 80, d1, null, 1000);
    const s2 = updateMetricSample(s1, 0x0c, 100, d1, null, 1100);
    const s3 = updateMetricSample(s2, 0x0c, 500, null, 'NO_DATA', 1600);

    expect(s3.samples).toBe(2);
    expect(s3.avgLatencyMs).toBe(90);
    expect(s3.minLatencyMs).toBe(80);
    expect(s3.maxLatencyMs).toBe(100);
    expect(s3.errors).toBe(1);
    expect(s3.lastError).toBe('NO_DATA');
  });

  test('computes rolling Hz and formats benchmark report', () => {
    expect(computeRollingHz([1000, 1200, 1400, 1600, 1800, 2000], 2000)).toBe(5);
    const d1 = decodePidNumber(0x0c, '410C2734');
    const m = updateMetricSample(undefined, 0x0c, 77, d1, null, 2000);
    const report = formatBenchmarkReport({
      initReport: {
        adapterVersion: 'ELM327 v2.1',
        protocol: 'AUTO,ISO 15765-4 (CAN 29/500)',
        supportedPids01To20: [0x0c],
        supportedPids: [0x0c],
        supportedPidBlocks: { '0100': [0x0c] },
        ecuConnected: true,
        steps: [],
      },
      delayMs: 30,
      enabledPids: [0x0c],
      metrics: { [0x0c]: m },
      supportedPids: [0x0c],
      cmdRateHz: 8.5,
      sweepRateHz: 8.5,
      avgLatencyMs: 77,
      minLatencyMs: 70,
      maxLatencyMs: 90,
      totalCommands: 20,
      totalErrors: 0,
    });

    expect(report).toContain('CAN 29/500');
    expect(report).toContain('010C RPM: 2,509');
    expect(report).toContain('avg=77ms');
  });
});
