import { CORE_PID_NUMBERS, getPidMeta } from '../obd/pids';
import {
  DecodedPidValue,
  ElmErrorCode,
  ElmInitReport,
  PidMetricSnapshot,
} from '../obd/types';

export interface ProfilerState {
  metrics: Record<number, PidMetricSnapshot>;
  totalCommands: number;
  totalErrors: number;
  totalCycles: number;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  cmdRateHz: number;
  sweepRateHz: number;
}

export function sortSupportedPids(pidNumbers: number[]): number[] {
  const coreOrder = new Map<number, number>();
  CORE_PID_NUMBERS.forEach((p, idx) => coreOrder.set(p, idx));

  return [...pidNumbers].sort((a, b) => {
    const aCore = coreOrder.get(a);
    const bCore = coreOrder.get(b);
    if (aCore !== undefined && bCore !== undefined) {
      return aCore - bCore;
    }
    if (aCore !== undefined) {
      return -1;
    }
    if (bCore !== undefined) {
      return 1;
    }

    const aKnown = getPidMeta(a).known ? 0 : 1;
    const bKnown = getPidMeta(b).known ? 0 : 1;
    if (aKnown !== bKnown) {
      return aKnown - bKnown;
    }

    return a - b;
  });
}

export function createInitialMetrics(
  pidNumbers: number[],
): Record<number, PidMetricSnapshot> {
  const metrics: Record<number, PidMetricSnapshot> = {};
  for (const pid of pidNumbers) {
    const meta = getPidMeta(pid);
    metrics[pid] = {
      pidNumber: pid,
      command: meta.command,
      name: meta.name,
      unit: meta.unit,
      known: meta.known,
      formatted: '--',
      rawHex: '',
      numericValue: null,
      lastLatencyMs: null,
      avgLatencyMs: null,
      minLatencyMs: null,
      maxLatencyMs: null,
      samples: 0,
      errors: 0,
      lastError: null,
      lastTimestampMs: null,
    };
  }
  return metrics;
}

export function updateMetricSample(
  prev: PidMetricSnapshot | undefined,
  pidNumber: number,
  elapsedMs: number,
  decoded: DecodedPidValue | null,
  error: ElmErrorCode | null,
  timestampMs: number,
): PidMetricSnapshot {
  const meta = getPidMeta(pidNumber);
  const base: PidMetricSnapshot = prev ?? {
    pidNumber,
    command: meta.command,
    name: meta.name,
    unit: meta.unit,
    known: meta.known,
    formatted: '--',
    rawHex: '',
    numericValue: null,
    lastLatencyMs: null,
    avgLatencyMs: null,
    minLatencyMs: null,
    maxLatencyMs: null,
    samples: 0,
    errors: 0,
    lastError: null,
    lastTimestampMs: null,
  };

  if (decoded && error === null) {
    const nextSamples = base.samples + 1;
    const nextAvg =
      base.avgLatencyMs === null
        ? elapsedMs
        : Math.round(
            (base.avgLatencyMs * base.samples + elapsedMs) / nextSamples,
          );
    return {
      ...base,
      name: decoded.name,
      unit: decoded.unit,
      known: decoded.known,
      formatted: decoded.formatted,
      rawHex: decoded.rawHex,
      numericValue: decoded.numericValue,
      lastLatencyMs: elapsedMs,
      avgLatencyMs: nextAvg,
      minLatencyMs:
        base.minLatencyMs === null
          ? elapsedMs
          : Math.min(base.minLatencyMs, elapsedMs),
      maxLatencyMs:
        base.maxLatencyMs === null
          ? elapsedMs
          : Math.max(base.maxLatencyMs, elapsedMs),
      samples: nextSamples,
      lastError: null,
      lastTimestampMs: timestampMs,
    };
  }

  return {
    ...base,
    lastLatencyMs: elapsedMs,
    errors: base.errors + 1,
    lastError: error ?? 'INVALID_RESPONSE',
    lastTimestampMs: timestampMs,
  };
}

export function computeRollingHz(timestamps: number[], nowMs: number, windowMs = 4000): number {
  const recent = timestamps.filter(t => nowMs - t <= windowMs);
  if (recent.length < 2) {
    return 0;
  }
  const spanSec = (nowMs - recent[0]) / 1000;
  if (spanSec <= 0) {
    return 0;
  }
  return Math.round(((recent.length - 1) / spanSec) * 10) / 10;
}

export function formatBenchmarkReport(params: {
  initReport: ElmInitReport | null;
  delayMs: number;
  enabledPids: number[];
  metrics: Record<number, PidMetricSnapshot>;
  supportedPids: number[];
  cmdRateHz: number;
  sweepRateHz: number;
  avgLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  totalCommands: number;
  totalErrors: number;
}): string {
  const {
    initReport,
    delayMs,
    enabledPids,
    metrics,
    supportedPids,
    cmdRateHz,
    sweepRateHz,
    avgLatencyMs,
    minLatencyMs,
    maxLatencyMs,
    totalCommands,
    totalErrors,
  } = params;

  const lines: string[] = [
    'NeuroTorq PID & Latency Report',
    `Adapter: ${initReport?.adapterVersion ?? 'unknown'}`,
    `Protocol: ${initReport?.protocol ?? 'unknown'}`,
    `Inter-cmd delay: ${delayMs} ms`,
    `Enabled PIDs: ${enabledPids.length} / ${supportedPids.length}`,
    `Sweep rate: ${sweepRateHz.toFixed(1)} Hz | Cmd rate: ${cmdRateHz.toFixed(1)} cmd/s`,
    `Latency (avg/min/max): ${avgLatencyMs ?? '--'}/${minLatencyMs ?? '--'}/${maxLatencyMs ?? '--'} ms`,
    `Commands: ${totalCommands} | Errors: ${totalErrors}`,
    '',
    'Discovered PIDs:',
  ];

  const blocks = Object.entries(initReport?.supportedPidBlocks ?? {});
  for (const [blockCmd, pids] of blocks) {
    const hexList = pids
      .map(p => p.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    lines.push(`  ${blockCmd}: ${hexList}`);
  }

  lines.push('', 'Per-PID Results:');
  for (const pid of sortSupportedPids(supportedPids)) {
    const m = metrics[pid];
    const meta = getPidMeta(pid);
    const active = enabledPids.includes(pid) ? '[ON ]' : '[OFF]';
    const val = m?.formatted ?? '--';
    const avg = m?.avgLatencyMs !== null && m?.avgLatencyMs !== undefined ? `${m.avgLatencyMs}ms` : '--';
    const err = m && m.errors > 0 ? ` err=${m.errors}` : '';
    const hex = m?.rawHex ? ` (${m.rawHex})` : '';
    lines.push(`  ${active} ${meta.command} ${meta.shortName}: ${val}${hex} | avg=${avg} n=${m?.samples ?? 0}${err}`);
  }

  return lines.join('\n');
}
